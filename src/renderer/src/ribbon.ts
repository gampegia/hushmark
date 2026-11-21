// Formatierungsleiste. Neue Buttons: einfach einen Eintrag in GROUPS ergänzen.
import type { Editor } from '@tiptap/core'
import { insertImageFiles } from './editor/note-editor'
import { icon, type IconName } from './icons'
import { el, promptDialog } from './ui'
import type { SaveStatus } from './tabs'

interface Button {
  icon?: IconName
  text?: string
  title: string
  run: (e: Editor) => void
  active?: (e: Editor) => boolean
}

async function editLink(e: Editor): Promise<void> {
  const current = (e.getAttributes('link').href as string | undefined) ?? ''
  const url = await promptDialog('Link', current, 'https://…', current ? 'Übernehmen' : 'Einfügen')
  if (url === null) return
  const href = url.trim()
  if (!href) {
    e.chain().focus().extendMarkRange('link').unsetLink().run()
    return
  }
  const full = /^(https?:|mailto:|\.|\/|#)/i.test(href) ? href : `https://${href}`
  if (e.state.selection.empty && !current) {
    e.chain().focus().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href: full } }] }).run()
  } else {
    e.chain().focus().extendMarkRange('link').setLink({ href: full }).run()
  }
}

function pickImage(e: Editor): void {
  const input = el('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.multiple = true
  input.onchange = () => insertImageFiles(e, [...(input.files ?? [])])
  input.click()
}

const GROUPS: Button[][] = [
  [
    { icon: 'bold', title: 'Fett (Ctrl+B)', run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
    { icon: 'italic', title: 'Kursiv (Ctrl+I)', run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
    { icon: 'strike', title: 'Durchgestrichen (Ctrl+Shift+S)', run: (e) => e.chain().focus().toggleStrike().run(), active: (e) => e.isActive('strike') },
    { icon: 'highlight', title: 'Markieren (Ctrl+Shift+H)', run: (e) => e.chain().focus().toggleHighlight().run(), active: (e) => e.isActive('highlight') }
  ],
  [1, 2, 3].map((level) => ({
    text: `H${level}`,
    title: `Überschrift ${level} (Ctrl+${level})`,
    run: (e: Editor) => e.chain().focus().toggleHeading({ level: level as 1 | 2 | 3 }).run(),
    active: (e: Editor) => e.isActive('heading', { level })
  })),
  [
    { icon: 'list', title: 'Aufzählung (Ctrl+Shift+8)', run: (e) => e.chain().focus().toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
    { icon: 'listOrdered', title: 'Nummerierte Liste (Ctrl+Shift+7)', run: (e) => e.chain().focus().toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
    { icon: 'listChecks', title: 'Checkliste (Ctrl+Shift+9)', run: (e) => e.chain().focus().toggleTaskList().run(), active: (e) => e.isActive('taskList') }
  ],
  [
    { icon: 'code', title: 'Code (Ctrl+E)', run: (e) => e.chain().focus().toggleCode().run(), active: (e) => e.isActive('code') },
    { icon: 'codeBlock', title: 'Codeblock (Ctrl+Alt+C)', run: (e) => e.chain().focus().toggleCodeBlock().run(), active: (e) => e.isActive('codeBlock') }
  ],
  [
    { icon: 'quote', title: 'Zitat (Ctrl+Shift+B)', run: (e) => e.chain().focus().toggleBlockquote().run(), active: (e) => e.isActive('blockquote') },
    { icon: 'link', title: 'Link (Ctrl+K) – öffnen mit Ctrl+Klick', run: (e) => void editLink(e), active: (e) => e.isActive('link') },
    { icon: 'image', title: 'Bild einfügen (oder einfach Ctrl+V / hineinziehen)', run: pickImage },
    { icon: 'hr', title: 'Trennlinie', run: (e) => e.chain().focus().setHorizontalRule().run() }
  ]
]

export class Ribbon {
  private buttons: { btn: HTMLButtonElement; def: Button }[] = []
  private status: HTMLElement
  editor: Editor | null = null

  constructor(root: HTMLElement) {
    GROUPS.forEach((group, i) => {
      if (i > 0) root.append(el('div', 'rb-sep'))
      for (const def of group) {
        const btn = el('button', 'rb', def.icon ? icon(def.icon, 17) : def.text)
        btn.title = def.title
        btn.addEventListener('mousedown', (e) => e.preventDefault()) // Fokus im Editor behalten
        btn.addEventListener('click', () => this.editor && def.run(this.editor))
        root.append(btn)
        this.buttons.push({ btn, def })
      }
    })
    root.append(el('div', 'rb-spacer'))
    this.status = el('span', 'save-status')
    root.append(this.status)
    this.setStatus('saved')
  }

  setEditor(editor: Editor | null): void {
    this.editor = editor
    this.buttons[0].btn.closest('#ribbon')?.classList.toggle('disabled', !editor)
    this.update()
  }

  update(): void {
    for (const { btn, def } of this.buttons) btn.classList.toggle('on', !!(this.editor && def.active?.(this.editor)))
  }

  setStatus(s: SaveStatus): void {
    this.status.className = `save-status ${s}`
    this.status.innerHTML =
      s === 'saved' ? `${icon('check', 13)} gespeichert` : s === 'saving' ? 'speichert …' : 'Speichern fehlgeschlagen'
  }

  /** Tastenkürzel, die TipTap nicht selbst hat */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.editor || !(e.ctrlKey || e.metaKey) || e.altKey) return false
    if (!e.shiftKey && ['1', '2', '3'].includes(e.key)) {
      this.editor.chain().focus().toggleHeading({ level: Number(e.key) as 1 | 2 | 3 }).run()
      return true
    }
    if (!e.shiftKey && e.key.toLowerCase() === 'k') {
      void editLink(this.editor)
      return true
    }
    if (e.shiftKey && e.code === 'Digit9') {
      this.editor.chain().focus().toggleTaskList().run()
      return true
    }
    return false
  }
}
