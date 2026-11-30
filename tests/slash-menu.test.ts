// @vitest-environment happy-dom
// Slash menu popup: rows, mouse, position, tab lifecycle, no capture listener, query decoration.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteData } from '../src/shared/api'

// KaTeX refuses quirks mode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const notes = new Map<string, NoteData>()
;(window as any).api = {
  readNote: vi.fn(async (path: string) => ({ ...notes.get(path)! })),
  saveNote: vi.fn(async (req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  saveNoteSync: vi.fn((req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  setTitle: vi.fn(),
  findById: vi.fn(async () => null)
}
const { Tabs } = await import('../src/renderer/src/tabs')
const { SlashMenu } = await import('../src/renderer/src/slash-menu')
const { slashSession } = await import('../src/renderer/src/editor/slash')
type Tab = import('../src/renderer/src/tabs').Tab

const div = () => document.body.appendChild(Object.assign(document.createElement('div'), { className: 'test-area' }))
let tabs: InstanceType<typeof Tabs>
let menu: InstanceType<typeof SlashMenu>
const editLink = vi.fn()
let rect = { left: 100, right: 101, top: 50, bottom: 70 }

beforeEach(() => {
  notes.clear()
  vi.clearAllMocks()
  document.querySelectorAll('.test-area, .slash-menu').forEach((e) => e.remove())
  rect = { left: 100, right: 101, top: 50, bottom: 70 }
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
  Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true })
  tabs = new Tabs(div(), div(), div())
  menu = new SlashMenu(() => ({ editLink }))
  tabs.slashHooks = menu.hooks
  tabs.onActiveChange = () => menu.close() // set explicitly, main.ts is not loaded here
  notes.set('P/A.md', { path: 'P/A.md', id: 'id-a', title: 'A', created: '', updated: '', body: 'foo' })
  notes.set('P/B.md', { path: 'P/B.md', id: 'id-b', title: 'B', created: '', updated: '', body: 'bar' })
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const t of [...tabs.tabs]) {
    clearTimeout(t.timer)
    await tabs.close(t, false)
  }
})

const open = async (path = 'P/A.md') => {
  const tab = (await tabs.open(path))!
  tab.editor.view.coordsAtPos = () => rect
  return tab
}
const type = (tab: Tab, s: string) => {
  const e = tab.editor
  for (const ch of s) {
    const { from, to } = e.state.selection
    const v = e.view
    if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to))))
      v.dispatch(v.state.tr.insertText(ch, from, to))
  }
}
const atEnd = (tab: Tab) => tab.editor.commands.setTextSelection(1 + 'foo'.length)
const popup = () => document.querySelector<HTMLElement>('.slash-menu')
const rows = () => [...document.querySelectorAll<HTMLElement>('.slash-menu .palette-row')]

describe('SlashMenu', () => {
  it('typing " /ta" shows rows with Tabelle focused, icon and title', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /ta')
    expect(menu.isOpen()).toBe(true)
    expect(popup()!.getAttribute('role')).toBe('listbox')
    const first = rows()[0]
    expect(first.getAttribute('role')).toBe('option')
    expect(first.classList.contains('focus')).toBe(true)
    expect(first.getAttribute('aria-selected')).toBe('true')
    expect(first.querySelector('.palette-title')!.textContent).toBe('Tabelle')
    expect(first.querySelector('.palette-ico svg')).not.toBeNull()
  })

  it('rows show the shortcut as kbd', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /check')
    const row = rows().find((r) => r.querySelector('.palette-title')!.textContent === 'Checkliste')!
    expect([...row.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'Shift', '9'])
  })

  it('mousedown on the popup is prevented, the editor keeps focus', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /ta')
    const onRow = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    rows()[0].dispatchEvent(onRow)
    expect(onRow.defaultPrevented).toBe(true)
    const onRoot = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    popup()!.dispatchEvent(onRoot)
    expect(onRoot.defaultPrevented).toBe(true)
    expect(popup()!.contains(document.activeElement)).toBe(false)
  })

  it('a click on a row runs it', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /')
    const second = rows()[1]
    expect(second.querySelector('.palette-title')!.textContent).toBe('Überschrift 2')
    second.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(menu.isOpen()).toBe(false)
    const parent = tab.editor.state.selection.$from.parent
    expect(parent.type.name).toBe('heading')
    expect(parent.attrs.level).toBe(2)
    expect(tab.editor.getText()).not.toContain('/')
  })

  it('hover does not move the focus', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /')
    const second = rows()[1]
    second.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    second.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(rows()[0].classList.contains('focus')).toBe(true)
    expect(rows()[1].classList.contains('focus')).toBe(false)
  })

  it('opens below the line, above it when there is no room', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /')
    expect(popup()!.style.left).toBe('100px')
    expect(popup()!.style.top).toBe('74px')
    const s = slashSession(tab.editor.state)!
    tab.editor.view.dispatch(tab.editor.state.tr.delete(s.from, s.to))
    expect(menu.isOpen()).toBe(false)
    Object.defineProperty(window, 'innerHeight', { value: 100, configurable: true })
    rect = { left: 100, right: 101, top: 60, bottom: 80 }
    type(tab, '/')
    expect(menu.isOpen()).toBe(true)
    // bottom edge 4 px over the line top: viewport bottom offset = innerHeight - (top - 4)
    expect(popup()!.style.top).toBe('')
    expect(popup()!.style.bottom).toBe('44px')
  })

  it('popup follows the slash on scroll and resize', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /')
    expect(popup()!.style.top).toBe('74px')
    rect = { left: 100, right: 101, top: 10, bottom: 30 }
    tab.view.dispatchEvent(new Event('scroll'))
    expect(popup()!.style.top).toBe('34px')
    rect = { left: 140, right: 141, top: 10, bottom: 30 }
    window.dispatchEvent(new Event('resize'))
    expect(popup()!.style.left).toBe('140px')
  })

  it('switching tabs closes the popup', async () => {
    const a = await open('P/A.md')
    atEnd(a)
    type(a, ' /ta')
    expect(menu.isOpen()).toBe(true)
    const b = (await tabs.open('P/B.md'))!
    expect(b).not.toBe(a)
    expect(menu.isOpen()).toBe(false)
    expect(slashSession(a.editor.state)).toBeNull()
  })

  it('closing the tab closes the popup', async () => {
    const a = await open('P/A.md')
    atEnd(a)
    type(a, ' /ta')
    expect(menu.isOpen()).toBe(true)
    await expect(tabs.close(a, false)).resolves.toBeUndefined()
    expect(menu.isOpen()).toBe(false)
  })

  it('removes its listeners when closed', async () => {
    const tab = await open()
    atEnd(tab)
    const add = vi.spyOn(window, 'addEventListener')
    const rem = vi.spyOn(window, 'removeEventListener')
    type(tab, ' /')
    expect(add.mock.calls.filter((c) => c[0] === 'resize')).toHaveLength(1)
    menu.close()
    expect(rem.mock.calls.filter((c) => c[0] === 'resize')).toHaveLength(1)
    expect(popup()).toBeNull()
  })

  it('no capture-phase document listener', async () => {
    const spy = vi.spyOn(document, 'addEventListener')
    const tab = await open()
    atEnd(tab)
    type(tab, ' /ta')
    expect(menu.isOpen()).toBe(true)
    const capture = spy.mock.calls.filter((c) => c[2] === true || (typeof c[2] === 'object' && !!(c[2] as AddEventListenerOptions).capture))
    expect(capture).toEqual([])
  })

  it('the query is decorated while open', async () => {
    const tab = await open()
    atEnd(tab)
    type(tab, ' /ta')
    expect(tab.editor.view.dom.querySelector('.slash-query')!.textContent).toBe('/ta')
  })
})
