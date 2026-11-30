// Command registry: every action the palette offers, in group order.
// Editor commands carry `edit`, the TipTap chain the toolbar uses too.
// Side effects go through ctx.app, so this module never touches Tabs, Explorer or window.api.
import type { Editor } from '@tiptap/core'
import type { Matchable } from './command-match'
import { dirOf, insertImageFiles } from './editor/note-editor'
import type { IconName } from './icons'
import type { Tab } from './tabs'
import { el } from './ui'

export type CommandGroup = 'Notiz' | 'Navigation' | 'Format' | 'Einfügen' | 'App'
export const GROUP_ORDER: readonly CommandGroup[] = ['Notiz', 'Navigation', 'Format', 'Einfügen', 'App']

export interface EditorHost { editLink(editor: Editor): void }

export interface AppActions extends EditorHost {
  newNote(): void
  newFolder(): void
  templates(): Promise<string[]>
  newNoteFromTemplate(template: string): void
  newTemplate(): void
  renameNote(): void
  deleteNote(): void
  reveal(path: string): void
  createDumpList(folder: string): void
  saveAll(): void
  openSearch(mode: 'title' | 'text'): void
  back(): void
  forward(): void
  cycleTab(dir: 1 | -1): void
  closeTab(): void
  openCapture(): void
  chooseVault(): void
  toggleAutostart(): void
  toggleFavorite(): void
  openRecent(): void
}

export interface CommandContext {
  /** active tab when the palette opened */
  tab: Tab | null
  /** path of the active tab's note in the tree; null for templates or no tab */
  activeNote: string | null
  tabCount: number
  canBack: boolean
  canForward: boolean
  /** null = unsupported */
  autostart: boolean | null
  /** active note is a favorite */
  favorite: boolean
  app: AppActions
}

export interface PickItem extends Matchable { icon?: IconName; run(): void }

export interface Command {
  id: string
  title: string | ((ctx: CommandContext) => string)
  group: CommandGroup
  keywords: readonly string[]
  /** label, e.g. 'Ctrl+Shift+H' */
  shortcut?: string
  /** extra tooltip text */
  hint?: string
  icon?: IconName
  /** Editor commands only: the TipTap chain, shared with the toolbar */
  edit?(editor: Editor, host: EditorHost): void
  available(ctx: CommandContext): boolean
  run(ctx: CommandContext): void
  /** Second palette step (templates); when set, run is not called */
  pick?(ctx: CommandContext): Promise<PickItem[]>
}

export function pickImage(e: Editor): void {
  const input = el('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.multiple = true
  input.onchange = () => insertImageFiles(e, [...(input.files ?? [])])
  input.click()
}

const always = (): boolean => true
const hasTab = (ctx: CommandContext): boolean => ctx.tab !== null
const hasNote = (ctx: CommandContext): boolean => ctx.activeNote !== null

/** Editor command: available with a tab, run applies `edit` to the tab's live editor. */
function editorCmd(c: Omit<Command, 'available' | 'run' | 'edit'> & { edit: NonNullable<Command['edit']> }): Command {
  return {
    ...c,
    available: hasTab,
    run: (ctx) => {
      if (ctx.tab && !ctx.tab.editor.isDestroyed) c.edit(ctx.tab.editor, ctx.app)
    }
  }
}

function cmd(c: Omit<Command, 'available'> & Partial<Pick<Command, 'available'>>): Command {
  return { available: always, ...c }
}

const heading = (level: 1 | 2 | 3): Command =>
  editorCmd({
    id: `format.h${level}`, title: `Überschrift ${level}`, group: 'Format', shortcut: `Ctrl+${level}`,
    keywords: ['heading', 'titel', `h${level}`],
    edit: (e) => e.chain().focus().toggleHeading({ level }).run()
  })

export const COMMANDS: readonly Command[] = [
  // Notiz
  cmd({ id: 'note.new', title: 'Neue Notiz', group: 'Notiz', shortcut: 'Ctrl+N', icon: 'plus', keywords: ['new', 'note', 'erstellen', 'anlegen'], run: (ctx) => ctx.app.newNote() }),
  cmd({
    id: 'note.fromTemplate', title: 'Neue Notiz aus Vorlage …', group: 'Notiz', icon: 'template', keywords: ['template', 'vorlage', 'new'],
    run: () => {},
    pick: async (ctx) => {
      const templates = await ctx.app.templates()
      return [
        ...templates.map((t): PickItem => ({ id: 'template:' + t, title: t, keywords: [], icon: 'template', run: () => ctx.app.newNoteFromTemplate(t) })),
        { id: 'template:new', title: 'Neue Vorlage …', keywords: ['new'], icon: 'plus', run: () => ctx.app.newTemplate() }
      ]
    }
  }),
  cmd({ id: 'note.newFolder', title: 'Neuer Ordner', group: 'Notiz', icon: 'folderPlus', keywords: ['folder', 'new', 'erstellen'], run: (ctx) => ctx.app.newFolder() }),
  cmd({ id: 'note.rename', title: 'Notiz umbenennen', group: 'Notiz', keywords: ['rename', 'titel', 'title'], available: hasNote, run: (ctx) => ctx.app.renameNote() }),
  cmd({ id: 'note.delete', title: 'Notiz löschen', group: 'Notiz', keywords: ['delete', 'entfernen', 'papierkorb', 'trash', 'remove'], available: hasNote, run: (ctx) => ctx.app.deleteNote() }),
  cmd({
    id: 'note.reveal', title: 'Im Explorer zeigen', group: 'Notiz', icon: 'folder', keywords: ['reveal', 'explorer', 'finder', 'ordner', 'show'],
    available: hasNote, run: (ctx) => ctx.activeNote !== null && ctx.app.reveal(ctx.activeNote)
  }),
  cmd({
    id: 'note.favorite', group: 'Notiz', icon: 'star', keywords: ['favorit', 'favorite', 'star', 'stern', 'pin', 'merken'],
    title: (ctx) => (ctx.favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'),
    // a note without an id cannot be stored
    available: (ctx) => ctx.activeNote !== null && !!ctx.tab?.id,
    run: (ctx) => ctx.app.toggleFavorite()
  }),
  cmd({
    id: 'note.dumpList', title: 'Dump-Liste im Ordner der Notiz anlegen', group: 'Notiz', icon: 'listChecks', keywords: ['dump', 'inbox', 'erfassen', 'liste'],
    // main refuses the vault root, the folder menu hides it there too
    available: (ctx) => ctx.activeNote !== null && dirOf(ctx.activeNote) !== '',
    run: (ctx) => ctx.activeNote !== null && ctx.app.createDumpList(dirOf(ctx.activeNote))
  }),
  cmd({ id: 'note.saveAll', title: 'Alles speichern', group: 'Notiz', shortcut: 'Ctrl+S', keywords: ['save', 'speichern'], run: (ctx) => ctx.app.saveAll() }),

  // Navigation
  cmd({ id: 'nav.open', title: 'Notiz öffnen …', group: 'Navigation', shortcut: 'Ctrl+P', icon: 'file', keywords: ['open', 'suchen', 'find', 'quick open'], run: (ctx) => ctx.app.openSearch('title') }),
  cmd({ id: 'nav.recent', title: 'Zuletzt geöffnet …', group: 'Navigation', shortcut: 'Ctrl+P', keywords: ['recent', 'zuletzt', 'verlauf', 'history', 'favoriten', 'wo war ich'], run: (ctx) => ctx.app.openRecent() }),
  cmd({ id: 'nav.search', title: 'Volltextsuche', group: 'Navigation', shortcut: 'Ctrl+Shift+F', icon: 'search', keywords: ['search', 'find', 'suchen', 'text'], run: (ctx) => ctx.app.openSearch('text') }),
  cmd({ id: 'nav.back', title: 'Zurück', group: 'Navigation', shortcut: 'Alt+←', icon: 'arrowLeft', keywords: ['back', 'verlauf', 'history'], available: (ctx) => ctx.canBack, run: (ctx) => ctx.app.back() }),
  cmd({ id: 'nav.forward', title: 'Vorwärts', group: 'Navigation', shortcut: 'Alt+→', icon: 'arrowRight', keywords: ['forward', 'vor', 'verlauf', 'history'], available: (ctx) => ctx.canForward, run: (ctx) => ctx.app.forward() }),
  cmd({ id: 'nav.nextTab', title: 'Nächster Tab', group: 'Navigation', shortcut: 'Ctrl+Tab', keywords: ['next', 'tab', 'wechseln'], available: (ctx) => ctx.tabCount > 1, run: (ctx) => ctx.app.cycleTab(1) }),
  cmd({ id: 'nav.prevTab', title: 'Vorheriger Tab', group: 'Navigation', shortcut: 'Ctrl+Shift+Tab', keywords: ['previous', 'tab', 'wechseln'], available: (ctx) => ctx.tabCount > 1, run: (ctx) => ctx.app.cycleTab(-1) }),
  cmd({ id: 'nav.closeTab', title: 'Tab schliessen', group: 'Navigation', shortcut: 'Ctrl+W', icon: 'x', keywords: ['close', 'tab', 'schliessen'], available: hasTab, run: (ctx) => ctx.app.closeTab() }),

  // Format
  editorCmd({ id: 'format.bold', title: 'Fett', group: 'Format', shortcut: 'Ctrl+B', icon: 'bold', keywords: ['bold', 'strong'], edit: (e) => e.chain().focus().toggleBold().run() }),
  editorCmd({ id: 'format.italic', title: 'Kursiv', group: 'Format', shortcut: 'Ctrl+I', icon: 'italic', keywords: ['italic', 'emphasis'], edit: (e) => e.chain().focus().toggleItalic().run() }),
  editorCmd({ id: 'format.strike', title: 'Durchgestrichen', group: 'Format', shortcut: 'Ctrl+Shift+S', icon: 'strike', keywords: ['strikethrough', 'strike'], edit: (e) => e.chain().focus().toggleStrike().run() }),
  editorCmd({ id: 'format.highlight', title: 'Markieren', group: 'Format', shortcut: 'Ctrl+Shift+H', icon: 'highlight', keywords: ['highlight', 'mark', 'gelb'], edit: (e) => e.chain().focus().toggleHighlight().run() }),
  editorCmd({ id: 'format.code', title: 'Code', group: 'Format', shortcut: 'Ctrl+E', icon: 'code', keywords: ['code', 'inline'], edit: (e) => e.chain().focus().toggleCode().run() }),
  heading(1),
  heading(2),
  heading(3),
  editorCmd({ id: 'format.bulletList', title: 'Aufzählung', group: 'Format', shortcut: 'Ctrl+Shift+8', icon: 'list', keywords: ['bullet', 'list', 'liste'], edit: (e) => e.chain().focus().toggleBulletList().run() }),
  editorCmd({ id: 'format.orderedList', title: 'Nummerierte Liste', group: 'Format', shortcut: 'Ctrl+Shift+7', icon: 'listOrdered', keywords: ['numbered', 'ordered', 'list', 'liste'], edit: (e) => e.chain().focus().toggleOrderedList().run() }),
  editorCmd({ id: 'format.taskList', title: 'Checkliste', group: 'Format', shortcut: 'Ctrl+Shift+9', icon: 'listChecks', keywords: ['checkbox', 'todo', 'task', 'aufgabe'], edit: (e) => e.chain().focus().toggleTaskList().run() }),
  editorCmd({ id: 'format.quote', title: 'Zitat', group: 'Format', shortcut: 'Ctrl+Shift+B', icon: 'quote', keywords: ['quote', 'blockquote'], edit: (e) => e.chain().focus().toggleBlockquote().run() }),
  editorCmd({ id: 'format.codeBlock', title: 'Codeblock', group: 'Format', shortcut: 'Ctrl+Alt+C', icon: 'codeBlock', keywords: ['code block', 'codeblock', 'pre'], edit: (e) => e.chain().focus().toggleCodeBlock().run() }),

  // Einfügen
  editorCmd({ id: 'insert.link', title: 'Link …', group: 'Einfügen', shortcut: 'Ctrl+K', icon: 'link', keywords: ['link', 'url', 'verknüpfung'], edit: (e, host) => host.editLink(e) }),
  editorCmd({ id: 'insert.image', title: 'Bild …', group: 'Einfügen', hint: 'oder einfach Ctrl+V / hineinziehen', icon: 'image', keywords: ['image', 'bild', 'picture', 'foto'], edit: (e) => pickImage(e) }),
  editorCmd({ id: 'insert.hr', title: 'Trennlinie', group: 'Einfügen', icon: 'hr', keywords: ['divider', 'rule', 'hr', 'linie'], edit: (e) => e.chain().focus().setHorizontalRule().run() }),

  // App
  cmd({ id: 'app.capture', title: 'Schnell erfassen', group: 'App', shortcut: 'Ctrl+Alt+N', keywords: ['capture', 'dump', 'inbox', 'quick'], run: (ctx) => ctx.app.openCapture() }),
  cmd({ id: 'app.revealVault', title: 'Notizordner im Explorer öffnen', group: 'App', icon: 'folder', keywords: ['vault', 'ordner', 'explorer'], run: (ctx) => ctx.app.reveal('') }),
  cmd({ id: 'app.chooseVault', title: 'Anderen Notizordner wählen …', group: 'App', keywords: ['vault', 'ordner', 'wechseln', 'switch'], run: (ctx) => ctx.app.chooseVault() }),
  cmd({
    id: 'app.autostart', title: (ctx) => `Mit Windows starten: ${ctx.autostart ? 'an' : 'aus'}`, group: 'App', keywords: ['autostart', 'windows', 'start', 'login'],
    available: (ctx) => ctx.autostart !== null, run: (ctx) => ctx.app.toggleAutostart()
  }),
  cmd({ id: 'app.newTemplate', title: 'Neue Vorlage …', group: 'App', icon: 'template', keywords: ['template', 'vorlage', 'new'], run: (ctx) => ctx.app.newTemplate() })
]

const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]))

/** Throws on an unknown id, so a typo fails at startup, not on click. */
export function commandById(id: string): Command {
  const c = BY_ID.get(id)
  if (!c) throw new Error(`Unknown command: ${id}`)
  return c
}

export function commandTitle(cmd: Command, ctx: CommandContext): string {
  return typeof cmd.title === 'function' ? cmd.title(ctx) : cmd.title
}

/** Toolbar tooltip: static title without a trailing " …", then "(shortcut, hint)". */
export function tooltip(cmd: Command): string {
  const title = typeof cmd.title === 'string' ? cmd.title.replace(/ …$/, '') : cmd.id
  const extra = [cmd.shortcut, cmd.hint].filter(Boolean).join(', ')
  return extra ? `${title} (${extra})` : title
}
