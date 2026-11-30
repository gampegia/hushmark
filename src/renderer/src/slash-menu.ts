// Slash menu popup: renders the SlashMenuModel under the caret line. One per window.
// It never takes focus: mousedown on the root is prevented, keys come through the slash plugin.
import type { EditorHost } from './commands'
import type { SlashHooks } from './editor/slash'
import { icon } from './icons'
import { SlashMenuModel, type SlashView } from './slash-items'
import { el, escapeHtml } from './ui'

const GAP = 4
const MARGIN = 8
const WIDTH = 260
const ROW_H = 34
const MAX_ROWS = 8

export class SlashMenu {
  private readonly model: SlashMenuModel
  private root: HTMLElement | null = null
  private view: SlashView | null = null
  private scroller: HTMLElement | null = null
  private readonly reposition = () => this.place()

  /** Handed to tabs.slashHooks. */
  readonly hooks: SlashHooks

  constructor(host: () => EditorHost) {
    this.model = new SlashMenuModel(host, (v) => this.render(v))
    this.hooks = this.model
  }

  /** Tab switch: ends the session on the tracked editor (the popup goes with it). */
  close(): void {
    this.model.close()
  }

  isOpen(): boolean {
    return this.root !== null && this.root.isConnected
  }

  private render(view: SlashView | null): void {
    if (!view) {
      this.detach()
      return
    }
    this.view = view
    if (!this.root) {
      const root = el('div', 'slash-menu')
      root.setAttribute('role', 'listbox')
      root.addEventListener('mousedown', (e) => e.preventDefault())
      document.body.append(root)
      this.root = root
      window.addEventListener('resize', this.reposition)
    }
    // Rebind the scroll listener when the popup moves to another editor
    const scroller = view.editor.view.dom.closest<HTMLElement>('.note-view')
    if (scroller !== this.scroller) {
      this.scroller?.removeEventListener('scroll', this.reposition)
      this.scroller = scroller
      this.scroller?.addEventListener('scroll', this.reposition)
    }
    const root = this.root
    root.innerHTML = ''
    view.items.forEach((cmd, i) => {
      const row = el('div', `palette-row${i === view.focus ? ' focus' : ''}`)
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', i === view.focus ? 'true' : 'false')
      const keys = cmd.shortcut ? cmd.shortcut.split('+').map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join('') : ''
      row.innerHTML =
        `<span class="palette-ico">${cmd.icon ? icon(cmd.icon, 16) : ''}</span>` +
        `<span class="palette-title">${escapeHtml(cmd.title as string)}</span>` +
        `<span class="palette-keys">${keys}</span>`
      row.addEventListener('click', () => this.model.choose(i))
      root.append(row)
    })
    this.place()
    root.querySelector('.focus')?.scrollIntoView?.({ block: 'nearest' })
  }

  private place(): void {
    const { root, view } = this
    if (!root || !view || view.editor.isDestroyed) return
    let rect: { left: number; top: number; bottom: number }
    try {
      rect = view.editor.view.coordsAtPos(view.session.from)
    } catch {
      return
    }
    const height = root.offsetHeight || Math.min(view.items.length, MAX_ROWS) * ROW_H + 10
    const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - WIDTH - MARGIN))
    root.style.left = `${left}px`
    if (rect.bottom + GAP + height > window.innerHeight) {
      root.style.top = ''
      root.style.bottom = `${window.innerHeight - (rect.top - GAP)}px`
    } else {
      root.style.bottom = ''
      root.style.top = `${rect.bottom + GAP}px`
    }
  }

  private detach(): void {
    this.scroller?.removeEventListener('scroll', this.reposition)
    window.removeEventListener('resize', this.reposition)
    this.scroller = null
    this.root?.remove()
    this.root = null
    this.view = null
  }
}
