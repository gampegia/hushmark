// Lazy incremental semantic index over the vault (no Electron dependency; source is injected).
// Persists rebuildable cache to `.notes/semantic-index.json` via atomicWrite and diffs mtimeMs/size.
import { existsSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { META_DIR, type SemanticSearchHit } from '../shared/api'
import { isHiddenPath } from '../shared/backlinks'
import {
  buildDerivedSemanticIndex,
  buildSemanticNoteRecord,
  createEmptySemanticIndexData,
  isValidSemanticIndexData,
  searchSemanticIndex,
  type DerivedSemanticIndex,
  type SemanticIndexData
} from '../shared/semantic-search'
import { atomicWrite } from './atomic'
import { extractTitleAndBodyFast } from './frontmatter'

export interface SemanticIndexSource {
  readonly root?: string
  notePaths(): string[]
  statNote(rel: string): { mtimeMs: number; size: number } | null
  readNoteRaw(rel: string): string | null
}

export interface SemanticIndexOptions {
  cacheFile?: string | null
  persistDelayMs?: number
}

const keyOf = (path: string): string => path.toLowerCase()

export class SemanticIndex {
  private data: SemanticIndexData = createEmptySemanticIndexData()
  private derived: DerivedSemanticIndex | null = null
  private initialized = false
  private dirty = false
  private saveTimer: NodeJS.Timeout | undefined
  private readonly cacheFile: string | null
  private readonly persistDelayMs: number

  constructor(private source: SemanticIndexSource, options: SemanticIndexOptions = {}) {
    this.cacheFile =
      options.cacheFile !== undefined
        ? options.cacheFile
        : source.root
          ? join(source.root, META_DIR, 'semantic-index.json')
          : null
    this.persistDelayMs = options.persistDelayMs ?? 500
  }

  /** Queries the vault semantically, lazily loading and diffing the cache on the first query. */
  search(query: string, limit?: number): SemanticSearchHit[] {
    if (!query.trim()) return []
    if (!this.initialized) this.init()
    if (this.derived === null) this.derived = buildDerivedSemanticIndex(this.data)
    return searchSemanticIndex(this.data, this.derived, query, limit)
  }

  /**
   * Incrementally updates cached entries. Early-returns before initialization so startup saves or
   * watcher events never trigger a scan; `.md` paths re-read that file, folders refresh the path set.
   */
  update(changed: string[]): void {
    if (!this.initialized) return
    let needRefresh = false
    let mutated = false
    for (const p of changed) {
      if (!p || isHiddenPath(p)) continue
      if (p.toLowerCase().endsWith('.md')) {
        this.readIntoCache(p)
        mutated = true
      } else {
        needRefresh = true
      }
    }
    if (needRefresh) {
      this.syncWithVault()
      mutated = true
    }
    if (mutated) {
      this.derived = null
      this.dirty = true
      this.schedulePersist()
    }
  }

  /** Flushes pending cache writes synchronously via atomicWrite (safe during will-quit). */
  flushSync(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    if (!this.initialized || !this.dirty || !this.cacheFile) return
    try {
      atomicWrite(this.cacheFile, JSON.stringify(this.data))
      this.dirty = false
    } catch {
      /* Cache is rebuildable from Markdown files on next startup. */
    }
  }

  private init(): void {
    let loadedClean = false
    if (this.cacheFile && existsSync(this.cacheFile)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(this.cacheFile, 'utf8'))
        if (isValidSemanticIndexData(parsed)) {
          this.data = parsed
          loadedClean = true
        }
      } catch {
        /* Corrupt cache JSON: fall back to a silent rebuild. */
      }
    }
    if (!loadedClean) {
      this.data = createEmptySemanticIndexData()
      this.dirty = true
    }
    const changed = this.syncWithVault()
    this.initialized = true
    this.derived = null
    if (changed || this.dirty) {
      this.dirty = true
      this.schedulePersist()
    }
  }

  private syncWithVault(): boolean {
    const seen = new Set<string>()
    let changed = false

    for (const rel of this.source.notePaths()) {
      if (!rel || isHiddenPath(rel)) continue
      const k = keyOf(rel)
      seen.add(k)
      const st = this.source.statNote(rel)
      if (!st) {
        if (k in this.data.notes) {
          delete this.data.notes[k]
          changed = true
        }
        continue
      }
      const prev = this.data.notes[k]
      if (prev && prev.path === rel && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
        continue
      }
      this.readIntoCache(rel, st)
      changed = true
    }

    for (const k of Object.keys(this.data.notes)) {
      if (!seen.has(k)) {
        delete this.data.notes[k]
        changed = true
      }
    }
    return changed
  }

  private readIntoCache(rel: string, knownStat?: { mtimeMs: number; size: number }): void {
    const k = keyOf(rel)
    if (isHiddenPath(rel)) {
      delete this.data.notes[k]
      return
    }
    const st = knownStat ?? this.source.statNote(rel)
    if (!st) {
      delete this.data.notes[k]
      return
    }
    const raw = this.source.readNoteRaw(rel)
    if (raw === null) {
      delete this.data.notes[k]
      return
    }
    const fileStem = basename(rel, extname(rel))
    const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
    const { title, body } = extractTitleAndBodyFast(raw, fileStem)
    this.data.notes[k] = buildSemanticNoteRecord({
      path: rel,
      title,
      folder,
      body,
      mtimeMs: st.mtimeMs,
      size: st.size
    })
  }

  private schedulePersist(): void {
    if (!this.cacheFile) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.flushSync()
    }, this.persistDelayMs)
    this.saveTimer.unref?.()
  }
}
