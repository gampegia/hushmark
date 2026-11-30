// Slash commands: a typed "/" opens a session that tracks "/query" until a close rule breaks.
// The plugin only tracks, decorates and hands keys to hooks; the menu model and popup live elsewhere.
import { Extension, type AnyExtension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { EditRange } from '../commands'

/** from = position of '/', to = end of query */
export interface SlashSession { from: number; to: number; query: string }
export type SlashKey = 'ArrowUp' | 'ArrowDown' | 'Enter'
export interface SlashHooks {
  /** After each view update in which the session changed (opened, query or range changed, closed = null). */
  onChange(editor: Editor, session: SlashSession | null): void
  /** Plain arrow / Enter while a session is active. true = handled (default prevented). */
  onKey(editor: Editor, key: SlashKey): boolean
  /** Whether the popup is showing rows. Escape is only swallowed while it is; default true. */
  visible?(editor: Editor): boolean
}

type SlashMeta = { open: number } | { close: true }

export const slashKey = new PluginKey<SlashSession | null>('slashCommands')

const MAX_QUERY = 30
const BLANK = new Set([' ', '\t', '\u00a0'])
const TEXTBLOCKS = new Set(['paragraph', 'heading'])
const NO_SLASH_IN = new Set(['table', 'footnoteDef', 'footnoteGroup'])
// Tab is left to the editor (list indent), so `- /` + Tab still indents.
const KEYS = new Set<string>(['ArrowUp', 'ArrowDown', 'Enter'])

export function slashSession(state: EditorState): SlashSession | null {
  return slashKey.getState(state) ?? null
}

/** Ends the session with a meta-only transaction (no doc change, addToHistory false). No-op without a session or on a destroyed editor. */
export function closeSlash(editor: Editor): void {
  if (editor.isDestroyed || !slashSession(editor.state)) return
  editor.view.dispatch(editor.state.tr.setMeta(slashKey, { close: true } satisfies SlashMeta).setMeta('addToHistory', false))
}

/** How a command treats the blanks around `/query`: inline keeps them, toggle acts on the block, insert adds a block. */
export type SlashRangeKind = 'inline' | 'toggle' | 'insert'

const isBlank = (node: PMNode | null | undefined, atEnd: boolean): boolean =>
  !!node && (node.type.name === 'hardBreak' || (node.isText && BLANK.has(atEnd ? node.text!.slice(-1) : node.text![0])))

/**
 * Range a command replaces: from..to, widened over runs of spaces, tabs, NBSP and hard breaks
 * (they would be saved once and dropped on reload). Toggle commands take the run before '/' when
 * `to` ends the textblock; insert commands take the run before '/' and the run after the query
 * (a mid-block insert splits the block, each half would keep its blank). Inline: from..to only.
 */
export function slashReplaceRange(state: EditorState, s: SlashSession, kind: SlashRangeKind): EditRange {
  let { from, to } = s
  const $to = state.doc.resolve(to)
  if (kind === 'insert' || (kind === 'toggle' && to === $to.end())) {
    const start = $to.start()
    while (from > start && isBlank(state.doc.resolve(from).nodeBefore, true)) from--
  }
  if (kind === 'insert') {
    const end = $to.end()
    while (to < end && isBlank(state.doc.resolve(to).nodeAfter, false)) to++
  }
  return { from, to }
}

/**
 * Context where a block may be inserted (and '/' may open): not inside a table or footnote, and a
 * caret's textblock is a paragraph or heading (not a code block or callout title).
 */
export function blockInsertAllowed($pos: ResolvedPos): boolean {
  if ($pos.parent.isTextblock && !TEXTBLOCKS.has($pos.parent.type.name)) return false
  for (let d = $pos.depth; d > 0; d--) if (NO_SLASH_IN.has($pos.node(d).type.name)) return false
  return true
}

function canOpen(view: EditorView, from: number, to: number, text: string): boolean {
  if (text !== '/' || from !== to || view.composing) return false
  const { state } = view
  const $from = state.doc.resolve(from)
  if (!$from.parent.isTextblock || !blockInsertAllowed($from)) return false
  if ((state.storedMarks ?? $from.marks()).some((m) => m.type.spec.code)) return false
  if ($from.parentOffset === 0) return true
  const before = $from.nodeBefore
  if (!before) return false
  if (before.isText) return BLANK.has(before.text!.slice(-1))
  return before.type.name === 'hardBreak'
}

function next(tr: Transaction, old: SlashSession | null): SlashSession | null {
  const meta = tr.getMeta(slashKey) as SlashMeta | undefined
  if (meta && 'close' in meta) return null
  if (meta && 'open' in meta) return { from: meta.open, to: meta.open + 1, query: '' }
  if (!old) return null

  const mapped = tr.mapping.mapResult(old.from, 1)
  if (mapped.deleted) return null
  const from = mapped.pos
  const to = tr.mapping.map(old.to, 1)
  const { doc, selection } = tr
  if (to < from + 1 || to > doc.content.size) return null
  if (doc.textBetween(from, from + 1) !== '/') return null
  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  if (!$from.parent.isTextblock || !$from.sameParent($to)) return null
  if (!selection.empty || selection.head < from + 1 || selection.head > to) return null
  const query = doc.textBetween(from + 1, to)
  // `/` followed by a blank (`Seite 1 / 2`, `Pfad: /` + space) is plain text: the session ends.
  if (query.length > MAX_QUERY || BLANK.has(query[0])) return null
  if (old.from === from && old.to === to && old.query === query) return old
  return { from, to, query }
}

const same = (a: SlashSession | null, b: SlashSession | null): boolean =>
  a === b || (!!a && !!b && a.from === b.from && a.to === b.to && a.query === b.query)

export function slashCommands(hooks?: SlashHooks): AnyExtension {
  return Extension.create({
    name: 'slashCommands',
    priority: 1001, // before noteLinks, callout keys and every keymap
    addProseMirrorPlugins() {
      const editor = this.editor
      const plugin = new Plugin<SlashSession | null>({
        key: slashKey,
        state: {
          init: () => null,
          apply: (tr, old) => next(tr, old)
        },
        props: {
          decorations(state) {
            const s = slashKey.getState(state)
            return s ? DecorationSet.create(state.doc, [Decoration.inline(s.from, s.to, { class: 'slash-query' })]) : null
          },
          // The session starts in the same transaction as the typed '/'.
          handleTextInput(view, from, to, text) {
            if (!canOpen(view, from, to, text)) return false
            view.dispatch(view.state.tr.insertText('/', from, to).setMeta(slashKey, { open: from } satisfies SlashMeta).scrollIntoView())
            return true
          },
          handleKeyDown(view, event) {
            if (!slashKey.getState(view.state)) return false
            if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false
            if (event.key === 'Escape') {
              // Swallow Esc only while rows are shown; a hidden, still tracking session lets it through.
              const shown = hooks?.visible?.(editor) ?? true
              closeSlash(editor)
              return shown
            }
            if (!KEYS.has(event.key)) return false
            return hooks?.onKey(editor, event.key as SlashKey) ?? false
          },
          handleDOMEvents: {
            blur() {
              closeSlash(editor)
              return false
            }
          }
        },
        view(view) {
          let last: SlashSession | null = slashKey.getState(view.state) ?? null
          return {
            update(v) {
              const cur = slashKey.getState(v.state) ?? null
              if (same(cur, last)) return
              last = cur // before the hook: a close dispatched from onChange compares against this
              hooks?.onChange(editor, cur)
            },
            destroy() {
              if (last) hooks?.onChange(editor, null)
              last = null
            }
          }
        }
      })
      return [plugin]
    }
  })
}
