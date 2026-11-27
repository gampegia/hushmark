// Footnotes: references `[^id]` and definition runs `[^id]: text` stay where they are in the
// file. A run of definitions is one footnoteGroup, so a tight run saves without blank lines.
// Definitions with indented follow-up paragraphs are kept verbatim as a Markdown raw block.
import { Mark, Node, type MarkdownToken } from '@tiptap/core'
import { scanFootnoteDefs, scanFootnoteRef } from '../syntax/footnote-scan'
import { tightBeforeToken } from './raw-html'

const idAttr = {
  id: {
    default: '',
    parseHTML: (el: HTMLElement) => el.getAttribute('data-id') ?? '',
    renderHTML: (attrs: { id?: string }) => ({ 'data-id': attrs.id ?? '' })
  }
}

export const FootnoteRef = Node.create({
  name: 'footnoteRef',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes: () => idAttr,

  parseHTML() {
    return [{ tag: 'sup.footnote-ref' }]
  },

  // The number is added in Task 11.
  renderHTML({ HTMLAttributes }) {
    return ['sup', { class: 'footnote-ref', 'data-id': HTMLAttributes['data-id'] }]
  },

  markdownTokenizer: {
    name: 'footnoteRef',
    level: 'inline',
    start: (src: string) => src.indexOf('[^'),
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const prev = tokens[tokens.length - 1]?.raw?.slice(-1)
      const ref = scanFootnoteRef(src, prev)
      if (ref) return { type: 'footnoteRef', raw: ref.raw, id: ref.id }
      // `[^id]:` at a line start inside text (a lazy line, a list item's first line): no ref,
      // but kept verbatim so it is not escaped on save.
      const label = scanFootnoteRef(src, 'x')
      return label ? { type: 'footnoteLiteral', raw: label.raw, text: label.raw } : undefined
    }
  },

  parseMarkdown: (token, helpers) => helpers.createNode('footnoteRef', { id: token.id as string }),

  renderMarkdown: (node) => `[^${node.attrs?.id ?? ''}]`
})

/** `[^id]` text that looks like a definition but sits inside text; saved without escapes. */
export const FootnoteLiteral = Mark.create({
  name: 'footnoteLiteral',
  code: true,
  inclusive: false,

  parseHTML() {
    return [{ tag: 'span.footnote-literal' }]
  },

  renderHTML() {
    return ['span', { class: 'footnote-literal' }, 0]
  },

  parseMarkdown: (token, helpers) => helpers.applyMark('footnoteLiteral', [{ type: 'text', text: token.text as string }]),

  // code: true puts this mark in codeTypes, so the text is not escaped.
  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})

export const FootnoteDef = Node.create({
  name: 'footnoteDef',
  content: 'inline*',
  defining: true,

  addAttributes: () => ({
    ...idAttr,
    // Whitespace after `[^id]:` from the file when it was not a single space.
    sep: { default: null, rendered: false }
  }),

  parseHTML() {
    return [{ tag: 'div.footnote-def' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { class: 'footnote-def', 'data-id': HTMLAttributes['data-id'] }, 0]
  },

  renderMarkdown: (node, h) => {
    const text = node.content ? h.renderChildren(node.content) : ''
    const sep = (node.attrs?.sep as string | null | undefined) ?? (text ? ' ' : '')
    return `[^${node.attrs?.id ?? ''}]:` + sep + text
  }
})

/**
 * True when the lexer reads top-level blocks (document or blockquote); inside list items marked
 * reads line-by-line `text` blocks. The lexer helper does not expose its state, so this lexes
 * a probe: top level gives a paragraph. The probe leaves an orphan entry in marked's inline
 * queue. marked's merge of a lazy line updates the last queue entry, so after the probe the
 * caller must always return a token, never hand the line back to marked.
 */
function atTopLevel(lexer: { blockTokens: (src: string) => MarkdownToken[] }): boolean {
  return lexer.blockTokens('x')[0]?.type === 'paragraph'
}

// Lines up to a blank line or a line that starts another block (nested list, heading, quote,
// fence). marked never merges a following block into the text token returned here.
const ITEM_TEXT = /^[^\n]*(?:\n|$)(?:(?! {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)| {0,3}(?:#{1,6}(?:[ \t]|$)|>|```|~~~))[^\n]*\S[^\n]*(?:\n|$))*/

export const FootnoteGroup = Node.create({
  name: 'footnoteGroup',
  group: 'block',
  content: 'footnoteDef+',

  addAttributes() {
    // No blank line before this group in the file (see TightDocument).
    return { tightBefore: { default: false, rendered: false } }
  },

  parseHTML() {
    return [{ tag: 'div.footnote-group' }]
  },

  renderHTML() {
    return ['div', { class: 'footnote-group' }, 0]
  },

  markdownTokenizer: {
    name: 'footnoteGroup',
    level: 'block',
    // Definitions never interrupt a paragraph (like link reference definitions).
    start: () => -1,
    tokenize: (src: string, tokens: MarkdownToken[], lexer) => {
      const run = scanFootnoteDefs(src)
      if (!run) return undefined
      // Right after paragraph or item text the line is a lazy continuation line: marked's
      // link-definition step appends it to that text.
      const prev = tokens[tokens.length - 1]
      if (prev?.type === 'paragraph' || prev?.type === 'text') return undefined
      if (!atTopLevel(lexer)) {
        // Inside a list item: keep the lines as item text. Returning nothing would let
        // marked read them as link definitions and drop them.
        const raw = ITEM_TEXT.exec(src)![0]
        const text = raw.replace(/\n$/, '')
        return { type: 'text', raw, text, tokens: lexer.inlineTokens(text) }
      }
      const tightBefore = tightBeforeToken(tokens)
      if (run.complex) return { type: 'footnoteGroup', raw: run.raw, complex: true, text: run.raw.replace(/\n$/, ''), tightBefore }
      // parseInline takes tokens, so each definition is lexed here (preflight m3).
      const defs = run.defs.map((d) => ({ id: d.id, sep: d.sep, tokens: lexer.inlineTokens(d.text) }))
      return { type: 'footnoteGroup', raw: run.raw, complex: false, defs, tightBefore }
    }
  },

  parseMarkdown: (token, helpers) => {
    const tightBefore = token.tightBefore === true
    if (token.complex) {
      return helpers.createNode('rawBlock', { kind: 'markdown', tightBefore }, [helpers.createTextNode(token.text as string)])
    }
    const defs = token.defs as { id: string; sep?: string; tokens: MarkdownToken[] }[]
    return helpers.createNode(
      'footnoteGroup',
      { tightBefore },
      defs.map((d) => helpers.createNode('footnoteDef', d.sep === undefined ? { id: d.id } : { id: d.id, sep: d.sep }, helpers.parseInline(d.tokens)))
    )
  },

  renderMarkdown: (node, h) => (node.content ?? []).map((def) => h.renderChildren([def])).join('\n')
})
