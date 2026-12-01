// Quiet collapsible footer showing incoming links ("Rückverweise") below the editor, outside ProseMirror.
import type { Backlink } from '../../shared/api'
import { dirOf } from './editor/note-editor'
import { icon } from './icons'
import { el } from './ui'

function sameBacklinks(a: Backlink[], b: Backlink[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].path !== b[i].path || a[i].title !== b[i].title || a[i].snippet !== b[i].snippet) return false
  }
  return true
}

export class BacklinksView {
  readonly el: HTMLElement
  private toggleBtn: HTMLButtonElement
  private labelEl: HTMLElement
  private listEl: HTMLElement
  private expanded = false
  private items: Backlink[] = []
  private seq = 0

  constructor(private onOpen: (path: string, newTab: boolean) => void) {
    this.el = el('section', 'note-backlinks')
    this.el.hidden = true
    this.el.setAttribute('aria-label', 'Rückverweise')

    this.toggleBtn = el('button', 'bl-toggle')
    this.toggleBtn.type = 'button'
    this.toggleBtn.setAttribute('aria-expanded', 'false')
    this.toggleBtn.innerHTML = `<span class="bl-chev">${icon('chevronRight', 14)}</span><span class="bl-label"></span>`
    this.labelEl = this.toggleBtn.querySelector('.bl-label')!
    this.toggleBtn.addEventListener('click', () => {
      this.expanded = !this.expanded
      this.toggleBtn.setAttribute('aria-expanded', String(this.expanded))
      this.listEl.hidden = !this.expanded
    })

    this.listEl = el('div', 'bl-list')
    this.listEl.hidden = true

    this.el.append(this.toggleBtn, this.listEl)
  }

  /** Loads backlinks asynchronously, discarding stale responses when superseded by a newer load or reset. */
  async load(loader: () => Promise<Backlink[]>): Promise<void> {
    const seq = ++this.seq
    try {
      const items = await loader()
      if (seq === this.seq) this.render(items)
    } catch {
      /* ignore transient load errors */
    }
  }

  /** Resets expanded state, hides the footer, and invalidates any in-flight async loads. */
  reset(): void {
    ++this.seq
    this.render([])
  }

  /** Updates the footer in place, keeping the toggle button and identical row DOM stable so focus is preserved. */
  render(items: Backlink[]): void {
    if (!items.length) {
      this.expanded = false
      this.items = []
      this.el.hidden = true
      this.listEl.hidden = true
      this.toggleBtn.setAttribute('aria-expanded', 'false')
      this.listEl.innerHTML = ''
      return
    }

    this.el.hidden = false
    this.labelEl.textContent = items.length === 1 ? 'Verlinkt von 1 Notiz' : `Verlinkt von ${items.length} Notizen`
    this.toggleBtn.setAttribute('aria-expanded', String(this.expanded))
    this.listEl.hidden = !this.expanded

    if (sameBacklinks(this.items, items)) return
    this.items = items.slice()
    this.listEl.innerHTML = ''

    for (const b of items) {
      const row = el('button', 'bl-row')
      row.type = 'button'
      row.dataset.path = b.path
      const head = el('span', 'bl-head')
      const title = el('span', 'bl-title')
      title.textContent = b.title
      head.append(title)
      const folder = dirOf(b.path)
      if (folder) {
        const pathEl = el('span', 'bl-path')
        pathEl.textContent = folder
        head.append(pathEl)
      }
      row.append(head)
      if (b.snippet) {
        const snippet = el('span', 'bl-snippet')
        snippet.textContent = b.snippet
        row.append(snippet)
      }
      row.addEventListener('click', (e) => {
        this.onOpen(b.path, e.ctrlKey || e.metaKey)
      })
      row.addEventListener('mousedown', (e) => {
        if (e.button === 1) e.preventDefault()
      })
      row.addEventListener('auxclick', (e) => {
        if (e.button === 1) {
          e.preventDefault()
          this.onOpen(b.path, true)
        }
      })
      this.listEl.append(row)
    }
  }
}
