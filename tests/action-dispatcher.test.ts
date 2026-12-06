import { mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dispatchAction, type ActionDeps } from '../src/main/action-dispatcher'
import { CaptureService } from '../src/main/capture-service'
import type { Config } from '../src/main/config'
import { DumpIndex } from '../src/main/dump-lists'
import { Vault } from '../src/main/vault'

const tempDirs: string[] = []

function makeVault(): { dir: string; vault: Vault } {
  const dir = mkdtempSync(join(tmpdir(), 'hushmark-action-'))
  tempDirs.push(dir)
  return { dir, vault: new Vault(dir, async () => {}) }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeDeps(overrides: Partial<ActionDeps> = {}): ActionDeps {
  return {
    openCapture: vi.fn(),
    showMainWindow: vi.fn(),
    sendToRenderer: vi.fn(),
    findOrCreateToday: vi.fn(() => ({ path: 'Inbox/05.12.2026.md', hasCursor: true, created: true })),
    findOrCreateInbox: vi.fn(() => ({ path: 'Inbox/Allgemein.md', created: false })),
    onNoteCreated: vi.fn(),
    ...overrides
  }
}

describe('dispatchAction', () => {
  it('handles capture without showing the main window', () => {
    const deps = makeDeps()
    expect(dispatchAction('capture', deps)).toEqual({ ok: true })
    expect(deps.openCapture).toHaveBeenCalledWith()
    expect(deps.showMainWindow).not.toHaveBeenCalled()
    expect(deps.sendToRenderer).not.toHaveBeenCalled()
  })

  it('handles capture:<list> and rejects empty list suffix', () => {
    const deps = makeDeps()
    expect(dispatchAction('capture:Work', deps)).toEqual({ ok: true })
    expect(deps.openCapture).toHaveBeenCalledWith('Work')
    expect(deps.showMainWindow).not.toHaveBeenCalled()

    expect(dispatchAction('capture:   ', deps)).toEqual({ ok: false, error: 'Missing list name in capture action' })
  })

  it('handles open-today for both newly created and existing notes', () => {
    const depsCreated = makeDeps({
      findOrCreateToday: vi.fn(() => ({ path: 'Inbox/05.12.2026.md', hasCursor: true, created: true }))
    })
    expect(dispatchAction('open-today', depsCreated)).toEqual({ ok: true })
    expect(depsCreated.onNoteCreated).toHaveBeenCalledWith('Inbox/05.12.2026.md')
    expect(depsCreated.showMainWindow).toHaveBeenCalledTimes(1)
    expect(depsCreated.sendToRenderer).toHaveBeenCalledWith({
      type: 'open-note',
      path: 'Inbox/05.12.2026.md',
      hasCursor: true,
      focusTitle: false
    })

    const depsExisting = makeDeps({
      findOrCreateToday: vi.fn(() => ({ path: 'Journal/05.12.2026.md', hasCursor: false, created: false }))
    })
    expect(dispatchAction('open-today', depsExisting)).toEqual({ ok: true })
    expect(depsExisting.onNoteCreated).not.toHaveBeenCalled()
    expect(depsExisting.sendToRenderer).toHaveBeenCalledWith({
      type: 'open-note',
      path: 'Journal/05.12.2026.md',
      hasCursor: false,
      focusTitle: false
    })
  })

  it('handles focus-mode and where-was-i', () => {
    const deps = makeDeps()
    expect(dispatchAction('focus-mode', deps)).toEqual({ ok: true })
    expect(deps.showMainWindow).toHaveBeenCalledTimes(1)
    expect(deps.sendToRenderer).toHaveBeenCalledWith({ type: 'focus-mode' })

    expect(dispatchAction('where-was-i', deps)).toEqual({ ok: true })
    expect(deps.showMainWindow).toHaveBeenCalledTimes(2)
    expect(deps.sendToRenderer).toHaveBeenLastCalledWith({ type: 'where-was-i' })
  })

  it('handles inbox-triage for created and existing global dump list', () => {
    const depsCreated = makeDeps({
      findOrCreateInbox: vi.fn(() => ({ path: 'Inbox/Allgemein.md', created: true }))
    })
    expect(dispatchAction('inbox-triage', depsCreated)).toEqual({ ok: true })
    expect(depsCreated.onNoteCreated).toHaveBeenCalledWith('Inbox/Allgemein.md')
    expect(depsCreated.showMainWindow).toHaveBeenCalledTimes(1)
    expect(depsCreated.sendToRenderer).toHaveBeenCalledWith({
      type: 'open-note',
      path: 'Inbox/Allgemein.md',
      hasCursor: false,
      focusTitle: false
    })

    const depsExisting = makeDeps({
      findOrCreateInbox: vi.fn(() => ({ path: 'Else/Global.md', created: false }))
    })
    expect(dispatchAction('inbox-triage', depsExisting)).toEqual({ ok: true })
    expect(depsExisting.onNoteCreated).not.toHaveBeenCalled()
  })

  it('returns error ack on empty, unknown, or throwing actions', () => {
    const deps = makeDeps({
      findOrCreateToday: vi.fn(() => {
        throw new Error('disk full')
      })
    })
    expect(dispatchAction('   ', deps)).toEqual({ ok: false, error: 'Empty action' })
    expect(dispatchAction('nope', deps)).toEqual({ ok: false, error: 'Unknown action: nope' })
    expect(dispatchAction('open-today', deps)).toEqual({ ok: false, error: 'disk full' })
  })
})

describe('Vault.findOrCreateToday', () => {
  const day = new Date(2026, 11, 5, 10, 30, 0)

  it('creates Inbox/05.12.2026.md from Tagesnotiz template and reuses it afterwards', () => {
    const { dir, vault } = makeVault()
    const first = vault.findOrCreateToday(day)
    expect(first).toEqual({ path: 'Inbox/05.12.2026.md', hasCursor: true, created: true })
    const content = readFileSync(join(dir, 'Inbox', '05.12.2026.md'), 'utf8')
    expect(content).toContain('title: 05.12.2026')
    expect(content).toContain('## Fokus heute')

    const second = vault.findOrCreateToday(day)
    expect(second).toEqual({ path: 'Inbox/05.12.2026.md', hasCursor: false, created: false })
  })

  it('finds an existing note matching ISO date or frontmatter title', () => {
    const { vault } = makeVault()
    vault.createFolder('', 'Journal')
    const created = vault.createNoteWithContent('Journal', '2026-12-05', 'Notes')
    expect(vault.findOrCreateToday(day)).toEqual({ path: created.path, hasCursor: false, created: false })
  })

  it('falls back cleanly when Tagesnotiz template is missing', () => {
    const { dir, vault } = makeVault()
    unlinkSync(join(dir, '.templates', 'Tagesnotiz.md'))
    const created = vault.findOrCreateToday(day)
    expect(created).toEqual({ path: 'Inbox/05.12.2026.md', hasCursor: false, created: true })
  })
})

describe('CaptureService.state with listQuery', () => {
  it('selects matching list while preserving draft text and handles unknown query', () => {
    const { vault } = makeVault()
    vault.createFolder('', 'Work')
    vault.findOrCreateDumpList('Work')
    const index = new DumpIndex(vault)
    index.rescan()
    const data = { capture: { draft: { text: 'Keep this thought', list: '' }, recent: [] } } as unknown as Config
    const service = new CaptureService({
      config: { data, save: vi.fn() },
      vault: () => vault,
      index: () => index,
      appendInOpenTab: async () => 'not-open'
    })

    const byLabel = service.state('work')
    expect(byLabel.text).toBe('Keep this thought')
    expect(byLabel.lists[byLabel.selected]).toEqual({ key: 'Work/Dump.md', label: 'Work' })
    expect(byLabel.notice).toBeUndefined()

    const byGlobal = service.state('Allgemein')
    expect(byGlobal.lists[byGlobal.selected]).toEqual({ key: '', label: 'Allgemein' })

    const unknown = service.state('UnknownList')
    expect(unknown.selected).toBe(0)
    expect(unknown.text).toBe('Keep this thought')
    expect(unknown.notice).toContain('UnknownList')
  })
})
