// @vitest-environment happy-dom
// Semantic search UI: mode chips, Tab cycling, debounced IPC calls, result rendering, and XSS safety.
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { SemanticSearchHit } from '../src/shared/api'

const semanticSearchMock = vi.fn<(q: string) => Promise<SemanticSearchHit[]>>(async () => [])
const searchMock = vi.fn(async () => [])

let openSearch: typeof import('../src/renderer/src/search').openSearch
beforeAll(async () => {
  ;(window as any).api = {
    search: searchMock,
    semanticSearch: semanticSearchMock
  }
  Element.prototype.scrollIntoView ??= () => {}
  ;({ openSearch } = await import('../src/renderer/src/search'))
})

afterEach(() => {
  document.body.innerHTML = ''
  semanticSearchMock.mockReset()
  semanticSearchMock.mockImplementation(async () => [])
  searchMock.mockReset()
  searchMock.mockImplementation(async () => [])
})

const explorer: any = { allNotes: () => [{ type: 'note', name: 'Budget Q4', path: 'Finanzen/Budget Q4.md' }] }
const mkTabs = (): any => ({ active: null, open: vi.fn() })
const input = () => document.querySelector<HTMLInputElement>('.search-input')!
const key = (k: string) => input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
const type = (v: string) => {
  input().value = v
  input().dispatchEvent(new Event('input'))
}
const chips = () => [...document.querySelectorAll<HTMLButtonElement>('.search-modes .chip')]

it('renders Semantisch as the 3rd chip and cycles Tab title -> text -> semantic -> title', () => {
  openSearch(explorer, mkTabs(), 'title')
  expect(chips().map((c) => c.textContent)).toEqual(['Titel', 'Volltext', 'Semantisch'])
  expect(chips()[0].classList.contains('on')).toBe(true)

  key('Tab')
  expect(chips()[1].classList.contains('on')).toBe(true)
  expect(input().placeholder).toBe('In allen Notizen suchen …')

  key('Tab')
  expect(chips()[2].classList.contains('on')).toBe(true)
  expect(input().placeholder).toBe('Frage oder Thema eingeben …')
  expect(document.querySelector('.search-empty')!.textContent).toBe('Frage oder Thema eingeben …')

  key('Tab')
  expect(chips()[0].classList.contains('on')).toBe(true)
  expect(input().placeholder).toBe('Notiz öffnen …')
})

it('opens directly in semantic mode, renders score, optional heading, and highlighted snippet, and opens note on Enter', async () => {
  semanticSearchMock.mockResolvedValueOnce([
    {
      path: 'Finanzen/Cloud Ausgaben.md',
      title: 'Cloud Ausgaben',
      score: 87,
      heading: 'Infrastruktur › Server',
      snippet: 'Monatliche Kosten und Ausgaben für das Hosting.',
      matchedTerms: ['kost', 'ausgab', 'budget']
    },
    {
      path: 'Ideen.md',
      title: 'Ideen',
      score: 42,
      snippet: 'Ohne Überschrift im Text.',
      matchedTerms: ['ide']
    }
  ])

  const tabs = mkTabs()
  openSearch(explorer, tabs, 'semantic')
  expect(chips()[2].classList.contains('on')).toBe(true)

  type('what about budget')
  await new Promise((r) => setTimeout(r, 220))

  expect(semanticSearchMock).toHaveBeenCalledWith('what about budget')
  const rows = [...document.querySelectorAll<HTMLElement>('.search-hit')]
  expect(rows).toHaveLength(2)

  expect(rows[0].querySelector('.hit-title')!.textContent).toBe('Cloud Ausgaben')
  expect(rows[0].querySelector('.hit-path')!.textContent).toBe('Finanzen')
  expect(rows[0].querySelector('.hit-score')!.textContent).toBe('87%')
  expect(rows[0].querySelector('.hit-heading')!.textContent).toBe('Infrastruktur › Server')
  const snippet0 = rows[0].querySelector('.hit-snippet.semantic')!
  expect(snippet0.textContent).toContain('Kosten')
  expect([...snippet0.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Kosten', 'Ausgaben'])

  // Second hit omits .hit-heading when heading is absent
  expect(rows[1].querySelector('.hit-heading')).toBeNull()
  expect(rows[1].querySelector('.hit-score')!.textContent).toBe('42%')

  key('ArrowDown')
  expect(document.querySelector<HTMLElement>('.search-hit.focus')!.dataset.path).toBe('Ideen.md')
  key('Enter')
  expect(tabs.open).toHaveBeenCalledWith('Ideen.md')
})

it('cancels stale semantic search results when mode switches before debounce resolves', async () => {
  semanticSearchMock.mockResolvedValue([
    {
      path: 'Finanzen/Budget Q4.md',
      title: 'Budget Q4',
      score: 90,
      snippet: 'Budget',
      matchedTerms: ['budget']
    }
  ])

  openSearch(explorer, mkTabs(), 'semantic')
  type('budget')
  // Switch back to title before 150ms debounce fires
  chips()[0].click()
  await new Promise((r) => setTimeout(r, 220))

  expect(semanticSearchMock).not.toHaveBeenCalled()
  expect(document.querySelector('.search-hit .hit-score')).toBeNull()
})

it('escapes HTML payloads in title, path, heading, and snippet', async () => {
  semanticSearchMock.mockResolvedValueOnce([
    {
      path: '<img src=x onerror=alert(1)>/<b>Budget</b>.md',
      title: '<script>alert(1)</script> Budget',
      score: 95,
      heading: '<em>Kosten</em>',
      snippet: 'Kosten mit <svg onload=alert(1)> im Text.',
      matchedTerms: ['budget', 'kost']
    }
  ])

  openSearch(explorer, mkTabs(), 'semantic')
  type('budget')
  await new Promise((r) => setTimeout(r, 220))

  const hit = document.querySelector('.search-hit')!
  expect(hit.querySelectorAll('script, img, svg, em, b')).toHaveLength(0)
  expect(hit.querySelector('.hit-title mark')!.textContent).toBe('Budget')
  expect(hit.querySelector('.hit-heading mark')!.textContent).toBe('Kosten')
  expect(hit.querySelector('.hit-snippet.semantic mark')!.textContent).toBe('Kosten')
})

it('ignores out-of-order deferred semanticSearch results when seq advances or overlay closes', async () => {
  let resolveOlder!: (hits: SemanticSearchHit[]) => void
  let resolveNewer!: (hits: SemanticSearchHit[]) => void
  semanticSearchMock
    .mockImplementationOnce(() => new Promise((r) => { resolveOlder = r }))
    .mockImplementationOnce(() => new Promise((r) => { resolveNewer = r }))

  openSearch(explorer, mkTabs(), 'semantic')
  type('budget')
  await new Promise((r) => setTimeout(r, 180))
  expect(semanticSearchMock).toHaveBeenCalledTimes(1)

  type('kosten')
  await new Promise((r) => setTimeout(r, 180))
  expect(semanticSearchMock).toHaveBeenCalledTimes(2)

  // Newer query resolves first
  resolveNewer([
    { path: 'Neu.md', title: 'Neu Kosten', score: 90, snippet: 'Kosten aktuell.', matchedTerms: ['kost'] }
  ])
  await Promise.resolve()
  await Promise.resolve()
  expect(document.querySelector('.search-hit .hit-title')!.textContent).toBe('Neu Kosten')

  // Older deferred promise resolves later -> must be ignored
  resolveOlder([
    { path: 'Alt.md', title: 'Alt Budget', score: 50, snippet: 'Budget alt.', matchedTerms: ['budget'] }
  ])
  await Promise.resolve()
  await Promise.resolve()
  expect(document.querySelector('.search-hit .hit-title')!.textContent).toBe('Neu Kosten')

  // In-flight promise resolving after Escape close() must not render onto detached overlay
  let resolveAfterClose!: (hits: SemanticSearchHit[]) => void
  semanticSearchMock.mockImplementationOnce(() => new Promise((r) => { resolveAfterClose = r }))
  type('urlaub')
  await new Promise((r) => setTimeout(r, 180))
  expect(semanticSearchMock).toHaveBeenCalledTimes(3)

  key('Escape')
  expect(document.querySelector('.overlay')).toBeNull()

  resolveAfterClose([
    { path: 'Spät.md', title: 'Spät', score: 80, snippet: 'Spät', matchedTerms: ['urlaub'] }
  ])
  await Promise.resolve()
  await Promise.resolve()
  expect(document.querySelector('.overlay')).toBeNull()
  expect(document.querySelector('.search-hit')).toBeNull()
})
