// Raw HTML in notes: kept verbatim on load and save, shown as muted source text.
// Never rendered as HTML. `rawBlock` with kind 'markdown' also holds Markdown the
// editor cannot model (used by footnotes).
import { Mark, Node, type MarkdownToken } from '@tiptap/core'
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

/**
 * True when the block being tokenized follows the previous token without a blank line.
 * marked folds trailing newlines into the previous token's raw (headings, a lone newline
 * after a block), so this looks at the source text, not the token type.
 */
export function tightBeforeToken(tokens: MarkdownToken[]): boolean {
  const prev = tokens[tokens.length - 1]
  return prev !== undefined && prev.type !== 'space' && !/\n[ \t]*\n$/.test(prev.raw ?? '')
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
      },
      // No blank line before / after this block in the file (see TightDocument).
      tightBefore: { default: false, rendered: false },
      tightAfter: { default: false, rendered: false }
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
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const text = scanHtmlBlock(src)
      if (text === null) return undefined
      const raw = src.startsWith(text + '\n') ? text + '\n' : text
      const tightBefore = tightBeforeToken(tokens)
      const tightAfter = /^[ \t]*\S/.test(src.slice(raw.length))
      return { type: 'rawBlock', raw, text, tightBefore, tightAfter }
    }
  },

  parseMarkdown: (token, helpers) =>
    helpers.createNode(
      'rawBlock',
      { kind: 'html', tightBefore: token.tightBefore === true, tightAfter: token.tightAfter === true },
      token.text ? [helpers.createTextNode(token.text as string)] : []
    ),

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

type JSONNode = { type?: string; attrs?: Record<string, unknown>; content?: JSONNode[]; text?: string }

const rawText = (node: JSONNode): string => (node.content ?? []).map((c) => c.text ?? '').join('')

// Blocks that end at a line end, so a footnote definition line right after them stays a
// definition. Paragraphs, list items and quotes would swallow it as a lazy continuation line.
const CLOSED_BLOCKS = new Set(['heading', 'codeBlock', 'horizontalRule'])

// One newline instead of a blank line between a raw block or footnote group and its
// neighbour when the file had none, as long as reloading gives the same blocks: after the
// block only if its text still ends there, before it only if it may interrupt a preceding
// paragraph. Footnote definitions never interrupt anything, so they need a closed block.
function tightJoin(a: JSONNode, b: JSONNode): boolean {
  if (a.type === 'rawBlock' && a.attrs?.tightAfter) {
    const text = rawText(a)
    if (scanHtmlBlock(text + '\nx') === text) return true
  }
  // A block formula ends at its closing `$$` line, so anything may follow it directly.
  if (a.type === 'blockMath' && a.attrs?.tightAfter) return true
  if (!b.attrs?.tightBefore) return false
  // It interrupts a paragraph and may follow any block that ends at its last line.
  if (b.type === 'blockMath') return a.type === 'paragraph' || a.type === 'blockMath' || CLOSED_BLOCKS.has(a.type ?? '')
  if (b.type === 'footnoteGroup' || (b.type === 'rawBlock' && b.attrs.kind === 'markdown')) return CLOSED_BLOCKS.has(a.type ?? '')
  if (b.type === 'rawBlock') {
    const text = rawText(b)
    return a.type !== 'paragraph' || scanHtmlBlock(text + '\n', true) === text
  }
  return false
}

/** StarterKit's Document, with blank-line-free joins around raw HTML blocks and footnote groups. */
export const TightDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'block+',
  renderMarkdown: (node, h) => {
    const kids = (node.content ?? []) as JSONNode[]
    // renderChild keeps the real index and parent, so a child sees its previous sibling
    // (an empty paragraph after an empty paragraph writes the &nbsp; marker).
    return kids
      .map((kid, i) => (i === 0 ? '' : tightJoin(kids[i - 1], kid) ? '\n' : '\n\n') + (h.renderChild ? h.renderChild(kid, i) : h.renderChildren([kid])))
      .join('')
  }
})
