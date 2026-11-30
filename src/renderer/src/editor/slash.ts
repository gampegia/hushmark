// Slash commands: a typed "/" opens a session that tracks "/query" until a close rule breaks.
// The plugin only tracks, decorates and hands keys to hooks; the menu model and popup live elsewhere.
import { Extension, type AnyExtension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { EditRange } from '../commands'

/** from = position of '/', to = end of query */
export interface SlashSession { from: number; to: number; query: string }
export type SlashKey = 'ArrowUp' | 'ArrowDown' | 'Enter' | 'Tab'
export interface SlashHooks {
  /** After each view update in which the session changed (opened, query or range changed, closed = null). */
  onChange(editor: Editor, session: SlashSession | null): void
  /** Plain arrow / Enter / Tab while a session is active. true = handled (default prevented). */
  onKey(editor: Editor, key: SlashKey): boolean
}

type SlashMeta = { open: number } | { close: true }

export const slashKey = new PluginKey<SlashSession | null>('slashCommands')

const MAX_QUERY = 30
const BLANK = new Set([' ', '\t', ' '])
const TEXTBLOCKS = new Set(['paragraph', 'heading'])
const NO_SLASH_IN = new Set(['table', 'footnoteDef', 'footnoteGroup'])
const KEYS = new Set<string>(['ArrowUp', 'ArrowDown', 'Enter', 'Tab'])

export function slashSession(state: EditorState): SlashSession | null {
  return slashKey.getState(state) ?? null
}

/** Ends the session with a meta-only transaction (no doc change, addToHistory false). No-op without a session or on a destroyed editor. */
export function closeSlash(editor: Editor): void {
  if (editor.isDestroyed || !slashSession(editor.state)) return
  editor.view.dispatch(editor.state.tr.setMeta(slashKey, { close: true } satisfies SlashMeta).setMeta('addToHistory', false))
}

/**
 * Range a command replaces: from..to; block commands also take the run of spaces, tabs, NBSP and
 * hard breaks before '/' when `to` is the end of the textblock (a trailing hard break does not round-trip).
 */
export function slashReplaceRange(state: EditorState, s: SlashSession, block: boolean): EditRange {
  let from = s.from
  const $to = state.doc.resolve(s.to)
  if (block && s.to === $to.end()) {
    const start = $to.start()
    while (from > start) {
      const before = state.doc.resolve(from).nodeBefore
      if (!before || !(before.type.name === 'hardBreak' || (before.isText && BLANK.has(before.text!.slice(-1))))) break
      from--
    }
  }
  return { from, to: s.to }
}

function canOpen(view: EditorView, from: number, to: number, text: string): boolean {
  if (text !== '/' || from !== to || view.composing) return false
  const { state } = view
  const $from = state.doc.resolve(from)
  if (!TEXTBLOCKS.has($from.parent.type.name)) return false
  for (let d = $from.depth; d > 0; d--) if (NO_SLASH_IN.has($from.node(d).type.name)) return false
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
  if (query.length > MAX_QUERY) return null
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
            view.dispatch(view.state.tr.insertText('/', from, to).setMeta(slashKey, { open: from } satisfies SlashMeta))
            return true
          },
          handleKeyDown(view, event) {
            if (!slashKey.getState(view.state)) return false
            if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return false
            if (event.key === 'Escape') {
              closeSlash(editor)
              return true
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
