// Pure backlink extraction, snippet cleaning, and reverse-index building (no Electron/Node).
// Reuses findLinks and createNoteIndex/resolveLink so backlinks match F1 link rules 100%.
import { ASSET_DIR, type Backlink } from './api'
import { findLinks, type MdLink } from './link-rewrite'
import { createNoteIndex, resolveLink } from './links'

export interface RawNoteLink {
  href: string
  snippet: string
}

export interface NoteLinkEntry {
  path: string
  title: string
  links: RawNoteLink[]
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })
const WINDOW_BEFORE = 45
const WINDOW_AFTER = 95
const WINDOW_MAX = WINDOW_BEFORE + WINDOW_AFTER
const SENTINEL = '\uE000'

/** Same hidden rule as Vault and MCP: dot segments and `_assets` (case-insensitive). */
export function isHiddenPath(path: string): boolean {
  return path.split('/').some((s) => s.startsWith('.') || s.toLowerCase() === ASSET_DIR)
}

/** Pre-filter mirroring links.ts:42-58 so non-.md links never trigger YAML parsing or indexing. */
export function isMdLinkCandidate(href: string): boolean {
  let h = href.trim()
  if (h.startsWith('<') && h.endsWith('>')) h = h.slice(1, -1).trim()
  if (/^(https?:|mailto:|www\.)/i.test(h)) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return false
  const hash = h.indexOf('#')
  const rawPath = hash < 0 ? h : h.slice(0, hash)
  let path: string
  try {
    path = decodeURIComponent(rawPath)
  } catch {
    path = rawPath
  }
  return !!path && /\.md$/i.test(path)
}

const isWs = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11

/** Finds the index right after the closing `)` of a Markdown link given its `hrefEnd`. */
function linkEndAfterHref(s: string, hrefEnd: number): number {
  let j = hrefEnd
  const n = s.length
  const wsStart = j
  while (j < n && isWs(s.charCodeAt(j))) j++
  const q = j < n ? s[j] : ''
  if (j > wsStart && (q === '"' || q === "'" || q === '(')) {
    const closer = q === '(' ? ')' : q
    j++
    while (j < n && s[j] !== closer) {
      j += s[j] === '\\' && j + 1 < n ? 2 : 1
    }
    if (j < n && s[j] === closer) j++
    while (j < n && isWs(s.charCodeAt(j))) j++
  }
  return j < n && s[j] === ')' ? j + 1 : hrefEnd
}

/** Replaces inline Markdown images `![alt](src)` with their `alt` text (skipping escapes & code spans). */
function replaceInlineImages(s: string): string {
  let out = ''
  const n = s.length
  let i = 0
  while (i < n) {
    const c = s[i]
    if (c === '\\') {
      out += s.slice(i, Math.min(n, i + 2))
      i += 2
      continue
    }
    if (c === '`') {
      let ticks = 1
      while (i + ticks < n && s[i + ticks] === '`') ticks++
      const close = s.indexOf('`'.repeat(ticks), i + ticks)
      if (close >= 0) {
        out += s.slice(i, close + ticks)
        i = close + ticks
        continue
      }
      out += s.slice(i, i + ticks)
      i += ticks
      continue
    }
    if (c === '!' && i + 1 < n && s[i + 1] === '[') {
      let j = i + 2
      let depth = 1
      while (j < n && depth > 0) {
        if (s[j] === '\\') {
          j += 2
          continue
        }
        if (s[j] === '[') depth++
        else if (s[j] === ']') depth--
        j++
      }
      if (depth === 0 && j < n && s[j] === '(') {
        const alt = s.slice(i + 2, j - 1)
        let k = j + 1
        while (k < n && isWs(s.charCodeAt(k))) k++
        let ok = false
        if (k < n && s[k] === '<') {
          k++
          while (k < n && s[k] !== '>') k += s[k] === '\\' && k + 1 < n ? 2 : 1
          if (k < n && s[k] === '>') {
            k++
            ok = true
          }
        } else {
          let parens = 0
          while (k < n && !isWs(s.charCodeAt(k))) {
            if (s[k] === '\\' && k + 1 < n) {
              k += 2
              continue
            }
            if (s[k] === '(') parens++
            else if (s[k] === ')') {
              if (parens === 0) break
              parens--
            }
            k++
          }
          ok = parens === 0
        }
        if (ok) {
          const end = linkEndAfterHref(s, k)
          if (end > k && s[end - 1] === ')') {
            out += alt
            i = end
            continue
          }
        }
      }
    }
    out += c
    i++
  }
  return out
}

/** Strips leading blockquote, list, checkbox, and heading prefixes; returns stripped text and char count removed at start. */
function stripBlockPrefix(line: string): { text: string; removedStart: number } {
  const origLen = line.length
  let out = line.trimStart()
  for (;;) {
    const prev = out
    out = out.replace(/^>+[ \t]*/, '')
    out = out.replace(/^(?:[-*+]|\d{1,9}[.)])[ \t]+/, '')
    out = out.replace(/^\[[ xX]\][ \t]+/, '')
    out = out.replace(/^#{1,6}[ \t]+/, '')
    out = out.trimStart()
    if (out === prev) break
  }
  const removedStart = origLen - out.length
  out = out.replace(/[ \t]+#+[ \t]*$/, '')
  return { text: out, removedStart }
}

/** Replaces inline Markdown links using `findLinks`, optionally marking one link at `markStart` with `SENTINEL`. */
function replaceInlineLinks(line: string, markStart = -1): string {
  const links = findLinks(line)
  if (!links.length) return line
  let out = ''
  let cursor = 0
  for (const l of links) {
    const open = l.textStart - 1
    if (open < cursor) continue
    const end = linkEndAfterHref(line, l.hrefEnd)
    out += line.slice(cursor, open)
    if (markStart >= 0 && open === markStart) out += SENTINEL
    out += l.text
    cursor = end
  }
  out += line.slice(cursor)
  return out
}

/** Runs `fn` only on text outside Markdown inline code spans, unwrapping backticks on code spans. */
function transformOutsideCode(s: string, fn: (plain: string) => string): string {
  let out = ''
  let plainStart = 0
  let i = 0
  const n = s.length
  while (i < n) {
    if (s[i] === '\\') {
      i += 2
      continue
    }
    if (s[i] === '`') {
      let ticks = 1
      while (i + ticks < n && s[i + ticks] === '`') ticks++
      const close = s.indexOf('`'.repeat(ticks), i + ticks)
      if (close >= 0) {
        if (i > plainStart) out += fn(s.slice(plainStart, i))
        out += s.slice(i + ticks, close).trim()
        i = close + ticks
        plainStart = i
        continue
      }
      i += ticks
      continue
    }
    i++
  }
  if (plainStart < n) out += fn(s.slice(plainStart))
  return out
}

/** Strips paired inline emphasis/strike/highlight markers and backslash escapes from non-code prose. */
function stripPlainFormatting(s: string): string {
  return s
    .replace(/(?<!\\)\*\*(?!\*)(?=\S)([^\n]*?\S)(?<!\\)\*\*/g, '$1')
    .replace(/(?<![\w\\])__(?!_)(?=\S)([^\n]*?\S)(?<!\\)__(?!\w)/g, '$1')
    .replace(/(?<!\\)~~(?!~)(?=\S)([^\n]*?\S)(?<!\\)~~(?!~)/g, '$1')
    .replace(/(?<![=\\])==(?!=)(?=\S)([^\n]*?\S)(?<!\\)==(?!=)/g, '$1')
    .replace(/(?<!\\)\*(?!\*)(?=\S)([^*\n]*?\S)(?<!\\)\*(?!\*)/g, '$1')
    .replace(/(?<![\w\\])_(?!_)(?=\S)([^_\n]*?\S)(?<!\\)_(?!\w)/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!~=|<>])/g, '$1')
}

/** Cleans inline Markdown syntax (links, images, emphasis, code, highlight, escapes) into plain text. */
function stripInlineText(s: string, markStart = -1): string {
  let out = replaceInlineLinks(s, markStart)
  out = replaceInlineImages(out)
  // Collapse unescaped table pipes to middle dots before unescaping `\|`
  if (/(?<!\\)\|/.test(out)) {
    out = out
      .replace(/^\s*\|\s*/, '')
      .replace(/\s*(?<!\\)\|\s*$/, '')
      .replace(/\s*(?<!\\)\|\s*/g, ' · ')
  }
  out = transformOutsideCode(out, stripPlainFormatting)
  return out.replace(/\s+/g, ' ').trim()
}

/** Extracts a calm 1-line plain-text context snippet around a single Markdown link ('' if bare link only). */
export function extractBacklinkSnippet(markdown: string, link: MdLink): string {
  const lineStart = markdown.lastIndexOf('\n', link.textStart - 1) + 1
  const fullLinkEnd = linkEndAfterHref(markdown, link.hrefEnd)
  const nlAfter = markdown.indexOf('\n', fullLinkEnd)
  const lineEnd = nlAfter < 0 ? markdown.length : nlAfter

  const rawSlice = markdown.slice(lineStart, lineEnd).replace(/\r$/, '')
  // Track target link `[` offset across any `\r?\n` collapsed to spaces (multiline links)
  const beforeLink = rawSlice.slice(0, Math.max(0, link.textStart - 1 - lineStart)).replace(/\r?\n/g, ' ')
  const collapsed = rawSlice.replace(/\r?\n/g, ' ')

  const { text: stripped, removedStart } = stripBlockPrefix(collapsed)
  const canMark = !stripped.includes(SENTINEL)
  const targetStartInStripped = canMark ? beforeLink.length - removedStart : -1

  let cleaned = stripInlineText(stripped, targetStartInStripped)
  let linkPos = -1
  if (canMark) {
    linkPos = cleaned.indexOf(SENTINEL)
    if (linkPos >= 0) cleaned = cleaned.slice(0, linkPos) + cleaned.slice(linkPos + 1)
  }

  const cleanLinkText = stripInlineText(link.text.replace(/\r?\n/g, ' '))
  if (!cleaned || cleaned === cleanLinkText) return ''

  if (cleaned.length <= WINDOW_MAX) return cleaned

  if (linkPos < 0 && cleanLinkText) linkPos = cleaned.indexOf(cleanLinkText)
  if (linkPos < 0) linkPos = 0

  let start = Math.max(0, linkPos - WINDOW_BEFORE)
  if (start > 0) {
    const space = cleaned.indexOf(' ', start)
    if (space > start && space - start <= 12) start = space + 1
  }
  let end = Math.min(cleaned.length, Math.max(start + WINDOW_MAX, linkPos + cleanLinkText.length + WINDOW_AFTER))
  if (end < cleaned.length) {
    const space = cleaned.lastIndexOf(' ', end)
    if (space > start + WINDOW_BEFORE && end - space <= 12) end = space
  }

  const prefix = start > 0 ? '…' : ''
  const suffix = end < cleaned.length ? '…' : ''
  return `${prefix}${cleaned.slice(start, end).trim()}${suffix}`
}

/** Extracts all `.md` link candidates and their cleaned 1-line snippets from a note's Markdown text. */
export function extractRawLinks(markdown: string): RawNoteLink[] {
  if (!markdown.includes('](')) return []
  const out: RawNoteLink[] = []
  for (const link of findLinks(markdown)) {
    if (!isMdLinkCandidate(link.href)) continue
    out.push({ href: link.href, snippet: extractBacklinkSnippet(markdown, link) })
  }
  return out
}

/** Resolves all note entries into a reverse map keyed by lowercase target path. */
export function buildBacklinks(entries: Iterable<NoteLinkEntry>): Map<string, Backlink[]> {
  const visible: NoteLinkEntry[] = []
  for (const e of entries) {
    if (!isHiddenPath(e.path)) visible.push(e)
  }
  const index = createNoteIndex(visible.map((e) => e.path))
  const reverse = new Map<string, Backlink[]>()

  for (const entry of visible) {
    if (!entry.links.length) continue
    const sourceKey = entry.path.toLowerCase()
    const seenTargets = new Set<string>()
    for (const raw of entry.links) {
      const target = resolveLink(raw.href, entry.path, index)
      if (target.kind !== 'note') continue
      const targetKey = target.path.toLowerCase()
      if (targetKey === sourceKey || isHiddenPath(target.path) || seenTargets.has(targetKey)) continue
      seenTargets.add(targetKey)
      let list = reverse.get(targetKey)
      if (!list) {
        list = []
        reverse.set(targetKey, list)
      }
      list.push({ path: entry.path, title: entry.title, snippet: raw.snippet })
    }
  }

  for (const list of reverse.values()) {
    list.sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.path, b.path))
  }
  return reverse
}
