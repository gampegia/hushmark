// @vitest-environment happy-dom
// BacklinksView: collapsed-by-default footer, singular/plural labels, click/Ctrl+Click/middle-click,
// focus preservation on identical refresh, expanded-state lifecycle, and stale async discarding.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Backlink } from '../src/shared/api'

// KaTeX refuses quirks mode when note-editor.ts is transitively imported in happy-dom.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))
const { BacklinksView } = await import('../src/renderer/src/backlinks-view')

afterEach(() => {
  document.body.innerHTML = ''
})

const sample1: Backlink[] = [
  { path: 'Work/Alpha/Plan.md', title: 'Projektplan', snippet: 'Besprochen in Ziel heute.' }
]
const sample2: Backlink[] = [
  { path: 'Root.md', title: 'Übersicht', snippet: '' },
  { path: 'Work/Alpha/Plan.md', title: 'Projektplan', snippet: 'Besprochen in Ziel heute.' }
]

describe('BacklinksView', () => {
  it('stays hidden when 0 backlinks and collapses by default when backlinks arrive', () => {
    const onOpen = vi.fn()
    const view = new BacklinksView(onOpen)
    document.body.append(view.el)

    expect(view.el.hidden).toBe(true)
    view.render([])
    expect(view.el.hidden).toBe(true)

    view.render(sample1)
    expect(view.el.hidden).toBe(false)
    const toggle = view.el.querySelector<HTMLButtonElement>('.bl-toggle')!
    const list = view.el.querySelector<HTMLElement>('.bl-list')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.querySelector('.bl-label')!.textContent).toBe('Verlinkt von 1 Notiz')
    expect(list.hidden).toBe(true)

    // Plural label when 2 backlinks
    view.render(sample2)
    expect(toggle.querySelector('.bl-label')!.textContent).toBe('Verlinkt von 2 Notizen')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(list.hidden).toBe(true)
  })

  it('toggles expanded state and renders title, optional folder path, and optional snippet', () => {
    const onOpen = vi.fn()
    const view = new BacklinksView(onOpen)
    document.body.append(view.el)
    view.render(sample2)

    const toggle = view.el.querySelector<HTMLButtonElement>('.bl-toggle')!
    const list = view.el.querySelector<HTMLElement>('.bl-list')!
    toggle.click()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(list.hidden).toBe(false)

    const rows = [...list.querySelectorAll<HTMLButtonElement>('.bl-row')]
    expect(rows).toHaveLength(2)

    // Root.md: no folder path, no snippet
    expect(rows[0].querySelector('.bl-title')!.textContent).toBe('Übersicht')
    expect(rows[0].querySelector('.bl-path')).toBeNull()
    expect(rows[0].querySelector('.bl-snippet')).toBeNull()

    // Work/Alpha/Plan.md: folder path + snippet
    expect(rows[1].querySelector('.bl-title')!.textContent).toBe('Projektplan')
    expect(rows[1].querySelector('.bl-path')!.textContent).toBe('Work/Alpha')
    expect(rows[1].querySelector('.bl-snippet')!.textContent).toBe('Besprochen in Ziel heute.')

    // Collapse again
    toggle.click()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(list.hidden).toBe(true)
  })

  it('opens in same tab on plain click and in new tab on Ctrl+Click, Cmd+Click, or middle click', () => {
    const onOpen = vi.fn()
    const view = new BacklinksView(onOpen)
    document.body.append(view.el)
    view.render(sample1)
    view.el.querySelector<HTMLButtonElement>('.bl-toggle')!.click()

    const row = view.el.querySelector<HTMLButtonElement>('.bl-row')!
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(onOpen).toHaveBeenLastCalledWith('Work/Alpha/Plan.md', false)

    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    expect(onOpen).toHaveBeenLastCalledWith('Work/Alpha/Plan.md', true)

    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))
    expect(onOpen).toHaveBeenLastCalledWith('Work/Alpha/Plan.md', true)

    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1 })
    row.dispatchEvent(md)
    expect(md.defaultPrevented).toBe(true)

    const aux = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    row.dispatchEvent(aux)
    expect(onOpen).toHaveBeenLastCalledWith('Work/Alpha/Plan.md', true)
    expect(onOpen).toHaveBeenCalledTimes(4)
  })

  it('preserves toggle DOM node, row nodes, and keyboard focus across identical refreshes', () => {
    const view = new BacklinksView(vi.fn())
    document.body.append(view.el)
    view.render(sample1)
    const toggle = view.el.querySelector<HTMLButtonElement>('.bl-toggle')!
    toggle.click()
    const row = view.el.querySelector<HTMLButtonElement>('.bl-row')!
    row.focus()
    expect(document.activeElement).toBe(row)

    // Redundant refresh with identical content
    view.render([{ ...sample1[0] }])
    expect(view.el.querySelector('.bl-toggle')).toBe(toggle)
    expect(view.el.querySelector('.bl-row')).toBe(row)
    expect(document.activeElement).toBe(row)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('preserves expanded state across live updates, auto-collapses at 0, and resets on explicit reset()', () => {
    const view = new BacklinksView(vi.fn())
    document.body.append(view.el)
    view.render(sample1)
    const toggle = view.el.querySelector<HTMLButtonElement>('.bl-toggle')!
    const list = view.el.querySelector<HTMLElement>('.bl-list')!
    toggle.click()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    // Live refresh adds another backlink -> stays expanded
    view.render(sample2)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(list.hidden).toBe(false)
    expect(list.querySelectorAll('.bl-row')).toHaveLength(2)

    // Explicit reset (note switch / missing) -> hides and collapses
    view.reset()
    expect(view.el.hidden).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(list.hidden).toBe(true)

    // Next note arrives -> starts collapsed again
    view.render(sample1)
    expect(view.el.hidden).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(list.hidden).toBe(true)

    // Expand, then count drops to 0 -> auto-collapses so next arrival starts collapsed
    toggle.click()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    view.render([])
    expect(view.el.hidden).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    view.render(sample1)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('discards stale async load responses when a newer load or reset occurs', async () => {
    const view = new BacklinksView(vi.fn())
    document.body.append(view.el)

    let resolveFirst!: (v: Backlink[]) => void
    let resolveSecond!: (v: Backlink[]) => void
    const first = view.load(() => new Promise((r) => (resolveFirst = r)))
    const second = view.load(() => new Promise((r) => (resolveSecond = r)))

    resolveSecond(sample2)
    await second
    expect(view.el.querySelector('.bl-label')!.textContent).toBe('Verlinkt von 2 Notizen')

    // Stale first response resolves later -> ignored
    resolveFirst(sample1)
    await first
    expect(view.el.querySelector('.bl-label')!.textContent).toBe('Verlinkt von 2 Notizen')

    // Load cancelled by reset
    let resolveThird!: (v: Backlink[]) => void
    const third = view.load(() => new Promise((r) => (resolveThird = r)))
    view.reset()
    resolveThird(sample1)
    await third
    expect(view.el.hidden).toBe(true)
  })

  it('renders HTML-like payloads in title, folder path, and snippet strictly as literal text', () => {
    const payload = '<img src=x onerror=alert(1)>'
    const view = new BacklinksView(vi.fn())
    document.body.append(view.el)
    view.render([{ path: `${payload}/Note.md`, title: payload, snippet: `Context ${payload}` }])
    view.el.querySelector<HTMLButtonElement>('.bl-toggle')!.click()

    expect(view.el.querySelectorAll('img')).toHaveLength(0)
    expect(view.el.querySelector('.bl-title')!.textContent).toBe(payload)
    expect(view.el.querySelector('.bl-path')!.textContent).toBe(payload)
    expect(view.el.querySelector('.bl-snippet')!.textContent).toBe(`Context ${payload}`)
  })
})
