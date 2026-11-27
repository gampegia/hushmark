// Ordered lists with numeric markers are read by marked's own list rule. The stock tokenizer
// strips one space too few from continuation lines (`1. ` is 3 wide, it removes 2), so a fenced
// code block or a `$$` formula inside an item gained one space of indent on every save.
// Roman and letter markers (`i.`, `a)`), which marked does not know, keep the stock tokenizer.
import type { MarkdownToken } from '@tiptap/core'
import { OrderedList } from '@tiptap/extension-list'

type Tokenizer = { tokenize: (src: string, tokens: MarkdownToken[], lexer: unknown) => MarkdownToken | undefined | void }

const NUMERIC_ITEM = /^ {0,3}\d{1,9}[.)][ \t]/
const stock = OrderedList.config.markdownTokenizer as unknown as Tokenizer
export const NumericOrderedList = OrderedList.extend({
  markdownTokenizer: {
    name: 'orderedList',
    level: 'block',
    start: () => -1,
    // Returning nothing hands numeric lists to marked's built-in list tokenizer.
    tokenize: (src: string, tokens: MarkdownToken[], lexer: unknown) => (NUMERIC_ITEM.test(src) ? undefined : stock.tokenize(src, tokens, lexer))
  },

  // marked's items go through the list item parser, like bullet lists. The stock items
  // (roman and letter markers) are already shaped for the stock parser.
  parseMarkdown(token, helpers) {
    if (token.type !== 'list' || !token.ordered) return []
    if (!NUMERIC_ITEM.test(token.raw ?? '')) return this.parent?.(token, helpers) ?? []
    const start = typeof token.start === 'number' ? token.start : 1
    const content = token.items ? helpers.parseChildren(token.items as MarkdownToken[]) : []
    return start !== 1 ? { type: 'orderedList', attrs: { start }, content } : { type: 'orderedList', content }
  }
})
