// Footnotes: references `[^id]` and definition runs `[^id]: text` stay where they are in the
// file. A run of definitions is one footnoteGroup, so a tight run saves without blank lines.
// Definitions with indented follow-up paragraphs are kept verbatim as a Markdown raw block.
import { Mark, Node, type MarkdownLexerConfiguration, type MarkdownToken } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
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
  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : ''),

  addProseMirrorPlugins() {
    const type = this.type
    return [
      new Plugin({
        // Text typed into the label inherits the mark and would be saved unescaped. Once the
        // marked text is no longer a bare `[^id]` label, drop the mark: it then saves (escaped)
        // like any other text. Only the changed ranges are checked.
        appendTransaction(trs, _old, state) {
          if (!trs.some((tr) => tr.docChanged)) return null
          const ranges: [number, number][] = []
          trs.forEach((tr, i) => {
            const later = trs.slice(i + 1)
            for (const map of tr.mapping.maps) {
              map.forEach((_a, _b, from, to) => {
                ranges.push([
                  later.reduce((p, t) => t.mapping.map(p, -1), from),
                  later.reduce((p, t) => t.mapping.map(p, 1), to)
                ])
              })
            }
          })
          const fix = state.tr
          for (const [from, to] of ranges) {
            state.doc.nodesBetween(Math.max(0, from - 1), Math.min(state.doc.content.size, to + 1), (node, pos) => {
              if (node.isText && type.isInSet(node.marks) && !LITERAL_LABEL.test(node.text ?? '')) {
                fix.removeMark(pos, pos + node.nodeSize, type)
              }
            })
          }
          return fix.docChanged ? fix.setMeta('addToHistory', false) : null
        }
      })
    ]
  }
})

const LITERAL_LABEL = /^\[\^[^\]\s^]+\]$/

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
 * queue, and marked's merge of a following text line into a `text` token updates the last
 * queue entry. So after the probe the caller never returns a `text` token or nothing: it
 * returns a `footnoteGroup` token, which marked never merges into.
 */
function atTopLevel(lexer: MarkdownLexerConfiguration): boolean {
  return lexer.blockTokens('x')[0]?.type === 'paragraph'
}


/**
 * Item text starting with a definition-looking line: that line and every following line that
 * marked would add to the same text (definition-looking lines and paragraph continuations), up
 * to a blank line. Includes the newline after the last line (the caller drops it).
 */
function itemText(src: string, lexer: MarkdownLexerConfiguration): string {
  let end = src.indexOf('\n') + 1 || src.length
  while (end < src.length) {
    const nl = src.indexOf('\n', end)
    const line = src.slice(end, nl < 0 ? src.length : nl)
    if (!line.trim() || !(scanFootnoteDefs(line) || lexer.isParagraphContinuation?.(line))) break
    end = nl < 0 ? src.length : nl + 1
  }
  return src.slice(0, end)
}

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
        // Inside a list item: keep the lines as item text (parsed as a paragraph). Returning
        // nothing would let marked read them as link definitions and drop them.
        // Without the last newline, like marked's own text tokens: a blank line after it then
        // stays a space token, which marks the list as loose.
        const raw = itemText(src, lexer).replace(/\n$/, '')
        return { type: 'footnoteGroup', raw, itemText: true, tokens: lexer.inlineTokens(raw) }
      }
      const tightBefore = tightBeforeToken(tokens)
      if (run.complex) return { type: 'footnoteGroup', raw: run.raw, complex: true, text: run.raw.replace(/\n$/, ''), tightBefore }
      // parseInline takes tokens, so each definition is lexed here (preflight m3).
      const defs = run.defs.map((d) => ({ id: d.id, sep: d.sep, tokens: lexer.inlineTokens(d.text) }))
      return { type: 'footnoteGroup', raw: run.raw, complex: false, defs, tightBefore }
    }
  },

  parseMarkdown: (token, helpers) => {
    if (token.itemText) return helpers.createNode('paragraph', {}, helpers.parseInline(token.tokens as MarkdownToken[]))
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
