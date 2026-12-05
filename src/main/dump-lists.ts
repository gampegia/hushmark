// Index aller Dump-Listen im Vault (Cache) und die Reihenfolge/Labels im Auswahlmenü.
// Bewusst ohne Electron- und Dateisystem-Abhängigkeit: die Quelle wird injiziert.
import { GLOBAL_KEY, GLOBAL_LABEL } from '../shared/dump'
import { ASSET_DIR, type DumpListOption } from '../shared/api'
import type { DumpListFile } from './vault'

/** Same hidden rule as the vault's note walk: dot names and the asset folder. */
const isHiddenPath = (p: string): boolean => p.split('/').some((s) => s.startsWith('.') || s.toLowerCase() === ASSET_DIR)

export interface DumpSource {
  notePaths(): string[]
  readDumpInfo(rel: string): DumpListFile | null
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

/** Same order as the file tree. */
export function comparePaths(a: string, b: string): number {
  return collator.compare(a, b)
}

const keyOf = (path: string): string => path.toLowerCase()

export class DumpIndex {
  private cache = new Map<string, DumpListFile>()
  /** Every note path read so far (flagged or not), so refresh() skips known ones. */
  private seen = new Set<string>()

  constructor(private source: DumpSource) {}

  /** Re-reads every note. readDumpInfo skips YAML for notes without a `dump:` line. */
  rescan(): void {
    this.cache.clear()
    this.seen.clear()
    for (const rel of this.source.notePaths()) this.read(rel)
  }

  /**
   * `.md` path: re-read that file. Any other path might be a folder (names may contain dots),
   * so refresh the path set: cached entries at unchanged paths are kept, new paths are read,
   * vanished ones dropped. A folder event cannot change the content of a file at the same path.
   */
  update(changed: string[]): void {
    let refresh = false
    for (const p of changed) {
      if (isHiddenPath(p)) continue
      if (p.toLowerCase().endsWith('.md')) this.read(p)
      else refresh = true
    }
    if (refresh) this.refresh()
  }

  lists(): DumpListFile[] {
    return [...this.cache.values()].sort((a, b) => comparePaths(a.path, b.path))
  }

  global(): DumpListFile | null {
    return this.lists().find((l) => l.kind === 'global') ?? null
  }

  private refresh(): void {
    const oldCache = this.cache
    const oldSeen = this.seen
    this.cache = new Map()
    this.seen = new Set()
    for (const rel of this.source.notePaths()) {
      if (!oldSeen.has(rel)) {
        this.read(rel)
        continue
      }
      this.seen.add(rel)
      const hit = oldCache.get(keyOf(rel))
      if (hit && hit.path === rel) this.cache.set(keyOf(rel), hit)
    }
  }

  private read(rel: string): void {
    this.seen.add(rel)
    const info = this.source.readDumpInfo(rel)
    if (info) this.cache.set(keyOf(rel), info)
    else this.cache.delete(keyOf(rel))
  }
}

/** Name of the folder containing the list; `Notizen` for the vault root. */
function baseLabel(path: string): string {
  const parts = path.split('/')
  return parts.length > 1 ? parts[parts.length - 2] : 'Notizen'
}

/** Allgemein first, then project lists: most recently used first, rest in path order. */
export function buildChooser(lists: DumpListFile[], recent: string[]): DumpListOption[] {
  const projects = lists.filter((l) => l.kind === 'project')
  const counts = new Map<string, number>([[GLOBAL_LABEL.toLowerCase(), 1]])
  for (const l of projects) {
    const b = baseLabel(l.path).toLowerCase()
    counts.set(b, (counts.get(b) ?? 0) + 1)
  }
  const rank = (path: string): number => {
    const i = recent.findIndex((r) => keyOf(r) === keyOf(path))
    return i < 0 ? Number.MAX_SAFE_INTEGER : i
  }
  const sorted = [...projects].sort(
    (a, b) => rank(a.path) - rank(b.path) || comparePaths(a.path, b.path)
  )
  return [
    { key: GLOBAL_KEY, label: GLOBAL_LABEL },
    ...sorted.map((l) => {
      const base = baseLabel(l.path)
      return {
        key: l.path,
        label: (counts.get(base.toLowerCase()) ?? 0) > 1 ? `${base} / ${l.title}` : base
      }
    })
  ]
}
