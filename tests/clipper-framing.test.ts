import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import {
  FrameError,
  FrameParser,
  MAX_INPUT_BYTES,
  MAX_OUTPUT_BYTES,
  encodeFrame,
  serveNativeStdio
} from '../src/clipper/framing'

describe('clipper native messaging framing', () => {
  it('encodes and decodes a single frame with UInt32LE length prefix', () => {
    const msg = { action: 'ping', text: 'Übersicht & Straße' }
    const buf = encodeFrame(msg)
    const len = buf.readUInt32LE(0)
    expect(len).toBe(buf.length - 4)

    const parser = new FrameParser()
    expect(parser.push(buf)).toEqual([msg])
  })

  it('handles fragmented chunks and multiple frames in one chunk', () => {
    const m1 = { id: 1, action: 'ping' }
    const m2 = { id: 2, action: 'list_lists' }
    const combined = Buffer.concat([encodeFrame(m1), encodeFrame(m2)])

    const parser = new FrameParser()
    const out: unknown[] = []
    for (let i = 0; i < combined.length; i += 3) {
      out.push(...parser.push(combined.subarray(i, i + 3)))
    }
    expect(out).toEqual([m1, m2])
  })

  it('enforces the 4 MB input limit and 1 MB output limit', () => {
    expect(MAX_INPUT_BYTES).toBe(4 * 1024 * 1024)
    expect(MAX_OUTPUT_BYTES).toBe(1024 * 1024)

    const oversizedOut = { data: 'x'.repeat(MAX_OUTPUT_BYTES) }
    expect(() => encodeFrame(oversizedOut)).toThrow(FrameError)

    const header = Buffer.alloc(4)
    header.writeUInt32LE(MAX_INPUT_BYTES + 1, 0)
    const parser = new FrameParser()
    expect(() => parser.push(header)).toThrow(FrameError)
  })

  it('rejects empty frames and invalid JSON', () => {
    const zeroHeader = Buffer.alloc(4)
    zeroHeader.writeUInt32LE(0, 0)
    expect(() => new FrameParser().push(zeroHeader)).toThrow(FrameError)

    const badPayload = Buffer.from('{not-json', 'utf8')
    const badHeader = Buffer.alloc(4)
    badHeader.writeUInt32LE(badPayload.length, 0)
    expect(() => new FrameParser().push(Buffer.concat([badHeader, badPayload]))).toThrow(FrameError)
  })

  it('serves stdio frames sequentially without writing console.log to stdout', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const input = new PassThrough()
    const output = new PassThrough()
    const received: Buffer[] = []
    output.on('data', (chunk: Buffer) => received.push(chunk))

    const done = serveNativeStdio(input, output, async (msg) => {
      const m = msg as { id: number; delay?: number }
      if (m.delay) await new Promise((r) => setTimeout(r, m.delay))
      return { ok: true, id: m.id }
    })

    input.write(encodeFrame({ id: 1, delay: 15 }))
    input.write(encodeFrame({ id: 2 }))
    input.end()

    await done
    const parser = new FrameParser()
    const replies = parser.push(Buffer.concat(received))
    expect(replies).toEqual([
      { ok: true, id: 1 },
      { ok: true, id: 2 }
    ])
    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('caps oversized responses cleanly instead of crashing the stream', async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const received: Buffer[] = []
    output.on('data', (chunk: Buffer) => received.push(chunk))

    const done = serveNativeStdio(input, output, async () => ({
      id: 'big',
      ok: true,
      payload: 'a'.repeat(MAX_OUTPUT_BYTES + 10)
    }))

    input.write(encodeFrame({ id: 'big', action: 'ping' }))
    input.end()
    await done

    const replies = new FrameParser().push(Buffer.concat(received))
    expect(replies).toEqual([
      { ok: false, id: 'big', error: 'Response exceeds 1 MB native messaging limit.' }
    ])
  })
})
