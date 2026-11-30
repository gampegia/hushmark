// Focus mode dimming: decorates the active top-level block (or top-level list item) with `.focus-active`.
// Decorations only: never mutates the document, undo history, or serialized Markdown.
import { Extension, type AnyExtension, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList'])

interface FocusDimState {
  enabled: boolean
  deco: DecorationSet
}

export const focusDimKey = new PluginKey<FocusDimState>('focusDim')

/** Computes `.focus-active` node decorations for all top-level blocks / direct list items covering `selection`. */
export function focusDecorations(doc: PMNode, selection: Selection): DecorationSet {
  if (doc.childCount === 0) return DecorationSet.empty
  const { from, to } = selection
  const empty = from === to
  const intersects = (pos: number, end: number) => (empty ? pos < from && from < end : end > from && pos < to)
  const decos: Decoration[] = []

  const addListItems = (list: PMNode, listPos: number, mode: 'intersect' | 'all' | 'first' | 'last'): void => {
    const startCount = decos.length
    if (mode === 'first' && list.childCount > 0) {
      const item = list.firstChild!
      decos.push(Decoration.node(listPos + 1, listPos + 1 + item.nodeSize, { class: 'focus-active' }))
      return
    }
    if (mode === 'last' && list.childCount > 0) {
      let itemPos = listPos + 1
      for (let i = 0; i < list.childCount - 1; i++) itemPos += list.child(i).nodeSize
      const item = list.lastChild!
      decos.push(Decoration.node(itemPos, itemPos + item.nodeSize, { class: 'focus-active' }))
      return
    }
    list.forEach((item, offset) => {
      const itemPos = listPos + 1 + offset
      const itemEnd = itemPos + item.nodeSize
      if (mode === 'all' || intersects(itemPos, itemEnd)) {
        decos.push(Decoration.node(itemPos, itemEnd, { class: 'focus-active' }))
      }
    })
    // Defensive guard for a collapsed selection on a list boundary between items; keep all items active.
    if (mode === 'intersect' && decos.length === startCount && list.childCount > 0) {
      addListItems(list, listPos, 'all')
    }
  }

  doc.forEach((node, offset) => {
    const pos = offset
    const end = offset + node.nodeSize
    if (!intersects(pos, end)) return
    if (LIST_TYPES.has(node.type.name)) addListItems(node, pos, 'intersect')
    else decos.push(Decoration.node(pos, end, { class: 'focus-active' }))
  })

  // Depth-0 boundary fallback (e.g. GapCursor at doc start, doc end, or between two top-level atoms):
  // highlight the adjacent block so the whole note never dims at once.
  if (empty && decos.length === 0) {
    let after: { node: PMNode; pos: number; end: number } | null = null
    let before: { node: PMNode; pos: number; end: number } | null = null
    doc.forEach((node, offset) => {
      const end = offset + node.nodeSize
      if (!after && offset === from) after = { node, pos: offset, end }
      if (!before && end === from) before = { node, pos: offset, end }
    })
    const hit = (after ?? before) as { node: PMNode; pos: number; end: number } | null
    if (hit) {
      if (LIST_TYPES.has(hit.node.type.name)) addListItems(hit.node, hit.pos, after ? 'first' : 'last')
      else decos.push(Decoration.node(hit.pos, hit.end, { class: 'focus-active' }))
    }
  }

  return DecorationSet.create(doc, decos)
}

/** Forces a decoration recompute (e.g. when focus mode or paragraph dimming toggles) without changing the doc or scroll. */
export function refreshFocusDim(editor: Editor): void {
  if (editor.isDestroyed) return
  editor.view.dispatch(editor.state.tr.setMeta(focusDimKey, 'refresh').setMeta('addToHistory', false))
}

export function focusDimExtension(isEnabled: () => boolean): AnyExtension {
  return Extension.create({
    name: 'focusDim',
    addProseMirrorPlugins() {
      return [
        new Plugin<FocusDimState>({
          key: focusDimKey,
          state: {
            init: (_, state) => {
              const enabled = isEnabled()
              return { enabled, deco: enabled ? focusDecorations(state.doc, state.selection) : DecorationSet.empty }
            },
            apply(tr, old, _oldState, newState) {
              const enabled = isEnabled()
              if (!enabled) return old.enabled ? { enabled: false, deco: DecorationSet.empty } : old
              if (!old.enabled || tr.getMeta(focusDimKey) === 'refresh' || tr.selectionSet || tr.docChanged) {
                return { enabled: true, deco: focusDecorations(newState.doc, newState.selection) }
              }
              return old
            }
          },
          props: {
            decorations: (state) => focusDimKey.getState(state)?.deco
          }
        })
      ]
    }
  })
}
