// Erzeugt einen Editor für eine Notiz: Markdown laden, Bilder einfügen, Links öffnen (über den Link-Host).
import type { SlashHooks } from './slash'
import { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Selection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { CellSelection, cellAround } from '@tiptap/pm/tables'
import type { LinkKind } from '../../../shared/links'
import type { EditRange } from '../commands'
import { api, errorText, showMenu, toast } from '../ui'
import { createExtensions } from './extensions'
import { buildTableMenuEntries } from './nodes/table'

export function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i)
}

/** Relativen Pfad gegen einen Ordner auflösen ("../x", "./y") */
export function joinRel(dir: string, rel: string): string {
  const parts = dir ? dir.split('/') : []
  for (const p of rel.split('/')) {
    if (p === '..') parts.pop()
    else if (p && p !== '.') parts.push(p)
  }
  return parts.join('/')
}

/** True when `range` lies inside the document and its text is exactly `text`. */
export function rangeReads(editor: Editor, range: EditRange, text: string): boolean {
  const { doc } = editor.state
  return range.from >= 0 && range.from <= range.to && range.to <= doc.content.size && doc.textBetween(range.from, range.to) === text
}

/** Syncs pending DOM mutations/selection into ProseMirror before a capture-phase shortcut or overlay steals focus. */
export function flushEditorDOM(editor: Editor | null | undefined): void {
  if (!editor || editor.isDestroyed || editor.view.composing) return
  const obs = (editor.view as unknown as { domObserver?: { forceFlush?(): void; flush?(): void } }).domObserver
  obs?.forceFlush?.()
  obs?.flush?.()
}

/** Was der Editor mit Links tun kann; liefert der LinkController. */
export interface EditorLinkHost {
  kind(href: string): LinkKind
  open(href: string, newTab: boolean): void
  menu(editor: Editor, href: string, x: number, y: number): void
  /** Nach getipptem "[["; range umfasst die beiden Klammern */
  trigger(editor: Editor, range: { from: number; to: number }): void
}

export interface NoteEditorHost {
  /** Aktueller Pfad der Notiz (ändert sich beim Umbenennen/Verschieben) */
  getPath(): string
  onChange(): void
  links?: EditorLinkHost
  /** True while the note is a dump list (Erledigt move on check-off) */
  isDumpList?(): boolean
  /** Slash menu hooks of the window's popup */
  slash?: SlashHooks
  /** True while focus mode paragraph dimming is active */
  isFocusDim?(): boolean
  /** True while focus mode typewriter scrolling is active */
  isFocusTypewriter?(): boolean
}

export function createNoteEditor(element: HTMLElement, body: string, host: NoteEditorHost): Editor {
  const resolveImage = (src: string) => {
    if (/^(https?:|data:|blob:|vault:)/i.test(src)) return src
    let decoded = src
    try {
      decoded = decodeURI(src)
    } catch {
      /* ungültige Kodierung – Original verwenden */
    }
    const rel = joinRel(dirOf(host.getPath()), decoded)
    return 'vault://local/' + rel.split('/').map(encodeURIComponent).join('/')
  }

  // With a range (slash `/query`): the range follows every transaction while the files are saved;
  // the first image that saves replaces it in one transaction if it still reads the text it read
  // at the call. Otherwise, and for later images, insert at pos or the selection.
  const insertImages = async (editor: Editor, files: File[], pos?: number, range?: EditRange) => {
    let target: EditRange | null = null
    let text = ''
    const follow = ({ transaction: tr }: { transaction: Transaction }) => {
      if (!target || !tr.docChanged) return
      const from = tr.mapping.mapResult(target.from, 1)
      const to = tr.mapping.mapResult(target.to, -1)
      target = from.deleted || to.deleted ? null : { from: from.pos, to: to.pos }
    }
    const { doc } = editor.state
    if (range && range.from >= 0 && range.from <= range.to && range.to <= doc.content.size) {
      target = range
      text = doc.textBetween(range.from, range.to)
      editor.on('transaction', follow)
    }
    try {
      for (const f of files) {
        try {
          const bytes = new Uint8Array(await f.arrayBuffer())
          const src = await api.saveImage(host.getPath(), bytes, f.name || 'bild.png')
          if (editor.isDestroyed) return
          const node = { type: 'image', attrs: { src, alt: '' } }
          const replace = target && rangeReads(editor, target, text) ? target : null
          target = null
          if (replace) {
            editor
              .chain()
              .focus()
              .command(({ tr }) => (closeHistory(tr), true))
              .insertContentAt(replace, node)
              .run()
          } else if (pos !== undefined) editor.chain().focus().insertContentAt(pos, node).run()
          else editor.chain().focus().insertContent(node).run()
        } catch (err) {
          toast(`Bild konnte nicht gespeichert werden: ${errorText(err)}`, 'error')
        }
      }
    } finally {
      editor.off('transaction', follow)
    }
  }

  const links = host.links
  const imageFiles = (list?: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'))

  const editor: Editor = new Editor({
    element,
    extensions: createExtensions({
      resolveImage,
      linkKind: links && ((href) => links.kind(href)),
      onLinkTrigger: links && ((range) => links.trigger(editor, range)),
      isDumpList: () => host.isDumpList?.() ?? false,
      slash: host.slash,
      isFocusDim: () => host.isFocusDim?.() ?? false,
      isFocusTypewriter: () => host.isFocusTypewriter?.() ?? false
    }),
    editorProps: {
      attributes: { spellcheck: 'true' },
      handlePaste: (_view, event) => {
        const files = imageFiles(event.clipboardData?.files)
        if (!files.length) return false
        void insertImages(editor, files)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const files = imageFiles(event.dataTransfer?.files)
        if (!files.length) return false
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        void insertImages(editor, files, pos)
        return true
      }
    },
    onUpdate: () => host.onChange()
  })
  editor.commands.setContent(body, { contentType: 'markdown', emitUpdate: false })

  if (links) listenForLinks(editor, element, links)
  listenForTables(editor, element, Boolean(links))

  ;(editor as Editor & { insertImages?: unknown }).insertImages = (files: File[], range?: EditRange) => insertImages(editor, files, undefined, range)
  return editor
}

// Links: Klick öffnet (Ctrl+Klick und Mittelklick in neuem Tab), Rechtsklick zeigt das Link-Menü.
function listenForLinks(editor: Editor, element: HTMLElement, links: EditorLinkHost): void {
  const linkOf = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    return a && element.contains(a) ? { a, href: a.getAttribute('href') ?? '' } : null
  }
  element.addEventListener('click', (e) => {
    const l = e.button === 0 && linkOf(e)
    // Markierter Text: der Klick gehört zum Markieren (z. B. Shift+Klick), nicht zum Öffnen
    if (!l || !editor.state.selection.empty) return
    e.preventDefault()
    links.open(l.href, e.ctrlKey || e.metaKey)
  })
  // Mittelklick: kein Autoscroll; preventDefault auch beim auxclick, sonst öffnet der Browser den Link zusätzlich
  element.addEventListener('mousedown', (e) => {
    if (e.button === 1 && linkOf(e)) e.preventDefault()
  })
  element.addEventListener('auxclick', (e) => {
    const l = e.button === 1 && linkOf(e)
    if (!l) return
    e.preventDefault()
    links.open(l.href, true)
  })
  element.addEventListener('contextmenu', (e) => {
    const l = linkOf(e)
    if (!l) return
    e.preventDefault()
    // Cursor in den Link setzen: "Link bearbeiten/entfernen" wirken am Cursor
    let pos: number | undefined
    try {
      pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos
    } catch {
      /* ohne Layout (z. B. ausgeblendet) keine Position */
    }
    pos ??= editor.view.posAtDOM(l.a, 0)
    editor.chain().focus().setTextSelection(pos).run()
    links.menu(editor, l.href, e.clientX, e.clientY)
  })
}

// Tabellen: Rechtsklick in einer Zelle öffnet das Tabellen-Kontextmenü; Links behalten Vorrang.
function listenForTables(editor: Editor, element: HTMLElement, hasLinks: boolean): void {
  element.addEventListener('contextmenu', (e) => {
    const target = e.target as HTMLElement | null
    const cellDom = target?.closest('td, th')
    if (!cellDom || !element.contains(cellDom)) return
    if (hasLinks) {
      const a = target?.closest('a')
      if (a && element.contains(a)) return
    }

    let clickPos: number | undefined
    try {
      clickPos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos
    } catch {
      /* ohne Layout (z. B. ausgeblendet) keine Koordinaten-Position */
    }
    const domPos = editor.view.posAtDOM(cellDom, 0)
    const { doc, selection } = editor.state
    const $cell =
      cellAround(doc.resolve(domPos)) ??
      cellAround(doc.resolve(Math.min(domPos + 1, doc.content.size)))
    if (!$cell) return

    let inCellSelection = false
    if (selection instanceof CellSelection) {
      selection.forEachCell((_node, pos) => {
        if (pos === $cell.pos) inCellSelection = true
      })
    }

    if (!inCellSelection) {
      const currentCell = cellAround(selection.$from)
      const clickInCell = clickPos !== undefined && cellAround(doc.resolve(clickPos))?.pos === $cell.pos
      if (selection instanceof CellSelection || clickInCell || currentCell?.pos !== $cell.pos) {
        const nextSel = clickInCell
          ? TextSelection.create(doc, clickPos!)
          : Selection.near(doc.resolve(Math.min($cell.pos + 1, doc.content.size)), 1)
        editor.view.dispatch(editor.state.tr.setSelection(nextSel))
      }
    }

    const entries = buildTableMenuEntries(editor)
    if (entries.length === 0) return
    e.preventDefault()
    editor.view.focus()
    showMenu(e.clientX, e.clientY, entries)
  })
}

/** Saves and inserts images at the selection; with a range, the first one replaces it (see insertImages). */
export function insertImageFiles(editor: Editor, files: File[], range?: EditRange): void {
  const fn = (editor as Editor & { insertImages?: (f: File[], r?: EditRange) => Promise<void> }).insertImages
  void fn?.(files, range)
}

/** Setzt den Cursor an die Stelle von {{cursor}} (aus Vorlagen) und entfernt den Platzhalter. */
export function placeCursorToken(editor: Editor): boolean {
  const token = '{{cursor}}'
  let from = -1
  editor.state.doc.descendants((node, pos) => {
    if (from >= 0) return false
    if (node.isText && node.text) {
      const i = node.text.indexOf(token)
      if (i >= 0) from = pos + i
    }
    return true
  })
  if (from < 0) return false
  editor.chain().focus().deleteRange({ from, to: from + token.length }).setTextSelection(from).run()
  return true
}
