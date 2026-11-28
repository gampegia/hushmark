// Command palette matcher: pure, DOM-free. Filters and orders commands for a query.

export interface Matchable { id: string; title: string; keywords: readonly string[] }

export const RECENT_SHOWN = 5

/** NFD, strip combining marks, lowercase, ß → ss */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss')
}

const NO_MATCH = Infinity

function isSubsequence(t: string, s: string): boolean {
  let i = 0
  for (const ch of s) if (ch === t[i] && ++i === t.length) return true
  return t.length === 0
}

/** Tier of one folded term for one command (lower is better), or NO_MATCH. */
function termTier(t: string, title: string, words: string[], keywords: string[]): number {
  if (title.startsWith(t)) return 0
  if (words.some((w) => w.startsWith(t))) return 1
  if (title.includes(t)) return 2
  if (keywords.some((k) => k.includes(t))) return 3
  if (isSubsequence(t, words.map((w) => w[0]).join(''))) return 4
  return NO_MATCH
}

/** Filters and orders; items must already be in group/registry order. */
export function matchCommands<T extends Matchable>(items: readonly T[], query: string, recent: readonly string[]): T[] {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean)
  const known = new Set(items.map((i) => i.id))

  if (terms.length === 0) {
    const head: string[] = []
    for (const id of recent) {
      if (head.length >= RECENT_SHOWN) break
      if (known.has(id) && !head.includes(id)) head.push(id)
    }
    const byId = new Map(items.map((i) => [i.id, i]))
    const top = head.map((id) => byId.get(id) as T)
    return [...top, ...items.filter((i) => !head.includes(i.id))]
  }

  const scored: { item: T; tier: number; recentIdx: number; idx: number }[] = []
  items.forEach((item, idx) => {
    const title = fold(item.title)
    const words = title.split(/[^a-z0-9]+/).filter(Boolean)
    const keywords = item.keywords.map(fold)
    let tier = 0
    for (const t of terms) {
      tier = Math.max(tier, termTier(t, title, words, keywords))
      if (tier === NO_MATCH) return
    }
    const r = recent.indexOf(item.id)
    scored.push({ item, tier, recentIdx: r < 0 ? Infinity : r, idx })
  })
  scored.sort((a, b) => a.tier - b.tier || (a.recentIdx === b.recentIdx ? 0 : a.recentIdx < b.recentIdx ? -1 : 1) || a.idx - b.idx)
  return scored.map((s) => s.item)
}
