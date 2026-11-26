// Link-Picker: Notiz (Suche oder Baum) oder Webadresse wählen. Liefert die Wahl oder null bei Abbruch.
import type { TreeNode } from '../../shared/api'
import { icon } from './icons'
import { matchNotes } from './search'
import { el, escapeHtml } from './ui'

export type LinkPick = { kind: 'note'; path: string } | { kind: 'web'; url: string }

export interface LinkPickerOptions {
  tree: TreeNode
  /** Beim Bearbeiten: bisheriges Ziel, wird vorausgewählt */
  current?: LinkPick
  /** Position (Fenster-Koordinaten); das Feld erscheint darunter. Ohne: zentriert wie die Suche. */
  at?: { x: number; y: number }
}

interface Row {
  node: TreeNode
  depth: number
}

function allNotes(node: TreeNode, out: TreeNode[] = []): TreeNode[] {
  for (const c of node.children ?? []) {
    if (c.type === 'note') out.push(c)
    else allNotes(c, out)
  }
  return out
}

/** Gleiche Regel wie früher der URL-Dialog: http(s)/mailto bleiben, sonst https:// davor. */
function normalizeUrl(v: string): string {
  return /^(https?:|mailto:)/i.test(v) ? v : `https://${v}`
}

const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

export function openLinkPicker(opts: LinkPickerOptions): Promise<LinkPick | null> {
  return new Promise((resolve) => {
    const { tree, current, at } = opts
    const overlay = el('div', 'overlay')
    const box = el('div', 'link-picker')
    box.append(el('h3', 'lp-title', 'Link einfügen'))
    const head = el('div', 'lp-head')
    head.innerHTML = `<span class="ico">${icon('search', 16)}</span>`
    const search = el('input', 'lp-search')
    search.placeholder = 'Notiz suchen …'
    head.append(search)
    const list = el('div', 'lp-list')
    const webRow = el('div', 'lp-webrow')
    const webLabel = el('label', 'lp-weblabel', `<span class="ico">${icon('globe', 15)}</span>Webadresse`)
    const web = el('input', 'lp-web')
    web.placeholder = 'https://…'
    webLabel.append(web)
    webRow.append(webLabel)
    box.append(head, list, webRow)
    overlay.append(box)
    document.body.append(overlay)

    // Ordner, die im Baum aufgeklappt sind; beim Bearbeiten der Weg zum aktuellen Ziel
    const open = new Set<string>()
    if (current?.kind === 'note') {
      const parts = folderOf(current.path).split('/').filter(Boolean)
      parts.forEach((_, i) => open.add(parts.slice(0, i + 1).join('/')))
    }
    if (current?.kind === 'web') web.value = current.url

    const notes = allNotes(tree)
    let rows: Row[] = []
    let focus = 0
    // Nach dem Neuaufbau wieder auf diese Zeile springen (Aufklappen, Vorauswahl)
    let focusPath: string | null = current?.kind === 'note' ? current.path : null

    const buildTree = (node: TreeNode, depth: number, out: Row[]) => {
      for (const c of node.children ?? []) {
        out.push({ node: c, depth })
        if (c.type === 'folder' && open.has(c.path)) buildTree(c, depth + 1, out)
      }
    }

    const render = () => {
      const query = search.value.trim()
      rows = []
      if (query) matchNotes(notes, query, 50).forEach((n) => rows.push({ node: n, depth: 0 }))
      else buildTree(tree, 0, rows)
      if (focusPath !== null) {
        const i = rows.findIndex((r) => r.node.path === focusPath)
        if (i >= 0) focus = i
        focusPath = null
      }
      focus = Math.max(0, Math.min(focus, rows.length - 1))
      list.innerHTML = ''
      if (!rows.length) {
        list.append(el('div', 'lp-empty', query ? 'Nichts gefunden' : 'Noch keine Notizen.'))
        return
      }
      rows.forEach((r, i) => {
        const isFolder = r.node.type === 'folder'
        const row = el('div', `lp-row ${isFolder ? 'folder' : 'note'} ${i === focus ? 'focus' : ''}`)
        row.style.paddingLeft = `${10 + r.depth * 16}px`
        const ico = isFolder ? icon(open.has(r.node.path) ? 'chevronDown' : 'chevronRight', 14) : icon('file', 14)
        row.innerHTML =
          `<span class="ico">${ico}</span><span class="lp-name">${escapeHtml(r.node.name || 'Unbenannt')}</span>` +
          (!isFolder && query ? `<span class="lp-hint">${escapeHtml(folderOf(r.node.path))}</span>` : '')
        row.onclick = () => {
          focus = i
          activate()
        }
        list.append(row)
      })
      list.querySelector('.focus')?.scrollIntoView?.({ block: 'nearest' })
    }

    const done = (v: LinkPick | null) => {
      overlay.remove()
      document.removeEventListener('keydown', onKey, true)
      resolve(v)
    }

    // Ordner klappt auf/zu, Notiz wird gewählt
    const activate = () => {
      const r = rows[focus]
      if (!r) return
      if (r.node.type === 'folder') {
        if (open.has(r.node.path)) open.delete(r.node.path)
        else open.add(r.node.path)
        focusPath = r.node.path
        render()
      } else done({ kind: 'note', path: r.node.path })
    }

    const submitWeb = () => {
      const v = web.value.trim()
      if (v) done({ kind: 'web', url: normalizeUrl(v) })
    }

    // Capture-Phase wie bei ui.ts dialog: Editor-Kürzel sehen diese Tasten nicht.
    const onKey = (e: KeyboardEvent) => {
      const stop = () => {
        e.preventDefault()
        e.stopPropagation()
      }
      if (e.key === 'Escape') {
        stop()
        done(null)
      } else if (e.key === 'Tab') {
        stop()
        ;(e.target === web ? search : web).focus()
      } else if (e.target === web) {
        if (e.key === 'Enter') {
          stop()
          submitWeb()
        }
      } else if (e.key === 'ArrowDown') {
        stop()
        focus = Math.min(focus + 1, rows.length - 1)
        render()
      } else if (e.key === 'ArrowUp') {
        stop()
        focus = Math.max(focus - 1, 0)
        render()
      } else if (e.key === 'Enter') {
        stop()
        activate()
      }
    }
    document.addEventListener('keydown', onKey, true)
    search.addEventListener('input', () => {
      focus = 0
      render()
    })
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) done(null)
    })

    render()
    if (at) {
      overlay.classList.add('anchored')
      const w = box.offsetWidth || 440
      const h = box.offsetHeight || 360
      box.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - w - 8))}px`
      box.style.top = `${Math.max(8, Math.min(at.y + 8, window.innerHeight - h - 8))}px`
    }
    search.focus()
  })
}
