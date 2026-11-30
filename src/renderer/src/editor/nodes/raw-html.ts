// Raw HTML in notes: kept verbatim on load and save, shown as muted source text.
// Never rendered as HTML. `rawBlock` with kind 'markdown' also holds Markdown the
// editor cannot model (used by footnotes); kind 'definition' holds link reference definitions.
import { Mark, Node, type MarkdownToken } from '@tiptap/core'
import { definitionLabel } from '../syntax/escape'
import { scanHtmlBlock, scanHtmlInline } from '../syntax/html-scan'

export type RawBlockKind = 'html' | 'markdown' | 'definition'

const KINDS: readonly RawBlockKind[] = ['html', 'markdown', 'definition']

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
        parseHTML: (el: HTMLElement) => KINDS.find((k) => k === el.getAttribute('data-kind')) ?? 'html',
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
      { kind: token.kind === 'definition' ? 'definition' : 'html', tightBefore: token.tightBefore === true, tightAfter: token.tightAfter === true },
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
export const CLOSED_BLOCKS = new Set(['heading', 'codeBlock', 'horizontalRule'])

// Inline nodes whose Markdown starts with `!`, `$` or `[` (never a link definition title `"`, `'`, `(`).
const NON_TITLE_INLINE = new Set(['image', 'inlineMath', 'footnoteRef'])
const DOC_LISTS = new Set(['bulletList', 'orderedList', 'taskList'])

// One newline instead of a blank line between a raw block or footnote group and its
// neighbour when the file had none, as long as reloading gives the same blocks: after the
// block only if its text still ends there, before it only if it may interrupt a preceding
// paragraph. Footnote definitions never interrupt anything, so they need a closed block.
function tightJoin(a: JSONNode, b: JSONNode): boolean {
  // A link definition ends at its line unless the next line can be read as its title.
  if (a.type === 'rawBlock' && a.attrs?.kind === 'definition') {
    if (!a.attrs.tightAfter) return false
    if (b.type !== 'paragraph') return true
    const first = b.content?.[0]
    return (first?.type === 'text' && /^[^"'(\s]/.test(first.text ?? '')) || NON_TITLE_INLINE.has(first?.type ?? '')
  }
  if (b.type === 'rawBlock' && b.attrs?.kind === 'definition') return b.attrs.tightBefore === true && CLOSED_BLOCKS.has(a.type ?? '')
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
    // A lone empty paragraph between two lists also writes &nbsp;, otherwise the lists merge on reload.
    return kids
      .map((kid, i) => {
        const sep = i === 0 ? '' : tightJoin(kids[i - 1], kid) ? '\n' : '\n\n'
        const emptyBetweenLists =
          kid.type === 'paragraph' &&
          !kid.content?.length &&
          DOC_LISTS.has(kids[i - 1]?.type ?? '') &&
          DOC_LISTS.has(kids[i + 1]?.type ?? '')
        return sep + (emptyBetweenLists ? '&nbsp;' : h.renderChild ? h.renderChild(kid, i) : h.renderChildren([kid]))
      })
      .join('')
  }
})

// marked internals used by the definition tokenizer (not in its public types).
interface DefToken { tag: string; raw: string; href: string; title: string }
interface DefLexer {
  tokenizer: { def: (src: string) => DefToken | undefined }
  tokens: { links: Record<string, { href: string; title: string }> }
}

/** Labels of the definitions in a `definition` raw block's text. */
export function definitionLabels(text: string): string[] {
  return [...text.matchAll(/^ {0,3}\[((?:\\.|[^[\]\\])+)\]:/gm)].map((m) => definitionLabel(m[1]))
}

const afterTextLexers = new WeakSet<object>()

/**
 * Link reference definitions (`[r]: url "title"`) as one raw block per run of consecutive
 * definition lines, saved byte for byte. A plain marked extension (not a TipTap tokenizer): it
 * needs the real lexer to register the definitions, so references that use them still resolve.
 * marked drops a definition token whose label is already defined; this keeps it.
 */
export const linkDefinitionTokenizer = {
  name: 'linkDefinitions',
  level: 'block' as const,
  tokenizer(this: { lexer: DefLexer }, src: string, tokens: MarkdownToken[]): MarkdownToken | undefined {
    // A definition cannot interrupt a paragraph: marked then appends it to the paragraph text.
    const last = tokens[tokens.length - 1]
    if (last?.type === 'paragraph' || last?.type === 'text') {
      afterTextLexers.add(this.lexer)
      return undefined
    }
    afterTextLexers.delete(this.lexer)
    const lexer = this.lexer
    let raw = ''
    for (;;) {
      const def = lexer.tokenizer.def(src.slice(raw.length))
      // Footnote definitions (`[^1]: x`) belong to the footnote nodes.
      if (!def || def.tag.startsWith('^')) break
      lexer.tokens.links[def.tag] ??= { href: def.href, title: def.title }
      const body = def.raw.replace(/\n+$/, '')
      raw += def.raw.length > body.length ? body + '\n' : body
      // A blank line (or the end of the input) ends the run.
      if (def.raw.length - body.length !== 1) break
    }
    if (!raw) return undefined
    const text = raw.replace(/\n$/, '')
    return { type: 'rawBlock', kind: 'definition', raw, text, tightBefore: tightBeforeToken(tokens), tightAfter: /^[ \t]*\S/.test(src.slice(raw.length)) }
  }
}

/** Marked extension bundle: keeps link definitions and stops `def` from absorbing blank lines into item text. */
export const linkDefinitionExtension = {
  extensions: [linkDefinitionTokenizer],
  tokenizer: {
    // After paragraph or item text, marked's built-in `def` appends `def.raw` (including all
    // trailing newlines) into `last.text`. Skipping `def` there lets `text` consume only the line
    // and leaves trailing blank lines to `space`.
    def(this: { lexer: object }): undefined | false {
      return afterTextLexers.has(this.lexer) ? undefined : false
    }
  }
}
