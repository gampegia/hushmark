// Gemeinsame Typen zwischen Main-Prozess (Dateisystem) und Oberfläche.
// Alle Pfade sind RELATIV zum Notizordner und nutzen "/" als Trenner.
import type { DumpKind } from './dump'
import type { LinkChange } from './link-rewrite'
import type { ThemeMode } from './theme'

export type { ThemeMode } from './theme'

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

/** What the capture window shows when it opens. */
export interface CaptureState {
  lists: DumpListOption[]
  /** Index into lists: the restored draft's list, else 0 (Allgemein) */
  selected: number
  text: string
  /** Short German note for the alert line (e.g. the restored draft's list is gone) */
  notice?: string
}

export type SubmitResult = { ok: true } | { ok: false; error: string }

export type TranscribeResult = { ok: true; text: string } | { ok: false; error: string }

export interface DictationConfig {
  command?: string
  modelPath?: string
  language?: string
  argsTemplate?: string[]
}

export interface AppSettings {
  vaultPath: string
  theme: ThemeMode
  focusDim: boolean
  focusTypewriter: boolean
  autostart: boolean | null
  dictation: DictationConfig
}

/** Bridge of the capture window (preload `capture.ts`, exposed as `window.capture`). */
export interface CaptureApi {
  /** 'capture:show': the window is about to be shown */
  onShow(cb: (s: CaptureState) => void): void
  /** send 'capture:draft' */
  saveDraft(text: string, list: string): void
  /** invoke 'capture:submit'; main closes the window on ok */
  submit(text: string, list: string): Promise<SubmitResult>
  /** invoke 'capture:transcribe'; transcribes 16 kHz mono WAV bytes locally */
  transcribe(wavBytes: Uint8Array): Promise<TranscribeResult>
  /** send 'capture:cancel': discard the draft and close */
  cancel(): void
  /** send 'capture:hide': close without touching the draft (Esc while a submit is pending) */
  hide(): void
}

/**
 * Reply of the renderer to `dump-append` (an entry for a list that may be open in a tab).
 * - `not-open`: no tab has the list (or the renderer did not take the entry); main writes the file.
 * - `saved`: a tab took the entry and its save succeeded; main writes nothing.
 * - `save-failed`: a tab took the entry but the save failed; main writes nothing and keeps the draft.
 * Once the entry is in a tab, any error must reply `save-failed`, never `not-open`.
 */
export type TabAppendResult = 'not-open' | 'saved' | 'save-failed'

export interface CreatedDumpList {
  path: string
  created: boolean
}

export interface TidyPreviewResult {
  ok: boolean
  empty?: boolean
  changed?: boolean
  canceled?: boolean
  beforeOpen?: string
  afterOpen?: string
  baseHash?: string
  title?: string
  error?: string
}

export interface TidyApplyRequest {
  path: string
  tidiedOpen: string
  baseHash: string
}

export type TidyApplyResult = ({ ok: true } & SaveResult) | { ok: false; error: string }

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

export interface SemanticSearchHit {
  path: string
  title: string
  score: number
  snippet: string
  heading?: string
  matchedTerms: string[]
}

export interface Backlink {
  path: string
  title: string
  snippet: string
}

export type ExportFormat = 'pdf' | 'html'

export type ExportResult =
  | { ok: true; canceled: true }
  | { ok: true; canceled: false; filePath: string }
  | { ok: false; error: string }

export type FolderExportResult =
  | { ok: true; canceled: true }
  | { ok: true; canceled: false; targetPath: string; noteCount: number }
  | { ok: false; error: string }

export type BackupTargetType = 'folder' | 'webdav'
export type BackupSchedule = 'manual' | 'on-quit' | 'daily'
export type BackupStatusKind = 'idle' | 'ok' | 'offline' | 'error'

export interface DetectedBackupRoot {
  label: string
  path: string
}

export interface BackupConfigPublic {
  enabled: boolean
  targetType: BackupTargetType
  folderPath: string
  webdavUrl: string
  webdavUsername: string
  hasWebdavPassword: boolean
  schedule: BackupSchedule
  retention: number
  encrypt: boolean
  hasPassphrase: boolean
  includeHistory: boolean
}

export interface BackupSaveConfigRequest {
  enabled: boolean
  targetType: BackupTargetType
  folderPath: string
  webdavUrl: string
  webdavUsername: string
  /** Undefined keeps existing secret; empty string clears it; non-empty updates it */
  webdavPassword?: string
  schedule: BackupSchedule
  retention: number
  encrypt: boolean
  /** Undefined keeps existing secret; empty string clears it; non-empty updates it */
  passphrase?: string
  includeHistory: boolean
}

export interface BackupState {
  config: BackupConfigPublic
  status: BackupStatusKind
  lastBackupAt: string | null
  lastError: string | null
  lastFileCount: number | null
  lastBytes: number | null
  running: boolean
  detectedRoots: DetectedBackupRoot[]
  secretsAvailable: boolean
}

export interface BackupSnapshotInfo {
  name: string
  size: number
  createdAt: string
  encrypted: boolean
}

export type BackupTestResult =
  | { ok: true; message: string }
  | { ok: false; offline?: boolean; error: string }

export type BackupRunResult =
  | { ok: true; skipped?: boolean; name?: string; fileCount?: number; totalBytes?: number; pruned?: number }
  | { ok: false; offline?: boolean; error: string }

export type BackupVerifyResult =
  | { ok: true; name: string; fileCount: number; totalBytes: number; encrypted: boolean }
  | { ok: false; error: string }

export type BackupListResult =
  | { ok: true; snapshots: BackupSnapshotInfo[] }
  | { ok: false; offline?: boolean; error: string }

export interface BackupRestoreRequest {
  snapshotName: string
  destinationFolder: string
  passphrase?: string
}

export type BackupRestoreResult =
  | { ok: true; destinationFolder: string; fileCount: number; totalBytes: number }
  | { ok: false; error: string }

export type AppActionEvent =
  | { type: 'open-note'; path: string; hasCursor: boolean; focusTitle: boolean }
  | { type: 'focus-mode' }
  | { type: 'where-was-i' }

export interface CreatedNote {
  path: string
  /** Vorlage enthielt {{cursor}}: Oberfläche setzt den Cursor dorthin */
  hasCursor: boolean
}

/** A note by id; `path` is only the last known path (a hint). */
export interface NoteRef {
  id: string
  path: string
}

export interface UiState {
  tabs: string[]
  active: string | null
  expanded: string[]
  sidebarWidth: number
  /** Command palette: command ids, most recent first */
  recent?: string[]
  /** Recently opened notes, most recent first (capped by the renderer) */
  recentNotes?: NoteRef[]
  /** Favorite notes in the order added */
  favorites?: NoteRef[]
  /** Focus mode: hides sidebar, tabs and toolbar */
  focusMode?: boolean
  /** Paragraph dimming while focus mode is on (default true) */
  focusDim?: boolean
  /** Typewriter scrolling while focus mode is on (default false) */
  focusTypewriter?: boolean
  /** Color theme preference (default 'system') */
  theme?: ThemeMode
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
  /** Existing dump list of the folder, or a new note "Dump" with `dump: true` */
  createDumpList(folder: string): Promise<CreatedDumpList>
  /** Fast prefix check whether a visible note is a dump list */
  isDumpList(path: string): Promise<boolean>
  /** Runs local Claude CLI to preview a tidied open section of a dump list */
  previewTidyDump(path: string): Promise<TidyPreviewResult>
  /** Aborts any in-flight previewTidyDump subprocess */
  cancelTidyDump(): Promise<void>
  /** Applies a previewed tidy result after verifying baseHash and taking a history snapshot */
  applyTidyDump(req: TidyApplyRequest): Promise<TidyApplyResult>
  renameFolder(path: string, name: string): Promise<LinkUpdateResult>
  move(path: string, targetFolder: string): Promise<LinkUpdateResult>
  trash(path: string): Promise<void>
  countNotes(folder: string): Promise<number>
  saveImage(notePath: string, bytes: Uint8Array, fileName: string): Promise<string>
  listTemplates(): Promise<string[]>
  createTemplate(name: string): Promise<string>
  search(query: string): Promise<SearchHit[]>
  semanticSearch(query: string): Promise<SemanticSearchHit[]>
  backlinks(path: string): Promise<Backlink[]>
  exportNote(path: string, format: ExportFormat): Promise<ExportResult>
  exportFolder(folderPath: string, format: ExportFormat): Promise<FolderExportResult>
  findById(id: string): Promise<string | null>
  /** Refs whose note exists, input order, current paths; missing ids left out */
  resolveNotes(refs: NoteRef[]): Promise<NoteRef[]>
  /** Id from one note's head; null when none, missing, hidden or outside the folder */
  noteId(path: string): Promise<string | null>
  reveal(path: string): Promise<void>
  openExternal(url: string): Promise<void>
  /** Shows the capture window (like Ctrl+Alt+N) */
  openCapture(): Promise<void>
  /** null = nicht verfügbar (Entwicklungsmodus) */
  getAutostart(): Promise<boolean | null>
  setAutostart(on: boolean): Promise<void>
  loadState(): Promise<UiState>
  saveState(state: UiState): Promise<void>
  /** Immediately persists and applies nativeTheme.themeSource; returns the normalized mode */
  setTheme(mode: ThemeMode): Promise<ThemeMode>
  getSettings(): Promise<AppSettings>
  setDictationConfig(dictation: DictationConfig): Promise<DictationConfig>
  backupGetState(): Promise<BackupState>
  backupSaveConfig(req: BackupSaveConfigRequest): Promise<BackupState>
  backupPickFolder(): Promise<string | null>
  backupPickRestoreFolder(): Promise<string | null>
  backupTestConnection(draft?: BackupSaveConfigRequest): Promise<BackupTestResult>
  backupRunNow(): Promise<BackupRunResult>
  backupListSnapshots(): Promise<BackupListResult>
  backupVerifyLatest(): Promise<BackupVerifyResult>
  backupRestore(req: BackupRestoreRequest): Promise<BackupRestoreResult>
  flushDone(): void
  onTreeChanged(cb: () => void): void
  onExternalChange(cb: (path: string) => void): void
  onFlushRequest(cb: () => void): void
  onOpenNote(cb: (note: CreatedNote) => void): void
  /** Dispatched external app action (named pipe / CLI `--action`) */
  onAppAction(cb: (action: AppActionEvent) => void): void
  /** Entry for a list that may be open in a tab; the reply goes back as `dump-append-done` */
  onDumpAppend(cb: (path: string, text: string) => Promise<TabAppendResult>): void
}

export const TEMPLATE_DIR = '.templates'
export const ASSET_DIR = '_assets'
export const META_DIR = '.notes'
export const INBOX_DIR = 'Inbox'
