// App-Einstellungen (nicht die Notizen!) in %APPDATA%\Notizen\config.json
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BackupSchedule,
  BackupStatusKind,
  BackupTargetType,
  DictationConfig,
  NoteRef,
  UiState
} from '../shared/api'
import { DEFAULT_THEME, normalizeTheme } from '../shared/theme'
import { atomicWrite } from './atomic'

export type { DictationConfig } from '../shared/api'

export interface Bounds {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

/** Unfinished capture; list = DumpListOption.key (GLOBAL_KEY or the list's path). */
export interface CaptureDraft {
  text: string
  list: string
}

export interface CaptureConfig {
  draft: CaptureDraft | null
  /** Project list paths, most recently used first (capped at RECENT_MAX). */
  recent: string[]
}

export interface PersistedBackupConfig {
  enabled: boolean
  targetType: BackupTargetType
  folderPath: string
  webdavUrl: string
  webdavUsername: string
  /** Base64 ciphertext encrypted via SecretStore (Electron safeStorage DPAPI) */
  webdavPasswordEnc?: string
  schedule: BackupSchedule
  retention: number
  encrypt: boolean
  /** Base64 ciphertext encrypted via SecretStore (Electron safeStorage DPAPI) */
  passphraseEnc?: string
  includeHistory: boolean
  lastBackupAt?: string
  lastFingerprint?: string
  lastStatus?: BackupStatusKind
  lastError?: string
  lastFileCount?: number
  lastBytes?: number
}

export const DEFAULT_BACKUP_CONFIG: PersistedBackupConfig = {
  enabled: false,
  targetType: 'folder',
  folderPath: '',
  webdavUrl: '',
  webdavUsername: '',
  schedule: 'manual',
  retention: 14,
  encrypt: false,
  includeHistory: false
}

export interface Config {
  vaultPath: string
  bounds: Bounds
  ui: UiState
  trayHintShown: boolean
  autostartInitialized: boolean
  capture: CaptureConfig
  dictation?: DictationConfig
  backup?: PersistedBackupConfig
}

export const DEFAULT_UI: UiState = {
  tabs: [],
  active: null,
  expanded: [],
  sidebarWidth: 260,
  recent: [],
  recentNotes: [],
  favorites: [],
  focusMode: false,
  focusDim: true,
  focusTypewriter: false,
  theme: DEFAULT_THEME
}

/** Only well-formed refs survive (non-empty string id, string path); first occurrence of an id wins. */
export function noteRefs(raw: unknown): NoteRef[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: NoteRef[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const { id, path } = r as Record<string, unknown>
    if (typeof id !== 'string' || !id || typeof path !== 'string' || seen.has(id)) continue
    seen.add(id)
    out.push({ id, path })
  }
  return out
}

/** UI state after switching the notes folder: defaults, but global lists, focus and theme preferences stay. */
export function uiForNewVault(ui: UiState): UiState {
  return {
    ...DEFAULT_UI,
    recent: ui.recent ?? [],
    recentNotes: ui.recentNotes ?? [],
    favorites: ui.favorites ?? [],
    focusMode: ui.focusMode === true,
    focusDim: ui.focusDim !== false,
    focusTypewriter: ui.focusTypewriter === true,
    theme: normalizeTheme(ui.theme)
  }
}

/** Only string entries survive, so a broken file cannot crash the load. */
function strings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((r): r is string => typeof r === 'string') : []
}

/** Hand-edited or broken values must not break capture: keep only well-typed fields. */
function normalizeCapture(raw: unknown): CaptureConfig {
  const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = c.draft && typeof c.draft === 'object' ? (c.draft as Record<string, unknown>) : null
  return {
    draft: d && typeof d.text === 'string' && typeof d.list === 'string' ? { text: d.text, list: d.list } : null,
    recent: Array.isArray(c.recent) ? c.recent.filter((r): r is string => typeof r === 'string') : []
  }
}

function nonEmptyString(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  return t ? t : undefined
}

/** Keeps only well-typed dictation settings; returns undefined when nothing valid is set. */
export function normalizeDictation(raw: unknown): DictationConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const d = raw as Record<string, unknown>
  const out: DictationConfig = {}
  const command = nonEmptyString(d.command)
  if (command) out.command = command
  const modelPath = nonEmptyString(d.modelPath)
  if (modelPath) out.modelPath = modelPath
  const language = nonEmptyString(d.language)
  if (language) out.language = language
  if (Array.isArray(d.argsTemplate)) {
    const args = d.argsTemplate.filter((a): a is string => typeof a === 'string')
    if (args.length > 0) out.argsTemplate = args
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function normalizeBackupConfig(raw: unknown): PersistedBackupConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_BACKUP_CONFIG }
  const b = raw as Record<string, unknown>
  const targetType: BackupTargetType = b.targetType === 'webdav' ? 'webdav' : 'folder'
  const schedule: BackupSchedule =
    b.schedule === 'on-quit' || b.schedule === 'daily' || b.schedule === 'manual' ? b.schedule : 'manual'
  const rawRet = typeof b.retention === 'number' && Number.isFinite(b.retention) ? Math.round(b.retention) : 14
  const retention = Math.max(1, Math.min(365, rawRet))
  const out: PersistedBackupConfig = {
    enabled: b.enabled === true,
    targetType,
    folderPath: typeof b.folderPath === 'string' ? b.folderPath.trim() : '',
    webdavUrl: typeof b.webdavUrl === 'string' ? b.webdavUrl.trim() : '',
    webdavUsername: typeof b.webdavUsername === 'string' ? b.webdavUsername.trim() : '',
    schedule,
    retention,
    encrypt: b.encrypt === true,
    includeHistory: b.includeHistory === true
  }
  const webdavPasswordEnc = nonEmptyString(b.webdavPasswordEnc)
  if (webdavPasswordEnc) out.webdavPasswordEnc = webdavPasswordEnc
  const passphraseEnc = nonEmptyString(b.passphraseEnc)
  if (passphraseEnc) out.passphraseEnc = passphraseEnc
  const lastBackupAt = nonEmptyString(b.lastBackupAt)
  if (lastBackupAt) out.lastBackupAt = lastBackupAt
  const lastFingerprint = nonEmptyString(b.lastFingerprint)
  if (lastFingerprint) out.lastFingerprint = lastFingerprint
  if (b.lastStatus === 'idle' || b.lastStatus === 'ok' || b.lastStatus === 'offline' || b.lastStatus === 'error') {
    out.lastStatus = b.lastStatus
  }
  const lastError = nonEmptyString(b.lastError)
  if (lastError) out.lastError = lastError
  if (typeof b.lastFileCount === 'number' && Number.isFinite(b.lastFileCount) && b.lastFileCount >= 0) {
    out.lastFileCount = Math.floor(b.lastFileCount)
  }
  if (typeof b.lastBytes === 'number' && Number.isFinite(b.lastBytes) && b.lastBytes >= 0) {
    out.lastBytes = Math.floor(b.lastBytes)
  }
  return out
}

export class ConfigStore {
  private file: string
  data: Config

  /** legacyDir: Einstellungsordner einer früheren App-Version; wird gelesen, solange es noch keine eigene config.json gibt */
  constructor(userDataDir: string, defaultVault: string, legacyDir?: string) {
    this.file = join(userDataDir, 'config.json')
    const legacyFile = legacyDir ? join(legacyDir, 'config.json') : undefined
    const source = existsSync(this.file) ? this.file : legacyFile && existsSync(legacyFile) ? legacyFile : undefined
    const defaults: Config = {
      vaultPath: defaultVault,
      bounds: { width: 1200, height: 800, maximized: false },
      ui: { ...DEFAULT_UI },
      trayHintShown: false,
      autostartInitialized: false,
      capture: { draft: null, recent: [] }
    }
    let loaded: Partial<Config> = {}
    if (source) {
      try {
        loaded = JSON.parse(readFileSync(source, 'utf8'))
      } catch {
        // Kaputte Einstellungen: mit Standardwerten weiter (Notizen sind davon nicht betroffen).
      }
    }
    const dictation = normalizeDictation(loaded.dictation)
    const backup = loaded.backup ? normalizeBackupConfig(loaded.backup) : undefined
    this.data = {
      ...defaults,
      ...loaded,
      ui: {
        ...DEFAULT_UI,
        ...(loaded.ui ?? {}),
        recent: strings(loaded.ui?.recent),
        recentNotes: noteRefs(loaded.ui?.recentNotes),
        favorites: noteRefs(loaded.ui?.favorites),
        focusMode: loaded.ui?.focusMode === true,
        focusDim: loaded.ui?.focusDim !== false,
        focusTypewriter: loaded.ui?.focusTypewriter === true,
        theme: normalizeTheme(loaded.ui?.theme)
      },
      capture: normalizeCapture(loaded.capture),
      dictation,
      backup
    }
    if (!dictation) delete this.data.dictation
    if (!backup) delete this.data.backup
  }

  /** Updates and persists dictation config, keeping any custom argsTemplate if omitted. */
  setDictation(raw: unknown): DictationConfig | undefined {
    const existingArgs = this.data.dictation?.argsTemplate
    const merged =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? { ...(existingArgs ? { argsTemplate: existingArgs } : {}), ...(raw as Record<string, unknown>) }
        : raw
    const next = normalizeDictation(merged)
    if (next) this.data.dictation = next
    else delete this.data.dictation
    this.save()
    return next
  }

  save(): void {
    try {
      atomicWrite(this.file, JSON.stringify(this.data, null, 2))
    } catch (err) {
      console.error('Einstellungen konnten nicht gespeichert werden:', err) // nicht kritisch
    }
  }
}
