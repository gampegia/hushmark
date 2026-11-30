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

it('Tooltips kommen aus der Befehlsliste', () => {
  const titles = [...root.querySelectorAll<HTMLButtonElement>('button.rb')].map((b) => b.title)
  expect(titles).toEqual(['Zurück (Alt+←)', 'Vorwärts (Alt+→)', 'Fett (Ctrl+B)', 'Kursiv (Ctrl+I)', 'Durchgestrichen (Ctrl+Shift+S)',
    'Markieren (Ctrl+Shift+H)', 'Überschrift 1 (Ctrl+1)', 'Überschrift 2 (Ctrl+2)', 'Überschrift 3 (Ctrl+3)', 'Aufzählung (Ctrl+Shift+8)',
    'Nummerierte Liste (Ctrl+Shift+7)', 'Checkliste (Ctrl+Shift+9)', 'Code (Ctrl+E)', 'Codeblock (Ctrl+Alt+C)', 'Zitat (Ctrl+Shift+B)',
    'Link (Ctrl+K)', 'Bild (oder einfach Ctrl+V / hineinziehen)', 'Trennlinie'])
})

it('heading buttons keep their text label', () => {
  const label = (n: number) => root.querySelector<HTMLButtonElement>(`button.rb[title^="Überschrift ${n} "]`)!.textContent
  expect([1, 2, 3].map(label)).toEqual(['H1', 'H2', 'H3'])
  expect(root.querySelector('button.rb[title^="Fett"] svg')).not.toBeNull()
})

it('focus mode button sits at the right end, keeps focus on mousedown, and works without an editor', () => {
  const btn = root.querySelector<HTMLButtonElement>('button.focus-toggle')!
  expect(btn).not.toBeNull()
  expect(btn.classList.contains('rb')).toBe(false)
  expect(btn.title).toBe('Fokus-Modus (Ctrl+Shift+D)')
  expect(root.lastElementChild).toBe(btn)
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  btn.dispatchEvent(down)
  expect(down.defaultPrevented).toBe(true)

  ribbon.onFocusMode = vi.fn()
  ribbon.setEditor(null)
  btn.click()
  expect(ribbon.onFocusMode).toHaveBeenCalledOnce()
})
