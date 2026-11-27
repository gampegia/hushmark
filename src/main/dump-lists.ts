// Index aller Dump-Listen im Vault (Cache) und die Reihenfolge/Labels im Auswahlmenü.
// Bewusst ohne Electron- und Dateisystem-Abhängigkeit: die Quelle wird injiziert.
import { GLOBAL_KEY, GLOBAL_LABEL } from '../shared/dump'
import type { DumpListOption } from '../shared/api'
import type { DumpListFile } from './vault'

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

  constructor(private source: DumpSource) {}

  /** Re-reads every note. readDumpInfo skips YAML for notes without a `dump:` line. */
  rescan(): void {
    this.cache.clear()
    for (const rel of this.source.notePaths()) this.read(rel)
  }

  /** `.md` path: re-read that file. Path without extension (folder): rescan. Others: ignored. */
  update(changed: string[]): void {
    let rescan = false
    for (const p of changed) {
      const last = p.split('/').pop() ?? p
      if (p.toLowerCase().endsWith('.md')) this.read(p)
      else if (!last.includes('.')) rescan = true
    }
    if (rescan) this.rescan()
  }

  lists(): DumpListFile[] {
    return [...this.cache.values()].sort((a, b) => comparePaths(a.path, b.path))
  }

  global(): DumpListFile | null {
    return this.lists().find((l) => l.kind === 'global') ?? null
  }

  private read(rel: string): void {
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
  const counts = new Map<string, number>([[GLOBAL_LABEL, 1]])
  for (const l of projects) {
    const b = baseLabel(l.path)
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
        label: (counts.get(base) ?? 0) > 1 ? `${base} / ${l.title}` : base
      }
    })
  ]
}
