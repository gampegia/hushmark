// @vitest-environment happy-dom
// Editor ↔ Link-Host: Klick, Ctrl+Klick, Mittelklick, Rechtsklick und "[[" landen beim Host.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
;(window as any).api = { saveImage: vi.fn() }
const { createNoteEditor } = await import('../src/renderer/src/editor/note-editor')

const host = {
  kind: vi.fn((href: string) => (href === 'gone.md' ? ('broken' as const) : ('note' as const))),
  open: vi.fn(),
  menu: vi.fn(),
  trigger: vi.fn()
}
let editor: Editor
let el: HTMLElement
beforeEach(() => {
  vi.clearAllMocks()
  el = document.body.appendChild(document.createElement('div'))
  editor = createNoteEditor(el, '[Todo](Work/Todo.md) und [weg](gone.md)', { getPath: () => 'a.md', onChange: () => {}, links: host })
})
afterEach(() => {
  editor.destroy()
  document.body.innerHTML = ''
})

// Ob der Editor den Standard verhindert hat; danach immer verhindern, damit happy-dom nicht navigiert.
let prevented = false
window.addEventListener('click', (e) => {
  prevented = e.defaultPrevented
  e.preventDefault()
})
const link = () => el.querySelector('a')!
const fire = (type: string, init: MouseEventInit, target: Element = link()) => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(ev)
  return { defaultPrevented: type === 'click' ? prevented : ev.defaultPrevented }
}

it('Klick öffnet im selben Tab, Ctrl+Klick in neuem Tab', () => {
  expect(fire('click', { button: 0 }).defaultPrevented).toBe(true)
  expect(host.open).toHaveBeenLastCalledWith('Work/Todo.md', false)
  fire('click', { button: 0, ctrlKey: true })
  expect(host.open).toHaveBeenLastCalledWith('Work/Todo.md', true)
})

it('Klick bei markiertem Text öffnet nichts', () => {
  editor.commands.setTextSelection({ from: 1, to: 4 })
  expect(fire('click', { button: 0 }).defaultPrevented).toBe(false)
  expect(host.open).not.toHaveBeenCalled()
})

it('Mittelklick: kein Autoscroll, kein zweites Öffnen durch den Browser, neuer Tab', () => {
  expect(fire('mousedown', { button: 1 }).defaultPrevented).toBe(true)
  expect(fire('auxclick', { button: 1 }).defaultPrevented).toBe(true)
  expect(host.open).toHaveBeenCalledExactlyOnceWith('Work/Todo.md', true)
})

it('Rechtsklick öffnet das Link-Menü statt des Browser-Menüs', () => {
  const ev = fire('contextmenu', { button: 2, clientX: 30, clientY: 40 })
  expect(ev.defaultPrevented).toBe(true)
  expect(host.menu).toHaveBeenCalledWith(editor, 'Work/Todo.md', 30, 40)
})

it('Klick neben einem Link bleibt normal', () => {
  expect(fire('click', { button: 0 }, el.querySelector('p')!).defaultPrevented).toBe(false)
  expect(host.open).not.toHaveBeenCalled()
})

it('Linkart kommt vom Host, "[[" ruft den Host', () => {
  expect(el.querySelector('a:has(.link-broken)')?.textContent).toBe('weg')
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  const v = editor.view
  for (const ch of ['[', '[']) {
    const { from, to } = v.state.selection
    if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to))))
      v.dispatch(v.state.tr.insertText(ch, from, to))
  }
  expect(host.trigger).toHaveBeenCalledOnce()
  expect(host.trigger.mock.calls[0][0]).toBe(editor)
})
