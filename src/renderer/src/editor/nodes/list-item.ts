// A list item whose first block is a heading (`- # H`, also a setext heading `- a\n  ---`)
// keeps it. The stock item reads that heading as item text (its `#` was lost on save). It loads as
// an empty paragraph plus the heading instead (`listItem` content is `paragraph block*`), the
// shape leadingMathItems in markdown-safety.ts saves verbatim after the marker (`- # H`).
import type { JSONContent, MarkdownToken } from '@tiptap/core'
import { ListItem } from '@tiptap/extension-list'

export const HeadingListItem = ListItem.extend({
  parseMarkdown(token, helpers) {
    const [first, ...rest] = (token.tokens ?? []) as MarkdownToken[]
    if (token.type !== 'list_item' || first?.type !== 'heading') return this.parent?.(token, helpers) ?? []
    // Tight item text after the heading comes as `text` tokens: read them as paragraphs.
    const blocks = rest.map((t) => (t.type === 'text' ? { ...t, type: 'paragraph', tokens: t.tokens ?? [] } : t))
    const parse = helpers.parseBlockChildren ?? helpers.parseChildren
    const content: JSONContent[] = [{ type: 'paragraph', content: [] }, ...parse([first, ...blocks])]
    return { type: 'listItem', content }
  },

  // The stock item indents every line of its nested blocks, blank ones too, so a blank line in a
  // nested item (`- a` / `  - b` / `` / `    ---`) was written as a whitespace-only line. Every
  // continuation line gets at least the content indent, so a whitespace-only line no longer than
  // it was blank: it stays blank.
  renderMarkdown(node, h, ctx) {
    const out = (this.parent?.(node, h, ctx) ?? '') as string
    const width = Math.max(h.indent('').length, (/^\S+ /.exec(out)?.[0] ?? '').length)
    return out.replace(/^ +$/gm, (line) => (line.length <= width ? '' : line))
  }
})
