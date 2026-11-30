// Markdown safety on load and save: strikethrough only on `~~`, minimal text escaping.
import type { AnyExtension, Editor, JSONContent, MarkdownToken } from '@tiptap/core'
import Strike from '@tiptap/extension-strike'
import { escapeMarkdownText, planDollars, starCandidates, UNKNOWN, type DollarPlan, type DollarUnit, type EscapeContext } from '../syntax/escape'
import { scanInlineMath } from '../syntax/math-scan'
import { CLOSED_BLOCKS, definitionLabels } from './raw-html'

type MarkdownLexer = { inlineTokens: (src: string) => MarkdownToken[] }

// `~~text~~` with exactly two tildes on each side, no space inside the delimiters and no
// `~~` in between (single tildes inside are text). Any other tilde run is plain text, so
// marked's built-in GFM rule never reads `~x~` as strikethrough (preflight M9).
function tokenizeTilde(src: string, lexer: MarkdownLexer): MarkdownToken | undefined {
  const run = /^~+/.exec(src)?.[0]
  if (!run) return undefined
  if (run.length === 2 && src[2] && !/\s/.test(src[2])) {
    const close = /(?<!~)~~(?!~)/g
    close.lastIndex = 3
    for (let m = close.exec(src); m; m = close.exec(src)) {
      const inner = src.slice(2, m.index)
      if (/(?<!~)~~(?!~)/.test(inner)) break
      if (/\s/.test(inner[inner.length - 1])) continue
      return { type: 'del', raw: src.slice(0, m.index + 2), text: inner, tokens: lexer.inlineTokens(inner) }
    }
  }
  return { type: 'text', raw: run, text: run }
}

const LIST_ITEMS = new Set(['listItem', 'taskItem'])
const CELLS = new Set(['tableCell', 'tableHeader'])

interface ManagerInternals {
  codeTypes: Set<string>
  applyMarkToContent: (type: string, content: JSONContent[], attrs?: Record<string, unknown>) => JSONContent[]
  serialize: (doc: JSONContent) => string
  encodeTextForMarkdown: (text: string, node: JSONContent, parent?: JSONContent) => string
  renderNodeToMarkdown: (node: JSONContent, parent?: JSONContent, index?: number, level?: number) => string
  parse: (markdown: string) => JSONContent
}

/** Inline content of a parsed document as one string: text with its marks (except `ignore`), nodes, all with attrs. */
function inlineSignature(doc: JSONContent, ignore?: ReadonlySet<string>): string {
  const parts: string[] = []
  let last = ''
  const attrs = (a: Record<string, unknown> | undefined): string =>
    JSON.stringify(Object.entries(a ?? {}).sort(([x], [y]) => (x < y ? -1 : 1)))
  const walk = (n: JSONContent): void => {
    if (n.type === 'text') {
      const marks = ((n.marks ?? []) as MarkJSON[])
        .filter((m) => !ignore?.has(m.type))
        .map((m) => m.type + attrs(m.attrs))
        .sort()
        .join(',')
      if (marks === last && parts.length) parts[parts.length - 1] += n.text ?? ''
      else parts.push(`${marks}|${n.text ?? ''}`)
      last = marks
      return
    }
    last = '\u0000'
    parts.push(`<${n.type}${attrs(n.attrs)}>`)
    for (const kid of n.content ?? []) walk(kid)
  }
  walk(doc)
  return parts.join('\u0001')
}

// Output characters of mark delimiters: [opening first, opening last, closing first, closing last].
const DELIMS: Record<string, [string, string, string, string]> = {
  bold: ['*', '*', '*', '*'],
  italic: ['*', '*', '*', '*'],
  strike: ['~', '~', '~', '~'],
  highlight: ['=', '=', '=', '='],
  code: ['`', '`', '`', '`'],
  link: ['[', '[', ']', ')']
}
// Marks that write their text as is, with no delimiters.
// Internal mark (save only) on the text that stands for a marked formula, see markedAtoms.
const MATH_SOURCE = 'mathSource'
const TRANSPARENT = new Set(['footnoteLiteral', 'rawHtmlInline', 'keptEscape', 'texSource', MATH_SOURCE])
// Characters a keptEscape mark writes with their backslash.
const KEPT_CHARS = /[$()[\]]/g
const KEPT_ONLY: ReadonlySet<string> = new Set(['keptEscape'])
// First and last output character of inline nodes.
const NODE_EDGES: Record<string, [string, string]> = { hardBreak: [' ', '\n'], footnoteRef: ['[', ']'], image: ['!', ')'], inlineMath: ['$', '$'] }
const EMPHASIS = new Set(['bold', 'italic'])

type MarkJSON = { type: string; attrs?: Record<string, unknown> }
const markTypes = (n: JSONContent | undefined): string[] => ((n?.marks ?? []) as MarkJSON[]).map((m) => m.type).filter((t) => !TRANSPARENT.has(t))

/** One character standing for several delimiters written at the same spot. */
function pick(chars: string[]): string {
  for (const c of [UNKNOWN, '~', '[', ']']) if (chars.includes(c)) return c
  return chars[0]
}

// Matches marked's GFM `url` and `_backpedal` rules (case-sensitive `www.`, balanced parens).
const BARE_URL = /^(?:https?:\/\/|www\.)(?:[A-Za-z0-9-]+\.?)+[^\s<]*$/
const BARE_HTTP = /^https?:\/\/(?:[A-Za-z0-9-]+\.?)+[^\s<]*$/i
const BARE_BACKPEDAL = /(?:[^?!.,:;*_'"~()&]+|\([^)]*\)|&(?![a-zA-Z0-9]+;$)|[?!.,:;*_'"~)]+(?!$))+/
const BARE_EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-_]+(?:\.[A-Za-z0-9-_]*[A-Za-z0-9])+$/

/** True when `text` matches marked's GFM autolink rule for `href` (standalone, without neighbours). */
export function bareLinkText(text: string, href: string): boolean {
  if (!text || !href) return false
  if (href === `mailto:${text}` && BARE_EMAIL.test(text)) return true
  if (href === text && BARE_HTTP.test(text)) return BARE_BACKPEDAL.exec(text)?.[0] === text
  if (href === `http://${text}` && text.startsWith('www.') && BARE_URL.test(text)) {
    return BARE_BACKPEDAL.exec(text)?.[0] === text
  }
  return false
}

const linkMark = (n: JSONContent): MarkJSON | undefined => ((n.marks ?? []) as MarkJSON[]).find((m) => m.type === 'link')
const linkHref = (n: JSONContent): unknown => linkMark(n)?.attrs?.href
/** True only for links approved as bare by settleBareLinks during save. */
const isBareLink = (n: JSONContent): boolean => linkMark(n)?.attrs?.bare === true

function delims(types: string[], k: 0 | 1 | 2 | 3, node: JSONContent): string[] {
  return types.map((t) => {
    // A bare link (URL, e-mail, or www. address) is written without brackets.
    if (t === 'link' && isBareLink(node)) return UNKNOWN
    return DELIMS[t]?.[k] ?? UNKNOWN
  })
}

/** Last output character before kids[i]'s text, or undefined at the block start. */
function charBefore(kids: JSONContent[], i: number): string | undefined {
  const node = kids[i]
  const prev = kids[i - 1]
  const own = markTypes(node)
  const prevTypes = markTypes(prev)
  const opens = own.filter((t) => !prevTypes.includes(t))
  if (opens.length) return pick(delims(opens, 1, node))
  if (!prev) return undefined
  if (prev.type === 'text' && (prev.text ?? '').endsWith('\n')) return '\n'
  const closes = prevTypes.filter((t) => !own.includes(t))
  if (closes.length) return pick(delims(closes, 3, prev))
  if (prev.type === 'text') return (prev.text ?? '').slice(-1) || UNKNOWN
  return NODE_EDGES[prev.type ?? '']?.[1] ?? UNKNOWN
}

/** First output character after kids[i]'s text, or undefined at the block end. */
function charAfter(kids: JSONContent[], i: number): string | undefined {
  const node = kids[i]
  const next = kids[i + 1]
  const own = markTypes(node)
  const nextTypes = markTypes(next)
  const closes = own.filter((t) => !nextTypes.includes(t))
  if (closes.length) return pick(delims(closes, 2, node))
  if (!next) return undefined
  const opens = nextTypes.filter((t) => !own.includes(t))
  if (opens.length) return pick(delims(opens, 0, next))
  // A kept escape is written with its backslash first (`\[`, `\$` …).
  if (next.type === 'text' && ((next.marks ?? []) as MarkJSON[]).some((m) => m.type === 'keptEscape') && /^[$()[\]]/.test(next.text ?? '')) return '\\'
  if (next.type === 'text') return (next.text ?? '')[0] ?? UNKNOWN
  return NODE_EDGES[next.type ?? '']?.[0] ?? UNKNOWN
}

// Blocks of the document being saved: parent of every node, code types of the editor.
// Module-level and keyed by JSON objects: every save hands serialize a fresh JSON tree
// (getJSON), so entries never go stale, and the WeakMaps drop them with the tree.
const parents = new WeakMap<JSONContent, JSONContent>()
const codeOf = new WeakMap<JSONContent, Set<string>>()
const plans = new WeakMap<JSONContent, { plan: DollarPlan; unitOf: Map<JSONContent, number> }>()

const DOLLAR_OPEN: Record<string, string> = { bold: '**', italic: '*', strike: '~~', highlight: '==', code: '`', link: '[' }

/** The block's inline output as planDollars units (see escape.ts), with the unit of each child. */
function dollarUnits(kids: JSONContent[], code: Set<string>): { units: DollarUnit[]; unitOf: Map<JSONContent, number> } {
  const units: DollarUnit[] = []
  const unitOf = new Map<JSONContent, number>()
  let open: string[] = []
  let openNode: JSONContent | undefined
  const close = (keep: string[]): void => {
    for (const t of [...open].reverse()) {
      if (keep.includes(t) || !openNode || (t === 'link' && isBareLink(openNode))) continue
      units.push({ kind: 'opaque', text: t === 'link' ? `](${String(linkHref(openNode) ?? '')})` : (DOLLAR_OPEN[t] ?? UNKNOWN) })
    }
  }
  for (const kid of kids) {
    const types = markTypes(kid)
    close(types)
    for (const t of types) if (!open.includes(t) && !(t === 'link' && isBareLink(kid))) units.push({ kind: 'opaque', text: DOLLAR_OPEN[t] ?? UNKNOWN })
    open = types
    openNode = kid
    const marks = ((kid.marks ?? []) as MarkJSON[]).map((m) => m.type)
    const attrs = (kid.attrs ?? {}) as Record<string, unknown>
    unitOf.set(kid, units.length)
    if (kid.type === 'text') {
      const text = kid.text ?? ''
      const source = ((kid.marks ?? []) as MarkJSON[]).find((m) => m.type === MATH_SOURCE)
      if (source) units.push({ kind: 'math', raw: text })
      else if (marks.includes('keptEscape')) units.push({ kind: 'opaque', text: text.replace(KEPT_CHARS, '\\$&'), neutral: true })
      else if (marks.some((m) => code.has(m)) || isBareLink(kid)) units.push({ kind: 'opaque', text })
      else units.push({ kind: 'text', text })
    } else if (kid.type === 'inlineMath') {
      const latex = String(attrs.latex ?? '')
      const d = attrs.delim === '$$' ? '$$' : '$'
      const double = `$$${latex}$$`
      units.push({ kind: 'math', raw: d + latex + d, fallback: d === '$' && scanInlineMath(double, '')?.raw === double ? double : undefined })
    } else if (kid.type === 'hardBreak') units.push({ kind: 'opaque', text: '  \n' })
    else if (kid.type === 'image') units.push({ kind: 'opaque', text: `![${String(attrs.alt ?? '')}](${String(attrs.src ?? '')})` })
    else if (kid.type === 'footnoteRef') units.push({ kind: 'opaque', text: `[^${String(attrs.id ?? '')}]` })
    else units.push({ kind: 'opaque', text: UNKNOWN })
  }
  close([])
  return { units, unitOf }
}

/** Dollar escapes and formula forms for one block, computed once per save. */
function planFor(block: JSONContent): { plan: DollarPlan; unitOf: Map<JSONContent, number> } | undefined {
  const cached = plans.get(block)
  if (cached) return cached
  const code = codeOf.get(block)
  if (!code) return undefined
  const { units, unitOf } = dollarUnits(block.content ?? [], code)
  // A task item's first paragraph is read as inline text, never as blocks.
  const parent = parents.get(block)
  const inline = parent?.type === 'taskItem' && parent.content?.[0] === block
  const entry = { plan: planDollars(units, block.type === 'paragraph' && !inline, !inline), unitOf }
  plans.set(block, entry)
  return entry
}

/** Delimiter an inline formula is written with: its own, or `$$` where `$` would not read back (`$x$5`). */
export function mathDelim(node: JSONContent): '$' | '$$' {
  const own = node.attrs?.delim === '$$' ? '$$' : '$'
  const parent = parents.get(node)
  const entry = parent ? planFor(parent) : undefined
  const unit = entry?.unitOf.get(node)
  return unit !== undefined && entry!.plan.fallback.has(unit) ? '$$' : own
}

/** Indices of `$` in a text node to write as `\$`, or undefined when its block is not known. */
function dollarsOf(node: JSONContent, parent: JSONContent | undefined): ReadonlySet<number> | undefined {
  const text = node.text ?? ''
  if (((node.marks ?? []) as MarkJSON[]).some((m) => m.type === 'keptEscape')) {
    const all = new Set<number>()
    for (let i = text.indexOf('$'); i >= 0; i = text.indexOf('$', i + 1)) all.add(i)
    return all
  }
  const entry = parent ? planFor(parent) : undefined
  const unit = entry?.unitOf.get(node)
  return unit === undefined ? undefined : entry!.plan.escapes[unit]
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList'])

// Pre-formatted leading-block paragraphs built by leadingMathItems (their continuation lines
// already carry the exact indentation they need).
const preformattedItems = new WeakSet<JSONContent>()

export function isPreformattedItem(node: JSONContent | undefined): boolean {
  return !!node && preformattedItems.has(node)
}

const isEmptyParagraph = (n: JSONContent | undefined): boolean => n?.type === 'paragraph' && !n.content?.length

/**
 * A heading never writes a raw newline: a multi-line setext heading (`a` / `b` / `---`) would
 * save as `## a` and a line `b` that no longer belongs to it (in an item: it leaves the list).
 * Its lines are joined with one space (spec decision 8).
 */
function oneLineHeadings(node: JSONContent): JSONContent {
  const kids = node.content
  if (!kids) return node
  const out = kids.map((kid): JSONContent => {
    if (node.type === 'heading' && kid.type === 'text' && kid.text?.includes('\n')) return { ...kid, text: kid.text.replace(/[ \t]*\r?\n+[ \t]*/g, ' ') }
    if (node.type === 'heading' && kid.type === 'hardBreak') return { type: 'text', text: ' ' }
    return oneLineHeadings(kid)
  })
  return out.every((k, i) => k === kids[i]) ? node : { ...node, content: out }
}

/**
 * The list right after `list` in its container, if the two sit next to each other in the output.
 * Top-level `doc` writes `&nbsp;` for a lone empty paragraph between two lists (TightDocument),
 * so only nested containers drop it and let the two lists merge.
 */
function listAfter(list: JSONContent): JSONContent | undefined {
  const parent = parents.get(list)
  const sibs = parent?.content ?? []
  let k = sibs.indexOf(list) + 1
  if (parent?.type !== 'doc' && isEmptyParagraph(sibs[k]) && !isEmptyParagraph(sibs[k + 1])) k++
  const next = sibs[k]
  return next && LISTS.has(next.type ?? '') ? next : undefined
}

/**
 * Whether another item may follow `item` once the file is read back: a next item in its own list,
 * or a list right after it (adjacent bullet lists merge on save, all are written `-`). Walks up
 * while the item ends its list and the list ends the last item of an outer list; there only an
 * adjacent list counts (a nested last item does not merge with the outer list's next item).
 * Unknown structure counts as followed.
 */
function itemFollowed(item: JSONContent): boolean {
  for (let cur = item, own = true; ; own = false) {
    const list = parents.get(cur)
    const items = list?.content ?? []
    const at = items.indexOf(cur)
    if (!list || at < 0) return true
    if (at < items.length - 1) return own
    if (listAfter(list)) return true
    const container = parents.get(list)
    const sibs = container?.content ?? []
    if (!container || sibs.indexOf(list) < 0) return true
    if (sibs.indexOf(list) < sibs.length - 1 || !LIST_ITEMS.has(container.type ?? '')) return false
    cur = container
  }
}

/** Context of a text node inside its block, read from the JSON tree being saved. */
function contextOf(node: JSONContent, parent: JSONContent | undefined, grand: JSONContent | undefined, code: Set<string>): EscapeContext {
  const kids = parent?.content ?? []
  const i = kids.indexOf(node)
  const type = parent?.type
  const block = type === 'paragraph' ? (CELLS.has(grand?.type ?? '') ? 'cell' : 'paragraph') : type === 'heading' ? 'heading' : 'other'
  const inLink = markTypes(node).includes('link')
  // The paragraph starts a stock list item: its first line could read as a checkbox.
  const listType = grand?.type === 'listItem' && grand.content?.[0] === parent ? parents.get(grand)?.type : undefined
  const inBulletItem = block === 'paragraph' && listType === 'bulletList'
  const inOrderedItem = block === 'paragraph' && listType === 'orderedList'
  // Unknown position: assume the worst (line start, more output after, partners everywhere).
  if (i < 0) {
    return { block, inLink, inList: true, inBulletItem: true, lineStart: true, firstLine: true, hasNext: true, starBefore: true, starAfter: true, underBefore: true, underAfter: true, highlightAfter: true }
  }
  const prevChar = charBefore(kids, i)
  const nextChar = charAfter(kids, i)
  // Text whose delimiters can pair with ours: emphasis marks and bare `*` / `_` in other text.
  const plainText = (n: JSONContent): string =>
    n.type === 'text' && !((n.marks ?? []) as MarkJSON[]).some((m) => code.has(m.type)) ? (n.text ?? '') : ''
  const emphasis = (n: JSONContent): boolean => markTypes(n).some((t) => EMPHASIS.has(t))
  const own = emphasis(node)
  const before = kids.slice(0, i)
  const after = kids.slice(i + 1)
  return {
    block,
    inLink,
    inList: LIST_ITEMS.has(grand?.type ?? ''),
    inBulletItem,
    inOrderedItem,
    itemFollowed: inBulletItem ? itemFollowed(grand!) : undefined,
    // The reference itself comes next, not a mark delimiter (a link's `[`) in front of it.
    nextFootnote:
      nextChar === '[' &&
      markTypes(kids[i + 1]).join() === markTypes(node).join() &&
      (kids[i + 1]?.type === 'footnoteRef' || ((kids[i + 1]?.marks ?? []) as MarkJSON[]).some((m) => m.type === 'footnoteLiteral')),
    // Kept escapes (`\[`) and code never open a link; other text and unknown nodes might.
    bracketBefore: before.some((n) => (n.type === 'text' ? !((n.marks ?? []) as MarkJSON[]).some((m) => m.type === 'keptEscape') && plainText(n).includes('[') : !NODE_EDGES[n.type ?? ''])),
    lineStart: prevChar === undefined || prevChar === '\n',
    firstLine: !before.some((n) => n.type === 'hardBreak' || (n.text ?? '').includes('\n')),
    hasNext: nextChar !== undefined,
    prevChar,
    nextChar,
    starBefore: own || before.some((n) => emphasis(n) || plainText(n).includes('*')),
    starAfter: own || after.some((n) => emphasis(n) || plainText(n).includes('*')),
    underBefore: before.some((n) => plainText(n).includes('_')),
    underAfter: after.some((n) => plainText(n).includes('_')),
    highlightAfter: after.some((n) => plainText(n).includes('=='))
  }
}

/**
 * A list item that starts with a block (`- $$` / `  x` / `  $$`, a fence, raw HTML, a callout or
 * quote, a nested list …) loads as an empty paragraph plus the block, which the stock list item
 * would save as `- ` and the block on the next line; the next save then reads `- ` as text
 * (`\- `). Such items save the block as the item's first lines again (verbatim, not escaped).
 * `render` saves one block on its own as Markdown.
 */
function leadingMathItems(node: JSONContent, render: (blocks: JSONContent[]) => string, width = 2): JSONContent {
  const kids = node.content
  if (!kids) return node
  // Indent of an item's continuation lines: the marker width (`- ` 2, `1. ` 3, `10. ` 4).
  const start = Number(node.attrs?.start ?? 1)
  let out = kids.map((kid, i) => leadingMathItems(kid, render, node.type === 'orderedList' ? String(start + i).length + 2 : 2))
  // Several empty paragraphs before a block (Enter at a heading's start in the editor) save like
  // one: the extra ones would write a blank line after the marker and the block would leave the item.
  const empties = node.type === 'listItem' ? out.findIndex((k) => !isEmptyParagraph(k)) : -1
  if (empties > 1 && out[empties].type !== 'paragraph') out = out.slice(empties - 1)
  const [first, second] = out
  if (node.type === 'listItem' && first?.type === 'paragraph' && !first.content?.length && second && second.type !== 'paragraph') {
    const pad = (lines: string[]): string => lines.map((line, i) => (i && line ? ' '.repeat(width) + line : line)).join('\n')
    let raw: string
    let used = 2
    // Block formula lines stay unindented, as before (like stock item text, see NORMALISED).
    if (second.type === 'blockMath') raw = `$$\n${String(second.attrs?.latex ?? '')}\n$$`
    // A fence (`1. ```` / `   x` / `   ````) must keep the item indent.
    else if (second.type === 'codeBlock') {
      const code = (second.content ?? []).map((c) => c.text ?? '').join('')
      const ticks = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
      raw = pad([`${ticks}${String(second.attrs?.language ?? '')}`, ...code.split('\n'), ticks])
    } else if (second.type === 'horizontalRule') {
      // `- ---` reads as one thematic break (the item would be lost); `- ***` stays an item.
      raw = '***'
    } else if (second.type === 'heading') {
      // A heading that starts an item (`- ## H`, see list-item.ts); an empty one keeps its marker
      // (`- #`). Item text right under it stays right under it, escaped as a paragraph of its own.
      const head = second.content?.length ? render([second]) : '#'.repeat(Number(second.attrs?.level ?? 1))
      const text = out[2]?.type === 'paragraph' && out[2].content?.length ? render([out[2]]) : undefined
      raw = pad(text === undefined ? [head] : [head, ...text.split('\n')])
      used = text === undefined ? 2 : 3
    } else {
      // Any other block: its own Markdown, continuation lines indented by the marker width.
      // Blank lines stay blank (no whitespace-only line inside a raw HTML block).
      const alone = render([second])
      // A paragraph the file had right under a raw HTML block (`- <!-- c -->` / `  text`) stays
      // right under it: the item would put a blank line before a paragraph.
      const both = out[2]?.type === 'paragraph' ? render([second, out[2]]) : ''
      used = both.startsWith(alone + '\n') && !both.startsWith(alone + '\n\n') ? 3 : 2
      raw = pad((used === 3 ? both : alone).split('\n'))
    }
    const para: JSONContent = { type: 'paragraph', content: [{ type: 'text', text: raw, marks: [{ type: 'rawHtmlInline' }] }] }
    preformattedItems.add(para)
    out = [para, ...out.slice(used)]
  }
  // The stock item writes its blocks tight, so a rule right under item text (`- a` / `  ---`)
  // would read back as a setext underline (the rule is lost). Written as a paragraph, it gets
  // the blank line the item puts before paragraphs (`- a` / `` / `  ---`).
  const ruleAfterText = (k: JSONContent, i: number, all: JSONContent[]): boolean =>
    k.type === 'horizontalRule' && all[i - 1]?.type === 'paragraph' && !!all[i - 1].content?.length
  // Same for link reference definitions: written tight under item text or a nested list, they
  // would read back as a lazy continuation line (the definition turns into text).
  const defAfterOpen = (k: JSONContent, i: number, all: JSONContent[]): boolean =>
    k.type === 'rawBlock' && k.attrs?.kind === 'definition' && i > 0 && !CLOSED_BLOCKS.has(all[i - 1].type ?? '')
  const asText = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text, marks: [{ type: 'rawHtmlInline' }] }] })
  if (LIST_ITEMS.has(node.type ?? '') && out.some((k, i, all) => ruleAfterText(k, i, all) || defAfterOpen(k, i, all))) {
    out = out.map((k, i, all) => (ruleAfterText(k, i, all) ? asText('---') : defAfterOpen(k, i, all) ? asText(render([k])) : k))
  }
  return out.every((k, i) => k === kids[i]) && out.length === kids.length ? node : { ...node, content: out }
}

// Inline atoms that may carry marks (bold, italic, link …) like text does.
const MARKED_ATOMS = new Set(['inlineMath', 'footnoteRef'])

/**
 * The stock serializer closes every mark before an inline atom, so `**a $x$ b**` would save as
 * `**a** $x$ **b**` and a link around a formula would vanish. A marked atom is saved as text
 * with its marks instead: its Markdown source plus an internal source mark (written as is).
 */
function markedAtoms(node: JSONContent): JSONContent {
  const kids = node.content
  if (!kids) return node
  const out = kids.map((kid, i): JSONContent => {
    if (!MARKED_ATOMS.has(kid.type ?? '') || !kid.marks?.length) return markedAtoms(kid)
    const attrs = (kid.attrs ?? {}) as Record<string, unknown>
    if (kid.type === 'footnoteRef') return { type: 'text', text: `[^${String(attrs.id ?? '')}]`, marks: [...kid.marks, { type: 'footnoteLiteral' }] }
    const latex = String(attrs.latex ?? '')
    let delim = attrs.delim === '$$' ? '$$' : '$'
    // Same rule as mathDelim: `$x$5` does not read back, `$$x$$5` does.
    const next = kids[i + 1]
    const double = `$$${latex}$$`
    if (delim === '$' && next?.type === 'text' && /^\d/.test(next.text ?? '') && scanInlineMath(double, '')?.raw === double) delim = '$$'
    return { type: 'text', text: delim + latex + delim, marks: [...kid.marks, { type: MATH_SOURCE, attrs: { latex, delim } }] }
  })
  return out.every((k, i) => k === kids[i]) ? node : { ...node, content: out }
}

const NESTED_DELIMS: Record<string, string> = { italic: '*', bold: '**' }

/**
 * `*a *b* c*` (also `Lehrer*innen und *kursiv* und Schüler*innen`, where the Gendersternchen pair)
 * loads as text that carries the same emphasis twice. The serializer writes a mark once, so the
 * inner delimiters would get lost. They are written as source text around the inner run instead:
 * neighbouring inline nodes with the same doubled emphasis form one run (`*b **c** $x$*`), and the
 * delimiters carry only the outer emphasis plus marks shared with the text around the run, so they
 * sit outside the run's own marks (bold, strike, code, link …).
 */
function nestedEmphasis(node: JSONContent): JSONContent {
  const kids = node.content
  if (!kids) return node
  const marksOf = (n: JSONContent | undefined): MarkJSON[] => (n?.marks ?? []) as MarkJSON[]
  const key = (m: MarkJSON): string => m.type + JSON.stringify(m.attrs ?? {})
  const doubled = (n: JSONContent): string =>
    Object.keys(NESTED_DELIMS)
      .filter((t) => marksOf(n).filter((m) => m.type === t).length > 1)
      .join(',')
  const out: JSONContent[] = []
  for (let i = 0; i < kids.length; ) {
    const twice = doubled(kids[i])
    if (!twice) {
      out.push(nestedEmphasis(kids[i++]))
      continue
    }
    let end = i + 1
    while (end < kids.length && doubled(kids[end]) === twice) end++
    const run = kids.slice(i, end)
    const types = twice.split(',')
    // One copy of each doubled emphasis less on every node of the run.
    const dropOne = (marks: MarkJSON[]): MarkJSON[] => marks.filter((m, j) => !types.includes(m.type) || marks.findIndex((n) => n.type === m.type) !== j)
    const outer = dropOne(marksOf(run[0])).filter((m) => {
      if (types.includes(m.type)) return true
      const has = (n: JSONContent | undefined): boolean => marksOf(n).some((x) => key(x) === key(m))
      return run.every(has) && (i === 0 || has(kids[i - 1])) && (end === kids.length || has(kids[end])) && (i > 0 || end < kids.length)
    })
    const delim = types.map((t) => NESTED_DELIMS[t]).join('')
    const source = (text: string): JSONContent => ({ type: 'text', text, marks: [...outer, { type: 'rawHtmlInline' }] })
    out.push(source(delim), ...run.map((n) => ({ ...n, marks: dropOne(marksOf(n)) })), source([...delim].reverse().join('')))
    i = end
  }
  return out.length === kids.length && out.every((k, i) => k === kids[i]) ? node : { ...node, content: out }
}

const installed = new WeakSet<object>()

/** Replaces the editor's text escaping (and HTML entity encoding) with escapeMarkdownText. */
function installEscaping(editor: Editor): void {
  // Private in the .d.ts (see task 1 API facts); an instance override is the supported hook.
  const manager = editor.markdown as unknown as ManagerInternals | undefined
  if (!manager || installed.has(manager)) return
  installed.add(manager)
  // On load a mark applies to text only; formulas and footnote refs inside it get it too.
  const applyMark = manager.applyMarkToContent.bind(manager)
  manager.applyMarkToContent = (type, content, attrs) =>
    applyMark(type, content, attrs).map((n) =>
      MARKED_ATOMS.has(n.type ?? '') ? { ...n, marks: [...((n.marks ?? []) as MarkJSON[]), attrs ? { type, attrs } : { type }] } : n
    )
  const bare = new WeakMap<JSONContent, Set<number>>()
  const code = manager.codeTypes
  const isCode = (n: JSONContent): boolean => ((n.marks ?? []) as MarkJSON[]).some((m) => code.has(m.type))

  // An intraword `*` next to unrelated emphasis (`Mitarbeiter*innen und **fett**`) stays bare
  // when the block re-parses the same without its escape. Only blocks with such a `*` are
  // rendered again, once per candidate; this runs on save, never per keystroke.
  const settleStars = (block: JSONContent): void => {
    const kids = block.content ?? []
    if (!kids.some((k) => k.type === 'text')) {
      for (const kid of kids) settleStars(kid)
      return
    }
    if (code.has(block.type ?? '')) return
    const candidates: [JSONContent, number][] = []
    // A bare `*` in other text could be a partner too: then the escapes stay as they are.
    const starTexts = kids.filter((k) => k.type === 'text' && !isCode(k) && (k.text ?? '').includes('*'))
    if (starTexts.length !== 1) return
    for (const kid of kids) {
      if (kid.type !== 'text' || isCode(kid)) continue
      const ctx = contextOf(kid, block, parents.get(block), code)
      if (ctx.starBefore || ctx.starAfter) for (const at of starCandidates(kid.text ?? '')) candidates.push([kid, at])
    }
    if (!candidates.length) return
    const parent = parents.get(block)
    const index = parent?.content?.indexOf(block) ?? 0
    const reparse = (): string => inlineSignature(manager.parse(manager.renderNodeToMarkdown(block, parent, index, 0)))
    // Any failure keeps the escapes: saving must never fail because of this check.
    let base: string
    try {
      base = reparse()
    } catch {
      return
    }
    for (const [kid, at] of candidates) {
      const set = bare.get(kid) ?? new Set<number>()
      bare.set(kid, set.add(at))
      let same = false
      try {
        same = reparse() === base
      } catch {
        same = false
      }
      if (!same) set.delete(at)
    }
  }

  // Safety net for bare brackets: a block whose bare render re-parses differently from the
  // render with every bracket escaped writes every bracket escaped (F3 form). Only blocks with a
  // bracket in text are checked, two renders and two parses each; this runs on save only.
  // Limit: other blocks are re-parsed alone, so only an item start sees its container.
  const strict = new WeakSet<JSONContent>()
  const hasBracket = (n: JSONContent): boolean => n.type === 'text' && !isCode(n) && /[[\]]/.test(n.text ?? '')
  const settleBrackets = (block: JSONContent): void => {
    const kids = block.content ?? []
    if (!kids.some((k) => k.type === 'text')) {
      for (const kid of kids) settleBrackets(kid)
      return
    }
    if (code.has(block.type ?? '') || !kids.some(hasBracket)) return
    const parent = parents.get(block)
    const index = parent?.content?.indexOf(block) ?? 0
    // An item's first paragraph is read in its list (a checkbox only forms there): render a list
    // with this item and the next one (a lone `[x]` reads as a task only when an item follows).
    const list = parent?.type === 'listItem' && parent.content?.[0] === block ? parents.get(parent) : undefined
    const items = list?.content ?? []
    const at = items.indexOf(parent!)
    // The last item also gets the first item of a list right after its own (they merge on save).
    const after = list && at === items.length - 1 ? listAfter(list) : undefined
    const tail = (): string =>
      after?.content?.length ? '\n\n' + manager.renderNodeToMarkdown({ ...after, content: after.content.slice(0, 1) }, parents.get(after), 1, 0) : ''
    const render =
      list && at >= 0
        ? (): string => manager.renderNodeToMarkdown({ ...list, content: items.slice(at, at + 2) }, parents.get(list), 0, 0) + tail()
        : (): string => manager.renderNodeToMarkdown(block, parent, index, 0)
    // Any failure keeps the escapes: saving must never fail because of this check.
    try {
      const loose = render()
      strict.add(block)
      const escaped = render()
      // `\[` reads back as a kept escape, `[` as plain text: the same text for this check.
      // The document's kept link definitions go along, so a bare `[r]` that would use one is caught.
      const read = (md: string): string => inlineSignature(manager.parse(defs ? md + '\n\n' + defs : md), KEPT_ONLY)
      if (loose === escaped || read(loose) === read(escaped)) strict.delete(block)
    } catch {
      strict.add(block)
    }
  }

  // Bare-link safety: a link whose text matches its href (http/https, mailto, www.) is written
  // bare only when it is a single non-code text node and re-parsing the block yields the exact
  // same inline content (catches neighbouring punctuation, formulas, brackets, inner marks, and
  // marked's GFM backpedal/case rules). Runs on save only, only for blocks with link candidates.
  const sameLink = (a: JSONContent | undefined, href: string): boolean => {
    const m = a ? linkMark(a) : undefined
    return !!m && String(m.attrs?.href ?? '') === href
  }
  const setBareFlag = (kid: JSONContent, on: boolean): void => {
    const marks = (kid.marks ?? []) as MarkJSON[]
    kid.marks = marks.map((m) => {
      if (m.type !== 'link') return m
      const next = { ...(m.attrs ?? {}) }
      if (on) next.bare = true
      else delete next.bare
      return { ...m, attrs: next }
    })
  }
  const settleBareLinks = (block: JSONContent): void => {
    const kids = block.content ?? []
    if (!kids.some((k) => k.type === 'text')) {
      for (const kid of kids) settleBareLinks(kid)
      return
    }
    if (code.has(block.type ?? '')) return
    const parent = parents.get(block)
    const inCell = CELLS.has(parent?.type ?? '')
    const candidates: JSONContent[] = []
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i]
      if (kid.type !== 'text' || isCode(kid)) continue
      const marks = (kid.marks ?? []) as MarkJSON[]
      if (marks.some((m) => TRANSPARENT.has(m.type))) continue
      const link = linkMark(kid)
      if (!link || link.attrs?.title) continue
      const href = String(link.attrs?.href ?? '')
      const text = kid.text ?? ''
      if (!bareLinkText(text, href)) continue
      // Multi-node links (e.g. `[www.**example.com**](...)`) cannot be emitted bare.
      if (sameLink(kids[i - 1], href) || sameLink(kids[i + 1], href)) continue
      // Pipes inside a table cell get escaped by the table serializer.
      if (inCell && text.includes('|')) continue
      candidates.push(kid)
    }
    if (!candidates.length) return
    const index = parent?.content?.indexOf(block) ?? 0
    const renderBlock = (): string => manager.renderNodeToMarkdown(block, parent, index, 0)
    // Parse `base` without `defs`: marked unescapes `\[1\]` inside `[...](...)` before resolving
    // references, which would corrupt `base` when a `[1]: ...` definition exists in the document.
    // Candidate bare renders are parsed WITH `defs` (stripping the appended definition blocks) so
    // any bare link that would interact with a kept definition is still caught.
    const read = (md: string, withDefs: boolean): string => {
      const parsed = manager.parse(withDefs && defs ? md + '\n\n' + defs : md)
      const trimmed = withDefs && defCount && parsed.content ? { ...parsed, content: parsed.content.slice(0, -defCount) } : parsed
      return inlineSignature(trimmed, KEPT_ONLY)
    }
    let base: string
    try {
      base = read(renderBlock(), false)
    } catch {
      return
    }
    for (const kid of candidates) {
      setBareFlag(kid, true)
      plans.delete(block)
      let same = false
      try {
        same = read(renderBlock(), true) === base
      } catch {
        same = false
      }
      if (!same) {
        setBareFlag(kid, false)
        plans.delete(block)
      }
    }
  }

  // Link definitions the document keeps (raw blocks), read once per top-level save: nested
  // serialize calls (render below) see the whole document's labels.
  let depth = 0
  let defs = ''
  let defCount = 0
  let labels: ReadonlySet<string> = new Set()
  const collectDefinitions = (input: unknown): void => {
    const texts: string[] = []
    const visit = (n: JSONContent): void => {
      if (n.type === 'rawBlock' && n.attrs?.kind === 'definition') texts.push((n.content ?? []).map((c) => c.text ?? '').join(''))
      else for (const kid of n.content ?? []) visit(kid)
    }
    if (input && typeof input === 'object') visit(input as JSONContent)
    defs = texts.join('\n\n')
    defCount = texts.length
    labels = new Set(texts.flatMap(definitionLabels))
  }

  const serialize = manager.serialize.bind(manager)
  manager.serialize = (input) => {
    if (depth === 0) collectDefinitions(input)
    depth++
    try {
      return serializeDoc(input)
    } finally {
      depth--
    }
  }
  const serializeDoc = (input: Parameters<typeof serialize>[0]): string => {
    const render = (blocks: JSONContent[]): string => manager.serialize({ type: 'doc', content: blocks }).replace(/^\n+|\n+$/g, '')
    const doc = input && typeof input === 'object' ? nestedEmphasis(markedAtoms(leadingMathItems(oneLineHeadings(input), render))) : input
    const walk = (n: JSONContent): void => {
      for (const kid of n.content ?? []) {
        parents.set(kid, n)
        codeOf.set(kid, code)
        walk(kid)
      }
    }
    if (doc && typeof doc === 'object') {
      codeOf.set(doc, code)
      walk(doc)
      settleBareLinks(doc)
      settleStars(doc)
      settleBrackets(doc)
    }
    return serialize(doc)
  }
  manager.encodeTextForMarkdown = (text, node, parent) => {
    // Escapes the file had (`\$`, `\(` …) come back as they were.
    if (((node.marks ?? []) as MarkJSON[]).some((m) => m.type === 'keptEscape') && text.replace(KEPT_CHARS, '') === '') return text.replace(KEPT_CHARS, '\\$&')
    // Approved bare links (URL, e-mail, www.) are written verbatim so `[1]`, `*`, `_`, `==` inside them are never escaped.
    if ((parent?.type && code.has(parent.type)) || isCode(node) || isBareLink(node) || ((node.marks ?? []) as MarkJSON[]).some((m) => m.type === MATH_SOURCE)) return text
    return escapeMarkdownText(text, {
      ...contextOf(node, parent, parent ? parents.get(parent) : undefined, code),
      bare: bare.get(node),
      labels,
      allBrackets: parent ? strict.has(parent) : false,
      dollars: dollarsOf(node, parent)
    })
  }
}

/** Strike that only reads `~~text~~`, plus the minimal text escaping on save. */
export function markdownSafety(): AnyExtension {
  return Strike.extend({
    markdownTokenizer: {
      name: 'strike',
      level: 'inline',
      start: (src: string) => src.indexOf('~'),
      tokenize: (src: string, _tokens: MarkdownToken[], lexer: MarkdownLexer) => tokenizeTilde(src, lexer)
    },
    // Must run after Markdown's onBeforeCreate (it creates editor.markdown): register this
    // extension after Markdown. onCreate (async) is only a fallback.
    onBeforeCreate() {
      installEscaping(this.editor)
    },
    onCreate() {
      installEscaping(this.editor)
    }
  })
}
