// Math formulas: `$…$` / `$$…$$` on one line as inline math, `$$` line blocks as block math.
// Built on the official nodes (KaTeX node view, commands); the Markdown parts are ours so
// prices stay text and every formula saves in the form it was loaded. `\$` in a file stays `\$`.
import { InputRule, Mark, type MarkdownToken } from '@tiptap/core'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import { findTypedInlineMath, scanBlockMath, scanInlineMath } from '../syntax/math-scan'
import { tightBeforeToken } from './raw-html'
import { mathDelim } from './markdown-safety'

export type MathDelim = '$' | '$$'

// Tokens after which a `$` is not "after a dollar" or "after a backslash" for the price rule.
const NEUTRAL = new Set(['escape', 'escapedDollar', 'inlineMath'])

function prevChar(tokens: MarkdownToken[]): string {
  const last = tokens[tokens.length - 1]
  if (!last || NEUTRAL.has(last.type ?? '')) return ''
  return (last.raw ?? '').slice(-1)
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

/** `\$` in a file: shown as `$`, saved as `\$` again (escapes the user wrote are kept). */
export const EscapedDollar = Mark.create({
  name: 'escapedDollar',
  inclusive: false,

  parseHTML() {
    return [{ tag: 'span.escaped-dollar' }]
  },

  renderHTML() {
    return ['span', { class: 'escaped-dollar' }, 0]
  },

  markdownTokenizer: {
    name: 'escapedDollar',
    level: 'inline',
    start: (src: string) => src.indexOf('\\$'),
    tokenize: (src: string) => (src.startsWith('\\$') ? { type: 'escapedDollar', raw: '\\$', text: '$' } : undefined)
  },

  parseMarkdown: (token, helpers) => helpers.applyMark('escapedDollar', [{ type: 'text', text: token.text as string }]),

  // No delimiters: markdown-safety writes every `$` of this text as `\$`.
  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})
