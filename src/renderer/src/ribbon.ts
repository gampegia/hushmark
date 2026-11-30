// Formatierungsleiste. Neue Buttons: Befehl in commands.ts, dann seine id in GROUPS ergänzen.
import type { Editor } from '@tiptap/core'
import { commandById, tooltip } from './commands'
import { icon, type IconName } from './icons'
import { el } from './ui'
import type { SaveStatus } from './tabs'

interface Button {
  /** command id in commands.ts: icon, tooltip and chain come from there */
  id: string
  text?: string
  active?: (e: Editor) => boolean
}

const GROUPS: Button[][] = [
  [
    { id: 'format.bold', active: (e) => e.isActive('bold') },
    { id: 'format.italic', active: (e) => e.isActive('italic') },
    { id: 'format.strike', active: (e) => e.isActive('strike') },
    { id: 'format.highlight', active: (e) => e.isActive('highlight') }
  ],
  [1, 2, 3].map((level) => ({ id: `format.h${level}`, text: `H${level}`, active: (e: Editor) => e.isActive('heading', { level }) })),
  [
    { id: 'format.bulletList', active: (e) => e.isActive('bulletList') },
    { id: 'format.orderedList', active: (e) => e.isActive('orderedList') },
    { id: 'format.taskList', active: (e) => e.isActive('taskList') }
  ],
  [
    { id: 'format.code', active: (e) => e.isActive('code') },
    { id: 'format.codeBlock', active: (e) => e.isActive('codeBlock') }
  ],
  [
    { id: 'format.quote', active: (e) => e.isActive('blockquote') },
    { id: 'insert.link', active: (e) => e.isActive('link') },
    { id: 'insert.image' },
    { id: 'insert.hr' }
  ]
]

export class Ribbon {
  private buttons: { btn: HTMLButtonElement; def: Button }[] = []
  private status: HTMLElement
  private navBack: HTMLButtonElement
  private navForward: HTMLButtonElement
  editor: Editor | null = null
  /** Link-Picker öffnen (setzt main.ts) */
  onLink: (editor: Editor) => void = () => {}
  onBack: () => void = () => {}
  onForward: () => void = () => {}
  onFocusMode: () => void = () => {}

  constructor(root: HTMLElement) {
    // Zurück/Vor im Verlauf des Tabs
    const nav = (cls: string, ico: IconName, title: string, run: () => void) => {
      const btn = el('button', `rb ${cls}`, icon(ico, 17))
      btn.title = title
      btn.disabled = true
      btn.addEventListener('mousedown', (e) => e.preventDefault())
      btn.addEventListener('click', run)
      root.append(btn)
      return btn
    }
    this.navBack = nav('nav-back', 'arrowLeft', tooltip(commandById('nav.back')), () => this.onBack())
    this.navForward = nav('nav-forward', 'arrowRight', tooltip(commandById('nav.forward')), () => this.onForward())
    GROUPS.forEach((group) => {
      root.append(el('div', 'rb-sep'))
      for (const def of group) {
        const cmd = commandById(def.id)
        const btn = el('button', 'rb', def.text ?? (cmd.icon ? icon(cmd.icon, 17) : ''))
        btn.title = tooltip(cmd)
        btn.addEventListener('mousedown', (e) => e.preventDefault()) // Fokus im Editor behalten
        btn.addEventListener('click', () => this.editor && cmd.edit!(this.editor, { editLink: (e) => this.onLink(e) }))
        root.append(btn)
        this.buttons.push({ btn, def })
      }
    })
    root.append(el('div', 'rb-spacer'))
    this.status = el('span', 'save-status')
    root.append(this.status)
    const focusCmd = commandById('app.focusMode')
    const focusBtn = el('button', 'focus-toggle', icon('focus', 15))
    focusBtn.title = focusCmd.shortcut ? `Fokus-Modus (${focusCmd.shortcut})` : 'Fokus-Modus'
    focusBtn.setAttribute('aria-label', 'Fokus-Modus')
    focusBtn.addEventListener('mousedown', (e) => e.preventDefault())
    focusBtn.addEventListener('click', () => this.onFocusMode())
    root.append(focusBtn)
    this.setStatus('saved')
  }

  setEditor(editor: Editor | null): void {
    this.editor = editor
    this.buttons[0].btn.closest('#ribbon')?.classList.toggle('disabled', !editor)
    this.update()
  }

  setNav(canBack: boolean, canForward: boolean): void {
    this.navBack.disabled = !canBack
    this.navForward.disabled = !canForward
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
      this.onLink(this.editor)
      return true
    }
    if (e.shiftKey && e.code === 'Digit9') {
      this.editor.chain().focus().toggleTaskList().run()
      return true
    }
    return false
  }
}
