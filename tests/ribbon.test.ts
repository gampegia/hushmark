// @vitest-environment happy-dom
// Formatierungsleiste: Zurück/Vor-Pfeile, Link-Button und Ctrl+K rufen den Link-Picker.
import { beforeEach, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
;(window as any).api = {}
const { Ribbon } = await import('../src/renderer/src/ribbon')

let root: HTMLElement
let ribbon: InstanceType<typeof Ribbon>
const editor = { isActive: () => false } as unknown as Editor
beforeEach(() => {
  document.body.innerHTML = ''
  root = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'ribbon' }))
  ribbon = new Ribbon(root)
  ribbon.setEditor(editor)
})

it('Pfeile stehen vorne, rufen zurück/vor und lassen sich sperren', () => {
  const back = root.querySelector<HTMLButtonElement>('button.rb.nav-back')!
  const fwd = root.querySelector<HTMLButtonElement>('button.rb.nav-forward')!
  expect(root.firstElementChild).toBe(back)
  expect(back.title).toBe('Zurück (Alt+←)')
  expect(fwd.title).toBe('Vorwärts (Alt+→)')
  ribbon.onBack = vi.fn()
  ribbon.onForward = vi.fn()
  expect(back.disabled).toBe(true) // ohne Verlauf gesperrt
  ribbon.setNav(true, true)
  back.click()
  fwd.click()
  expect(ribbon.onBack).toHaveBeenCalledOnce()
  expect(ribbon.onForward).toHaveBeenCalledOnce()
  ribbon.setNav(false, true)
  expect(back.disabled).toBe(true)
  expect(fwd.disabled).toBe(false)
})

it('Link-Button und Ctrl+K öffnen den Link-Picker', () => {
  ribbon.onLink = vi.fn()
  const btn = root.querySelector<HTMLButtonElement>('button.rb[title="Link (Ctrl+K)"]')!
  btn.click()
  expect(ribbon.onLink).toHaveBeenLastCalledWith(editor)
  expect(ribbon.handleKey(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))).toBe(true)
  expect(ribbon.onLink).toHaveBeenCalledTimes(2)
})
