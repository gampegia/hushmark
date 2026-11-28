// @vitest-environment happy-dom
// Tabs: blocking save on window close keeps LaTeX typed into an open formula field.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteData } from '../src/shared/api'

// KaTeX refuses quirks mode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const notes = new Map<string, NoteData>()
const fakeApi = {
  readNote: vi.fn(async (path: string) => ({ ...notes.get(path)! })),
  saveNote: vi.fn(async (req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  saveNoteSync: vi.fn((req: { path: string; id: string; body?: string }) => ({ path: req.path, id: req.id, updated: '' })),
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
