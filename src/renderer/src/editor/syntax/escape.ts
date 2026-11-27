// Text escaping on save. A character gets a backslash only where leaving it bare would make the
// saved Markdown read back differently (markup, a block marker at a line start, an entity).
// Everything else is written as typed: `->`, `C:\Users`, `snake_case`, `5 * 3`, `H~2~O`, `[[Notiz]]`.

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
  /** Known first output character of the neighbouring markup, e.g. `~` of a strikethrough. */
  prevChar?: string
  nextChar?: string
}

const ASCII_PUNCT = /[!-/:-@[-`{-~]/
const WORD = /[\p{L}\p{N}]/u
const SPACE = /[ \t]/
// Entities that the Markdown parser decodes back into a character (see decodeHtmlEntities).
const ENTITY = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|lt|gt|quot|amp);/
const ENTITY_PREFIX = /^&(?:#[xX]?[0-9a-fA-F]*|[A-Za-z]*)$/
const HIGHLIGHT = /^==(?!\s)[^=]*[^=\s]==/
const HIGHLIGHT_OPEN = /^==[^=\s][^=]*$/
// `[[…]]` note-link pair. Kept escaped when followed by `(` or `[` (would form a link) or
// when the inner text starts with `^` (would form a footnote reference).
const NOTE_LINK = /\[\[([^[\]\n]+)\]\]/g
const CALLOUT = /\[![A-Za-z]+\]/g
const UNKNOWN = '\uFFFC' // stands for neighbouring output that is not plain text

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
        // Surrounded by spaces it can neither open nor close emphasis.
        if (!(SPACE.test(prev) && (SPACE.test(next) || next === '\n'))) esc.add(i)
        break
      case '_':
        // Inside a word it can neither open nor close emphasis.
        if (!(WORD.test(prev) && WORD.test(next))) esc.add(i)
        break
      case '~':
        if (prev === '~' || next === '~') esc.add(i)
        break
      case '\\':
        // A backslash at the very end of a block stays literal; before a newline it is a hard break.
        if (i + 1 < text.length ? next === '\n' || ASCII_PUNCT.test(next) : hasNext) esc.add(i)
        break
      case '&': {
        const rest = text.slice(i)
        if (ENTITY.test(rest) || (hasNext && ENTITY_PREFIX.test(rest))) esc.add(i)
        break
      }
      case '<':
        if (next === UNKNOWN || /[A-Za-z/!?]/.test(next)) esc.add(i)
        break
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
      const pos = lineMarker(text, start, first, ctx.inList === true || block === 'other', hasNext)
      if (pos >= 0) esc.add(pos)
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
function lineMarker(text: string, start: number, first: boolean, anyNumber: boolean, hasNext: boolean): number {
  let end = text.indexOf('\n', start)
  if (end < 0) end = text.length
  // Unknown output after the run: assume a space, which never hides a marker.
  const line = text.slice(start, end) + (end === text.length && hasNext ? ' ' : '')
  const indent = /^ {0,3}/.exec(line)![0].length
  const body = line.slice(indent)
  const pos = start + indent
  if (/^>/.test(body)) return pos
  if (/^#{1,6}(?:[ \t]|$)/.test(body)) return pos
  if (/^[-+*](?:[ \t]|$)/.test(body)) return pos
  const num = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(body)
  if (num && (first || anyNumber || num[1] === '1')) return pos + num[1].length
  if (/^-[ \t]*(?:-[ \t]*){2,}$/.test(body)) return pos // thematic break
  if (!first) {
    // marked ends a list item at any line starting with `#` (no space needed).
    if (anyNumber && body.startsWith('#')) return pos
    if (/^(?:=+|-+)[ \t]*$/.test(body)) return pos // setext underline
    if (body.includes('|') && /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(body)) return pos + body.indexOf('-')
  }
  return -1
}
