// Text escaping on save. A character gets a backslash only where leaving it bare would make the
// saved Markdown read back differently (markup, a block marker at a line start, an entity).
// Everything else is written as typed: `->`, `C:\Users`, `snake_case`, `5 * 3`, `H~2~O`, `[[Notiz]]`.

import { scanHtmlBlock, scanHtmlInline } from './html-scan'
import { scanBlockMath, scanInlineMath } from './math-scan'

/** Where a text run sits. The defaults describe a lone text run in a top-level paragraph. */
export interface EscapeContext {
  /** paragraph: line-start markers matter. heading/cell: one line, no block markers. other: like paragraph, but a footnote definition's first line does not start at column 0. */
  block?: 'paragraph' | 'heading' | 'cell' | 'other'
  /** The paragraph sits in a list item: any `N.` at a line start can start a list. */
  inList?: boolean
  /** The paragraph is the first child of a bullet `listItem`: a `[ ]` / `[x]` first line would read as a checkbox. */
  inBulletItem?: boolean
  /** The paragraph is the first child of an ordered `listItem`: a checkbox there keeps both escapes (`1. \[ \] a`). */
  inOrderedItem?: boolean
  /** The text has a link mark: brackets are always escaped. */
  inLink?: boolean
  /** Escape every bracket outside note links and callout markers (fallback when bare brackets re-parse differently). */
  allBrackets?: boolean
  /** A bare `[` that could open a link exists in plain text before the run in the block. Default: assume it does. */
  bracketBefore?: boolean
  /** Labels (see definitionLabel) of the link definitions the document keeps: a bracket pair with such a label reads as a reference. */
  labels?: ReadonlySet<string>
  /** The output right after the run is a footnote reference `[^id]`. */
  nextFootnote?: boolean
  /** Another item follows this bullet item in its list (a lone `[x]` then reads as a task). Default: assume it does. */
  itemFollowed?: boolean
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
  /** A `==` that could close a highlight exists after the run in the block. */
  highlightAfter?: boolean
  /** Start indices of `*` runs to write bare (verified by a re-parse, see starCandidates). */
  bare?: ReadonlySet<number>
  /** Indices of `$` to write as `\$` (from planDollars over the whole block). Without it the run is planned alone. */
  dollars?: ReadonlySet<number>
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

/** Label normalisation of marked's reference lookup (plus trimming, which only widens the match). */
export function definitionLabel(label: string): string {
  return label.replace(/\s+/g, ' ').trim().toLowerCase()
}

// A bracket pair in text whose label could match a definition (`[r]`, also in `[r][]`, `[x][r]`).
const LABEL_PAIR = /\[([^[\]]+)\]/g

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

  // Note-link pairs and callout markers whose brackets may stay bare (keep), or keep all
  // their escapes as before (force). Other brackets follow the link rules below.
  const keep = new Set<number>()
  const force = new Set<number>()
  if (!ctx.inLink) {
    for (const m of text.matchAll(NOTE_LINK)) {
      const end = m.index + m[0].length
      const after = at(end)
      const target = after === '(' || after === '[' || after === UNKNOWN || m[1].startsWith('^') ? force : keep
      for (const i of [m.index, m.index + 1, end - 2, end - 1]) target.add(i)
    }
    // Callout marker `[!NOTE]`: no link unless followed by `(`, `[` or `:` (a definition).
    for (const m of text.matchAll(CALLOUT)) {
      const after = at(m.index + m[0].length)
      const target = after === '(' || after === '[' || after === ':' || after === UNKNOWN ? force : keep
      target.add(m.index)
      target.add(m.index + m[0].length - 1)
    }
  }
  // A pair whose label the document defines would read as a reference link: its `[` is escaped
  // (also inside note links and callout markers, which then still read back as the same text).
  const labelled = new Set<number>()
  if (!ctx.inLink && ctx.labels?.size) {
    for (const m of text.matchAll(LABEL_PAIR)) if (ctx.labels.has(definitionLabel(m[1]))) labelled.add(m.index)
  }
  // Every bracket is escaped in link text, in fallback mode and in pairs that keep their escapes.
  const always = (i: number): boolean => ctx.inLink === true || (!keep.has(i) && (ctx.allBrackets === true || force.has(i)))

  const dollars = ctx.dollars ?? (text.includes('$') ? planAlone(text, before, after, hasNext, block === 'paragraph' && lineStart && firstLine) : undefined)

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const prev = at(i - 1)
    const next = at(i + 1)
    switch (c) {
      case '`':
        esc.add(i)
        break
      // Shortcut and collapsed references (`[a]`, `[a][]`) resolve only against a definition the
      // document keeps (labelled). Otherwise only an inline link, image, reference or footnote can form.
      case '[':
        if (always(i) || labelled.has(i) || (!keep.has(i) && next === '^')) esc.add(i)
        break
      case ']':
        // Without a `[` before it (kept escapes `\[` do not open) no link text can end here.
        // Before a footnote reference (`[a][^2]`, or `[^` in this text, whose `[` is escaped) no reference link forms.
        if (next === '[' && (i + 1 < text.length ? text[i + 2] === '^' : ctx.nextFootnote === true) && !always(i)) break
        if (always(i) || (!keep.has(i) && (next === '(' || next === '[' || next === UNKNOWN) && (ctx.bracketBefore !== false || text.lastIndexOf('[', i) >= 0))) esc.add(i)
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
      case '$':
        if (dollars?.has(i)) esc.add(i)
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
        if (text[i + 1] === '=' && (HIGHLIGHT.test(text.slice(i)) || (hasNext && HIGHLIGHT_OPEN.test(text.slice(i))) || (hasNext && ctx.highlightAfter === true && /^=+$/.test(text.slice(i)) && !WHITESPACE.test(after)))) {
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
      // A line that reads as a link definition (`[a]: b`) would be consumed on load.
      let at0 = start
      while (at0 < start + 3 && text[at0] === ' ') at0++
      if (text[at0] === '[' && !keep.has(at0) && DEFINITION.test(lineAt(text, at0, hasNext ? (after === UNKNOWN ? ' ' : after) : ''))) esc.add(at0)
      // A bullet item's first line that reads as a checkbox would turn the item into a task.
      if (first && block === 'paragraph' && (ctx.inBulletItem || ctx.inOrderedItem) && text[at0] === '[') {
        // Output after the run counts as a space: the serializer moves a mark's leading space out
        // of it (`[ ]` + bold ` a` is written `[ ] **a**`).
        const line = lineAt(text, at0, hasNext ? ' ' : '')
        // A checkbox with nothing after it reads as a task only when another item follows (or in ordered items, as before).
        const alone = CHECKBOX_ALONE.test(line) && (ctx.inOrderedItem === true || ctx.itemFollowed !== false)
        if (CHECKBOX.test(line) || alone) {
          esc.add(at0)
          // Ordered items keep the escapes they had (`1. \[ \] a`, pinned by olTaskLike).
          if (!ctx.inBulletItem) esc.add(at0 + 2)
        }
      }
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

// A link reference definition line start, and a task checkbox at an item start.
const DEFINITION = /^\[[^\]\n]*\]:/
const CHECKBOX = /^\[[ xX]\][ \t]/
const CHECKBOX_ALONE = /^\[[ xX]\]$/

/** The rest of the line from `from`, plus the output after the run when the line reaches the run end. */
function lineAt(text: string, from: number, tail: string): string {
  const end = text.indexOf('\n', from)
  return end < 0 ? text.slice(from) + tail : text.slice(from, end)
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

/**
 * One piece of a block's inline output, for planDollars. `text`: plain text, its `$` can be
 * escaped. `math`: an inline formula, written as `raw` (or `fallback` if `raw` would not read
 * back). `opaque`: anything else, written as is and read as one unit (delimiters, code, links,
 * hard breaks); `neutral` when the parser's previous token is not plain text after it (an escape).
 */
export type DollarUnit =
  | { kind: 'text'; text: string }
  | { kind: 'math'; raw: string; fallback?: string }
  | { kind: 'opaque'; text: string; neutral?: boolean }

export interface DollarPlan {
  /** Per unit: indices of `$` in its text to write as `\$`. */
  escapes: Set<number>[]
  /** Math units written with their fallback. */
  fallback: Set<number>
}

/**
 * Decides which `$` in plain text get a backslash so the block reads back the same: no text
 * turns into a formula, every formula stays one. Simulates the inline math tokenizer over the
 * whole block output (escapes, formulas, code spans as units) and escapes the opening and
 * closing `$` of each formula that text would form, until nothing changes. `blockStart`: the
 * output starts a block; `lineBlocks`: its later lines are read as blocks too. There `$$` lines could
 * start a block formula.
 */
export function planDollars(units: DollarUnit[], blockStart = false, lineBlocks = true): DollarPlan {
  const escapes = units.map(() => new Set<number>())
  const fallback = new Set<number>()
  if (!units.some((u) => (u.kind === 'math' ? u.raw : u.text).includes('$'))) return { escapes, fallback }
  type Owner = { unit: number; index: number } | null
  // Bounded: every round adds an escape or a fallback, or stops. Each round rebuilds the block
  // output (O(block length)); rounds are rare (one per escape added) and run on save only, never
  // per keystroke, and only for blocks that contain a `$`.
  for (let round = 0; round < 1000; round++) {
    let s = ''
    const owners: Owner[] = []
    const unitAt: number[] = []
    const starts = new Map<number, number>()
    const push = (chars: string, owner: Owner, unit: number): void => {
      for (const c of chars) {
        s += c
        owners.push(owner)
        unitAt.push(unit)
      }
    }
    units.forEach((u, n) => {
      starts.set(s.length, n)
      if (u.kind === 'math') return push(fallback.has(n) ? (u.fallback ?? u.raw) : u.raw, null, n)
      if (u.kind === 'opaque') return push(u.text, null, n)
      for (let k = 0; k < u.text.length; k++) {
        const c = u.text[k]
        const next = k + 1 < u.text.length ? u.text[k + 1] : firstChar(units, n + 1)
        if (c === '$' && escapes[n].has(k)) push('\\', null, n)
        // escapeMarkdownText escapes a backslash before punctuation.
        if (c === '\\' && next !== '' && ASCII_PUNCT.test(next)) push('\\', null, n)
        push(c, { unit: n, index: k }, n)
      }
    })

    let changed = false
    const textDollar = (p: number): Owner => (owners[p] && s[p] === '$' ? owners[p] : null)
    // A `$$` line that starts a whole block formula (at the block start or after a newline).
    let block = -1
    const lineStarts = blockStart ? [0] : []
    if (lineBlocks) for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) lineStarts.push(i + 1)
    for (const p of lineStarts) {
      if (textDollar(p) && scanBlockMath(s.slice(p)) !== null) {
        block = p
        break
      }
    }
    if (block >= 0) {
      const o = textDollar(block)!
      escapes[o.unit].add(o.index)
      continue
    }
    let prev = ''
    for (let p = 0; p < s.length && !changed; ) {
      const unit = starts.get(p)
      const u = unit === undefined ? undefined : units[unit]
      if (u && u.kind !== 'text') {
        let end = p
        while (end < s.length && unitAt[end] === unit) end++
        if (u.kind === 'math') {
          const m = scanInlineMath(s.slice(p), prev)
          if (!m || m.raw.length !== end - p) {
            // A bare `$` right before the formula: escape it. Otherwise try the fallback form.
            const before = p > 0 ? textDollar(p - 1) : null
            if (before && !escapes[before.unit].has(before.index)) escapes[before.unit].add(before.index)
            else if (!fallback.has(unit!) && u.fallback) fallback.add(unit!)
            else {
              prev = ''
              p = end
              continue
            }
            changed = true
            break
          }
          prev = ''
        } else prev = u.neutral ? '' : s[end - 1] ?? prev
        p = end
        continue
      }
      const c = s[p]
      if (c === '\\' && p + 1 < s.length && ASCII_PUNCT.test(s[p + 1])) {
        prev = ''
        p += 2
        continue
      }
      if (c === '$' && owners[p]) {
        const m = scanInlineMath(s.slice(p), prev)
        if (m) {
          // Text would form a formula: escape its opening and closing dollars.
          const d = m.delim.length
          for (const q of [...Array(d).keys()].flatMap((i) => [p + i, p + m.raw.length - 1 - i])) {
            const o = textDollar(q)
            if (o) escapes[o.unit].add(o.index)
          }
          changed = true
          break
        }
      }
      prev = c
      p++
    }
    if (!changed) break
  }
  return { escapes, fallback }
}

/** planDollars for a run whose neighbours are known only by one character each (worst case for unknown output). */
function planAlone(text: string, before: string, after: string, hasNext: boolean, blockStart: boolean): Set<number> {
  const units: DollarUnit[] = []
  // A `$` before the run is the end of a formula (text `$` next to the run would be in it).
  if (before !== '\n' && before !== UNKNOWN) units.push({ kind: 'opaque', text: before, neutral: before === '$' })
  const at = units.push({ kind: 'text', text }) - 1
  // Output after the run is unknown beyond its first character: it may hold a closing `$`.
  if (hasNext) units.push(after === '$' ? { kind: 'math', raw: '$x$' } : { kind: 'opaque', text: (after === UNKNOWN ? '' : after) + 'x$' })
  return planDollars(units, blockStart).escapes[at]
}

function firstChar(units: DollarUnit[], from: number): string {
  for (let n = from; n < units.length; n++) {
    const u = units[n]
    const t = u.kind === 'math' ? u.raw : u.text
    if (t) return t[0]
  }
  return ''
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
