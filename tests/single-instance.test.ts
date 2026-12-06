import { connect, createServer, type Socket } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_PIPE_LINE_BYTES,
  acquireSingleInstance,
  isCaptureAction,
  parseActionArg,
  parsePipeLine,
  pipeNameForUserData,
  type SingleInstanceHandle
} from '../src/main/single-instance'

const handles: SingleInstanceHandle[] = []
const dirs: string[] = []

function freshPipe(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hushmark-pipe-'))
  dirs.push(dir)
  return pipeNameForUserData(dir)
}

afterEach(async () => {
  while (handles.length > 0) {
    await handles.pop()!.close()
  }
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

function sendRaw(pipe: string, payload: string, endImmediately = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = connect(pipe)
    let out = ''
    client.on('data', (d) => {
      out += d.toString('utf8')
      if (out.includes('\n')) client.end()
    })
    client.once('connect', () => {
      if (endImmediately) client.end(payload)
      else client.write(payload)
    })
    client.once('close', () => resolve(out))
    client.once('error', reject)
  })
}

describe('pipeNameForUserData', () => {
  it('derives deterministic 16-hex named pipe paths ignoring case', () => {
    const a = pipeNameForUserData('C:\\Users\\Alice\\AppData\\Roaming\\Hushmark')
    const b = pipeNameForUserData('c:\\users\\alice\\appdata\\roaming\\hushmark')
    expect(a).toBe(b)
    expect(a).toMatch(/^\\\\\.\\pipe\\hushmark-[0-9a-f]{16}$/)
  })
})

describe('parseActionArg', () => {
  it('parses --action <name> and --action=<name>', () => {
    expect(parseActionArg(['Hushmark.exe', '--action', 'capture'])).toBe('capture')
    expect(parseActionArg(['Hushmark.exe', '--action=capture:Work'])).toBe('capture:Work')
    expect(parseActionArg(['--hidden', '--action', 'open-today'])).toBe('open-today')
  })

  it('returns null for missing, empty, flag-followed, or post-separator args', () => {
    expect(parseActionArg(['Hushmark.exe', '--hidden'])).toBeNull()
    expect(parseActionArg(['--action'])).toBeNull()
    expect(parseActionArg(['--action='])).toBeNull()
    expect(parseActionArg(['--action', '   '])).toBeNull()
    expect(parseActionArg(['--action', '--hidden'])).toBeNull()
    expect(parseActionArg(['--', '--action', 'capture'])).toBeNull()
  })
})

describe('isCaptureAction', () => {
  it('matches capture and capture:<list> only', () => {
    expect(isCaptureAction('capture')).toBe(true)
    expect(isCaptureAction('capture:Work')).toBe(true)
    expect(isCaptureAction('open-today')).toBe(false)
    expect(isCaptureAction(null)).toBe(false)
  })
})

describe('parsePipeLine', () => {
  it('accepts legacy show, JSON show, and JSON action lines', () => {
    expect(parsePipeLine('show')).toEqual({ ok: true, msg: { type: 'show' } })
    expect(parsePipeLine('{"type":"show"}')).toEqual({ ok: true, msg: { type: 'show' } })
    expect(parsePipeLine('{"type":"action","action":"focus-mode"}')).toEqual({
      ok: true,
      msg: { type: 'action', action: 'focus-mode' }
    })
  })

  it('rejects invalid JSON and invalid action payloads', () => {
    expect(parsePipeLine('{bad').ok).toBe(false)
    expect(parsePipeLine('{"type":"action","action":""}').ok).toBe(false)
    expect(parsePipeLine('{"type":"unknown"}').ok).toBe(false)
  })
})

describe('acquireSingleInstance named pipe round-trip', () => {
  it('forwards show from a second instance and dispatches actions with single-line JSON acks', async () => {
    const pipe = freshPipe()
    const onShow = vi.fn()
    const onAction = vi.fn(async (action: string) =>
      action === 'unknown' ? ({ ok: false, error: 'Unknown action' } as const) : ({ ok: true } as const)
    )

    const primary = await acquireSingleInstance({ pipe, onShow, onAction })
    handles.push(primary)
    expect(primary.acquired).toBe(true)

    const secondShow = await acquireSingleInstance({ pipe, onShow: vi.fn(), onAction: vi.fn() })
    expect(secondShow.acquired).toBe(false)
    await vi.waitFor(() => expect(onShow).toHaveBeenCalledTimes(1))

    const secondOk = await acquireSingleInstance({
      pipe,
      action: 'capture:Work',
      onShow: vi.fn(),
      onAction: vi.fn()
    })
    expect(secondOk.acquired).toBe(false)
    expect(secondOk.ack).toEqual({ ok: true })
    expect(onAction).toHaveBeenCalledWith('capture:Work')

    const secondErr = await acquireSingleInstance({
      pipe,
      action: 'unknown',
      onShow: vi.fn(),
      onAction: vi.fn()
    })
    expect(secondErr.acquired).toBe(false)
    expect(secondErr.ack).toEqual({ ok: false, error: 'Unknown action' })
  })

  it('supports legacy raw show without trailing newline and rejects > 4 KB lines', async () => {
    const pipe = freshPipe()
    const onShow = vi.fn()
    const primary = await acquireSingleInstance({
      pipe,
      onShow,
      onAction: () => ({ ok: true })
    })
    handles.push(primary)

    await sendRaw(pipe, 'show', true)
    expect(onShow).toHaveBeenCalledTimes(1)

    const oversized = 'a'.repeat(MAX_PIPE_LINE_BYTES + 1) + '\n'
    const resp = await sendRaw(pipe, oversized)
    expect(JSON.parse(resp.trim())).toEqual({ ok: false, error: 'Line exceeds 4096 bytes' })

    const badJson = await sendRaw(pipe, '{"type":\n')
    expect(JSON.parse(badJson.trim()).ok).toBe(false)
  })

  it('returns error ack when waiting for an action acknowledgement times out', async () => {
    const pipe = freshPipe()
    const sockets = new Set<Socket>()
    const silentServer = createServer((sock) => {
      // Intentionally accept the connection and never write an acknowledgement.
      sockets.add(sock)
      sock.on('close', () => sockets.delete(sock))
    })
    await new Promise<void>((resolve) => silentServer.listen(pipe, () => resolve()))
    handles.push({
      acquired: true,
      close: () =>
        new Promise<void>((resolve) => {
          for (const sock of sockets) sock.destroy()
          silentServer.close(() => resolve())
        })
    })

    const res = await acquireSingleInstance({
      pipe,
      action: 'capture',
      timeoutMs: 50,
      onShow: vi.fn(),
      onAction: vi.fn()
    })
    expect(res.acquired).toBe(false)
    expect(res.ack).toEqual({ ok: false, error: 'Timed out waiting for pipe acknowledgement' })
  })
})
