// A list item whose first block is a heading (`- # H`, also a setext heading `- a\n  ---`)
// keeps it. The stock item reads that heading as item text (its `#` was lost on save). It loads as
// an empty paragraph plus the heading instead (`listItem` content is `paragraph block*`), the
// shape leadingMathItems in markdown-safety.ts saves verbatim after the marker (`- # H`).
import type { JSONContent, MarkdownToken } from '@tiptap/core'
import { ListItem } from '@tiptap/extension-list'

export const HeadingListItem = ListItem.extend({
  parseMarkdown(token, helpers) {
    const [first, ...rest] = (token.tokens ?? []) as MarkdownToken[]
    // A link definition that starts an item (a raw block, see raw-html.ts) is handled the same way.
    const leading = first?.type === 'heading' || (first?.type === 'rawBlock' && (first as { kind?: string }).kind === 'definition')
    if (token.type !== 'list_item' || !leading) return this.parent?.(token, helpers) ?? []
    // Tight item text after the heading (or definition) comes as `text` tokens: read them as paragraphs.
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
    // marked reads an empty first item written `- ` (trailing space) as the text `- `; a bare
    // marker (`-`, `1.`) reads back as the empty item.
    if ((ctx as { index?: number } | undefined)?.index === 0 && /^\S+ $/.test(out)) return out.trimEnd()
    const width = Math.max(h.indent('').length, (/^\S+ /.exec(out)?.[0] ?? '').length)
    return out.replace(/^ +$/gm, (line) => (line.length <= width ? '' : line))
  },

  // Enter at the start of a heading that starts an item (its first paragraph is empty) adds an
  // empty item above, like Enter on an empty item line. The stock split would put a second empty
  // paragraph in front of the heading.
  addKeyboardShortcuts() {
    const keys = this.parent?.() ?? {}
    return {
      ...keys,
      Enter: (props) => {
        const { state } = this.editor
        const { $from, empty } = state.selection
        const depth = $from.depth - 1
        const item = depth > 0 ? $from.node(depth) : undefined
        if (empty && $from.parent.type.name === 'heading' && $from.parentOffset === 0 && item?.type.name === this.name && $from.index(depth) === 1 && item.firstChild?.type.name === 'paragraph' && item.firstChild.content.size === 0) {
          const before = $from.before(depth)
          const fresh = item.type.create(null, state.schema.nodes.paragraph.create())
          this.editor.view.dispatch(state.tr.insert(before, fresh).scrollIntoView())
          return true
        }
        return keys.Enter?.(props) ?? false
      }
    }
  }
})
