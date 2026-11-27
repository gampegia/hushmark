// Callouts: a blockquote whose first line is a marker `[!TYPE]` (optional fold sign `+`/`-`
// and title). Saved back exactly as written. The box styling and node view come later; this
// renders a plain div with the callout kind.
import { Node, type MarkdownToken } from '@tiptap/core'
import Blockquote from '@tiptap/extension-blockquote'
import { calloutKind, parseCalloutMarker } from '../syntax/callout-scan'

type Lexer = { blockTokens: (src: string) => MarkdownToken[]; inlineTokens: (src: string) => MarkdownToken[] }
type JSONNode = { type?: string; attrs?: Record<string, unknown>; content?: JSONNode[] }
type RenderHelpers = { renderChildren: (nodes: JSONNode[]) => string; renderChild?: (node: JSONNode, index: number) => string }

const QUOTE_START = /^ {0,3}> ?\[!/
// The blockquote probe below lexes a source that starts with a marker again; that one call
// must reach marked's own blockquote tokenizer, not this one.
let probing: string | null = null

/** marked's blockquote token for `src` (lazy lines and all), never a callout. */
function probeQuote(src: string, lexer: Lexer): MarkdownToken | undefined {
  const before = probing
  probing = src
  try {
    return lexer.blockTokens(src)[0]
  } finally {
    probing = before
  }
}

/** Prefixes rendered lines with `> ` (blank lines with `>`), like the stock blockquote. */
function quoteLines(text: string): string {
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n')
}

/** Renders block children one by one, joined with a `>` line (stock blockquote layout). */
function renderBody(kids: JSONNode[], h: RenderHelpers, offset: number): string {
  return kids
    .map((kid, i) => quoteLines(h.renderChild ? h.renderChild(kid, i + offset) : h.renderChildren([kid])))
    .join('\n>\n')
}

export const CalloutTitle = Node.create({
  name: 'calloutTitle',
  content: 'inline*',
  defining: true,

  parseHTML() {
    return [{ tag: 'div.callout-title' }]
  },

  renderHTML() {
    return ['div', { class: 'callout-title' }, 0]
  },

  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'calloutTitle block*',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'NOTE',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-callout-type') ?? 'NOTE',
        renderHTML: (attrs: { type?: string }) => ({ 'data-callout-type': attrs.type ?? 'NOTE' })
      },
      fold: {
        default: '',
        parseHTML: (el: HTMLElement) => {
          const f = el.getAttribute('data-fold')
          return f === '+' || f === '-' ? f : ''
        },
        renderHTML: (attrs: { fold?: string }) => (attrs.fold ? { 'data-fold': attrs.fold } : {})
      },
      // Whitespace between marker and title from the file when it was not a single space.
      sep: { default: null, rendered: false }
    }
  },

  parseHTML() {
    return [{ tag: 'div.callout' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, class: 'callout', 'data-callout': calloutKind(String(node.attrs.type)) }, 0]
  },

  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start: (src: string) => src.search(/^ {0,3}> ?\[!/m),
    tokenize: (src: string, _tokens: MarkdownToken[], lexer: Lexer) => {
      if (src === probing || !QUOTE_START.test(src)) return undefined
      const first = src.split('\n', 1)[0]
      if (!parseCalloutMarker(first.replace(/^ {0,3}> ?/, ''))) return undefined
      // A blank line always ends a blockquote, so the probe only needs the text up to it.
      const blank = /\n[ \t]*(?:\n|$)/.exec(src)
      const chunk = blank ? src.slice(0, blank.index + 1) : src
      const quote = probeQuote(chunk, lexer)
      const text = typeof quote?.text === 'string' ? quote.text : ''
      const nl = text.indexOf('\n')
      const marker = parseCalloutMarker(text)
      if (quote?.type !== 'blockquote' || !marker) return undefined
      const rest = nl < 0 ? '' : text.slice(nl + 1)
      // The body is lexed as a blockquote of its own, so marked reads it at quote level
      // (paragraphs, nested quotes and callouts) just as it would inside a plain quote.
      const body = rest.trim() ? (probeQuote(quoteLines(rest), lexer)?.tokens ?? []) : []
      return {
        type: 'callout',
        raw: quote.raw,
        calloutType: marker.type,
        fold: marker.fold,
        sep: marker.sep,
        titleTokens: lexer.inlineTokens(marker.title),
        tokens: body
      }
    }
  },

  parseMarkdown: (token, helpers) =>
    helpers.createNode('callout', { type: token.calloutType as string, fold: token.fold as string, sep: (token.sep as string | undefined) ?? null }, [
      helpers.createNode('calloutTitle', {}, helpers.parseInline(token.titleTokens as MarkdownToken[])),
      ...helpers.parseChildren((token.tokens ?? []) as MarkdownToken[])
    ]),

  renderMarkdown: (node, h) => {
    const [title, ...body] = (node.content ?? []) as JSONNode[]
    const titleText = title ? (h.renderChild ? h.renderChild(title, 0) : h.renderChildren([title])) : ''
    const head = `> [!${String(node.attrs?.type ?? 'NOTE')}]${String(node.attrs?.fold ?? '')}` + (titleText ? String(node.attrs?.sep ?? ' ') + titleText : '')
    return body.length ? head + '\n' + renderBody(body, h, 1) : head
  }
})

/**
 * Stock blockquote whose first line never reads back as a callout marker: a quote typed in
 * the editor starting with `[!NOTE]` gets `\[!NOTE]` on save.
 */
export const QuoteBlockquote = Blockquote.extend({
  renderMarkdown: (node, h) => {
    const kids = (node.content ?? []) as JSONNode[]
    const out = renderBody(kids, h, 0)
    if (kids[0]?.type !== 'paragraph' || !parseCalloutMarker(out.slice(2))) return out
    return '> \\' + out.slice(2)
  }
})
