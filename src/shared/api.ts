// Gemeinsame Typen zwischen Main-Prozess (Dateisystem) und Oberfläche.
// Alle Pfade sind RELATIV zum Notizordner und nutzen "/" als Trenner.
import type { DumpKind } from './dump'
import type { LinkChange } from './link-rewrite'

export interface TreeNode {
  type: 'folder' | 'note'
  /** Anzeigename (Ordnername bzw. Dateiname ohne .md) */
  name: string
  /** Relativer Pfad, z. B. "Arbeit/Alpha/Meeting.md". Wurzel = "" */
  path: string
  children?: TreeNode[]
}

export interface NoteData {
  path: string
  id: string
  title: string
  created: string
  updated: string
  body: string
  /** Gesetzt, wenn die Notiz eine Dump-Liste ist (Frontmatter `dump`) */
  dump?: DumpKind
}

/** Eintrag im Auswahlmenü; key = GLOBAL_KEY oder relativer Pfad der Liste */
export interface DumpListOption {
  key: string
  label: string
}

export interface CreatedDumpList {
  path: string
  created: boolean
}

export interface SaveRequest {
  path: string
  id: string
  title: string
  body: string
}

export interface SaveResult {
  /** Aktueller Pfad (kann sich ändern, wenn die Datei extern verschoben wurde) */
  path: string
  id: string
  updated: string
}

export interface SearchHit {
  path: string
  title: string
  snippet: string
}

export interface CreatedNote {
  path: string
  /** Vorlage enthielt {{cursor}}: Oberfläche setzt den Cursor dorthin */
  hasCursor: boolean
}

export interface UiState {
  tabs: string[]
  active: string | null
  expanded: string[]
  sidebarWidth: number
}

export interface LinkUpdateResult {
  path: string // neuer Pfad der umbenannten/verschobenen Notiz bzw. des Ordners
  change: LinkChange // was verschoben wurde / welcher Titel sich geändert hat
  rewritten: string[] // NEUE Pfade der Notizen, deren Dateitext umgeschrieben wurde
  failed: string[] // NEUE Pfade der Notizen, deren Umschreiben fehlschlug (Links dort bleiben alt)
}

export interface NotesApi {
  getVault(): Promise<string>
  chooseVault(): Promise<string | null>
  listTree(): Promise<TreeNode>
  readNote(path: string): Promise<NoteData>
  saveNote(req: SaveRequest): Promise<SaveResult>
  /** Blockierendes Speichern – nur für Beenden/Herunterfahren */
  saveNoteSync(req: SaveRequest): SaveResult | null
  setTitle(path: string, title: string, previousTitle?: string): Promise<LinkUpdateResult>
  createNote(folder: string, template?: string): Promise<CreatedNote>
  createFolder(parent: string, name: string): Promise<string>
  renameFolder(path: string, name: string): Promise<LinkUpdateResult>
  move(path: string, targetFolder: string): Promise<LinkUpdateResult>
  trash(path: string): Promise<void>
  countNotes(folder: string): Promise<number>
  saveImage(notePath: string, bytes: Uint8Array, fileName: string): Promise<string>
  listTemplates(): Promise<string[]>
  createTemplate(name: string): Promise<string>
  search(query: string): Promise<SearchHit[]>
  findById(id: string): Promise<string | null>
  reveal(path: string): Promise<void>
  openExternal(url: string): Promise<void>
  /** null = nicht verfügbar (Entwicklungsmodus) */
  getAutostart(): Promise<boolean | null>
  setAutostart(on: boolean): Promise<void>
  loadState(): Promise<UiState>
  saveState(state: UiState): Promise<void>
  flushDone(): void
  onTreeChanged(cb: () => void): void
  onExternalChange(cb: (path: string) => void): void
  onFlushRequest(cb: () => void): void
  onOpenNote(cb: (note: CreatedNote) => void): void
}

export const TEMPLATE_DIR = '.templates'
export const ASSET_DIR = '_assets'
export const META_DIR = '.notes'
export const INBOX_DIR = 'Inbox'
