// Command palette: list of recently used command ids, most recent first.
export const RECENT_MAX = 20

/** Keeps only known string ids, first occurrence wins, at most RECENT_MAX. */
export function sanitizeRecent(raw: unknown, known: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const id of raw) {
    if (typeof id === 'string' && known.has(id) && !out.includes(id)) out.push(id)
    if (out.length === RECENT_MAX) break
  }
  return out
}

/** Puts id first, removes its earlier copy, caps at RECENT_MAX. */
export function pushRecent(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, RECENT_MAX)
}
