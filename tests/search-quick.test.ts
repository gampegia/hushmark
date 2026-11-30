// @vitest-environment happy-dom
// Ctrl+P quick list: recent notes and favorites for an empty title query.
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { QuickRows } from '../src/renderer/src/note-memory'

let openSearch: typeof import('../src/renderer/src/search').openSearch
beforeAll(async () => {
  ;(window as any).api = { search: vi.fn(async () => []) }
  Element.prototype.scrollIntoView ??= () => {}
  ;({ openSearch } = await import('../src/renderer/src/search'))
})
afterEach(() => { document.body.innerHTML = '' })

const explorer: any = { allNotes: () => [{ type: 'note', name: 'Alpha', path: 'Arbeit/Alpha.md' }] }
const mkTabs = (): any => ({ active: null, open: vi.fn() })
const rows: QuickRows = {
  recent: [{ id: 'A', path: 'Arbeit/Meeting Alpha.md', star: false }, { id: 'W', path: 'Arbeit/Wochenplan.md', star: true }],
  favorites: [{ id: 'I', path: 'Ideen.md', star: true }],
}
const input = () => document.querySelector<HTMLInputElement>('.search-input')!
const key = (k: string) => input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
const type = (v: string) => { input().value = v; input().dispatchEvent(new Event('input')) }
const titles = () => [...document.querySelectorAll('.search-hit .hit-title')].map((t) => t.textContent)
const headers = () => [...document.querySelectorAll('.search-section')].map((h) => h.textContent)

it('empty title query shows sections and rows', () => {
  openSearch(explorer, mkTabs(), 'title', { quick: () => rows })
  expect(headers()).toEqual(['Zuletzt geöffnet', 'Favoriten'])
  expect(titles()).toEqual(['Meeting Alpha', 'Wochenplan', 'Ideen'])
  expect(document.querySelector('.search-hit .hit-path')!.textContent).toBe('Arbeit')
  expect(document.querySelectorAll('.search-hit .hit-star')).toHaveLength(2)
  expect(input().placeholder).toBe('Notiz öffnen …')
})
it('focus skips headers; Enter opens the focused note', () => {
  const tabs = mkTabs()
  openSearch(explorer, tabs, 'title', { quick: () => rows })
  expect(document.querySelector<HTMLElement>('.search-hit.focus')!.dataset.path).toBe('Arbeit/Meeting Alpha.md')
  key('ArrowDown'); key('ArrowDown'); key('ArrowDown')
  expect(document.querySelector<HTMLElement>('.search-hit.focus')!.dataset.path).toBe('Ideen.md')
  expect(document.querySelector('.search-section.focus')).toBeNull()
  key('Enter')
  expect(tabs.open).toHaveBeenCalledWith('Ideen.md')
  expect(document.querySelector('.overlay')).toBeNull()
})
it('header click does nothing; row click opens', () => {
  const tabs = mkTabs()
  openSearch(explorer, tabs, 'title', { quick: () => rows })
  document.querySelector<HTMLElement>('.search-section')!.click()
  expect(document.querySelector('.overlay')).not.toBeNull()
  expect(tabs.open).not.toHaveBeenCalled()
  document.querySelectorAll<HTMLElement>('.search-hit')[1].click()
  expect(tabs.open).toHaveBeenCalledWith('Arbeit/Wochenplan.md')
})
it('only favorites: no recent header', () => {
  openSearch(explorer, mkTabs(), 'title', { quick: () => ({ recent: [], favorites: rows.favorites }) })
  expect(headers()).toEqual(['Favoriten'])
})
it('no rows: placeholder text and Enter does nothing', () => {
  const tabs = mkTabs()
  openSearch(explorer, tabs, 'title', { quick: () => ({ recent: [], favorites: [] }) })
  expect(document.querySelector('.search-empty')!.textContent).toBe('Titel eingeben …')
  key('ArrowDown'); key('Enter')
  expect(tabs.open).not.toHaveBeenCalled()
})
it('typing gives the title search; clearing brings the quick list back', () => {
  openSearch(explorer, mkTabs(), 'title', { quick: () => rows })
  type('alp')
  expect(document.querySelector('.search-section')).toBeNull()
  expect(titles()).toEqual(['Alpha'])
  type('')
  expect(document.querySelectorAll('.search-section')).toHaveLength(2)
})
it('Volltext with an empty query is unchanged', async () => {
  openSearch(explorer, mkTabs(), 'text', { quick: () => rows })
  await new Promise((r) => setTimeout(r, 250)) // text mode renders after a 150 ms debounce
  expect(document.querySelector('.search-section')).toBeNull()
  expect(document.querySelector('.search-empty')!.textContent).toBe('Suchbegriff eingeben …')
})
it('without a provider the empty title query shows the placeholder', () => {
  openSearch(explorer, mkTabs(), 'title')
  expect(document.querySelector('.search-empty')!.textContent).toBe('Titel eingeben …')
})
it('escapes titles and folders', () => {
  const evil: QuickRows = { recent: [{ id: 'X', path: '<b>d<b>/<i>t<i>.md', star: false }], favorites: [] }
  openSearch(explorer, mkTabs(), 'title', { quick: () => evil })
  expect(document.querySelector('.search-hit b, .search-hit i')).toBeNull()
  expect(titles()).toEqual(['<i>t<i>'])
})
