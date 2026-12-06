// Command registry: every action the palette offers, in group order.
// Editor commands carry `edit`, the TipTap chain the toolbar uses too.
// Side effects go through ctx.app, so this module never touches Tabs, Explorer or window.api.
import type { ChainedCommands, Editor, JSONContent } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection, TextSelection, type Selection, type Transaction } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Backlink, ExportFormat } from '../../shared/api'
import type { ThemeMode } from '../../shared/theme'
import type { Matchable } from './command-match'
import {
  canAddColumnAfter,
  canAddColumnBefore,
  canAddRowAfter,
  canAddRowBefore,
  canDeleteColumn,
  canDeleteRow,
  canDeleteTable,
  guardedAddColumnAfter,
  guardedAddColumnBefore,
  guardedAddRowAfter,
  guardedAddRowBefore,
  guardedDeleteColumn,
  guardedDeleteRow,
  guardedDeleteTable,
  isInsideTable,
  setColumnAlignment
} from './editor/nodes/table'
import { dirOf, insertImageFiles, rangeReads } from './editor/note-editor'
import { blockInsertAllowed } from './editor/slash'
import type { IconName } from './icons'
import type { SearchMode } from './search'
import type { Tab } from './tabs'
import { el } from './ui'

export type CommandGroup = 'Notiz' | 'Navigation' | 'Format' | 'Einfügen' | 'Tabelle' | 'App'
export const GROUP_ORDER: readonly CommandGroup[] = ['Notiz', 'Navigation', 'Format', 'Einfügen', 'Tabelle', 'App']

/** Document range a command replaces, e.g. the typed `/query` of the slash menu. */
export interface EditRange { from: number; to: number }

export interface EditorHost { editLink(editor: Editor, range?: EditRange): void }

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
  tidyDumpList(path: string): void
  saveAll(): void
  openSearch(mode: SearchMode): void
  back(): void
  forward(): void
  cycleTab(dir: 1 | -1): void
  closeTab(): void
  openCapture(): void
  chooseVault(): void
  toggleAutostart(): void
  toggleFavorite(): void
  openRecent(): void
  toggleFocusMode(): void
  toggleFocusDim(): void
  toggleFocusTypewriter(): void
  setTheme(mode: ThemeMode): void
  openSettings(): void
  backlinks(path: string): Promise<Backlink[]>
  openBacklink(path: string, newTab: boolean): void
  exportNote(format: ExportFormat): void
  folders(): { path: string; name: string }[]
  exportFolder(path: string, format: ExportFormat): void
  openBackupSetup(): void
  runBackupNow(): void
  openBackupRestore(): void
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
  /** focus mode active (chrome hidden) */
  focusMode: boolean
  /** paragraph dimming enabled while focus mode is on */
  focusDim: boolean
  /** typewriter scrolling enabled while focus mode is on */
  focusTypewriter: boolean
  /** active theme preference */
  theme: ThemeMode
  app: AppActions
}

export interface PickItem extends Matchable {
  icon?: IconName
  /** Optional muted secondary text rendered in `.palette-detail` */
  detail?: string
  run(newTab?: boolean): void
}

export interface PickMeta {
  placeholder: string
  empty: string
  error: string
}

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
  /**
   * Editor commands only: the TipTap chain, shared with the toolbar. With `range`, that range is
   * deleted in the same transaction (own undo step). `dry` only asks `editor.can()`, nothing changes.
   * Returns the chain's result.
   */
  edit?(editor: Editor, host: EditorHost, range?: EditRange, dry?: boolean): boolean
  available(ctx: CommandContext): boolean
  run(ctx: CommandContext): void
  /** Second palette step (templates, backlinks); when set, run is not called */
  pick?(ctx: CommandContext): Promise<PickItem[]>
  /** Labels for the second palette step */
  pickMeta?: PickMeta
}

/** File dialog for images; with a range, the first image replaces it (cancel leaves it as typed). */
export function pickImage(e: Editor, range?: EditRange): void {
  const text = range && range.to <= e.state.doc.content.size ? e.state.doc.textBetween(range.from, range.to) : ''
  const input = el('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.multiple = true
  // Forward the range only if it still reads what it read when the dialog opened
  input.onchange = () => insertImageFiles(e, [...(input.files ?? [])], range && rangeReads(e, range, text) ? range : undefined)
  input.click()
}

/**
 * Start of every editor command chain: `editor.chain().focus()`, or `editor.can().chain()` when dry.
 * With a range: close the history group (the typed query stays its own undo step), then delete it.
 */
export function at(editor: Editor, range?: EditRange, dry?: boolean): ChainedCommands {
  // A can() chain is never dispatched, so deleting on its transaction is safe and lets the
  // following commands see the document without the range (stock deleteRange skips it when dry).
  if (dry) return range ? editor.can().chain().command(({ tr }) => (tr.delete(range.from, range.to), true)) : editor.can().chain()
  const chain = editor.chain().focus()
  return range ? chain.command(({ tr }) => (closeHistory(tr), true)).deleteRange(range) : chain
}

/**
 * Inserts a block at the selection, then places the selection in or on it via `select`
 * (given the transaction, the inserted node and its position).
 */
function insertBlock(
  chain: ChainedCommands,
  content: JSONContent,
  select: (tr: Transaction, node: PMNode, pos: number) => Selection
): ChainedCommands {
  let start = 0
  let steps = 0
  return chain
    .command(({ tr }) => {
      start = tr.selection.from
      steps = tr.steps.length
      return true
    })
    .insertContent(content)
    .command(({ tr, dispatch }) => {
      if (!dispatch) return true
      const from = tr.mapping.slice(steps).map(start, -1)
      let found = -1
      tr.doc.nodesBetween(from, tr.doc.content.size, (node, pos) => {
        if (found < 0 && pos >= from && node.type.name === content.type) found = pos
        return found < 0
      })
      if (found < 0) return false
      tr.setSelection(select(tr, tr.doc.nodeAt(found)!, found))
      return true
    })
}

const always = (): boolean => true
const hasTab = (ctx: CommandContext): boolean => ctx.tab !== null
const hasNote = (ctx: CommandContext): boolean => ctx.activeNote !== null
/** Tab, and the selection is not in a table cell, code block or callout title (the block would be lost or break the cell). */
const canInsertBlock = (ctx: CommandContext): boolean =>
  !!ctx.tab && !ctx.tab.editor.isDestroyed && blockInsertAllowed(ctx.tab.editor.state.selection.$from)

/** Editor command: available with a tab, run applies `edit` to the tab's live editor. */
function editorCmd(
  c: Omit<Command, 'available' | 'run' | 'edit'> & { edit: NonNullable<Command['edit']> } & Partial<Pick<Command, 'available'>>
): Command {
  return {
    available: hasTab,
    ...c,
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
    id: `format.h${level}`, title: `Überschrift ${level}`, group: 'Format', shortcut: `Ctrl+${level}`, icon: `heading${level}`,
    keywords: ['heading', 'titel', `h${level}`],
    edit: (e, _h, r, dry) => at(e, r, dry).toggleHeading({ level }).run()
  })

export const COMMANDS: readonly Command[] = [
  // Notiz
  cmd({ id: 'note.new', title: 'Neue Notiz', group: 'Notiz', shortcut: 'Ctrl+N', icon: 'plus', keywords: ['new', 'note', 'erstellen', 'anlegen'], run: (ctx) => ctx.app.newNote() }),
  cmd({
    id: 'note.fromTemplate', title: 'Neue Notiz aus Vorlage …', group: 'Notiz', icon: 'template', keywords: ['template', 'vorlage', 'new'],
    run: () => {},
    pickMeta: {
      placeholder: 'Vorlage wählen …',
      empty: 'Keine Vorlagen vorhanden',
      error: 'Vorlagen konnten nicht geladen werden'
    },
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
    id: 'note.exportPdf', title: 'Als PDF exportieren …', group: 'Notiz', icon: 'download',
    keywords: ['export', 'exportieren', 'pdf', 'drucken', 'print', 'speichern', 'save', 'teilen', 'share'],
    available: hasNote, run: (ctx) => ctx.app.exportNote('pdf')
  }),
  cmd({
    id: 'note.exportHtml', title: 'Als HTML exportieren …', group: 'Notiz', icon: 'download',
    keywords: ['export', 'exportieren', 'html', 'web', 'seite', 'page', 'speichern', 'save'],
    available: hasNote, run: (ctx) => ctx.app.exportNote('html')
  }),
  cmd({
    id: 'folder.exportPdf', title: 'Ordner als PDF exportieren …', group: 'Notiz', icon: 'download',
    keywords: ['ordner', 'folder', 'export', 'exportieren', 'pdf', 'drucken', 'print', 'alle', 'all', 'batch', 'vault'],
    run: () => {},
    pickMeta: {
      placeholder: 'Ordner für PDF-Export wählen …',
      empty: 'Keine Ordner vorhanden',
      error: 'Ordner konnten nicht geladen werden'
    },
    pick: async (ctx) => [
      {
        id: 'folder-pdf:',
        title: 'Gesamter Notizordner',
        keywords: ['alle', 'all', 'vault', 'root', 'notizen'],
        icon: 'folder',
        run: () => ctx.app.exportFolder('', 'pdf')
      },
      ...ctx.app.folders().map((f): PickItem => ({
        id: 'folder-pdf:' + f.path,
        title: f.name,
        detail: f.path.includes('/') ? dirOf(f.path) : undefined,
        keywords: [f.path],
        icon: 'folder',
        run: () => ctx.app.exportFolder(f.path, 'pdf')
      }))
    ]
  }),
  cmd({
    id: 'folder.exportHtml', title: 'Ordner als HTML exportieren …', group: 'Notiz', icon: 'download',
    keywords: ['ordner', 'folder', 'export', 'exportieren', 'html', 'web', 'seite', 'alle', 'all', 'batch', 'vault'],
    run: () => {},
    pickMeta: {
      placeholder: 'Ordner für HTML-Export wählen …',
      empty: 'Keine Ordner vorhanden',
      error: 'Ordner konnten nicht geladen werden'
    },
    pick: async (ctx) => [
      {
        id: 'folder-html:',
        title: 'Gesamter Notizordner',
        keywords: ['alle', 'all', 'vault', 'root', 'notizen'],
        icon: 'folder',
        run: () => ctx.app.exportFolder('', 'html')
      },
      ...ctx.app.folders().map((f): PickItem => ({
        id: 'folder-html:' + f.path,
        title: f.name,
        detail: f.path.includes('/') ? dirOf(f.path) : undefined,
        keywords: [f.path],
        icon: 'folder',
        run: () => ctx.app.exportFolder(f.path, 'html')
      }))
    ]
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
  cmd({
    id: 'dump.tidy', title: 'Dump-Liste aufräumen …', group: 'Notiz', icon: 'sparkles',
    keywords: ['dump', 'tidy', 'aufräumen', 'aufraeumen', 'ai', 'ki', 'claude', 'ordnen', 'sortieren', 'liste'],
    available: (ctx) => ctx.activeNote !== null && ctx.tab?.dump != null,
    run: (ctx) => ctx.activeNote !== null && ctx.app.tidyDumpList(ctx.activeNote)
  }),
  cmd({ id: 'note.saveAll', title: 'Alles speichern', group: 'Notiz', shortcut: 'Ctrl+S', keywords: ['save', 'speichern'], run: (ctx) => ctx.app.saveAll() }),

  // Navigation
  cmd({ id: 'nav.open', title: 'Notiz öffnen …', group: 'Navigation', shortcut: 'Ctrl+P', icon: 'file', keywords: ['open', 'suchen', 'find', 'quick open'], run: (ctx) => ctx.app.openSearch('title') }),
  cmd({ id: 'nav.recent', title: 'Zuletzt geöffnet …', group: 'Navigation', shortcut: 'Ctrl+P', keywords: ['recent', 'zuletzt', 'verlauf', 'history', 'favoriten', 'wo war ich'], run: (ctx) => ctx.app.openRecent() }),
  cmd({ id: 'nav.search', title: 'Volltextsuche', group: 'Navigation', shortcut: 'Ctrl+Shift+F', icon: 'search', keywords: ['search', 'find', 'suchen', 'text'], run: (ctx) => ctx.app.openSearch('text') }),
  cmd({
    id: 'nav.semanticSearch',
    title: 'Semantische Suche …',
    group: 'Navigation',
    icon: 'search',
    keywords: ['semantic', 'semantisch', 'thema', 'topic', 'frage', 'question', 'bedeutung', 'meaning', 'konzept', 'concept', 'synonym', 'suchen', 'search'],
    run: (ctx) => ctx.app.openSearch('semantic')
  }),
  cmd({
    id: 'nav.backlinks',
    title: 'Rückverweise …',
    group: 'Navigation',
    icon: 'link',
    keywords: ['backlinks', 'rückverweise', 'verlinkt', 'eingehend', 'links', 'references', 'incoming'],
    available: hasNote,
    run: () => {},
    pickMeta: {
      placeholder: 'Rückverweise durchsuchen …',
      empty: 'Keine Rückverweise',
      error: 'Rückverweise konnten nicht geladen werden'
    },
    pick: async (ctx) => {
      if (!ctx.activeNote) return []
      const list = await ctx.app.backlinks(ctx.activeNote)
      return list.map((b): PickItem => {
        const folder = dirOf(b.path)
        const detail = [folder, b.snippet].filter(Boolean).join(' · ')
        return {
          id: 'backlink:' + b.path,
          title: b.title,
          detail: detail || undefined,
          keywords: [folder, b.snippet].filter(Boolean),
          icon: 'file',
          run: (newTab = false) => ctx.app.openBacklink(b.path, newTab)
        }
      })
    }
  }),
  cmd({ id: 'nav.back', title: 'Zurück', group: 'Navigation', shortcut: 'Alt+←', icon: 'arrowLeft', keywords: ['back', 'verlauf', 'history'], available: (ctx) => ctx.canBack, run: (ctx) => ctx.app.back() }),
  cmd({ id: 'nav.forward', title: 'Vorwärts', group: 'Navigation', shortcut: 'Alt+→', icon: 'arrowRight', keywords: ['forward', 'vor', 'verlauf', 'history'], available: (ctx) => ctx.canForward, run: (ctx) => ctx.app.forward() }),
  cmd({ id: 'nav.nextTab', title: 'Nächster Tab', group: 'Navigation', shortcut: 'Ctrl+Tab', keywords: ['next', 'tab', 'wechseln'], available: (ctx) => ctx.tabCount > 1, run: (ctx) => ctx.app.cycleTab(1) }),
  cmd({ id: 'nav.prevTab', title: 'Vorheriger Tab', group: 'Navigation', shortcut: 'Ctrl+Shift+Tab', keywords: ['previous', 'tab', 'wechseln'], available: (ctx) => ctx.tabCount > 1, run: (ctx) => ctx.app.cycleTab(-1) }),
  cmd({ id: 'nav.closeTab', title: 'Tab schliessen', group: 'Navigation', shortcut: 'Ctrl+W', icon: 'x', keywords: ['close', 'tab', 'schliessen'], available: hasTab, run: (ctx) => ctx.app.closeTab() }),

  // Format
  editorCmd({ id: 'format.bold', title: 'Fett', group: 'Format', shortcut: 'Ctrl+B', icon: 'bold', keywords: ['bold', 'strong'], edit: (e, _h, r, dry) => at(e, r, dry).toggleBold().run() }),
  editorCmd({ id: 'format.italic', title: 'Kursiv', group: 'Format', shortcut: 'Ctrl+I', icon: 'italic', keywords: ['italic', 'emphasis'], edit: (e, _h, r, dry) => at(e, r, dry).toggleItalic().run() }),
  editorCmd({ id: 'format.strike', title: 'Durchgestrichen', group: 'Format', shortcut: 'Ctrl+Shift+S', icon: 'strike', keywords: ['strikethrough', 'strike'], edit: (e, _h, r, dry) => at(e, r, dry).toggleStrike().run() }),
  editorCmd({ id: 'format.highlight', title: 'Markieren', group: 'Format', shortcut: 'Ctrl+Shift+H', icon: 'highlight', keywords: ['highlight', 'mark', 'gelb'], edit: (e, _h, r, dry) => at(e, r, dry).toggleHighlight().run() }),
  editorCmd({ id: 'format.code', title: 'Code', group: 'Format', shortcut: 'Ctrl+E', icon: 'code', keywords: ['code', 'inline'], edit: (e, _h, r, dry) => at(e, r, dry).toggleCode().run() }),
  heading(1),
  heading(2),
  heading(3),
  editorCmd({ id: 'format.bulletList', title: 'Aufzählung', group: 'Format', shortcut: 'Ctrl+Shift+8', icon: 'list', keywords: ['bullet', 'list', 'liste'], edit: (e, _h, r, dry) => at(e, r, dry).toggleBulletList().run() }),
  editorCmd({ id: 'format.orderedList', title: 'Nummerierte Liste', group: 'Format', shortcut: 'Ctrl+Shift+7', icon: 'listOrdered', keywords: ['numbered', 'ordered', 'list', 'liste'], edit: (e, _h, r, dry) => at(e, r, dry).toggleOrderedList().run() }),
  editorCmd({ id: 'format.taskList', title: 'Checkliste', group: 'Format', shortcut: 'Ctrl+Shift+9', icon: 'listChecks', keywords: ['checkbox', 'todo', 'task', 'aufgabe'], edit: (e, _h, r, dry) => at(e, r, dry).toggleTaskList().run() }),
  editorCmd({ id: 'format.quote', title: 'Zitat', group: 'Format', shortcut: 'Ctrl+Shift+B', icon: 'quote', keywords: ['quote', 'blockquote'], edit: (e, _h, r, dry) => at(e, r, dry).toggleBlockquote().run() }),
  editorCmd({ id: 'format.codeBlock', title: 'Codeblock', group: 'Format', shortcut: 'Ctrl+Alt+C', icon: 'codeBlock', keywords: ['code block', 'codeblock', 'pre'], edit: (e, _h, r, dry) => at(e, r, dry).toggleCodeBlock().run() }),

  // Einfügen
  editorCmd({ id: 'insert.link', title: 'Link …', group: 'Einfügen', shortcut: 'Ctrl+K', icon: 'link', keywords: ['link', 'url', 'verknüpfung'], edit: (e, host, r, dry) => (dry || (r ? host.editLink(e, r) : host.editLink(e)), true) }),
  editorCmd({ id: 'insert.image', title: 'Bild …', group: 'Einfügen', hint: 'oder einfach Ctrl+V / hineinziehen', icon: 'image', keywords: ['image', 'bild', 'picture', 'foto'], edit: (e, _h, r, dry) => (dry || pickImage(e, r), true) }),
  editorCmd({ id: 'insert.hr', title: 'Trennlinie', group: 'Einfügen', icon: 'hr', keywords: ['divider', 'rule', 'hr', 'linie'], edit: (e, _h, r, dry) => at(e, r, dry).setHorizontalRule().run() }),
  editorCmd({
    id: 'insert.table', title: 'Tabelle', group: 'Einfügen', icon: 'table', keywords: ['table', 'tabelle', 'grid', 'raster'],
    available: canInsertBlock,
    edit: (e, _h, r, dry) => at(e, r, dry).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
  }),
  editorCmd({
    id: 'insert.formula', title: 'Formel', group: 'Einfügen', icon: 'sigma', keywords: ['formula', 'formel', 'math', 'latex', 'gleichung'],
    available: canInsertBlock,
    // Selecting the node opens its source field (math view).
    edit: (e, _h, r, dry) =>
      insertBlock(at(e, r, dry), { type: 'blockMath', attrs: { latex: '' } }, (tr, _node, pos) => NodeSelection.create(tr.doc, pos)).run()
  }),
  editorCmd({
    id: 'insert.callout', title: 'Hinweisbox', group: 'Einfügen', icon: 'callout', keywords: ['callout', 'hinweis', 'note', 'box', 'tipp', 'warnung'],
    available: canInsertBlock,
    edit: (e, _h, r, dry) =>
      insertBlock(
        at(e, r, dry),
        { type: 'callout', attrs: { type: 'NOTE' }, content: [{ type: 'calloutTitle' }, { type: 'paragraph' }] },
        // caret in the body paragraph: callout start + 1, past the empty title (2), into the paragraph (+1)
        (tr, node, pos) => TextSelection.create(tr.doc, pos + 1 + node.child(0).nodeSize + 1)
      ).run()
  }),

  // Tabelle
  editorCmd({
    id: 'table.addRowBefore', title: 'Zeile darüber einfügen', group: 'Tabelle', icon: 'plus',
    keywords: ['tabelle', 'table', 'zeile', 'row', 'darüber', 'oben', 'above', 'before', 'einfügen'],
    available: (ctx) => canAddRowBefore(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canAddRowBefore(e) : guardedAddRowBefore(e))
  }),
  editorCmd({
    id: 'table.addRowAfter', title: 'Zeile darunter einfügen', group: 'Tabelle', icon: 'plus',
    keywords: ['tabelle', 'table', 'zeile', 'row', 'darunter', 'unten', 'below', 'after', 'einfügen'],
    available: (ctx) => canAddRowAfter(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canAddRowAfter(e) : guardedAddRowAfter(e))
  }),
  editorCmd({
    id: 'table.deleteRow', title: 'Zeile löschen', group: 'Tabelle', icon: 'x',
    keywords: ['tabelle', 'table', 'zeile', 'row', 'löschen', 'entfernen', 'delete', 'remove'],
    available: (ctx) => canDeleteRow(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canDeleteRow(e) : guardedDeleteRow(e))
  }),
  editorCmd({
    id: 'table.addColumnBefore', title: 'Spalte links einfügen', group: 'Tabelle', icon: 'plus',
    keywords: ['tabelle', 'table', 'spalte', 'column', 'links', 'left', 'before', 'einfügen'],
    available: (ctx) => canAddColumnBefore(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canAddColumnBefore(e) : guardedAddColumnBefore(e))
  }),
  editorCmd({
    id: 'table.addColumnAfter', title: 'Spalte rechts einfügen', group: 'Tabelle', icon: 'plus',
    keywords: ['tabelle', 'table', 'spalte', 'column', 'rechts', 'right', 'after', 'einfügen'],
    available: (ctx) => canAddColumnAfter(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canAddColumnAfter(e) : guardedAddColumnAfter(e))
  }),
  editorCmd({
    id: 'table.deleteColumn', title: 'Spalte löschen', group: 'Tabelle', icon: 'x',
    keywords: ['tabelle', 'table', 'spalte', 'column', 'löschen', 'entfernen', 'delete', 'remove'],
    available: (ctx) => canDeleteColumn(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canDeleteColumn(e) : guardedDeleteColumn(e))
  }),
  editorCmd({
    id: 'table.alignLeft', title: 'Spalte linksbündig', group: 'Tabelle', icon: 'table',
    keywords: ['tabelle', 'table', 'spalte', 'column', 'ausrichtung', 'align', 'links', 'left'],
    available: (ctx) => isInsideTable(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => setColumnAlignment(e, 'left', dry)
  }),
  editorCmd({
    id: 'table.alignCenter', title: 'Spalte zentriert', group: 'Tabelle', icon: 'table',
    keywords: ['tabelle', 'table', 'spalte', 'column', 'ausrichtung', 'align', 'zentriert', 'mitte', 'center'],
    available: (ctx) => isInsideTable(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => setColumnAlignment(e, 'center', dry)
  }),
  editorCmd({
    id: 'table.alignRight', title: 'Spalte rechtsbündig', group: 'Tabelle', icon: 'table',
    keywords: ['tabelle', 'table', 'spalte', 'column', 'ausrichtung', 'align', 'rechts', 'right'],
    available: (ctx) => isInsideTable(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => setColumnAlignment(e, 'right', dry)
  }),
  editorCmd({
    id: 'table.delete', title: 'Tabelle löschen', group: 'Tabelle', icon: 'x',
    keywords: ['tabelle', 'table', 'löschen', 'entfernen', 'delete', 'remove'],
    available: (ctx) => canDeleteTable(ctx.tab?.editor),
    edit: (e, _h, _r, dry) => (dry ? canDeleteTable(e) : guardedDeleteTable(e))
  }),

  // App
  cmd({
    id: 'app.focusMode', group: 'App', shortcut: 'Ctrl+Shift+D', icon: 'focus',
    title: (ctx) => (ctx.focusMode ? 'Fokus-Modus beenden' : 'Fokus-Modus'),
    keywords: ['focus', 'fokus', 'zen', 'ruhe', 'ablenkungsfrei', 'distraction', 'schreiben'],
    run: (ctx) => ctx.app.toggleFocusMode()
  }),
  cmd({
    id: 'app.focusDim', group: 'App',
    title: (ctx) => `Absatz-Fokus: ${ctx.focusDim ? 'an' : 'aus'}`,
    keywords: ['absatz', 'dim', 'dimmen', 'paragraph', 'fokus', 'focus', 'hervorheben'],
    available: (ctx) => ctx.focusMode,
    run: (ctx) => ctx.app.toggleFocusDim()
  }),
  cmd({
    id: 'app.focusTypewriter', group: 'App',
    title: (ctx) => `Schreibmaschinen-Modus: ${ctx.focusTypewriter ? 'an' : 'aus'}`,
    keywords: ['typewriter', 'schreibmaschine', 'zentrieren', 'center', 'scroll', 'scrollen', 'fokus', 'focus'],
    available: (ctx) => ctx.focusMode,
    run: (ctx) => ctx.app.toggleFocusTypewriter()
  }),
  cmd({
    id: 'app.themeSystem', group: 'App', icon: 'monitor',
    title: (ctx) => (ctx.theme === 'system' ? 'Design: System (aktiv)' : 'Design: System'),
    keywords: ['theme', 'design', 'darstellung', 'system', 'auto', 'modus', 'farbe'],
    run: (ctx) => ctx.app.setTheme('system')
  }),
  cmd({
    id: 'app.themeLight', group: 'App', icon: 'sun',
    title: (ctx) => (ctx.theme === 'light' ? 'Design: Hell (aktiv)' : 'Design: Hell'),
    keywords: ['theme', 'design', 'darstellung', 'light', 'hell', 'tag', 'day', 'modus', 'farbe'],
    run: (ctx) => ctx.app.setTheme('light')
  }),
  cmd({
    id: 'app.themeDark', group: 'App', icon: 'moon',
    title: (ctx) => (ctx.theme === 'dark' ? 'Design: Dunkel (aktiv)' : 'Design: Dunkel'),
    keywords: ['theme', 'design', 'darstellung', 'dark', 'dunkel', 'nacht', 'night', 'modus', 'farbe'],
    run: (ctx) => ctx.app.setTheme('dark')
  }),
  cmd({ id: 'app.capture', title: 'Schnell erfassen', group: 'App', shortcut: 'Ctrl+Alt+N', keywords: ['capture', 'dump', 'inbox', 'quick'], run: (ctx) => ctx.app.openCapture() }),
  cmd({ id: 'app.revealVault', title: 'Notizordner im Explorer öffnen', group: 'App', icon: 'folder', keywords: ['vault', 'ordner', 'explorer'], run: (ctx) => ctx.app.reveal('') }),
  cmd({ id: 'app.chooseVault', title: 'Anderen Notizordner wählen …', group: 'App', keywords: ['vault', 'ordner', 'wechseln', 'switch'], run: (ctx) => ctx.app.chooseVault() }),
  cmd({
    id: 'app.autostart', title: (ctx) => `Mit Windows starten: ${ctx.autostart ? 'an' : 'aus'}`, group: 'App', keywords: ['autostart', 'windows', 'start', 'login'],
    available: (ctx) => ctx.autostart !== null, run: (ctx) => ctx.app.toggleAutostart()
  }),
  cmd({
    id: 'app.backupSetup', title: 'Backup einrichten …', group: 'App', icon: 'backup',
    keywords: ['backup', 'sicherung', 'sichern', 'nas', 'synology', 'webdav', 'google drive', 'einstellungen'],
    run: (ctx) => ctx.app.openBackupSetup()
  }),
  cmd({
    id: 'app.backupNow', title: 'Jetzt sichern', group: 'App', icon: 'backup',
    keywords: ['backup', 'sicherung', 'jetzt', 'sichern', 'snapshot', 'now'],
    run: (ctx) => ctx.app.runBackupNow()
  }),
  cmd({
    id: 'app.backupRestore', title: 'Backup wiederherstellen …', group: 'App', icon: 'backup',
    keywords: ['backup', 'restore', 'wiederherstellen', 'sicherung', 'zurück'],
    run: (ctx) => ctx.app.openBackupRestore()
  }),
  cmd({ id: 'app.newTemplate', title: 'Neue Vorlage …', group: 'App', icon: 'template', keywords: ['template', 'vorlage', 'new'], run: (ctx) => ctx.app.newTemplate() }),
  cmd({
    id: 'app.settings',
    title: 'Einstellungen …',
    group: 'App',
    shortcut: 'Ctrl+,',
    icon: 'settings',
    keywords: ['settings', 'einstellungen', 'preferences', 'config', 'konfiguration', 'shortcuts', 'tastenkürzel', 'diktat', 'whisper', 'integrationen'],
    run: (ctx) => ctx.app.openSettings()
  })
]

/** Slash menu entries for an empty query, in this order. */
export const SLASH_IDS: readonly string[] = [
  'format.h1', 'format.h2', 'format.h3', 'format.bulletList', 'format.orderedList', 'format.taskList', 'format.quote',
  'insert.callout', 'format.codeBlock', 'insert.formula', 'insert.table', 'insert.hr', 'insert.link', 'insert.image'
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
