// Ordered lists with numeric markers are read by marked's own list rule. The stock tokenizer
// strips one space too few from continuation lines (`1. ` is 3 wide, it removes 2), so a fenced
// code block or a `$$` formula inside an item gained one space of indent on every save.
// The stock tokenizer stays for roman and letter markers (`i.`, `a)`), which marked does not
// know, and for lists where marked's rule would lose text on save: an item that starts with a
// checkbox (`1. [ ] a`: marked drops it) or with a block (`1. ---`, `1. # H`, a quote).
import type { MarkdownToken } from '@tiptap/core'
import { OrderedList } from '@tiptap/extension-list'

type Tokenizer = { tokenize: (src: string, tokens: MarkdownToken[], lexer: unknown) => MarkdownToken | undefined | void }

const NUMERIC_ITEM = /^ {0,3}\d{1,9}[.)][ \t]/
const ITEM_LINE = /^ *\d{1,9}[.)](?:[ \t]+(.*))?$/
// Item text that marked would read as a checkbox or a block. `$$`, fences and raw HTML are fine
// (see leadingMathItems in markdown-safety.ts).
const RISKY_START = /^(?:\[[ xX]\](?:[ \t]|$)|#{1,6}(?:[ \t]|$)|([-*_])[ \t]*(?:\1[ \t]*){2,}$|>|[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/
const stock = OrderedList.config.markdownTokenizer as unknown as Tokenizer

/** True when an item of the list at the start of `src` starts with a checkbox or a block. */
export function needsStockList(src: string): boolean {
  const lines = src.split('\n')
  let blank = false
  for (const line of lines) {
    if (line.trim() === '') {
      blank = true
      continue
    }
    const item = ITEM_LINE.exec(line)
    // After a blank line, an unindented line that is no item ends the list.
    if (!item && blank && !/^[ \t]/.test(line)) return false
    blank = false
    if (item && RISKY_START.test(item[1] ?? '')) return true
  }
  return false
}

export const NumericOrderedList = OrderedList.extend({
  markdownTokenizer: {
    name: 'orderedList',
    level: 'block',
    start: () => -1,
    // Returning nothing hands numeric lists to marked's built-in list tokenizer.
    tokenize: (src: string, tokens: MarkdownToken[], lexer: unknown) =>
      NUMERIC_ITEM.test(src) && !needsStockList(src) ? undefined : stock.tokenize(src, tokens, lexer)
  },

  // marked's items go through the list item parser, like bullet lists. The stock items
  // (roman and letter markers, risky lists) are already shaped for the stock parser.
  parseMarkdown(token, helpers) {
    if (token.type !== 'list' || !token.ordered) return []
    const items = (token.items ?? []) as MarkdownToken[]
    if (items.some((item) => item.type !== 'list_item' || !('task' in item))) return this.parent?.(token, helpers) ?? []
    const start = typeof token.start === 'number' ? token.start : 1
    // Blank lines between items are no content (they would save as a whitespace-only line).
    const content = helpers.parseChildren(items.map((item) => ({ ...item, tokens: (item.tokens ?? []).filter((t) => t.type !== 'space') })))
    return start !== 1 ? { type: 'orderedList', attrs: { start }, content } : { type: 'orderedList', content }
  }
})
