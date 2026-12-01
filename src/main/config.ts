// App-Einstellungen (nicht die Notizen!) in %APPDATA%\Notizen\config.json
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NoteRef, UiState } from '../shared/api'
import { DEFAULT_THEME, normalizeTheme } from '../shared/theme'
import { atomicWrite } from './atomic'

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

export interface Config {
  vaultPath: string
  bounds: Bounds
  ui: UiState
  trayHintShown: boolean
  autostartInitialized: boolean
  capture: CaptureConfig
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
      capture: normalizeCapture(loaded.capture)
    }
  }

  save(): void {
    try {
      atomicWrite(this.file, JSON.stringify(this.data, null, 2))
    } catch (err) {
      console.error('Einstellungen konnten nicht gespeichert werden:', err) // nicht kritisch
    }
  }
}
