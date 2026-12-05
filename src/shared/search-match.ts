// Pure, zero-dependency search matching, 5-tier ranking, snippet extraction, and XSS-safe highlighting.
// Shared across main process (Vault.search), renderer (search.ts, command-match.ts), and MCP (search_notes).

export interface ParsedQuery {
  /** Folded, deduplicated whitespace-separated terms in input order. */
  terms: string[]
  /** Folded, whitespace-normalized full query phrase. */
  phrase: string
}

export interface FoldMap {
  folded: string
  /** Maps each UTF-16 code unit index in `folded` to its `[origStart, origEnd)` span in the input string. */
  map: Array<[number, number]>
}

export interface SearchCandidate {
  title: string
  fileStem?: string
  folder?: string
  body?: string
}

export interface SearchScore {
  /** 0: exact title, 1: title prefix, 2: all terms in title, 3: title/folder + body, 4: body-only */
  tier: 0 | 1 | 2 | 3 | 4
  sub1: number
  sub2: number
  sub3: number
  sub4: number
}

const deCollator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })
const PROXIMITY_WINDOW = 120
const MAX_OCCURRENCES_PER_TERM = 200
const SNIPPET_TARGET_LEN = 140
const SNIPPET_LEAD_IN = 40

/** NFD, strip combining marks, lowercase, ß -> ss. */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss')
}

/**
 * Folds text identically to `fold(text)` while tracking `[origStart, origEnd)` per folded UTF-16 code unit.
 * Accurately maps `ß` / `ẞ` -> `ss` expansions and both precomposed and decomposed combining diacritics.
 */
export function foldWithMap(text: string): FoldMap {
  let folded = ''
  const map: Array<[number, number]> = []
  let i = 0
  while (i < text.length) {
    const start = i
    const cp = text.codePointAt(i)!
    i += cp > 0xffff ? 2 : 1
    while (i < text.length) {
      const next = text.charCodeAt(i)
      if (next >= 0x0300 && next <= 0x036f) i++
      else break
    }
    const part = fold(text.slice(start, i))
    if (part.length > 0) {
      folded += part
      for (let k = 0; k < part.length; k++) map.push([start, i])
    }
  }
  return { folded, map }
}

/** Tokenizes a query into deduplicated folded terms and a whitespace-normalized folded phrase. */
export function tokenizeQuery(query: string): ParsedQuery {
  const raw = fold(query).trim().split(/\s+/).filter(Boolean)
  if (raw.length === 0) return { terms: [], phrase: '' }
  const seen = new Set<string>()
  const terms: string[] = []
  for (const t of raw) {
    if (!seen.has(t)) {
      seen.add(t)
      terms.push(t)
    }
  }
  return { terms, phrase: raw.join(' ') }
}

function isWordStart(s: string, pos: number): boolean {
  if (pos <= 0) return true
  const c = s.charCodeAt(pos - 1)
  if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) return false
  if (c < 128) return true
  return !/[\p{L}\p{N}]/u.test(s[pos - 1])
}

function findWordStartMatch(haystack: string, needle: string): number {
  let from = 0
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from)
    if (idx < 0) return -1
    if (isWordStart(haystack, idx)) return idx
    from = idx + 1
  }
  return -1
}

function findTightestSpan(
  foldedBody: string,
  presentTerms: readonly string[],
  phrase: string
): { start: number; end: number; span: number } {
  if (presentTerms.length === 0) return { start: -1, end: -1, span: Infinity }
  if (presentTerms.length === 1) {
    const term = presentTerms[0]
    const ws = findWordStartMatch(foldedBody, term)
    const idx = ws >= 0 ? ws : foldedBody.indexOf(term)
    return idx >= 0 ? { start: idx, end: idx + term.length, span: term.length } : { start: -1, end: -1, span: Infinity }
  }

  // Contiguous phrase match is always optimal when all query terms are present in body
  if (phrase.length > 0) {
    const phraseIdx = foldedBody.indexOf(phrase)
    if (phraseIdx >= 0) {
      return { start: phraseIdx, end: phraseIdx + phrase.length, span: phrase.length }
    }
  }

  const events: Array<{ pos: number; end: number; termIdx: number }> = []
  for (let ti = 0; ti < presentTerms.length; ti++) {
    const term = presentTerms[ti]
    let from = 0
    let count = 0
    while (count < MAX_OCCURRENCES_PER_TERM) {
      const idx = foldedBody.indexOf(term, from)
      if (idx < 0) break
      events.push({ pos: idx, end: idx + term.length, termIdx: ti })
      from = idx + Math.max(1, term.length)
      count++
    }
  }
  events.sort((a, b) => a.pos - b.pos || a.end - b.end)

  const counts = new Int32Array(presentTerms.length)
  const maxEndDeque: number[] = []
  let dqHead = 0
  let covered = 0
  let left = 0
  let bestStart = -1
  let bestEnd = -1
  let bestSpan = Infinity

  for (let right = 0; right < events.length; right++) {
    const r = events[right]
    while (maxEndDeque.length > dqHead && events[maxEndDeque[maxEndDeque.length - 1]].end <= r.end) {
      maxEndDeque.pop()
    }
    maxEndDeque.push(right)
    if (counts[r.termIdx]++ === 0) covered++
    while (covered === presentTerms.length) {
      while (maxEndDeque[dqHead] < left) dqHead++
      const l = events[left]
      const windowEnd = events[maxEndDeque[dqHead]].end
      const span = windowEnd - l.pos
      if (span < bestSpan) {
        bestSpan = span
        bestStart = l.pos
        bestEnd = windowEnd
      }
      if (--counts[l.termIdx] === 0) covered--
      left++
    }
  }

  return { start: bestStart, end: bestEnd, span: bestSpan }
}

/**
 * Matches and scores a candidate note against a parsed query using linear `indexOf` checks (no dynamic regexes).
 * Returns `null` if any query term is absent from title, file stem, folder, and body.
 */
export function scoreSearchCandidate(candidate: SearchCandidate, parsed: ParsedQuery): SearchScore | null {
  if (parsed.terms.length === 0) return null

  const foldedTitle = fold(candidate.title)
  const foldedStem = candidate.fileStem !== undefined ? fold(candidate.fileStem) : foldedTitle
  const foldedFolder = candidate.folder ? fold(candidate.folder) : ''
  const foldedBody = candidate.body ? fold(candidate.body) : ''

  let inTitleCount = 0
  let inTitleOrFolderCount = 0
  let titlePosSum = 0
  let anyPosSum = 0
  const bodyTerms: string[] = []

  for (const term of parsed.terms) {
    const tPos = foldedTitle.indexOf(term)
    const sPos = foldedStem !== foldedTitle ? foldedStem.indexOf(term) : tPos
    const titlePos = tPos >= 0 && sPos >= 0 ? Math.min(tPos, sPos) : tPos >= 0 ? tPos : sPos
    const folderPos = foldedFolder ? foldedFolder.indexOf(term) : -1
    const bodyPos = foldedBody ? foldedBody.indexOf(term) : -1

    if (titlePos < 0 && folderPos < 0 && bodyPos < 0) return null

    if (titlePos >= 0) {
      inTitleCount++
      titlePosSum += titlePos
    }
    if (titlePos >= 0 || folderPos >= 0) {
      inTitleOrFolderCount++
      anyPosSum += titlePos >= 0 ? titlePos : folderPos
    } else {
      anyPosSum += bodyPos
    }
    if (bodyPos >= 0) bodyTerms.push(term)
  }

  // Tier 0: Exact title match
  if (foldedTitle === parsed.phrase || foldedStem === parsed.phrase) {
    return {
      tier: 0,
      sub1: foldedTitle === parsed.phrase ? 0 : 1,
      sub2: 0,
      sub3: 0,
      sub4: 0
    }
  }

  // Tier 1: Title prefix match
  if (foldedTitle.startsWith(parsed.phrase) || foldedStem.startsWith(parsed.phrase)) {
    const titlePrefix = foldedTitle.startsWith(parsed.phrase)
    return {
      tier: 1,
      sub1: titlePrefix ? 0 : 1,
      sub2: titlePrefix ? foldedTitle.length : foldedStem.length,
      sub3: 0,
      sub4: 0
    }
  }

  // Tier 2: All terms in title / file stem
  if (inTitleCount === parsed.terms.length) {
    const phraseInTitle = foldedTitle.includes(parsed.phrase) || foldedStem.includes(parsed.phrase)
    let wordBoundaryMisses = 0
    for (const term of parsed.terms) {
      if (findWordStartMatch(foldedTitle, term) < 0 && findWordStartMatch(foldedStem, term) < 0) {
        wordBoundaryMisses++
      }
    }
    return {
      tier: 2,
      sub1: phraseInTitle ? 0 : 1,
      sub2: wordBoundaryMisses,
      sub3: titlePosSum,
      sub4: foldedTitle.length
    }
  }

  // Tier 3: Title/folder + body match (or title + folder match when body is empty)
  if (inTitleOrFolderCount > 0) {
    const phraseAny =
      foldedTitle.includes(parsed.phrase) ||
      foldedStem.includes(parsed.phrase) ||
      (foldedFolder.length > 0 && foldedFolder.includes(parsed.phrase)) ||
      (foldedBody.length > 0 && foldedBody.includes(parsed.phrase))
    return {
      tier: 3,
      sub1: parsed.terms.length - inTitleOrFolderCount,
      sub2: parsed.terms.length - inTitleCount,
      sub3: phraseAny ? 0 : 1,
      sub4: anyPosSum
    }
  }

  // Tier 4: Body-only match
  const phrasePos = foldedBody.indexOf(parsed.phrase)
  const phraseInBody = phrasePos >= 0
  const { start, span } = findTightestSpan(foldedBody, bodyTerms, parsed.phrase)
  const proximityBucket = span <= PROXIMITY_WINDOW ? 0 : 1
  let wordBoundaryMisses = 0
  for (const term of parsed.terms) {
    if (findWordStartMatch(foldedBody, term) < 0) wordBoundaryMisses++
  }
  return {
    tier: 4,
    sub1: phraseInBody ? 0 : 1,
    sub2: proximityBucket,
    sub3: span,
    sub4: wordBoundaryMisses * 1_000_000 + Math.min(Math.max(0, start), 999_999)
  }
}

/** Deterministic comparator for ranked search hits with German locale tie-breaking. */
export function compareSearchScores(
  a: SearchScore,
  b: SearchScore,
  titleA: string,
  titleB: string,
  pathA: string,
  pathB: string
): number {
  return (
    a.tier - b.tier ||
    a.sub1 - b.sub1 ||
    a.sub2 - b.sub2 ||
    a.sub3 - b.sub3 ||
    a.sub4 - b.sub4 ||
    deCollator.compare(titleA, titleB) ||
    deCollator.compare(pathA, pathB)
  )
}

/** Strips common Markdown syntax and unwraps links/images into plain readable text for snippets. */
function cleanMarkdownSnippet(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[^\n]*/g, ' ')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/^[ \t]*\d+[.)][ \t]+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/==/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function snapStartForward(text: string, start: number, limit: number): number {
  if (start <= 0) return 0
  // If we are already right after whitespace, keep start
  if (/\s/.test(text[start - 1])) return start
  let i = start
  const maxStep = Math.min(limit, start + 24)
  while (i < maxStep && !/\s/.test(text[i])) i++
  if (i >= maxStep) return start
  while (i < maxStep && /\s/.test(text[i])) i++
  return i < limit ? i : start
}

function snapEndBackward(text: string, end: number, minEnd: number): number {
  if (end >= text.length) return text.length
  if (/\s/.test(text[end])) return end
  let i = end
  const minStep = Math.max(minEnd, end - 24)
  while (i > minStep && !/\s/.test(text[i - 1])) i--
  if (i <= minStep) return end
  while (i > minStep && /\s/.test(text[i - 1])) i--
  return i > minEnd ? i : end
}

/**
 * Extracts a ~140-character plain-text snippet anchored on the tightest body match cluster.
 * Returns `''` when no query term matches in `body` (e.g. title- or folder-only hits).
 */
export function extractSnippet(body: string, parsed: ParsedQuery): string {
  if (!body || parsed.terms.length === 0) return ''

  const { folded, map } = foldWithMap(body)
  const presentTerms = parsed.terms.filter((t) => folded.includes(t))
  if (presentTerms.length === 0) return ''

  const phraseInBody = presentTerms.length === parsed.terms.length ? parsed.phrase : ''
  const { start: foldedStart, end: foldedEnd } = findTightestSpan(folded, presentTerms, phraseInBody)
  if (foldedStart < 0 || foldedStart >= map.length) return ''

  const origStart = map[foldedStart][0]
  const origEnd = map[Math.min(Math.max(foldedStart, foldedEnd - 1), map.length - 1)][1]

  // Grab a generous raw slice around the anchor so Markdown stripping leaves enough context
  const rawStartBase = Math.max(0, origStart - SNIPPET_LEAD_IN * 2)
  const rawStart = snapStartForward(body, rawStartBase, origStart)
  const rawEnd = Math.min(body.length, Math.max(origEnd + SNIPPET_TARGET_LEN, rawStart + SNIPPET_TARGET_LEN * 2))

  const cleaned = cleanMarkdownSnippet(body.slice(rawStart, rawEnd))
  if (!cleaned) return ''

  let truncatedStart = rawStart > 0
  let truncatedEnd = rawEnd < body.length

  let finalText = cleaned
  if (cleaned.length > SNIPPET_TARGET_LEN) {
    const cleanMap = foldWithMap(cleaned)
    let foldedAnchor = -1
    if (phraseInBody) foldedAnchor = cleanMap.folded.indexOf(phraseInBody)
    if (foldedAnchor < 0) {
      for (const t of presentTerms) {
        const idx = cleanMap.folded.indexOf(t)
        if (idx >= 0 && (foldedAnchor < 0 || idx < foldedAnchor)) foldedAnchor = idx
      }
    }
    const anchorPos = foldedAnchor >= 0 && foldedAnchor < cleanMap.map.length ? cleanMap.map[foldedAnchor][0] : 0
    let winStart = Math.max(0, anchorPos - SNIPPET_LEAD_IN)
    if (winStart > 0) {
      winStart = snapStartForward(cleaned, winStart, anchorPos)
      truncatedStart = true
    }
    let winEnd = Math.min(cleaned.length, winStart + SNIPPET_TARGET_LEN)
    if (winEnd < cleaned.length) {
      winEnd = snapEndBackward(cleaned, winEnd, Math.min(cleaned.length, anchorPos + 1))
      truncatedEnd = true
    }
    finalText = cleaned.slice(winStart, winEnd).trim()
  }

  if (!finalText) return ''
  return `${truncatedStart ? '…' : ''}${finalText}${truncatedEnd ? '…' : ''}`
}

/**
 * Highlights all query term occurrences in `text` with `<mark>...</mark>`.
 * Maps folded match intervals back to original offsets via `foldWithMap`, merges overlapping
 * or adjacent spans, and escapes every slice with `escapeHtml` so raw HTML can never execute.
 */
export function highlightMatchesHtml(
  text: string,
  query: string,
  escapeHtml: (s: string) => string
): string {
  if (!text) return ''
  const { terms } = tokenizeQuery(query)
  if (terms.length === 0) return escapeHtml(text)

  const { folded, map } = foldWithMap(text)
  const intervals: Array<[number, number]> = []

  for (const term of terms) {
    let from = 0
    while (from <= folded.length - term.length) {
      const idx = folded.indexOf(term, from)
      if (idx < 0) break
      const origStart = map[idx][0]
      const origEnd = map[idx + term.length - 1][1]
      intervals.push([origStart, origEnd])
      from = idx + Math.max(1, term.length)
    }
  }

  if (intervals.length === 0) return escapeHtml(text)

  intervals.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const merged: Array<[number, number]> = [intervals[0]]
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1]
    const cur = intervals[i]
    if (cur[0] <= prev[1]) {
      if (cur[1] > prev[1]) prev[1] = cur[1]
    } else {
      merged.push([cur[0], cur[1]])
    }
  }

  let out = ''
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) out += escapeHtml(text.slice(cursor, start))
    out += `<mark>${escapeHtml(text.slice(start, end))}</mark>`
    cursor = end
  }
  if (cursor < text.length) out += escapeHtml(text.slice(cursor))
  return out
}
