// Raw HTML in notes: kept verbatim on load and save, shown as muted source text.
// Never rendered as HTML. `rawBlock` with kind 'markdown' also holds Markdown the
// editor cannot model (used by footnotes).
import { Mark, Node } from '@tiptap/core'
import { scanHtmlBlock, scanHtmlInline } from '../syntax/html-scan'

export type RawBlockKind = 'html' | 'markdown'

/** Smallest index in `src` where `scan` succeeds at `candidates`, or -1. */
function firstHit(src: string, candidates: RegExp, scan: (s: string) => string | null): number {
  candidates.lastIndex = 0
  for (let m = candidates.exec(src); m; m = candidates.exec(src)) {
    if (scan(src.slice(m.index))) return m.index
    candidates.lastIndex = m.index + 1
  }
  return -1
}

export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: 'html' as RawBlockKind,
        parseHTML: (el: HTMLElement) => (el.getAttribute('data-kind') === 'markdown' ? 'markdown' : 'html'),
        renderHTML: (attrs: { kind?: RawBlockKind }) => ({ 'data-kind': attrs.kind ?? 'html' })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'pre.raw-block', preserveWhitespace: 'full', priority: 60 }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['pre', { ...HTMLAttributes, class: 'raw-block', spellcheck: 'false' }, ['code', 0]]
  },

  markdownTokenizer: {
    name: 'rawBlock',
    level: 'block',
    // Only line starts where an HTML block may interrupt a paragraph (preflight C2).
    // Index 0 is skipped: marked calls this with the paragraph minus its first character.
    start: (src: string) => firstHit(src, /\n {0,3}</g, (s) => scanHtmlBlock(s.slice(1), true)) + 1 || -1,
    tokenize: (src: string) => {
      const text = scanHtmlBlock(src)
      if (text === null) return undefined
      const raw = src.startsWith(text + '\n') ? text + '\n' : text
      return { type: 'rawBlock', raw, text }
    }
  },

  parseMarkdown: (token, helpers) =>
    helpers.createNode('rawBlock', { kind: 'html' }, token.text ? [helpers.createTextNode(token.text as string)] : []),

  renderMarkdown: (node) => (node.content ?? []).map((child) => child.text ?? '').join(''),

  addKeyboardShortcuts() {
    return {
      // Enter inserts a newline (ProseMirror's newlineInCode); a third Enter at the end leaves
      // the block, like a code block. Mod-Enter (exitCode) comes from the core keymap.
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection
        if (!empty || $from.parent.type !== this.type) return false
        const atEnd = $from.parentOffset === $from.parent.content.size
        if (!atEnd || !$from.parent.textContent.endsWith('\n\n')) return false
        return editor
          .chain()
          .command(({ tr }) => {
            tr.delete($from.pos - 2, $from.pos)
            return true
          })
          .exitCode()
          .run()
      }
    }
  }
})

export const RawHtmlInline = Mark.create({
  name: 'rawHtmlInline',
  code: true,
  inclusive: false,
  excludes: '_',

  parseHTML() {
    return [{ tag: 'span.raw-inline' }]
  },

  renderHTML() {
    return ['span', { class: 'raw-inline', spellcheck: 'false' }, 0]
  },

  markdownTokenizer: {
    name: 'rawHtmlInline',
    level: 'inline',
    start: (src: string) => firstHit(src, /</g, scanHtmlInline),
    tokenize: (src: string) => {
      const text = scanHtmlInline(src)
      return text === null ? undefined : { type: 'rawHtmlInline', raw: text, text }
    }
  },

  parseMarkdown: (token, helpers) => helpers.applyMark('rawHtmlInline', [{ type: 'text', text: token.text as string }]),

  // code: true puts this mark in codeTypes, so the text is neither escaped nor entity-encoded.
  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})
