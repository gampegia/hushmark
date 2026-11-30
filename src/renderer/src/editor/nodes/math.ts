// Math formulas: `$…$` / `$$…$$` on one line as inline math, `$$` line blocks as block math.
// Built on the official nodes (KaTeX node view, commands); the Markdown parts are ours so
// prices stay text and every formula saves in the form it was loaded. `\$` in a file stays `\$`.
import { InputRule, Mark, type Editor, type JSONContent, type MarkdownToken } from '@tiptap/core'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { findTypedInlineMath, scanBlockMath, scanInlineMath } from '../syntax/math-scan'
import { tightBeforeToken } from './raw-html'
import { mathDelim } from './markdown-safety'
import { createMathView, MATH_DISPLAY, mathHistoryPlugin } from './math-view'

export type MathDelim = '$' | '$$'

// Tokens after which a `$` is not "after a dollar" or "after a backslash" for the price rule.
const NEUTRAL = new Set(['escape', 'keptEscape', 'inlineMath'])

function prevChar(tokens: MarkdownToken[]): string {
  const last = tokens[tokens.length - 1]
  if (!last || NEUTRAL.has(last.type ?? '')) return ''
  return (last.raw ?? '').slice(-1)
}

const DISPLAY_KEY = new PluginKey<DecorationSet>('mathDisplay')

/** Node decorations for inline `$$x$$` formulas that are alone in their paragraph (shown as a block). */
function displayDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const only = node.childCount === 1 ? node.firstChild! : null
    if (only?.type.name === 'inlineMath' && only.attrs.delim === '$$') {
      decos.push(Decoration.node(pos + 1, pos + 1 + only.nodeSize, {}, { [MATH_DISPLAY]: true }))
    }
    return false // a textblock holds no further blocks
  })
  return DecorationSet.create(doc, decos)
}

export const MathInline = InlineMath.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      delim: {
        default: '$' as MathDelim,
        parseHTML: (el: HTMLElement) => (el.getAttribute('data-delim') === '$$' ? '$$' : '$'),
        renderHTML: (attrs: { delim?: MathDelim }) => ({ 'data-delim': attrs.delim ?? '$' })
      }
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"][data-latex]' }]
  },

  addNodeView() {
    return createMathView(false)
  },

  // Walks blocks only (not text), and only when the document changed.
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: DISPLAY_KEY,
        state: {
          init: (_, state) => displayDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? displayDecorations(tr.doc) : old)
        },
        props: { decorations: (state) => DISPLAY_KEY.getState(state) }
      }),
      mathHistoryPlugin()
    ]
  },

  markdownTokenizer: {
    name: 'inlineMath',
    level: 'inline',
    start: (src: string) => src.indexOf('$'),
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const m = scanInlineMath(src, prevChar(tokens))
      return m ? { type: 'inlineMath', raw: m.raw, latex: m.latex, delim: m.delim } : undefined
    }
  },

  parseMarkdown: (token) => ({ type: 'inlineMath', attrs: { latex: token.latex, delim: token.delim === '$$' ? '$$' : '$' } }),

  renderMarkdown: (node) => {
    const d = mathDelim(node)
    return `${d}${(node.attrs?.latex as string | undefined) ?? ''}${d}`
  },

  // One input rule: a loose regex finds `$…$` before the cursor, scanInlineMath decides (preflight m6).
  addInputRules() {
    return [
      new InputRule({
        find: (text: string) => {
          const hit = findTypedInlineMath(text)
          return hit ? { index: hit.index, text: hit.match.raw, data: { latex: hit.match.latex } } : null
        },
        handler: ({ state, range, match }) => {
          const latex = (match.data as { latex?: string } | undefined)?.latex
          if (typeof latex !== 'string') return null
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex, delim: '$' }))
        }
      })
    ]
  }
})

export const MathBlock = BlockMath.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      form: { default: 'lines', rendered: false },
      // No blank line before / after the block in the file (see TightDocument).
      tightBefore: { default: false, rendered: false },
      tightAfter: { default: false, rendered: false }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="block-math"][data-latex]' }]
  },

  addNodeView() {
    return createMathView(true)
  },

  markdownTokenizer: {
    name: 'blockMath',
    level: 'block',
    // A `$$` line interrupts a paragraph only where a whole block formula starts (preflight C2).
    // Index 0 is skipped: marked calls this with the paragraph minus its first character.
    start: (src: string) => {
      for (let i = src.indexOf('\n$$\n'); i >= 0; i = src.indexOf('\n$$\n', i + 1)) if (scanBlockMath(src.slice(i + 1))) return i + 1
      return -1
    },
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const m = scanBlockMath(src)
      if (!m) return undefined
      return {
        type: 'blockMath',
        raw: m.raw,
        latex: m.latex,
        tightBefore: tightBeforeToken(tokens),
        tightAfter: /^[ \t]*\S/.test(src.slice(m.raw.length))
      }
    }
  },

  parseMarkdown: (token) => ({
    type: 'blockMath',
    attrs: { latex: token.latex, form: 'lines', tightBefore: token.tightBefore === true, tightAfter: token.tightAfter === true }
  }),

  renderMarkdown: (node) => `$$\n${(node.attrs?.latex as string | undefined) ?? ''}\n$$`,

  // Block formulas come from files and paste; no `$$$…$$$` input rule.
  addInputRules() {
    return []
  }
})

const MATH_TYPES = new Set(['inlineMath', 'blockMath'])

const isEmptyMath = (node: JSONContent): boolean =>
  MATH_TYPES.has(node.type ?? '') && String(node.attrs?.latex ?? '').trim() === ''

/** Copy of `node` without empty formulas; a block left with no content gets an empty paragraph. */
function withoutEmptyMath(node: JSONContent): JSONContent {
  if (!node.content) return node
  const content = node.content.filter((c) => !isEmptyMath(c)).map(withoutEmptyMath)
  const lostBlock = content.length === 0 && node.content.some((c) => c.type === 'blockMath')
  return { ...node, content: lostBlock ? [{ type: 'paragraph' }] : content }
}

/** Markdown for a file write: getMarkdown(), minus inline or block formulas whose latex is empty or blank. */
export function markdownForSave(editor: Editor): string {
  let found = false
  editor.state.doc.descendants((node) => {
    if (found) return false
    if (MATH_TYPES.has(node.type.name) && String(node.attrs.latex ?? '').trim() === '') found = true
    return !found
  })
  if (!found || !editor.markdown) return editor.getMarkdown()
  return editor.markdown.serialize(withoutEmptyMath(editor.getJSON()))
}

// Escapes kept as written. `\$` stays `\$` (a price or `\$x\$` stays text); a lone `\(`, `\)`,
// `\[` or `\]` keeps its backslash (`\[1\]` stays as the file has it). A TeX span `\( … \)` or
// `\[ … \]` is kept verbatim as source text (`\,` inside would otherwise lose its backslash); it
// only becomes a formula on paste (Task 8).
const KEPT = /^\\[$()[\]]/

/** Length of a TeX span `\( … \)` / `\[ … \]` at the start of `src`, or 0. */
function texSpan(src: string, tokens: MarkdownToken[]): number {
  const open = src.slice(0, 2)
  if (open !== '\\(' && open !== '\\[') return 0
  const closer = open === '\\(' ? '\\)' : '\\]'
  // `\[x\]` is also how escaped literal brackets look: only `\[` and `\]` on their own lines count.
  if (open === '\\[') {
    const last = tokens[tokens.length - 1]
    if (src[2] !== '\n' || (last && !(last.raw ?? '').endsWith('\n'))) return 0
    const close = src.indexOf('\n\\]', 2)
    return close > 2 && /^(?:\n|$)/.test(src.slice(close + 3)) ? close + 3 : 0
  }
  const close = src.indexOf(closer, 2)
  if (close <= 2 || src.slice(2, close).trim() === '') return 0
  return close + 2
}

/** `\$`, `\(`, `\)`, `\[`, `\]` in a file: shown without the backslash, saved with it again. */
export const KeptEscape = Mark.create({
  name: 'keptEscape',
  inclusive: false,

  parseHTML() {
    return [{ tag: 'span.kept-escape' }]
  },

  renderHTML() {
    return ['span', { class: 'kept-escape' }, 0]
  },

  markdownTokenizer: {
    name: 'keptEscape',
    level: 'inline',
    start: (src: string) => src.search(/\\[$()[\]]/),
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const span = texSpan(src, tokens)
      if (span) return { type: 'keptEscape', raw: src.slice(0, span), text: src.slice(0, span), tex: true }
      return KEPT.test(src) ? { type: 'keptEscape', raw: src.slice(0, 2), text: src[1] } : undefined
    }
  },

  parseMarkdown: (token, helpers) =>
    helpers.applyMark(token.tex ? 'texSource' : 'keptEscape', [{ type: 'text', text: token.text as string }]),

  // No delimiters: markdown-safety writes each kept character of this text with its backslash.
  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})

/** TeX source `\( … \)` / `\[ … \]` from a file, kept verbatim (shown as written). */
export const TexSource = Mark.create({
  name: 'texSource',
  code: true, // in codeTypes: never escaped
  inclusive: false,
  excludes: '_',

  parseHTML() {
    return [{ tag: 'span.tex-source' }]
  },

  renderHTML() {
    return ['span', { class: 'tex-source', spellcheck: 'false' }, 0]
  },

  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})
