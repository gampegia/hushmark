// Footnotes: references `[^id]` and definition runs `[^id]: text` stay where they are in the
// file. A run of definitions is one footnoteGroup, so a tight run saves without blank lines.
// Definitions with indented follow-up paragraphs are kept verbatim as a Markdown raw block.
import { Node, type MarkdownToken } from '@tiptap/core'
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
    tokenize: (src: string) => {
      const ref = scanFootnoteRef(src)
      return ref ? { type: 'footnoteRef', raw: ref.raw, id: ref.id } : undefined
    }
  },

  parseMarkdown: (token, helpers) => helpers.createNode('footnoteRef', { id: token.id as string }),

  renderMarkdown: (node) => `[^${node.attrs?.id ?? ''}]`
})

export const FootnoteDef = Node.create({
  name: 'footnoteDef',
  content: 'inline*',
  defining: true,

  addAttributes: () => idAttr,

  parseHTML() {
    return [{ tag: 'div.footnote-def' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { class: 'footnote-def', 'data-id': HTMLAttributes['data-id'] }, 0]
  },

  renderMarkdown: (node, h) => {
    const text = node.content ? h.renderChildren(node.content) : ''
    return `[^${node.attrs?.id ?? ''}]:` + (text ? ' ' + text : '')
  }
})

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
      const tightBefore = tightBeforeToken(tokens)
      if (run.complex) return { type: 'footnoteGroup', raw: run.raw, complex: true, text: run.raw.replace(/\n$/, ''), tightBefore }
      // parseInline takes tokens, so each definition is lexed here (preflight m3).
      const defs = run.defs.map((d) => ({ id: d.id, tokens: lexer.inlineTokens(d.text) }))
      return { type: 'footnoteGroup', raw: run.raw, complex: false, defs, tightBefore }
    }
  },

  parseMarkdown: (token, helpers) => {
    const tightBefore = token.tightBefore === true
    if (token.complex) {
      return helpers.createNode('rawBlock', { kind: 'markdown', tightBefore }, [helpers.createTextNode(token.text as string)])
    }
    const defs = token.defs as { id: string; tokens: MarkdownToken[] }[]
    return helpers.createNode(
      'footnoteGroup',
      { tightBefore },
      defs.map((d) => helpers.createNode('footnoteDef', { id: d.id }, helpers.parseInline(d.tokens)))
    )
  },

  renderMarkdown: (node, h) => (node.content ?? []).map((def) => h.renderChildren([def])).join('\n')
})
