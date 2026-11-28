// @vitest-environment happy-dom
// Tabs: captured entry into an open dump list (clean or dirty), saved through the tab's queue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteData } from '../src/shared/api'
import type { DumpKind } from '../src/shared/dump'

const notes = new Map<string, NoteData>()
const note = (path: string, body: string, extra: { dump?: DumpKind } = {}): void => {
  const title = path.replace(/^.*\//, '').replace(/\.md$/, '')
  notes.set(path, { path, id: 'id-' + path, title, created: '', updated: '', body, ...extra })
}
const fakeApi = {
  readNote: vi.fn(async (path: string) => {
    const n = notes.get(path)
    if (!n) throw new Error('nicht gefunden')
    return { ...n }
  }),
  saveNote: vi.fn(async (req: { path: string; id: string; body?: string }) => ({ path: req.path, id: req.id, updated: '' })),
  setTitle: vi.fn(),
  findById: vi.fn(async () => null)
}
;(window as any).api = fakeApi
const { Tabs } = await import('../src/renderer/src/tabs')

const div = () => document.body.appendChild(Object.assign(document.createElement('div'), { className: 'test-area' }))
let tabs: InstanceType<typeof Tabs>
beforeEach(() => {
  notes.clear()
  vi.clearAllMocks()
  document.querySelectorAll('.test-area').forEach((e) => e.remove())
  tabs = new Tabs(div(), div(), div())
  note('P/Dump.md', '- [ ] a\n\n## Erledigt\n\n- [x] c', { dump: 'project' })
})
// Close every tab without saving. A tab left dirty (e.g. the undo-history test) would otherwise keep
// its 500 ms autosave timer, which fires during a later test and lands in the shared saveNote mock.
afterEach(async () => {
  for (const t of [...tabs.tabs]) {
    clearTimeout(t.timer)
    await tabs.close(t, false)
  }
})

/** Cursor right after the text "a" of the first entry (F-M2: focus('end') would land in a trailing paragraph). */
function cursorAfterA(tab: { editor: import('@tiptap/core').Editor }): void {
  let pos = -1
  tab.editor.state.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === 'a') pos = p + 1
  })
  expect(pos).toBeGreaterThan(0)
  tab.editor.chain().focus().setTextSelection(pos).run()
}

describe('appendToOpen', () => {
  it('clean tab: shows the entry and saves it once', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    expect(tab.dump).toBe('project')
    expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe('saved')
    expect(tab.editor.getMarkdown().trim()).toBe('- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c')
    expect(fakeApi.saveNote).toHaveBeenCalledTimes(1)
    expect(fakeApi.saveNote.mock.calls[0][0].body).toContain('- [ ] Neu')
    expect(tab.dirty).toBe(false)
  })

  it('dirty tab keeps unsaved edits and gets the entry', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    cursorAfterA(tab)
    tab.editor.chain().insertContent('x').run() // unsaved edit in "a"
    expect(tab.dirty).toBe(true)
    expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe('saved')
    const body = fakeApi.saveNote.mock.calls.at(-1)![0].body
    expect(body).toContain('- [ ] ax')
    expect(body).toContain('- [ ] Neu')
    expect(tab.dirty).toBe(false)
  })

  it('not open → not-open, nothing saved', async () => {
    expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe('not-open')
    expect(fakeApi.saveNote).not.toHaveBeenCalled()
  })

  it('finds the tab with a differently cased path (F-M3)', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    expect(await tabs.appendToOpen('p/dump.MD', 'Neu')).toBe('saved')
    expect(tab.editor.getMarkdown()).toContain('- [ ] Neu')
    expect(fakeApi.saveNote).toHaveBeenCalledTimes(1)
  })

  it('missing tab → not-open', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    await tabs.reconcile({ type: 'folder', name: '', path: '', children: [] } as any)
    expect(tab.missing).toBe(true)
    expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe('not-open')
    expect(fakeApi.saveNote).not.toHaveBeenCalled()
  })

  it('entry is not undoable (Ctrl+Z does not drop a captured thought)', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    cursorAfterA(tab)
    tab.editor.chain().insertContent('x').run() // non-empty undo history (F-L6)
    await tabs.appendToOpen('P/Dump.md', 'Neu')
    tab.editor.commands.undo()
    expect(tab.editor.getMarkdown()).toContain('- [ ] Neu')
  })

  it('save failure keeps the entry dirty in the tab and reports save-failed', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    fakeApi.saveNote.mockRejectedValueOnce(new Error('Datenträger voll'))
    expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe('save-failed')
    expect(tab.dirty).toBe(true)
    expect(tab.editor.getMarkdown()).toContain('- [ ] Neu')
    // normal retry: the next save writes the entry
    await tabs.save(tab)
    expect(fakeApi.saveNote.mock.calls.at(-1)![0].body).toContain('- [ ] Neu')
    expect(tab.dirty).toBe(false)
  })

  it('keeps the cursor where it was (cursor at the end of the last open entry)', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    cursorAfterA(tab)
    tab.editor.chain().insertContent('x').run()
    const before = tab.editor.state.selection.from
    await tabs.appendToOpen('P/Dump.md', 'Neu')
    expect(tab.editor.state.selection.from).toBe(before)
    tab.editor.chain().insertContent('Y').run()
    const md = tab.editor.getMarkdown()
    expect(md).toContain('- [ ] axY')
    expect(md).toContain('- [ ] Neu\n')
  })

  it("keeps the user's earlier undo history", async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    cursorAfterA(tab)
    tab.editor.chain().insertContent('x').run()
    await tabs.appendToOpen('P/Dump.md', 'Neu')
    tab.editor.commands.undo()
    const md = tab.editor.getMarkdown()
    expect(md).not.toContain('ax')
    expect(md).toContain('- [ ] a\n- [ ] Neu')
  })

  it('save failure: status error and the 3 s retry like save()', async () => {
    vi.useFakeTimers()
    try {
      const tab = (await tabs.open('P/Dump.md'))!
      const status: string[] = []
      tabs.onStatus = (s) => status.push(s)
      fakeApi.saveNote.mockRejectedValueOnce(new Error('Datenträger voll'))
      expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe('save-failed')
      expect(status.at(-1)).toBe('error')
      expect(document.body.textContent).toContain('Speichern fehlgeschlagen')
      await vi.advanceTimersByTimeAsync(1000)
      expect(fakeApi.saveNote).toHaveBeenCalledTimes(1) // no 500 ms retry
      await vi.advanceTimersByTimeAsync(2500)
      expect(fakeApi.saveNote).toHaveBeenCalledTimes(2)
      expect(fakeApi.saveNote.mock.calls[1][0].body).toContain('- [ ] Neu')
      expect(tab.dirty).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a navigate queued before the entry: the entry never lands in the other note (I1)', async () => {
    note('P/Andere.md', 'Text von B')
    const tab = (await tabs.open('P/Dump.md'))!
    const navigating = tabs.navigate(tab, 'P/Andere.md')
    const appending = tabs.appendToOpen('P/Dump.md', 'Neu')
    await navigating
    expect(await appending).toBe('not-open')
    expect(tab.path).toBe('P/Andere.md')
    expect(tab.editor.getMarkdown()).not.toContain('Neu')
    expect(fakeApi.saveNote).not.toHaveBeenCalled()
  })

  it('a save held by a relink waits; the entry lands after it', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    let finish!: () => void
    const running = tabs.runExclusive(() => new Promise<void>((res) => (finish = res)))
    await vi.waitFor(() => expect(finish).toBeDefined())
    let settled = false
    const appending = tabs.appendToOpen('P/Dump.md', 'Neu').finally(() => (settled = true))
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
    expect(settled).toBe(false)
    expect(fakeApi.saveNote).not.toHaveBeenCalled()
    finish()
    await running
    expect(await appending).toBe('saved')
    expect(tab.editor.getMarkdown()).toContain('- [ ] Neu')
  })
})

describe('reloadIfOpen', () => {
  it('updates tab.dump even when the tab turned dirty while the file was read', async () => {
    const tab = (await tabs.open('P/Dump.md'))!
    expect(tab.dump).toBe('project')
    fakeApi.readNote.mockImplementationOnce(async (path: string) => {
      tab.editor.chain().insertContent('x').run() // typed while the read is in flight
      return { ...notes.get(path)!, dump: undefined }
    })
    await tabs.reloadIfOpen('P/Dump.md')
    expect(tab.dirty).toBe(true)
    expect(tab.dump).toBeNull()
  })
})
