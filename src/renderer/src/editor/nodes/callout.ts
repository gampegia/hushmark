// Callouts: a blockquote whose first line is a marker `[!TYPE]` (optional fold sign `+`/`-`
// and title). Saved back exactly as written. In the editor a node view shows a box with an
// icon; an empty title shows a German default label (display only, never saved).
import { Extension, Node, type MarkdownToken } from '@tiptap/core'
import Blockquote from '@tiptap/extension-blockquote'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { icon, type IconName } from '../../icons'
import { calloutKind, parseCalloutMarker } from '../syntax/callout-scan'

type Lexer = { blockTokens: (src: string) => MarkdownToken[]; inlineTokens: (src: string) => MarkdownToken[] }
type JSONNode = { type?: string; attrs?: Record<string, unknown>; content?: JSONNode[] }
type RenderHelpers = { renderChildren: (nodes: JSONNode[]) => string; renderChild?: (node: JSONNode, index: number) => string }

const QUOTE_START = /^ {0,3}> ?\[!/
// The blockquote probe below lexes a source that starts with a marker again; that one call
// must reach marked's own blockquote tokenizer, not this one.
let probing: string | null = null

/** marked's blockquote token for `src` (lazy lines and all), never a callout. */
function probeQuote(src: string, lexer: Lexer): MarkdownToken | undefined {
  const before = probing
  probing = src
  try {
    return lexer.blockTokens(src)[0]
  } finally {
    probing = before
  }
}

/** Prefixes rendered lines with `> ` (blank lines with `>`), like the stock blockquote. */
function quoteLines(text: string): string {
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n')
}

/** Renders block children one by one, joined with a `>` line (stock blockquote layout). */
function renderBody(kids: JSONNode[], h: RenderHelpers, offset: number): string {
  return kids
    // A table renders with a newline before and after: no blank `>` lines from that.
    .map((kid, i) => quoteLines((h.renderChild ? h.renderChild(kid, i + offset) : h.renderChildren([kid])).replace(/^\n+|\n+$/g, '')))
    .join('\n>\n')
}

type Kind = ReturnType<typeof calloutKind>
const KIND_ICON: Record<Kind, IconName> = {
  note: 'info',
  tip: 'lightbulb',
  important: 'messageAlert',
  warning: 'alertTriangle',
  caution: 'octagonAlert',
  other: 'info'
}
const KIND_LABEL: Partial<Record<Kind, string>> = {
  note: 'Hinweis',
  tip: 'Tipp',
  important: 'Wichtig',
  warning: 'Warnung',
  caution: 'Vorsicht'
}

/** Box with a non-editable icon and the title + body as content. Updates only its attributes. */
function calloutView({ node }: { node: PMNode }) {
  const dom = document.createElement('div')
  dom.className = 'callout'
  const iconEl = document.createElement('span')
  iconEl.className = 'callout-icon'
  iconEl.contentEditable = 'false'
  const body = document.createElement('div')
  body.className = 'callout-body'
  dom.append(iconEl, body)
  let kind: Kind | null = null

  const sync = (n: PMNode): void => {
    const type = String(n.attrs.type)
    const k = calloutKind(type)
    if (k !== kind) {
      kind = k
      dom.setAttribute('data-callout', k)
      iconEl.innerHTML = icon(KIND_ICON[k])
    }
    dom.setAttribute('data-callout-type', type)
    if (n.attrs.fold) dom.setAttribute('data-fold', String(n.attrs.fold))
    else dom.removeAttribute('data-fold')
    if (n.firstChild && n.firstChild.content.size > 0) dom.removeAttribute('data-default-title')
    else dom.setAttribute('data-default-title', KIND_LABEL[k] ?? type)
  }
  sync(node)

  return {
    dom,
    contentDOM: body,
    update: (n: PMNode) => {
      if (n.type !== node.type) return false
      sync(n)
      return true
    },
    // Our own attribute and icon changes are outside the content.
    ignoreMutation: (m: MutationRecord | { type: 'selection'; target: globalThis.Node }) => m.type !== 'selection' && !body.contains(m.target)
  }
}

export const CalloutTitle = Node.create({
  name: 'calloutTitle',
  content: 'inline*',
  defining: true,

  parseHTML() {
    return [{ tag: 'div.callout-title' }]
  },

  renderHTML() {
    return ['div', { class: 'callout-title' }, 0]
  },

  renderMarkdown: (node, h) => (node.content ? h.renderChildren(node.content) : '')
})

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'calloutTitle block*',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'NOTE',
        parseHTML: (el: HTMLElement) => el.getAttribute('data-callout-type') ?? 'NOTE',
        renderHTML: (attrs: { type?: string }) => ({ 'data-callout-type': attrs.type ?? 'NOTE' })
      },
      fold: {
        default: '',
        parseHTML: (el: HTMLElement) => {
          const f = el.getAttribute('data-fold')
          return f === '+' || f === '-' ? f : ''
        },
        renderHTML: (attrs: { fold?: string }) => (attrs.fold ? { 'data-fold': attrs.fold } : {})
      },
      // Whitespace between marker and title from the file when it was not a single space.
      sep: { default: null, rendered: false },
      // Whitespace at the end of the marker line from the file.
      tail: { default: null, rendered: false },
      // A blank `>` line between the marker line and the body / after the last line.
      gap: { default: false, rendered: false },
      trailing: { default: false, rendered: false }
    }
  },

  parseHTML() {
    return [{ tag: 'div.callout' }]
  },

  addNodeView() {
    return calloutView
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, class: 'callout', 'data-callout': calloutKind(String(node.attrs.type)) }, 0]
  },

  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start: (src: string) => src.search(/^ {0,3}> ?\[!/m),
    tokenize: (src: string, _tokens: MarkdownToken[], lexer: Lexer) => {
      if (src === probing || !QUOTE_START.test(src)) return undefined
      const first = src.split('\n', 1)[0]
      if (!parseCalloutMarker(first.replace(/^ {0,3}> ?/, ''))) return undefined
      // A blank line always ends a blockquote, so the probe only needs the text up to it.
      const blank = /\n[ \t]*(?:\n|$)/.exec(src)
      const chunk = blank ? src.slice(0, blank.index + 1) : src
      const quote = probeQuote(chunk, lexer)
      const text = typeof quote?.text === 'string' ? quote.text : ''
      const nl = text.indexOf('\n')
      const marker = parseCalloutMarker(text)
      if (quote?.type !== 'blockquote' || !marker) return undefined
      const rest = nl < 0 ? '' : text.slice(nl + 1)
      const lines = rest.split('\n')
      const hasBody = rest.trim() !== ''
      // The body is lexed as a blockquote of its own, so marked reads it at quote level
      // (paragraphs, nested quotes and callouts) just as it would inside a plain quote.
      // Each callout level lexes its lines twice (probe, then body), so nested callouts cost
      // about 2^depth lexing passes. Load and paste only, never per keystroke.
      const body = hasBody ? (probeQuote(quoteLines(rest), lexer)?.tokens ?? []) : []
      return {
        type: 'callout',
        raw: quote.raw,
        calloutType: marker.type,
        fold: marker.fold,
        // Without a title, the marker-line whitespace is the separator for a title typed later.
        sep: marker.title ? marker.sep : marker.tail,
        tail: marker.title ? marker.tail : undefined,
        gap: hasBody && lines[0].trim() === '',
        trailing: nl >= 0 && lines[lines.length - 1].trim() === '',
        titleTokens: lexer.inlineTokens(marker.title),
        tokens: body
      }
    }
  },

  parseMarkdown: (token, helpers) =>
    helpers.createNode(
      'callout',
      {
        type: token.calloutType as string,
        fold: token.fold as string,
        sep: (token.sep as string | undefined) ?? null,
        tail: (token.tail as string | undefined) ?? null,
        gap: token.gap === true,
        trailing: token.trailing === true
      },
      [
        helpers.createNode('calloutTitle', {}, helpers.parseInline(token.titleTokens as MarkdownToken[])),
        ...helpers.parseChildren((token.tokens ?? []) as MarkdownToken[])
      ]
    ),

  renderMarkdown: (node, h) => {
    const [title, ...body] = (node.content ?? []) as JSONNode[]
    const titleText = title ? (h.renderChild ? h.renderChild(title, 0) : h.renderChildren([title])) : ''
    const a = node.attrs ?? {}
    const head = `> [!${String(a.type ?? 'NOTE')}]${String(a.fold ?? '')}` + (titleText ? String(a.sep ?? ' ') + titleText : String(a.sep ?? '')) + String(a.tail ?? '')
    const out = body.length ? head + (a.gap ? '\n>\n' : '\n') + renderBody(body, h, 1) : head
    return a.trailing ? out + '\n>' : out
  }
})

/**
 * Stock blockquote whose first line never reads back as a callout marker: a quote typed in
 * the editor starting with `[!NOTE]` gets `\[!NOTE]` on save.
 */
export const QuoteBlockquote = Blockquote.extend({
  renderMarkdown: (node, h) => {
    const kids = (node.content ?? []) as JSONNode[]
    const out = renderBody(kids, h, 0)
    if (kids[0]?.type !== 'paragraph' || !parseCalloutMarker(out.slice(2))) return out
    return '> \\' + out.slice(2)
  }
})

/** Offset of the first line break (hard break or a newline in text, e.g. pasted code) in a title, or -1. */
function firstBreak(title: PMNode): number {
  let at = -1
  title.forEach((child, offset) => {
    if (at >= 0) return
    if (child.type.name === 'hardBreak') at = offset
    else if (child.isText && child.text!.includes('\n')) at = offset + child.text!.indexOf('\n')
  })
  return at
}

/** Callout titles holding a line break within the changed ranges, as positions, last first. */
function titlesWithBreak(trs: readonly Transaction[], doc: PMNode): number[] {
  let ranges: [number, number][] = []
  for (const tr of trs)
    for (const map of tr.mapping.maps) {
      ranges = ranges.map(([a, b]) => [map.map(a, -1), map.map(b, 1)])
      map.forEach((_a, _b, from, to) => ranges.push([from, to]))
    }
  const found = new Set<number>()
  for (const [a, b] of ranges)
    doc.nodesBetween(Math.max(0, a - 1), Math.min(doc.content.size, b + 1), (node, pos) => {
      if (node.type.name !== 'calloutTitle') return !node.isTextblock
      if (firstBreak(node) >= 0) found.add(pos)
      return false
    })
  return [...found].sort((x, y) => y - x)
}

/** Splits each title at its first line break: the rest becomes the first body paragraph. */
function keepTitlesOneLine(state: EditorState, titles: number[]): Transaction {
  const tr = state.tr
  for (const pos of titles) {
    const at = pos + 1 + firstBreak(tr.doc.nodeAt(pos)!)
    tr.delete(at, at + 1).split(at, 1, [{ type: state.schema.nodes.paragraph }])
  }
  return tr
}

/**
 * Keeps a callout title on one line (Shift+Enter moves on like Enter; a hard break pasted or
 * joined into a title moves into the body) and makes Backspace never break a callout apart.
 * Priority 1000: runs before the stock keymaps (hard break, joinBackward).
 */
export const CalloutKeys = Extension.create({
  name: 'calloutKeys',
  priority: 1000,

  addKeyboardShortcuts() {
    const nextLine = (): boolean => {
      const { $from, $to } = this.editor.state.selection
      return $from.parent.type.name === 'calloutTitle' && $to.parent === $from.parent && this.editor.commands.splitBlock()
    }
    return {
      'Shift-Enter': nextLine,
      'Mod-Enter': nextLine,
      Backspace: () => {
        const { state, view } = this.editor
        const sel = state.selection
        const $c = sel.$from
        if (!sel.empty || $c.parentOffset !== 0) return false
        if ($c.parent.type.name === 'calloutTitle') {
          const callout = $c.node(-1)
          const body = callout.childCount === 2 ? callout.child(1) : null
          const emptyBody = callout.childCount === 1 || (body?.type.name === 'paragraph' && body.content.size === 0)
          // An empty callout becomes an empty paragraph; otherwise the start of the title is a wall.
          if ($c.parent.content.size === 0 && emptyBody) {
            const pos = $c.before(-1)
            const tr = state.tr.replaceWith(pos, pos + callout.nodeSize, state.schema.nodes.paragraph.create())
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
          }
          return true
        }
        // Empty first body paragraph: remove it, cursor back to the end of the title.
        if ($c.depth >= 2 && $c.node(-1).type.name === 'callout' && $c.index(-1) === 1 && $c.parent.content.size === 0) {
          const tr = state.tr.delete($c.before(), $c.after())
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $c.before() - 1)).scrollIntoView())
          return true
        }
        return false
      }
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('calloutTitleOneLine'),
        // Looks only at the changed ranges: a keystroke costs a few node visits.
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((tr) => tr.docChanged)) return null
          const titles = titlesWithBreak(trs, state.doc)
          return titles.length ? keepTitlesOneLine(state, titles) : null
        }
      })
    ]
  }
})
