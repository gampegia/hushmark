// Note memory: recently opened notes and favorites. Pure state; the UI wires it up.
import { TEMPLATE_DIR } from '../../shared/api'
import type { NoteRef, UiState } from '../../shared/api'

export const RECENT_NOTES_MAX = 20
export const QUICK_RECENT_SHOWN = 8

export interface QuickNote extends NoteRef { star: boolean }
export interface QuickRows { recent: QuickNote[]; favorites: QuickNote[] }

/** Well-formed refs only (non-empty string id, string path), first id wins, at most max */
export function sanitizeRefs(raw: unknown, max = Infinity): NoteRef[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: NoteRef[] = []
  for (const e of raw) {
    if (out.length >= max) break
    if (!e || typeof e !== 'object') continue
    const { id, path } = e as { id?: unknown; path?: unknown }
    if (typeof id !== 'string' || id === '' || typeof path !== 'string' || seen.has(id)) continue
    seen.add(id)
    out.push({ id, path })
  }
  return out
}

/** ref first, earlier copy (same id) removed, at most RECENT_NOTES_MAX */
export function pushNote(list: readonly NoteRef[], ref: NoteRef): NoteRef[] {
  return [{ id: ref.id, path: ref.path }, ...list.filter((x) => x.id !== ref.id)].slice(0, RECENT_NOTES_MAX)
}

/** removes the id when present, else appends ref at the end */
export function toggleFavorite(list: readonly NoteRef[], ref: NoteRef): NoteRef[] {
  return list.some((x) => x.id === ref.id)
    ? list.filter((x) => x.id !== ref.id)
    : [...list, { id: ref.id, path: ref.path }]
}

/** Ctrl+P sections; visible() filters both lists before anything else */
export function quickList(
  recent: readonly NoteRef[], favorites: readonly NoteRef[], activeId: string | null,
  visible: (r: NoteRef) => boolean
): QuickRows {
  const favIds = new Set(favorites.map((f) => f.id))
  const recentShown = recent.filter(visible).filter((r) => r.id !== activeId).slice(0, QUICK_RECENT_SHOWN)
  const favShown = favorites.filter(visible).filter((f) => !recentShown.some((r) => r.id === f.id))
  return {
    recent: recentShown.map((r) => ({ ...r, star: favIds.has(r.id) })),
    favorites: favShown.map((f) => ({ ...f, star: true }))
  }
}

function recordable(tab: { id: string; path: string } | null): tab is { id: string; path: string } {
  return !!tab && tab.id !== '' && !tab.path.startsWith(TEMPLATE_DIR + '/')
}

export class NoteMemory {
  recent: NoteRef[] = []
  favorites: NoteRef[] = []
  onChange: () => void = () => {}
  private missing = new Set<string>()
  private seq = 0
  // Dirty: lists changed since the last applied resolve. dirtyVer lets a resolve in flight tell
  // whether something changed meanwhile (then the flag stays set).
  private dirty = true
  private dirtyVer = 0
  private lastKey: string | null = null

  constructor(private resolver: (refs: NoteRef[]) => Promise<NoteRef[]>) {}

  load(state: Pick<UiState, 'recentNotes' | 'favorites'>): void {
    this.recent = sanitizeRefs(state.recentNotes, RECENT_NOTES_MAX)
    this.favorites = sanitizeRefs(state.favorites)
    this.missing = new Set()
    this.markDirty()
  }

  private markDirty(): void {
    this.dirty = true
    this.dirtyVer++
  }

  record(tab: { id: string; path: string } | null): void {
    if (!recordable(tab) || this.recent[0]?.id === tab.id) return
    this.recent = pushNote(this.recent, { id: tab.id, path: tab.path })
    this.missing.delete(tab.id)
    this.markDirty()
    this.onChange()
  }

  refreshPath(tab: { id: string; path: string } | null): void {
    if (!recordable(tab)) return
    let changed = false
    const upd = (list: NoteRef[]): NoteRef[] =>
      list.map((x) => {
        if (x.id !== tab.id || x.path === tab.path) return x
        changed = true
        return { id: x.id, path: tab.path }
      })
    this.recent = upd(this.recent)
    this.favorites = upd(this.favorites)
    if (changed) { this.markDirty(); this.onChange() }
  }

  isFavorite(id: string): boolean {
    return this.favorites.some((f) => f.id === id)
  }

  toggleFavorite(ref: NoteRef): void {
    this.favorites = toggleFavorite(this.favorites, ref)
    this.markDirty()
    this.onChange()
  }

  removeFavorite(id: string): void {
    if (!this.isFavorite(id)) return
    this.favorites = this.favorites.filter((f) => f.id !== id)
    this.markDirty()
    this.onChange()
  }

  isMissing(id: string): boolean {
    return this.missing.has(id)
  }

  /**
   * Resolve only when the tree's path set (treeKey) or the lists changed since the last applied resolve.
   * Known gap: an external swap of two file names keeps the path set, so a hint can point at the
   * other note until the next path-set change. Accepted.
   */
  async resolveIfChanged(treeKey: string): Promise<void> {
    if (treeKey === this.lastKey && !this.dirty) return
    await this.resolve(treeKey)
  }

  async resolve(treeKey?: string): Promise<void> {
    const my = ++this.seq
    const ver = this.dirtyVer
    const requested = new Map<string, NoteRef>()
    for (const x of [...this.recent, ...this.favorites]) if (!requested.has(x.id)) requested.set(x.id, x)
    if (requested.size === 0) return
    let result: NoteRef[]
    try {
      result = await this.resolver([...requested.values()])
    } catch {
      return
    }
    if (my !== this.seq) return
    if (ver === this.dirtyVer) this.dirty = false
    this.lastKey = treeKey ?? null
    const found = new Map(result.map((x) => [x.id, x.path]))
    let changed = false
    const upd = (list: NoteRef[]): NoteRef[] =>
      list.map((x) => {
        const p = found.get(x.id)
        if (p === undefined || p === x.path) return x
        changed = true
        return { id: x.id, path: p }
      })
    this.recent = upd(this.recent)
    this.favorites = upd(this.favorites)
    const missing = new Set([...requested.keys()].filter((id) => !found.has(id)))
    if (missing.size !== this.missing.size || [...missing].some((id) => !this.missing.has(id))) changed = true
    this.missing = missing
    if (changed) this.onChange()
  }

  private shown(treePaths: ReadonlySet<string>): (r: NoteRef) => boolean {
    return (r) => !this.missing.has(r.id) && treePaths.has(r.path)
  }

  quick(activeId: string | null, treePaths: ReadonlySet<string>): QuickRows {
    return quickList(this.recent, this.favorites, activeId, this.shown(treePaths))
  }

  shownFavorites(treePaths: ReadonlySet<string>): NoteRef[] {
    return this.favorites.filter(this.shown(treePaths))
  }
}
