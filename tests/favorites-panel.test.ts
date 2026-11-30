// @vitest-environment happy-dom
// Sidebar block "Favoriten": rows, click, context menu.
import { beforeEach, describe, expect, it, vi } from 'vitest'

;(window as any).api = {}
const { FavoritesPanel } = await import('../src/renderer/src/favorites-panel')

let root: HTMLElement
const deps = { open: vi.fn(), remove: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  root = document.body.appendChild(document.createElement('section'))
})

describe('FavoritesPanel', () => {
  it('hidden without favorites, shown with rows in order', () => {
    const p = new FavoritesPanel(root, deps)
    p.render([], null)
    expect(root.hidden).toBe(true)
    p.render([{ id: 'B', path: 'P/Beta.md' }, { id: 'A', path: 'Alpha.md' }], 'Alpha.md')
    expect(root.hidden).toBe(false)
    expect([...root.querySelectorAll('.fav-row .label')].map((l) => l.textContent)).toEqual(['Beta', 'Alpha'])
    expect(root.querySelector<HTMLElement>('.fav-row.active')!.dataset.path).toBe('Alpha.md')
    expect(root.querySelectorAll('.tree-row')).toHaveLength(0)
  })

  it('click opens; context menu offers Öffnen and Aus Favoriten entfernen', () => {
    const p = new FavoritesPanel(root, deps)
    p.render([{ id: 'B', path: 'P/Beta.md' }], null)
    root.querySelector<HTMLElement>('.fav-row')!.click()
    expect(deps.open).toHaveBeenCalledWith('P/Beta.md')
    root.querySelector('.fav-row')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect([...document.querySelectorAll('.menu-item')].map((b) => b.textContent)).toEqual(['Öffnen', 'Aus Favoriten entfernen'])
    document.querySelectorAll<HTMLElement>('.menu-item')[1].click()
    expect(deps.remove).toHaveBeenCalledWith({ id: 'B', path: 'P/Beta.md' })
  })

  it('escapes names', () => {
    const p = new FavoritesPanel(root, deps)
    p.render([{ id: 'X', path: '<b>.md' }], null)
    expect(root.querySelector('.fav-row .label')!.textContent).toBe('<b>')
    expect(root.querySelector('.fav-row b')).toBeNull()
  })
})
