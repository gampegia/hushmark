// A list item whose first block is a heading (`- # H`, also a setext heading `- a\n  ---`)
// keeps it. The stock item reads that heading as item text (its `#` was lost on save). It loads as
// an empty paragraph plus the heading instead (`listItem` content is `paragraph block*`), the
// shape leadingMathItems in markdown-safety.ts saves verbatim after the marker (`- # H`).
import { renderNestedMarkdownContent, type JSONContent, type MarkdownToken } from '@tiptap/core'
import { ListItem } from '@tiptap/extension-list'
import { isPreformattedItem } from './markdown-safety'

// Lines that stop marked's lazy continuation in a list item: 4+ leading spaces (or tab),
// `#`, a fence (` ``` ` / `~~~`), or a thematic break.
const BLOCKS_LAZY = /^(?: {4}| {0,3}\t| {0,3}(?:#|```|~~~|(?:-[ \t]*){3,}$|(?:_[ \t]*){3,}$|(?:\*[ \t]*){3,}$))/

/**
 * Indents continuation lines of a list item's opening paragraph once an earlier line would stop
 * marked's lazy continuation; lines before stay unindented so existing round-trips do not change.
 */
function indentLazyLines(text: string, width: number): string {
  if (!text.includes('\n')) return text
  const lines = text.split('\n')
  // On line 0, marked includes the space after the marker (`- ` -> `d = " " + line`) and sets
  // the content indent `f` to `marker + lead` when `1 <= lead <= 4` (e.g. 3 leading spaces in
  // text give `d` 4 spaces and `f = width + 3`).
  const firstD = ' ' + lines[0]
  const lead = firstD.replace(/\t/g, '    ').search(/[^ ]/)
  const contentWidth = lead >= 1 && lead <= 4 ? width - 1 + lead : width
  const pad = ' '.repeat(contentWidth)
  let indent = false
  return lines
    .map((line, i) => {
      const out = i > 0 && indent && line ? pad + line : line
      // In marked's list loop, an unindented continuation line sets `d = A.slice(f)`.
      const seen = i === 0 ? firstD : indent ? line : line.replace(/\t/g, '    ').slice(contentWidth)
      if (!indent && (line.trim() === '' || BLOCKS_LAZY.test(seen))) indent = true
      return out
    })
    .join('\n')
}

type ItemContext = {
  parentType?: string
  index?: number
  level?: number
  meta?: { parentAttrs?: { start?: number; type?: string | null; delimiter?: string } }
}

function numericOrderedPrefix(ctx: ItemContext | undefined): string | null {
  if (ctx?.parentType !== 'orderedList') return null
  const attrs = ctx.meta?.parentAttrs
  if (attrs?.type && attrs.type !== '1') return null
  const start = typeof attrs?.start === 'number' ? attrs.start : 1
  const sep = attrs?.delimiter === ')' ? ') ' : '. '
  return `${start + (ctx.index ?? 0)}${sep}`
}

function itemPrefixWidth(ctx: ItemContext | undefined): number {
  return numericOrderedPrefix(ctx)?.length ?? 2
}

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
    const itemCtx = ctx as ItemContext | undefined
    const first = node.content?.[0]
    const helpers =
      first && !isPreformattedItem(first)
        ? {
            ...h,
            renderChildren: (nodes: JSONContent | JSONContent[], sep?: string) => {
              const rendered = h.renderChildren(nodes, sep)
              return Array.isArray(nodes) && nodes.length === 1 && nodes[0] === first
                ? indentLazyLines(rendered, itemPrefixWidth(itemCtx))
                : rendered
            }
          }
        : h
    // Numeric ordered items use our prefix so start 0 and `)` delimiter are preserved (the stock
    // ListItem falls back `0 || 1` and hardcodes `. `). Bullet, roman and letter items keep parent.
    const prefix = numericOrderedPrefix(itemCtx)
    let out: string
    if (prefix !== null) {
      out = renderNestedMarkdownContent(node, helpers, prefix, ctx, { alignNestedToPrefix: true })
      const emptyFirst = first?.type === 'paragraph' && !first.content?.length
      if (emptyFirst && (itemCtx?.level ?? 1) > 1) out = `${prefix}&nbsp;${out.slice(prefix.length)}`
    } else {
      out = (this.parent?.(node, helpers, ctx) ?? '') as string
    }
    // marked reads an empty first item written `- ` (trailing space) as the text `- `; a bare
    // marker (`-`, `1.`) reads back as the empty item.
    if (itemCtx?.index === 0 && /^\S+ $/.test(out)) return out.trimEnd()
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
