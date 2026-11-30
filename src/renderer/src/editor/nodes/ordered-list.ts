// Ordered lists with numeric markers are read by marked's own list rule. The stock tokenizer
// strips one space too few from continuation lines (`1. ` is 3 wide, it removes 2), so a fenced
// code block or a `$$` formula inside an item gained one space of indent on every save.
// The stock tokenizer stays for roman and letter markers (`i.`, `a)`), which marked does not
// know, and for lists where marked's rule would lose text on save: an item that starts with a
// checkbox (`1. [ ] a`: marked drops it) or with a block (`1. ---`, a quote). A heading is fine
// (`1. # H`, see list-item.ts).
import type { MarkdownToken } from '@tiptap/core'
import { OrderedList } from '@tiptap/extension-list'

type Tokenizer = { tokenize: (src: string, tokens: MarkdownToken[], lexer: unknown) => MarkdownToken | undefined | void }

const NUMERIC_ITEM = /^ {0,3}\d{1,9}[.)][ \t]/
const ITEM_LINE = /^ *\d{1,9}[.)](?:[ \t]+(.*))?$/
// Item text that marked would read as a checkbox or a block. `$$`, fences and raw HTML are fine
// (see leadingMathItems in markdown-safety.ts).
const RISKY_START = /^(?:\[[ xX]\](?:[ \t]|$)|([-*_])[ \t]*(?:\1[ \t]*){2,}$|>|[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/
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

// Same item line rule as the stock tokenizer (numeric, roman and letter markers).
const STOCK_ITEM = /^(\s*)(\d+|[ivxlcdmIVXLCDM]+|[a-zA-Z]{1,2})[.)](\s+)/

/**
 * The stock tokenizer strips `indent + marker + 1` columns from an item's continuation lines, one
 * short of the real content column (`2. ` is 3 wide, it strips 2), so code in a fence gained a space
 * on load. The source it sees has that space removed from every continuation line that is indented
 * past the content column; the token's raw keeps the file's lines (same line count).
 */
function stockTokenize(src: string, tokens: MarkdownToken[], lexer: unknown): MarkdownToken | undefined | void {
  const lines = src.split('\n')
  let item: { strip: number; extra: number } | undefined
  const fixed = lines.map((line) => {
    const m = STOCK_ITEM.exec(line)
    if (m) {
      item = { strip: m[1].length + m[2].length + 1, extra: m[3].length }
      return line
    }
    if (!item || !/^\s/.test(line) || line.trim() === '') return line
    const lead = line.length - line.trimStart().length
    const cut = Math.min(item.extra, lead - item.strip)
    return cut > 0 && /^ +$/.test(line.slice(item.strip, item.strip + cut)) ? line.slice(0, item.strip) + line.slice(item.strip + cut) : line
  })
  const token = stock.tokenize(fixed.join('\n'), tokens, lexer)
  if (!token || typeof token.raw !== 'string') return token
  return { ...token, raw: lines.slice(0, token.raw.split('\n').length).join('\n') }
}

export const NumericOrderedList = OrderedList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      delimiter: {
        default: '.',
        parseHTML: (element: HTMLElement) => (element.getAttribute('data-delimiter') === ')' ? ')' : '.'),
        renderHTML: (attrs: { delimiter?: string }) => (attrs.delimiter === ')' ? { 'data-delimiter': ')' } : {})
      }
    }
  },

  markdownTokenizer: {
    name: 'orderedList',
    level: 'block',
    start: () => -1,
    // Returning nothing hands numeric lists to marked's built-in list tokenizer.
    tokenize: (src: string, tokens: MarkdownToken[], lexer: unknown) =>
      NUMERIC_ITEM.test(src) && !needsStockList(src) ? undefined : stockTokenize(src, tokens, lexer)
  },

  // marked's items go through the list item parser, like bullet lists. The stock items
  // (roman and letter markers, risky lists) are already shaped for the stock parser.
  parseMarkdown(token, helpers) {
    if (token.type !== 'list' || !token.ordered) return []
    const items = (token.items ?? []) as MarkdownToken[]
    const numeric = /^ *(\d{1,9})([.)])/.exec(token.raw ?? '')
    if (items.some((item) => item.type !== 'list_item' || !('task' in item))) {
      const res = this.parent?.(token, helpers) ?? []
      // Keep start 0 and `)` delimiter for numeric lists on the stock path; letters/roman unchanged.
      if (numeric && res && !Array.isArray(res) && 'type' in res && res.type === 'orderedList') {
        const start = parseInt(numeric[1], 10)
        const attrs: Record<string, unknown> = { ...(res.attrs ?? {}) }
        if (start === 0) attrs.start = 0
        if (numeric[2] === ')') attrs.delimiter = ')'
        return Object.keys(attrs).length ? { ...res, attrs } : res
      }
      return res
    }
    const start = typeof token.start === 'number' ? token.start : 1
    // Blank lines between items are no content (they would save as a whitespace-only line).
    const content = helpers.parseChildren(items.map((item) => ({ ...item, tokens: (item.tokens ?? []).filter((t) => t.type !== 'space') })))
    const attrs: Record<string, unknown> = {}
    if (start !== 1) attrs.start = start
    if (numeric?.[2] === ')') attrs.delimiter = ')'
    return Object.keys(attrs).length ? { type: 'orderedList', attrs, content } : { type: 'orderedList', content }
  }
})
