// Erzeugt einen Editor für eine Notiz: Markdown laden, Bilder einfügen, Links per Ctrl+Klick.
import { Editor } from '@tiptap/core'
import { api, errorText, toast } from '../ui'
import { createExtensions } from './extensions'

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

export interface NoteEditorHost {
  /** Aktueller Pfad der Notiz (ändert sich beim Umbenennen/Verschieben) */
  getPath(): string
  onChange(): void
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

  const insertImages = async (editor: Editor, files: File[], pos?: number) => {
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer())
        const src = await api.saveImage(host.getPath(), bytes, f.name || 'bild.png')
        const node = { type: 'image', attrs: { src, alt: '' } }
        if (pos !== undefined) editor.chain().focus().insertContentAt(pos, node).run()
        else editor.chain().focus().insertContent(node).run()
      } catch (err) {
        toast(`Bild konnte nicht gespeichert werden: ${errorText(err)}`, 'error')
      }
    }
  }

  const imageFiles = (list?: FileList | null) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'))

  const editor: Editor = new Editor({
    element,
    extensions: createExtensions({ resolveImage }),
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

  // Links: Ctrl+Klick öffnet im Browser (normaler Klick setzt nur den Cursor)
  element.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a')
    if (!a || !(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    const href = a.getAttribute('href') ?? ''
    if (/^(https?:|mailto:)/i.test(href)) void api.openExternal(href)
    else if (/^www\./i.test(href)) void api.openExternal('https://' + href)
  })

  ;(editor as Editor & { insertImages?: unknown }).insertImages = (files: File[]) => insertImages(editor, files)
  return editor
}

export function insertImageFiles(editor: Editor, files: File[]): void {
  const fn = (editor as Editor & { insertImages?: (f: File[]) => Promise<void> }).insertImages
  void fn?.(files)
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
