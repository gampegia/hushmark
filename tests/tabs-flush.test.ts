// @vitest-environment happy-dom
// Tabs: blocking save on window close keeps LaTeX typed into an open formula field, plus 3-pass flushFolder.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkUpdateResult, NoteData, SaveRequest } from '../src/shared/api'
import { createNoteIndex } from '../src/shared/links'

// KaTeX refuses quirks mode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const notes = new Map<string, NoteData>()
const savedCalls: SaveRequest[] = []
const fakeApi = {
  readNote: vi.fn(async (path: string) => ({ ...notes.get(path)! })),
  saveNote: vi.fn(async (req: SaveRequest) => {
    savedCalls.push(req)
    const existing = notes.get(req.path)
    if (existing) notes.set(req.path, { ...existing, title: req.title, body: req.body })
    return { path: req.path, id: req.id, updated: '' }
  }),
  saveNoteSync: vi.fn((req: { path: string; id: string; body?: string }) => ({ path: req.path, id: req.id, updated: '' })),
  setTitle: vi.fn(async (path: string, title: string): Promise<LinkUpdateResult> => {
    const note = notes.get(path)!
    const newPath = path.replace(/[^/]+\.md$/, `${title}.md`)
    notes.delete(path)
    notes.set(newPath, { ...note, path: newPath, title })
    const b = notes.get('Work/Sub/B.md')
    if (b) {
      notes.set('Work/Sub/B.md', { ...b, body: b.body.replace('../A.md', `../${title}.md`) })
    }
    return {
      path: newPath,
      change: { moves: [{ from: path, to: newPath }], title: { path, from: note.title, to: title } },
      rewritten: b ? ['Work/Sub/B.md'] : [],
      failed: []
    }
  }),
  findById: vi.fn(async () => null)
}
;(window as any).api = fakeApi
Element.prototype.scrollIntoView ??= () => {}
const { Tabs } = await import('../src/renderer/src/tabs')
const { MATH_FLUSH } = await import('../src/renderer/src/editor/nodes/math-view')

const div = () => document.body.appendChild(Object.assign(document.createElement('div'), { className: 'test-area' }))
let tabs: InstanceType<typeof Tabs>
beforeEach(() => {
  notes.clear()
  savedCalls.length = 0
  vi.clearAllMocks()
  document.querySelectorAll('.test-area').forEach((e) => e.remove())
  tabs = new Tabs(div(), div(), div())
  notes.set('P/F.md', { path: 'P/F.md', id: 'id-f', title: 'F', created: '', updated: '', body: 'A $x$ B' })
})
afterEach(async () => {
  for (const t of [...tabs.tabs]) {
    clearTimeout(t.timer)
    await tabs.close(t, false)
  }
})

describe('flushSync', () => {
  it('commits an open formula field before saving (window close, hide)', async () => {
    const tab = (await tabs.open('P/F.md'))!
    let pos = -1
    tab.editor.state.doc.descendants((n, p) => {
      if (pos < 0 && n.type.name === 'inlineMath') pos = p
    })
    tab.editor.commands.setNodeSelection(pos)
    const field = tab.editor.view.dom.querySelector<HTMLInputElement>('input.math-source')!
    expect(document.activeElement).toBe(field)
    field.value = 'y^2'
    field.dispatchEvent(new Event('input'))
    tabs.flushSync()
    expect(fakeApi.saveNoteSync).toHaveBeenCalledTimes(1)
    expect(fakeApi.saveNoteSync.mock.calls[0][0].body).toContain('$y^2$')
    expect(tab.dirty).toBe(false)
  })

  it('keeps an invalid typed source as text after the formula', async () => {
    const tab = (await tabs.open('P/F.md'))!
    let pos = -1
    tab.editor.state.doc.descendants((n, p) => {
      if (pos < 0 && n.type.name === 'inlineMath') pos = p
    })
    tab.editor.commands.setNodeSelection(pos)
    const field = tab.editor.view.dom.querySelector<HTMLInputElement>('input.math-source')!
    field.value = 'a$b'
    field.dispatchEvent(new Event('input'))
    tabs.flushSync()
    expect(fakeApi.saveNoteSync).toHaveBeenCalledTimes(1)
    expect(fakeApi.saveNoteSync.mock.calls[0][0].body).toMatch(/^A \$x\$ a\\?\$b B$/)
    expect(tab.editor.view.dom.querySelector('input.math-source')).toBeNull()
  })
})

describe('Leere Formel', () => {
  /**
   * Opens a note `a` and inserts an empty block formula before it, its field open. Before, not
   * after: at the end TipTap's trailing node adds an empty paragraph, which saves as `a\n\n`.
   */
  async function withEmptyFormula() {
    notes.set('P/E.md', { path: 'P/E.md', id: 'id-e', title: 'E', created: '', updated: '', body: 'a' })
    const tab = (await tabs.open('P/E.md'))!
    tab.editor.commands.insertContentAt(0, { type: 'blockMath', attrs: { latex: '' } })
    tab.editor.commands.setNodeSelection(0)
    expect(tab.editor.view.dom.querySelector('textarea.math-source')).not.toBeNull()
    expect(tab.dirty).toBe(true)
    return tab
  }

  it('autosave never writes an empty formula', async () => {
    const tab = await withEmptyFormula()
    await tabs.save(tab)
    const calls = fakeApi.saveNote.mock.calls as unknown as [{ body: string }][]
    expect(calls.length).toBeGreaterThan(0)
    const body = calls[calls.length - 1][0].body
    expect(body).toBe('a')
    expect(body).not.toContain('$$')
  })

  it('the blocking save never writes an empty formula', async () => {
    await withEmptyFormula()
    tabs.flushSync()
    const calls = fakeApi.saveNoteSync.mock.calls
    expect(calls.length).toBe(1)
    expect(calls[0][0].body).toBe('a')
    expect(calls[0][0].body).not.toContain('$$')
  })
})

describe('Tabs.flushFolder', () => {
  beforeEach(() => {
    notes.set('Work/A.md', { path: 'Work/A.md', id: 'id-a', title: 'A', created: '', updated: '', body: 'Text A' })
    notes.set('Work/Sub/B.md', { path: 'Work/Sub/B.md', id: 'id-b', title: 'B', created: '', updated: '', body: 'Link [A](../A.md)' })
    notes.set('Inbox/Out.md', { path: 'Inbox/Out.md', id: 'id-o', title: 'Out', created: '', updated: '', body: 'Outside' })
    notes.set('.templates/Meeting.md', { path: '.templates/Meeting.md', id: 'id-t', title: 'Meeting', created: '', updated: '', body: 'Tpl' })
    tabs.noteIndex = () => createNoteIndex([...notes.keys()])
  })

  it('flushes dirty tabs inside the folder while skipping outside and template tabs', async () => {
    const tabA = (await tabs.open('Work/A.md'))!
    const tabB = (await tabs.open('Work/Sub/B.md'))!
    const tabOut = (await tabs.open('Inbox/Out.md'))!
    const tabTpl = (await tabs.open('.templates/Meeting.md'))!

    const mathInput = document.createElement('input')
    mathInput.className = 'math-source'
    let mathFlushed = false
    mathInput.addEventListener(MATH_FLUSH, () => {
      mathFlushed = true
    })
    tabA.view.append(mathInput)

    tabA.editor.commands.insertContent(' A-DIRTY')
    tabB.editor.commands.insertContent(' B-DIRTY')
    tabOut.editor.commands.insertContent(' OUT-DIRTY')
    tabTpl.editor.commands.insertContent(' TPL-DIRTY')

    await tabs.flushFolder('Work')

    expect(mathFlushed).toBe(true)
    expect(tabA.dirty).toBe(false)
    expect(tabB.dirty).toBe(false)
    expect(savedCalls.some((c) => c.path === 'Work/A.md' && c.body.includes('A-DIRTY'))).toBe(true)
    expect(savedCalls.some((c) => c.path === 'Work/Sub/B.md' && c.body.includes('B-DIRTY'))).toBe(true)

    expect(tabOut.dirty).toBe(true)
    expect(tabTpl.dirty).toBe(true)
    expect(savedCalls.some((c) => c.path === 'Inbox/Out.md')).toBe(false)
    expect(savedCalls.some((c) => c.path === '.templates/Meeting.md')).toBe(false)
  })

  it('commits unblurred title renames in Pass 2 and settles queued link reloads in Pass 3', async () => {
    const tabA = (await tabs.open('Work/A.md'))!
    const tabB = (await tabs.open('Work/Sub/B.md'))!

    tabA.titleInput.value = 'Alpha'
    tabA.titleInput.dispatchEvent(new Event('input'))
    tabB.editor.commands.insertContent(' NEU')

    await tabs.flushFolder('Work')

    expect(fakeApi.setTitle).toHaveBeenCalledWith('Work/A.md', 'Alpha', 'A')
    expect(tabA.path).toBe('Work/Alpha.md')
    expect(tabA.dirty).toBe(false)
    expect(tabB.dirty).toBe(false)
    expect(tabB.editor.getMarkdown()).toContain('../Alpha.md')
    expect(tabB.editor.getMarkdown()).toContain('NEU')
  })

  it('flushes all non-template tabs when folderPath is empty string (vault root)', async () => {
    const tabA = (await tabs.open('Work/A.md'))!
    const tabOut = (await tabs.open('Inbox/Out.md'))!
    const tabTpl = (await tabs.open('.templates/Meeting.md'))!

    tabA.editor.commands.insertContent(' A1')
    tabOut.editor.commands.insertContent(' O1')
    tabTpl.editor.commands.insertContent(' T1')

    await tabs.flushFolder('')

    expect(tabA.dirty).toBe(false)
    expect(tabOut.dirty).toBe(false)
    expect(tabTpl.dirty).toBe(true)
    expect(savedCalls.some((c) => c.path === 'Work/A.md')).toBe(true)
    expect(savedCalls.some((c) => c.path === 'Inbox/Out.md')).toBe(true)
    expect(savedCalls.some((c) => c.path === '.templates/Meeting.md')).toBe(false)
  })
})
