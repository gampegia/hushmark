// Two-layer lazy incremental backlink index (no Electron dependency; source is injected).
// Layer 1: per-file parsed link entries. Layer 2: lazily built reverse map invalidated on update.
import { basename, extname } from 'node:path'
import type { Backlink } from '../shared/api'
import { buildBacklinks, extractRawLinks, isHiddenPath, type NoteLinkEntry } from '../shared/backlinks'
import { getStr, parseNote } from './frontmatter'

export interface BacklinkSource {
  notePaths(): string[]
  readNoteRaw(rel: string): string | null
}

const keyOf = (path: string): string => path.toLowerCase()
const fallbackTitle = (rel: string): string => basename(rel, extname(rel))

function titleOf(text: string, rel: string): string {
  const { doc } = parseNote(text)
  return getStr(doc, 'title').trim() || fallbackTitle(rel)
}

export class BacklinkIndex {
  private entries = new Map<string, NoteLinkEntry>()
  private reverse: Map<string, Backlink[]> | null = null
  private initialized = false

  constructor(private source: BacklinkSource) {}

  /** Returns all backlinks pointing to `targetPath`, lazily scanning on the first query. */
  forTarget(targetPath: string): Backlink[] {
    if (!targetPath || isHiddenPath(targetPath)) return []
    if (!this.initialized) this.rescan()
    if (this.reverse === null) this.reverse = buildBacklinks(this.entries.values())
    const list = this.reverse.get(keyOf(targetPath))
    return list ? [...list] : []
  }

  /** Re-reads all visible notes from scratch. */
  rescan(): void {
    this.entries.clear()
    for (const rel of this.source.notePaths()) this.read(rel)
    this.initialized = true
    this.reverse = null
  }

  /**
   * Incrementally updates cached entries. Early-returns before initialization so startup saves or
   * watcher events never trigger a scan or partially populate the index.
   * `.md` paths re-read just that file; non-`.md` paths (folders) refresh the path set.
   */
  update(changed: string[]): void {
    if (!this.initialized) return
    let needRefresh = false
    let dirty = false
    for (const p of changed) {
      if (!p || isHiddenPath(p)) continue
      if (p.toLowerCase().endsWith('.md')) {
        this.read(p)
        dirty = true
      } else {
        needRefresh = true
      }
    }
    if (needRefresh) {
      this.refresh()
      dirty = true
    }
    if (dirty) this.reverse = null
  }

  private refresh(): void {
    const old = this.entries
    this.entries = new Map()
    for (const rel of this.source.notePaths()) {
      const k = keyOf(rel)
      const prev = old.get(k)
      if (prev && prev.path === rel) this.entries.set(k, prev)
      else this.read(rel)
    }
  }

  private read(rel: string): void {
    const k = keyOf(rel)
    if (isHiddenPath(rel)) {
      this.entries.delete(k)
      return
    }
    const text = this.source.readNoteRaw(rel)
    if (text === null) {
      this.entries.delete(k)
      return
    }
    const links = extractRawLinks(text)
    // Skip YAML parsing when the note has no .md link candidates (title is only used as a link source).
    const title = links.length ? titleOf(text, rel) : fallbackTitle(rel)
    this.entries.set(k, { path: rel, title, links })
  }
}
