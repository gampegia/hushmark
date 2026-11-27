// Text escaping on save. A character gets a backslash only where leaving it bare would make the
// saved Markdown read back differently (markup, a block marker at a line start, an entity).
// Everything else is written as typed: `->`, `C:\Users`, `snake_case`, `5 * 3`, `H~2~O`, `[[Notiz]]`.

import { scanHtmlBlock, scanHtmlInline } from './html-scan'

/** Where a text run sits. The defaults describe a lone text run in a top-level paragraph. */
export interface EscapeContext {
  /** paragraph: line-start markers matter. heading/cell: one line, no block markers. other: like paragraph, but a footnote definition's first line does not start at column 0. */
  block?: 'paragraph' | 'heading' | 'cell' | 'other'
  /** The paragraph sits in a list item: any `N.` at a line start can start a list. */
  inList?: boolean
  /** The text has a link mark: brackets are always escaped. */
  inLink?: boolean
  /** The run starts at a line start (block start, after a newline or a hard break). */
  lineStart?: boolean
  /** The run starts on the block's first line. */
  firstLine?: boolean
  /** Something else (text with other marks, an inline node) follows in the same block. */
  hasNext?: boolean
  /** Known output character right before / after the run (a mark delimiter, an inline node, a hard break). */
  prevChar?: string
  nextChar?: string
  /** A `*` / `_` that could pair with this run's delimiters exists before / after it in the block. */
  starBefore?: boolean
  starAfter?: boolean
  underBefore?: boolean
  underAfter?: boolean
  /** Start indices of `*` runs to write bare (verified by a re-parse, see starCandidates). */
  bare?: ReadonlySet<number>
}

const ASCII_PUNCT = /[!-/:-@[-`{-~]/
const WHITESPACE = /\s/
const PUNCT = /[\p{P}\p{S}]/u
// Entities that the Markdown parser decodes back into a character (see decodeHtmlEntities).
const ENTITY = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|lt|gt|quot|amp);/
const ENTITY_PREFIX = /^&(?:#[xX]?[0-9a-fA-F]*|[A-Za-z]*)$/
const HIGHLIGHT = /^==(?!\s)[^=]*[^=\s]==/
const HIGHLIGHT_OPEN = /^==[^=\s][^=]*$/
// `[[…]]` note-link pair. Kept escaped when followed by `(` or `[` (would form a link) or
// when the inner text starts with `^` (would form a footnote reference).
const NOTE_LINK = /\[\[([^[\]\n]+)\]\]/g
const CALLOUT = /\[![A-Za-z]+\]/g
/** Stands for neighbouring output whose character is not known. */
export const UNKNOWN = '\uFFFC'
// What makes `<` start raw HTML or an autolink (marked's inline `tag` and `autolink`, the raw HTML scanner).
const AUTOLINK = /^<(?:[A-Za-z][A-Za-z\d.+-]{1,31}:[^\s<>]*|[^\s@<>]+@[^\s@<>]+)>/
const OTHER_HTML = /^<(?:!--|\?[\s\S]*?\?>|![A-Za-z]+\s[\s\S]*?>|!\[CDATA\[)/
const TAG_START = /^<\/?[A-Za-z]/

/** CommonMark flanking of a delimiter run between `prev` and `next` (UNKNOWN: either kind). */
function flanks(prev: string, next: string, under: boolean): { open: boolean; close: boolean } {
  if (prev === UNKNOWN || next === UNKNOWN) {
    const r = { open: false, close: false }
    for (const p of prev === UNKNOWN ? ['a', '.'] : [prev]) {
      for (const n of next === UNKNOWN ? ['a', '.'] : [next]) {
        const f = flanks(p, n, under)
        r.open ||= f.open
        r.close ||= f.close
      }
    }
    return r
  }
  const ws = (c: string): boolean => WHITESPACE.test(c)
  const punct = (c: string): boolean => PUNCT.test(c)
  const left = !ws(next) && (!punct(next) || ws(prev) || punct(prev))
  const right = !ws(prev) && (!punct(prev) || ws(next) || punct(next))
  if (!under) return { open: left, close: right }
  return { open: left && (!right || punct(prev)), close: right && (!left || punct(next)) }
}

/** Escapes Markdown-significant characters in plain text, only where needed. */
export function escapeMarkdownText(text: string, ctx: EscapeContext = {}): string {
  const block = ctx.block ?? 'paragraph'
  const lineStart = ctx.lineStart ?? true
  const firstLine = ctx.firstLine ?? true
  const hasNext = ctx.hasNext ?? false
  const esc = new Set<number>()

  const before = ctx.prevChar ?? (lineStart ? '\n' : UNKNOWN)
  const after = ctx.nextChar ?? (hasNext ? UNKNOWN : '\n')
  const at = (i: number): string => (i < 0 ? before : i >= text.length ? after : text[i])

  // Note-link pairs whose brackets may stay bare.
  const keep = new Set<number>()
  if (!ctx.inLink) {
    for (const m of text.matchAll(NOTE_LINK)) {
      const end = m.index + m[0].length
      const after = at(end)
      if (after === '(' || after === '[' || after === UNKNOWN || m[1].startsWith('^')) continue
      for (const i of [m.index, m.index + 1, end - 2, end - 1]) keep.add(i)
    }
    // Callout marker `[!NOTE]`: no link unless followed by `(`, `[` or `:` (a definition).
    for (const m of text.matchAll(CALLOUT)) {
      const after = at(m.index + m[0].length)
      if (after === '(' || after === '[' || after === ':' || after === UNKNOWN) continue
      keep.add(m.index)
      keep.add(m.index + m[0].length - 1)
    }
  }

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const prev = at(i - 1)
    const next = at(i + 1)
    switch (c) {
      case '`':
        esc.add(i)
        break
      case '[':
      case ']':
        if (!keep.has(i)) esc.add(i)
        break
      case '*':
      case '_': {
        // A delimiter run is escaped only if it can open or close emphasis and a partner
        // delimiter exists on that side (in this text or elsewhere in the block).
        let end = i
        while (text[end + 1] === c) end++
        const f = flanks(prev, at(end + 1), c === '_')
        const partnerBefore = text.slice(0, i).includes(c) || (c === '*' ? ctx.starBefore : ctx.underBefore) === true
        const partnerAfter = text.slice(end + 1).includes(c) || (c === '*' ? ctx.starAfter : ctx.underAfter) === true
        const bare = ctx.bare?.has(i) === true
        if (!bare && ((f.open && partnerAfter) || (f.close && partnerBefore))) for (let k = i; k <= end; k++) esc.add(k)
        i = end
        break
      }
      case '~':
        if (prev === '~' || next === '~') esc.add(i)
        break
      case '\\':
        // A backslash at the very end of a block stays literal; before a newline it is a hard break.
        if ((i + 1 < text.length || hasNext) && (next === '\n' || next === UNKNOWN || ASCII_PUNCT.test(next))) esc.add(i)
        break
      case '&': {
        const rest = text.slice(i)
        if (ENTITY.test(rest) || ((after === UNKNOWN || after === ';') && ENTITY_PREFIX.test(rest))) esc.add(i)
        break
      }
      case '<': {
        const rest = text.slice(i)
        // A tag cut off by the end of the run may continue in the output after it: unknown
        // output, or whitespace such as a hard break (`<a  \nhref="x">`). Mark delimiters cannot.
        const cut = hasNext && (after === UNKNOWN || WHITESPACE.test(after)) && !rest.includes('>') && /^<[A-Za-z/!?]/.test(rest)
        if (cut || OTHER_HTML.test(rest) || AUTOLINK.test(rest) || (TAG_START.test(rest) && scanHtmlInline(rest) !== null)) esc.add(i)
        break
      }
      case '=':
        if (text[i + 1] === '=' && (HIGHLIGHT.test(text.slice(i)) || (hasNext && HIGHLIGHT_OPEN.test(text.slice(i))))) {
          esc.add(i)
          esc.add(i + 1)
          i++
        }
        break
    }
  }

  if (block === 'paragraph' || block === 'other') {
    const starts: [number, boolean][] = []
    if (lineStart && block === 'paragraph') starts.push([0, firstLine])
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push([i + 1, false])
    for (const [start, first] of starts) {
      const pos = lineMarker(text, start, first, ctx.inList === true || block === 'other', hasNext ? (after === UNKNOWN ? ' ' : after) : '')
      // The rest of a `*` / `_` run must not stay a bare delimiter run (`\**` could still close).
      if (pos >= 0) for (let k = pos; k === pos || (text[k] === text[pos] && '*_'.includes(text[pos])); k++) esc.add(k)
    }
  }

  if (block === 'heading' && !hasNext) {
    // A trailing ` #` run is a closing sequence and would be dropped.
    const m = /(^|[ \t])(#+)[ \t]*$/.exec(text)
    if (m && (m[1] || lineStart)) esc.add(m.index + m[1].length)
  }

  let out = ''
  for (let i = 0; i < text.length; i++) out += (esc.has(i) ? '\\' : '') + text[i]
  return out
}

/** Index of the character to escape so the line does not start a block, or -1. */
function lineMarker(text: string, start: number, first: boolean, anyNumber: boolean, tail: string): number {
  let end = text.indexOf('\n', start)
  if (end < 0) end = text.length
  // Output after the run is appended (unknown output counts as a space, which never hides a marker).
  const line = text.slice(start, end) + (end === text.length ? tail : '')
  const indent = /^ {0,3}/.exec(line)![0].length
  const body = line.slice(indent)
  const pos = start + indent
  if (/^>/.test(body)) return pos
  // HTML block start (first line: any kind; later lines: only kinds that interrupt a paragraph).
  if (body[0] === '<' && (/^<[!?]/.test(body) || scanHtmlBlock(text.slice(pos), !first) !== null)) return pos
  if (/^#{1,6}(?:[ \t]|$)/.test(body)) return pos
  if (/^[-+*](?:[ \t]|$)/.test(body)) return pos
  const num = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(body)
  if (num && (first || anyNumber || num[1] === '1')) return pos + num[1].length
  if (/^([-*_])[ \t]*(?:\1[ \t]*){2,}$/.test(body)) return pos // thematic break
  if (!first) {
    // marked ends a list item at any line starting with `#` (no space needed).
    if (anyNumber && body.startsWith('#')) return pos
    if (/^(?:=+|-+)[ \t]*$/.test(body)) return pos // setext underline
    if (body.includes('|') && /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(body)) return pos + body.indexOf('-')
  }
  return -1
}

const WORD = /[\p{L}\p{N}]/u

/**
 * Start indices of intraword `*` runs (`Mitarbeiter*innen`) that escapeMarkdownText escapes only
 * because emphasis elsewhere in the block could pair with them. Whether they really pair is
 * decided by re-parsing the block (markdown-safety.ts); runs with a partner in the same text stay escaped.
 */
export function starCandidates(text: string): number[] {
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '*') continue
    let end = i
    while (text[end + 1] === '*') end++
    const own = text.slice(0, i).includes('*') || text.slice(end + 1).includes('*')
    if (!own && WORD.test(text[i - 1] ?? '') && WORD.test(text[end + 1] ?? '')) out.push(i)
    i = end
  }
  return out
}
