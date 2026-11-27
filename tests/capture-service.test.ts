import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CaptureService, LIST_GONE_NOTICE, MISSING_LIST, RECENT_MAX } from '../src/main/capture-service'
import type { Config } from '../src/main/config'
import { DumpIndex } from '../src/main/dump-lists'
import { TabAppendBridge } from '../src/main/tab-append'
import { Vault } from '../src/main/vault'
import type { TabAppendResult } from '../src/shared/api'

let dir: string
let vault: Vault
let index: DumpIndex
let config: { data: Config; save: ReturnType<typeof vi.fn<() => void>> }
let appendInOpenTab: ReturnType<typeof vi.fn<(path: string, text: string) => Promise<TabAppendResult>>>
let svc: CaptureService
let before: string

const read = (rel: string) => readFileSync(join(dir, ...rel.split('/')), 'utf8')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-capture-'))
  vault = new Vault(dir, async (p) => rmSync(p, { recursive: true, force: true }))
  mkdirSync(join(dir, 'P'))
  vault.findOrCreateDumpList('P')
  before = read('P/Dump.md')
  index = new DumpIndex(vault)
  index.rescan()
  config = { data: { capture: { draft: null, recent: [] } } as unknown as Config, save: vi.fn() }
  appendInOpenTab = vi.fn(async () => 'not-open' as TabAppendResult)
  svc = new CaptureService({ config, vault: () => vault, index: () => index, appendInOpenTab })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('CaptureService', () => {
  it('first capture creates Inbox/Allgemein.md with the entry', async () => {
    expect(await svc.submit('Erste Idee', '')).toEqual({ ok: true })
    const t = read('Inbox/Allgemein.md')
    expect(t).toContain('dump: global')
    expect(t.trimEnd().endsWith('- [ ] Erste Idee')).toBe(true)
    expect(svc.state().lists[0]).toEqual({ key: '', label: 'Allgemein' })
    expect(index.global()?.path).toBe('Inbox/Allgemein.md')
  })

  it('second capture to Allgemein reuses the existing global list', async () => {
    await svc.submit('Eins', '')
    await svc.submit('Zwei', '')
    expect(existsSync(join(dir, 'Inbox', 'Allgemein (2).md'))).toBe(false)
    expect(read('Inbox/Allgemein.md')).toMatch(/- \[ \] Eins\n- \[ \] Zwei\n?$/)
  })

  it('persists the draft before writing (crash right after Enter)', async () => {
    appendInOpenTab.mockImplementation(async () => {
      expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' })
      expect(config.save).toHaveBeenCalled()
      return 'not-open'
    })
    await svc.submit('Idee', 'P/Dump.md')
    expect(appendInOpenTab).toHaveBeenCalled()
    expect(read('P/Dump.md').trimEnd().endsWith('- [ ] Idee')).toBe(true)
    expect(config.data.capture.draft).toBeNull()
  })

  it('routes to an open tab and leaves the file alone', async () => {
    appendInOpenTab.mockResolvedValue('saved')
    expect(await svc.submit(' Idee ', 'P/Dump.md')).toEqual({ ok: true })
    expect(appendInOpenTab).toHaveBeenCalledWith('P/Dump.md', 'Idee')
    expect(read('P/Dump.md')).toBe(before)
    expect(config.data.capture.draft).toBeNull()
  })

  it('open tab took the entry but its save failed: draft stays, file untouched', async () => {
    appendInOpenTab.mockResolvedValue('save-failed')
    const r = await svc.submit('Idee', 'P/Dump.md')
    expect(r).toEqual({
      ok: false,
      error: 'Steht in der offenen Liste, Speichern wird wiederholt. Nicht nochmals senden.'
    })
    expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' })
    expect(read('P/Dump.md')).toBe(before)
    expect(config.data.capture.recent).toEqual([])
  })

  it('open-tab route throwing keeps the draft and does not write the file', async () => {
    appendInOpenTab.mockRejectedValue(new Error('IPC weg'))
    const r = await svc.submit('Idee', 'P/Dump.md')
    expect(r).toEqual({ ok: false, error: 'Nicht gespeichert: IPC weg' })
    expect(config.data.capture.draft?.text).toBe('Idee')
    expect(read('P/Dump.md')).toBe(before)
  })

  it('matches the list key case-insensitively and routes with the real path', async () => {
    appendInOpenTab.mockResolvedValue('saved')
    expect(await svc.submit('Idee', 'p/dump.md')).toEqual({ ok: true })
    expect(appendInOpenTab).toHaveBeenCalledWith('P/Dump.md', 'Idee')
    expect(config.data.capture.recent).toEqual(['P/Dump.md'])
  })

  it('list renamed/moved before the watcher noticed (ENOENT): German message, index refreshed, draft kept (M4)', async () => {
    rmSync(join(dir, 'P', 'Dump.md')) // still in the index
    const r = await svc.submit('Idee', 'P/Dump.md')
    expect(r).toEqual({ ok: false, error: MISSING_LIST })
    expect(index.lists().map((l) => l.path)).not.toContain('P/Dump.md')
    expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' })
  })

  it('other write errors keep the draft and say what failed', async () => {
    vi.spyOn(vault, 'appendDumpEntry').mockImplementationOnce(() => {
      throw new Error('Zugriff verweigert')
    })
    const r = await svc.submit('Idee', 'P/Dump.md')
    expect(r).toEqual({ ok: false, error: 'Nicht gespeichert: Zugriff verweigert' })
    expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' })
  })

  it('missing list keeps draft', async () => {
    const r = await svc.submit('Idee', 'Weg/Dump.md')
    expect(r).toEqual({ ok: false, error: 'Diese Liste gibt es nicht mehr. Wähle eine andere.' })
    expect(config.data.capture.draft?.text).toBe('Idee')
    expect(appendInOpenTab).not.toHaveBeenCalled()
  })

  it('blank submit writes nothing', async () => {
    svc.saveDraft('Alt', '')
    expect(await svc.submit('  \n', '')).toEqual({ ok: true })
    expect(existsSync(join(dir, 'Inbox', 'Allgemein.md'))).toBe(false)
    expect(appendInOpenTab).not.toHaveBeenCalled()
    expect(config.data.capture.draft).toBeNull()
  })

  it('state restores draft text and list', () => {
    svc.saveDraft('Halb', 'P/Dump.md')
    expect(svc.state()).toMatchObject({ text: 'Halb', selected: 1 })
    expect(config.save).toHaveBeenCalled()
  })

  it('state without a draft is empty with Allgemein selected', () => {
    expect(svc.state()).toEqual({
      lists: [
        { key: '', label: 'Allgemein' },
        { key: 'P/Dump.md', label: 'P' }
      ],
      selected: 0,
      text: ''
    })
  })

  it('draft falls back to Allgemein', () => {
    svc.saveDraft('Halb', 'Weg/Dump.md')
    expect(svc.state()).toMatchObject({ text: 'Halb', selected: 0 })
  })

  it('draft whose list is gone: Allgemein plus a German notice', () => {
    svc.saveDraft('Halb', 'Weg/Dump.md')
    expect(svc.state().notice).toBe(LIST_GONE_NOTICE)
    expect(LIST_GONE_NOTICE).toBe('Liste nicht mehr vorhanden, Allgemein gewählt.')
  })

  it('no notice for a draft of the global list, an existing list or no draft', () => {
    expect(svc.state()).not.toHaveProperty('notice')
    svc.saveDraft('Halb', '')
    expect(svc.state()).not.toHaveProperty('notice')
    svc.saveDraft('Halb', 'p/dump.md')
    expect(svc.state()).not.toHaveProperty('notice')
  })

  it('last used project list comes right after Allgemein', async () => {
    for (const f of ['A', 'B']) {
      mkdirSync(join(dir, f))
      vault.findOrCreateDumpList(f)
    }
    index.rescan()
    expect(svc.state().lists.map((l) => l.key)).toEqual(['', 'A/Dump.md', 'B/Dump.md', 'P/Dump.md'])
    await svc.submit('x', 'B/Dump.md')
    expect(svc.state().lists[1].key).toBe('B/Dump.md')
    await svc.submit('y', 'P/Dump.md')
    await svc.submit('z', 'b/dump.md')
    expect(config.data.capture.recent).toEqual(['B/Dump.md', 'P/Dump.md'])
    expect(svc.state().lists.map((l) => l.key)).toEqual(['', 'B/Dump.md', 'P/Dump.md', 'A/Dump.md'])
    await svc.submit('g', '') // the global list is not tracked in recent
    expect(config.data.capture.recent).toEqual(['B/Dump.md', 'P/Dump.md'])
  })

  it('recent is capped at RECENT_MAX', async () => {
    config.data.capture.recent = Array.from({ length: RECENT_MAX }, (_, i) => `X${i}/Dump.md`)
    await svc.submit('x', 'P/Dump.md')
    expect(config.data.capture.recent).toHaveLength(RECENT_MAX)
    expect(config.data.capture.recent[0]).toBe('P/Dump.md')
    expect(config.data.capture.recent).not.toContain(`X${RECENT_MAX - 1}/Dump.md`)
  })

  it('a draft saved while the tab route is pending survives the success', async () => {
    appendInOpenTab.mockImplementation(async () => {
      svc.saveDraft('Neu', '')
      return 'saved'
    })
    expect(await svc.submit('Idee', 'P/Dump.md')).toEqual({ ok: true })
    expect(config.data.capture.draft).toEqual({ text: 'Neu', list: '' })
  })

  it('overlapping submits: the first success does not clear the second draft', async () => {
    let releaseFirst!: (r: TabAppendResult) => void
    appendInOpenTab.mockImplementationOnce(() => new Promise((r) => (releaseFirst = r)))
    appendInOpenTab.mockImplementationOnce(async () => 'save-failed')
    const first = svc.submit('Eins', 'P/Dump.md')
    expect(await svc.submit('Zwei', 'P/Dump.md')).toMatchObject({ ok: false })
    releaseFirst('saved')
    expect(await first).toEqual({ ok: true })
    expect(config.data.capture.draft).toEqual({ text: 'Zwei', list: 'P/Dump.md' })
  })

  it('malformed recent in memory cannot turn a written entry into a failure', async () => {
    ;(config.data.capture as unknown as { recent: unknown }).recent = 'kaputt'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await svc.submit('Idee', 'P/Dump.md')).toEqual({ ok: true })
    warn.mockRestore()
    expect(config.data.capture.recent).toEqual(['P/Dump.md'])
    expect(read('P/Dump.md').trimEnd().endsWith('- [ ] Idee')).toBe(true)
    expect(config.data.capture.draft).toBeNull()
  })

  it('discard and blank saveDraft clear the draft', () => {
    svc.saveDraft('Halb', '')
    svc.discard()
    expect(config.data.capture.draft).toBeNull()
    svc.saveDraft('Halb', '')
    svc.saveDraft(' \n ', 'P/Dump.md')
    expect(config.data.capture.draft).toBeNull()
    expect(config.save).toHaveBeenCalledTimes(4)
  })
})

describe('CaptureService with the tab bridge and a fake renderer', () => {
  const withRenderer = (reply: (id: number) => TabAppendResult | null) => {
    const sent: { id: number; path: string; text: string }[] = []
    const bridge: TabAppendBridge = new TabAppendBridge(
      (id, path, text) => {
        sent.push({ id, path, text })
        const r = reply(id)
        if (r) setTimeout(() => bridge.reply(id, r), 5)
        return true
      },
      { timeoutMs: 50, log: () => {} }
    )
    svc = new CaptureService({
      config,
      vault: () => vault,
      index: () => index,
      appendInOpenTab: (p, t) => bridge.request(p, t)
    })
    return sent
  }

  it('renderer reports a successful tab save: draft cleared, file untouched', async () => {
    const sent = withRenderer(() => 'saved')
    expect(await svc.submit('Idee', 'P/Dump.md')).toEqual({ ok: true })
    expect(sent).toEqual([{ id: expect.any(Number), path: 'P/Dump.md', text: 'Idee' }])
    expect(config.data.capture.draft).toBeNull()
    expect(read('P/Dump.md')).toBe(before)
  })

  it('renderer reports a failed tab save: draft stays, file untouched', async () => {
    withRenderer(() => 'save-failed')
    const r = await svc.submit('Idee', 'P/Dump.md')
    expect(r.ok).toBe(false)
    expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' })
    expect(read('P/Dump.md')).toBe(before)
  })

  it('renderer does not answer: timeout writes the file directly and clears the draft', async () => {
    withRenderer(() => null)
    expect(await svc.submit('Idee', 'P/Dump.md')).toEqual({ ok: true })
    expect(read('P/Dump.md').trimEnd().endsWith('- [ ] Idee')).toBe(true)
    expect(config.data.capture.draft).toBeNull()
  })
})
