// Command palette (Ctrl+Shift+P): filter commands, run one. Same box as the Ctrl+P search.
// Opening and closing must not touch the editor: closing only restores DOM focus.
import { matchCommands } from './command-match'
import { commandTitle, type Command, type CommandContext, type PickItem } from './commands'
import { flushEditorDOM } from './editor/note-editor'
import { icon, type IconName } from './icons'
import { el, escapeHtml, toast } from './ui'

export interface PaletteOptions {
  commands: readonly Command[]
  ctx: CommandContext
  recent: readonly string[]
  /** called once, right before a command runs */
  onRun(id: string): void
}

interface Row {
  id: string
  title: string
  keywords: readonly string[]
  icon?: IconName
  group: string
  detail?: string
  shortcut?: string
  run(newTab?: boolean): void
}

// Ctrl + these keys keep their default in the input (select all, clipboard, undo, word-wise moves)
const EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

let closeCurrent: (() => void) | null = null

export function isPaletteOpen(): boolean {
  return closeCurrent !== null
}

/** Closes without running anything and restores the previous focus. */
export function closePalette(): void {
  closeCurrent?.()
}

export function openPalette(opts: PaletteOptions): void {
  if (document.querySelector('.overlay')) return
  const { ctx, recent, onRun } = opts
  const prev = document.activeElement
  // Read any pending DOM selection (e.g. rapid Shift+ArrowLeft right before Ctrl+Shift+P)
  // before availability checks and before input.focus() moves focus out of the editor.
  if (prev instanceof Node && ctx.tab?.editor && !ctx.tab.editor.isDestroyed && ctx.tab.editor.view.dom.contains(prev)) {
    flushEditorDOM(ctx.tab.editor)
  }

  const overlay = el('div', 'overlay')
  const box = el('div', 'search-box palette')
  const head = el('div', 'search-head')
  head.innerHTML = `<span class="ico">${icon('chevronRight', 17)}</span>`
  const input = el('input', 'search-input palette-input')
  input.placeholder = 'Befehl suchen …'
  head.append(input)
  const results = el('div', 'search-results palette-results')
  box.append(head, results)
  overlay.append(box)
  document.body.append(overlay)

  // Availability and titles are a snapshot taken at open
  let items: Row[] = opts.commands
    .filter((c) => c.available(ctx))
    .map((c) => ({
      id: c.id, title: commandTitle(c, ctx), keywords: c.keywords, icon: c.icon, group: c.group, shortcut: c.shortcut,
      run: () => runCommand(c)
    }))
  let itemRecent = recent
  let shown: Row[] = []
  let focus = 0
  let loading = false
  let closed = false
  let inPick = false
  let emptyMessage = 'Kein Befehl gefunden'

  const render = () => {
    shown = matchCommands(items, input.value, itemRecent)
    focus = Math.max(0, Math.min(focus, shown.length - 1))
    results.innerHTML = ''
    if (!shown.length) {
      const msg = inPick ? (items.length === 0 ? emptyMessage : 'Nichts gefunden') : 'Kein Befehl gefunden'
      results.append(el('div', 'search-empty', escapeHtml(msg)))
      return
    }
    shown.forEach((r, i) => {
      const row = el('div', `palette-row${i === focus ? ' focus' : ''}`)
      row.dataset.id = r.id
      const keys = r.shortcut ? r.shortcut.split('+').map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join('') : ''
      row.innerHTML =
        `<span class="palette-ico">${r.icon ? icon(r.icon, 16) : ''}</span>` +
        `<span class="palette-title">${escapeHtml(r.title)}</span>` +
        (r.detail ? `<span class="palette-detail">${escapeHtml(r.detail)}</span>` : '') +
        `<span class="palette-group">${escapeHtml(r.group)}</span>` +
        `<span class="palette-keys">${keys}</span>`
      row.addEventListener('mousedown', (e) => e.preventDefault())
      row.addEventListener('click', (e) => {
        focus = i
        activate(e.ctrlKey || e.metaKey)
      })
      results.append(row)
    })
    results.querySelector('.focus')?.scrollIntoView?.({ block: 'nearest' })
  }

  const restoreFocus = () => {
    const editor = ctx.tab?.editor
    if (prev instanceof Node && editor && !editor.isDestroyed && editor.view.dom.contains(prev)) {
      editor.view.focus() // DOM focus only: the stored selection is reused, no transaction
    } else if (prev instanceof HTMLElement && prev.isConnected) {
      prev.focus()
    }
  }

  const close = () => {
    if (closed) return
    closed = true
    closeCurrent = null
    overlay.remove()
    document.removeEventListener('keydown', onKey, true)
    restoreFocus()
  }

  const runCommand = (c: Command) => {
    if (c.pick) {
      void showPick(c)
      return
    }
    close()
    onRun(c.id)
    c.run(ctx)
  }

  // Second step: the same box lists the pick items; running one records the parent id
  const showPick = async (c: Command) => {
    loading = true
    const meta = c.pickMeta ?? {
      placeholder: 'Vorlage wählen …',
      empty: 'Nichts gefunden',
      error: 'Vorlagen konnten nicht geladen werden'
    }
    let picks: PickItem[]
    try {
      picks = await c.pick!(ctx)
    } catch {
      if (closed) return
      toast(meta.error, 'error')
      close()
      return
    }
    if (closed) return
    loading = false
    inPick = true
    emptyMessage = meta.empty
    items = picks.map((p) => ({
      id: p.id, title: p.title, keywords: p.keywords, icon: p.icon, group: '', detail: p.detail,
      run: (newTab) => {
        close()
        onRun(c.id)
        p.run(newTab)
      }
    }))
    itemRecent = []
    input.value = ''
    input.placeholder = meta.placeholder
    focus = 0
    render()
  }

  const activate = (newTab = false) => {
    if (loading) return
    shown[focus]?.run(newTab)
  }

  // Capture phase like link-picker.ts: no other handler sees keys while the palette is open
  const onKey = (e: KeyboardEvent) => {
    const stop = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    const mod = e.ctrlKey || e.altKey || e.metaKey
    if (e.key === 'Escape') {
      stop()
      close()
    } else if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'p') {
      stop()
      close()
    } else if (e.key === 'Tab') {
      stop()
    } else if (e.key === 'ArrowDown' && !mod) {
      stop()
      if (shown.length) focus = (focus + 1) % shown.length
      render()
    } else if (e.key === 'ArrowUp' && !mod) {
      stop()
      if (shown.length) focus = (focus - 1 + shown.length) % shown.length
      render()
    } else if (e.key === 'Enter' && !mod) {
      stop()
      activate(false)
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      stop()
      activate(true)
    } else if (e.ctrlKey && e.altKey && e.key.length === 1) {
      // AltGr arrives as Ctrl+Alt and types @ { } [ ] \ | ~ € on German keyboards: keep the character
      e.stopPropagation()
    } else if (mod) {
      e.stopPropagation()
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const editing = e.ctrlKey && !e.altKey && !e.metaKey && EDIT_KEYS.has(k)
      if (!editing) e.preventDefault()
    }
  }
  document.addEventListener('keydown', onKey, true)
  input.addEventListener('input', () => {
    focus = 0
    render()
  })
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close()
  })

  closeCurrent = close
  render()
  input.focus()
}
