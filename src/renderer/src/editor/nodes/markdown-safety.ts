// Markdown safety on load and save: strikethrough only on `~~`, minimal text escaping.
import type { AnyExtension, Editor, JSONContent, MarkdownToken } from '@tiptap/core'
import Strike from '@tiptap/extension-strike'
import { escapeMarkdownText, starCandidates, UNKNOWN, type EscapeContext } from '../syntax/escape'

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
  serialize: (doc: JSONContent) => string
  encodeTextForMarkdown: (text: string, node: JSONContent, parent?: JSONContent) => string
  renderNodeToMarkdown: (node: JSONContent, parent?: JSONContent, index?: number, level?: number) => string
  parse: (markdown: string) => JSONContent
}

/** Inline content of a parsed document as one string: text with its marks, nodes, all with attrs. */
function inlineSignature(doc: JSONContent): string {
  const parts: string[] = []
  let last = ''
  const attrs = (a: Record<string, unknown> | undefined): string =>
    JSON.stringify(Object.entries(a ?? {}).sort(([x], [y]) => (x < y ? -1 : 1)))
  const walk = (n: JSONContent): void => {
    if (n.type === 'text') {
      const marks = ((n.marks ?? []) as MarkJSON[]).map((m) => m.type + attrs(m.attrs)).sort().join(',')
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
const TRANSPARENT = new Set(['footnoteLiteral', 'rawHtmlInline'])
// First and last output character of inline nodes.
const NODE_EDGES: Record<string, [string, string]> = { hardBreak: [' ', '\n'], footnoteRef: ['[', ']'], image: ['!', ')'] }
const EMPHASIS = new Set(['bold', 'italic'])

type MarkJSON = { type: string; attrs?: Record<string, unknown> }
const markTypes = (n: JSONContent | undefined): string[] => ((n?.marks ?? []) as MarkJSON[]).map((m) => m.type).filter((t) => !TRANSPARENT.has(t))

/** One character standing for several delimiters written at the same spot. */
function pick(chars: string[]): string {
  for (const c of [UNKNOWN, '~', '[', ']']) if (chars.includes(c)) return c
  return chars[0]
}

function delims(types: string[], k: 0 | 1 | 2 | 3, node: JSONContent): string[] {
  return types.map((t) => {
    // A bare link (text equal to an http URL) is written without brackets.
    if (t === 'link') {
      const href = ((node.marks ?? []) as MarkJSON[]).find((m) => m.type === 'link')?.attrs?.href
      if (href === node.text && /^https?:\/\//i.test(String(href))) return UNKNOWN
    }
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
  if (next.type === 'text') return (next.text ?? '')[0] ?? UNKNOWN
  return NODE_EDGES[next.type ?? '']?.[0] ?? UNKNOWN
}

/** Context of a text node inside its block, read from the JSON tree being saved. */
function contextOf(node: JSONContent, parent: JSONContent | undefined, grand: JSONContent | undefined, code: Set<string>): EscapeContext {
  const kids = parent?.content ?? []
  const i = kids.indexOf(node)
  const type = parent?.type
  const block = type === 'paragraph' ? (CELLS.has(grand?.type ?? '') ? 'cell' : 'paragraph') : type === 'heading' ? 'heading' : 'other'
  const inLink = markTypes(node).includes('link')
  // Unknown position: assume the worst (line start, more output after, partners everywhere).
  if (i < 0) {
    return { block, inLink, inList: true, lineStart: true, firstLine: true, hasNext: true, starBefore: true, starAfter: true, underBefore: true, underAfter: true }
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
    lineStart: prevChar === undefined || prevChar === '\n',
    firstLine: !before.some((n) => n.type === 'hardBreak' || (n.text ?? '').includes('\n')),
    hasNext: nextChar !== undefined,
    prevChar,
    nextChar,
    starBefore: own || before.some((n) => emphasis(n) || plainText(n).includes('*')),
    starAfter: own || after.some((n) => emphasis(n) || plainText(n).includes('*')),
    underBefore: before.some((n) => plainText(n).includes('_')),
    underAfter: after.some((n) => plainText(n).includes('_'))
  }
}

const installed = new WeakSet<object>()

/** Replaces the editor's text escaping (and HTML entity encoding) with escapeMarkdownText. */
function installEscaping(editor: Editor): void {
  // Private in the .d.ts (see task 1 API facts); an instance override is the supported hook.
  const manager = editor.markdown as unknown as ManagerInternals | undefined
  if (!manager || installed.has(manager)) return
  installed.add(manager)
  const parents = new WeakMap<JSONContent, JSONContent>()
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

  const serialize = manager.serialize.bind(manager)
  manager.serialize = (doc) => {
    const walk = (n: JSONContent): void => {
      for (const kid of n.content ?? []) {
        parents.set(kid, n)
        walk(kid)
      }
    }
    if (doc && typeof doc === 'object') {
      walk(doc)
      settleStars(doc)
    }
    return serialize(doc)
  }
  manager.encodeTextForMarkdown = (text, node, parent) => {
    if ((parent?.type && code.has(parent.type)) || isCode(node)) return text
    return escapeMarkdownText(text, { ...contextOf(node, parent, parent ? parents.get(parent) : undefined, code), bare: bare.get(node) })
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
