// Round-trip safe inline atom node for recognized `:shortcode:` emoji.
// Renders the Unicode glyph in the editor while always serializing back to `:shortcode:` on save.
import { InputRule, Node, mergeAttributes, type MarkdownToken } from '@tiptap/core'
import { findEmojiShortcodeStart, lookupEmoji, scanEmojiShortcode } from '../../../../shared/emoji-shortcodes'

const URL_BEFORE_RE = /(?:https?:\/\/|www\.)\S*$/i

export const EmojiShortcode = Node.create({
  name: 'emojiShortcode',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      shortcode: {
        default: '',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-emoji-shortcode') ?? '',
        renderHTML: (attrs: { shortcode?: string }) => ({ 'data-emoji-shortcode': attrs.shortcode ?? '' })
      }
    }
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-emoji-shortcode]',
        getAttrs: (el) => {
          if (typeof el === 'string') return false
          const shortcode = el.getAttribute('data-emoji-shortcode') ?? ''
          return lookupEmoji(shortcode) ? { shortcode } : false
        }
      }
    ]
  },

  renderHTML({ node, HTMLAttributes }) {
    const shortcode = String(node.attrs.shortcode ?? '')
    const emoji = lookupEmoji(shortcode) ?? `:${shortcode}:`
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'emoji-shortcode',
        'data-emoji-shortcode': shortcode,
        title: `:${shortcode}:`,
        role: 'img',
        'aria-label': shortcode
      }),
      emoji
    ]
  },

  renderText({ node }) {
    const shortcode = String(node.attrs.shortcode ?? '')
    return lookupEmoji(shortcode) ?? `:${shortcode}:`
  },

  markdownTokenizer: {
    name: 'emojiShortcode',
    level: 'inline',
    start: (src: string) => findEmojiShortcodeStart(src),
    tokenize: (src: string, tokens: MarkdownToken[]) => {
      const prevToken = tokens[tokens.length - 1]
      const prevIsEmoji = prevToken?.type === 'emojiShortcode'
      const prevChar = prevToken?.raw?.slice(-1)
      const hit = scanEmojiShortcode(src, prevChar, prevIsEmoji)
      return hit ? { type: 'emojiShortcode', raw: hit.raw, shortcode: hit.shortcode } : undefined
    }
  },

  parseMarkdown: (token, helpers) => helpers.createNode('emojiShortcode', { shortcode: String(token.shortcode ?? '') }),

  renderMarkdown: (node) => `:${String(node.attrs?.shortcode ?? '')}:`,

  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|[^A-Za-z0-9_:/]):([a-z0-9_+-]+):$/,
        handler: ({ state, range, match }) => {
          const shortcode = match[1]
          if (!lookupEmoji(shortcode)) return null
          const $from = state.doc.resolve(range.from)
          if ($from.parent.type.spec.code) return null
          const $end = state.doc.resolve(range.to)
          const marks = state.storedMarks ?? $end.marks()
          if (marks.some((m) => m.type.spec.code)) return null
          const raw = `:${shortcode}:`
          const textBefore = $from.parent.textBetween(0, $end.parentOffset, undefined, '\ufffc')
          const prefix = textBefore.slice(0, Math.max(0, textBefore.length - raw.length))
          if (URL_BEFORE_RE.test(prefix)) return null
          const start = range.to - raw.length
          const nodeMarks = marks.filter((m) => !m.type.spec.code)
          const node = this.type.create({ shortcode }, null, nodeMarks)
          state.tr.replaceWith(start, range.to, node)
        }
      })
    ]
  }
})
