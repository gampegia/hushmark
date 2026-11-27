// Dump lists: checking an open entry moves it (with nested items) to the end of the
// "## Erledigt" section; unchecking an entry there moves it back to the end of the open entries.
// The move is appended to the checkbox transaction, so prosemirror-history keeps both in one undo step.
import { Extension, type AnyExtension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Transform } from '@tiptap/pm/transform'
import { isHistoryTransaction } from '@tiptap/pm/history'
import type { Node as PMNode } from '@tiptap/pm/model'
import { ERLEDIGT } from '../../../shared/dump'

const META = 'dumpListMove'
const moveKey = new PluginKey('dumpListMove')

/** The taskItem whose `checked` flag is the only difference between the two docs, else null. */
export function findToggledTaskItem(before: PMNode, after: PMNode): { pos: number; checked: boolean } | null {
  const pos = before.content.findDiffStart(after.content)
  if (pos == null) return null
  const a = before.nodeAt(pos)
  const b = after.nodeAt(pos)
  if (!a || !b || a.type.name !== 'taskItem' || b.type.name !== 'taskItem') return null
  const checked = !!b.attrs.checked
  if (!!a.attrs.checked === checked) return null
  const swapped = new Transform(before).setNodeMarkup(pos, undefined, { ...a.attrs, checked: b.attrs.checked }).doc
  return swapped.eq(after) ? { pos, checked } : null
}

interface Top {
  node: PMNode
  pos: number
}

function topLevel(doc: PMNode): Top[] {
  const out: Top[] = []
  doc.forEach((node, pos) => out.push({ node, pos }))
  return out
}

const isEmptyParagraph = (n: PMNode): boolean => n.type.name === 'paragraph' && n.content.size === 0

/** Index of the last top-level `## Erledigt` heading, or -1. */
function headingIndex(tops: Top[]): number {
  for (let i = tops.length - 1; i >= 0; i--) {
    const n = tops[i].node
    if (n.type.name === 'heading' && n.attrs.level === 2 && n.textContent.trim() === ERLEDIGT) return i
  }
  return -1
}

/** Index after the last node of the section (next heading of level <= 2 or doc end), skipping trailing empty paragraphs. */
function sectionEnd(tops: Top[], heading: number): number {
  let end = tops.length
  for (let i = heading + 1; i < tops.length; i++) {
    const n = tops[i].node
    if (n.type.name === 'heading' && n.attrs.level <= 2) {
      end = i
      break
    }
  }
  return contentEnd(tops, heading + 1, end)
}

/** Moves `end` back over empty paragraphs (TipTap's trailing node), but not before `from`. */
function contentEnd(tops: Top[], from: number, end: number): number {
  while (end > from && isEmptyParagraph(tops[end - 1].node)) end--
  return end
}

const posAt = (doc: PMNode, tops: Top[], index: number): number => (index < tops.length ? tops[index].pos : doc.content.size)

/** Appends `item` to the taskList at `tops[index - 1]` if there is one, else inserts a new taskList at `index`. */
function appendItem(tr: Transaction, tops: Top[], index: number, item: PMNode, minIndex: number): void {
  const prev = index - 1 >= minIndex ? tops[index - 1] : undefined
  if (prev && prev.node.type.name === 'taskList') {
    tr.insert(prev.pos + prev.node.nodeSize - 1, item)
  } else {
    tr.insert(posAt(tr.doc, tops, index), tr.doc.type.schema.nodes.taskList.create(null, item))
  }
}

/** Moves the top-level taskItem at `pos` into or out of the Erledigt section. null = nothing to move. */
export function moveTaskItemTr(state: EditorState, pos: number): Transaction | null {
  const { doc, schema } = state
  const item = doc.nodeAt(pos)
  if (!item || item.type.name !== 'taskItem') return null
  const $pos = doc.resolve(pos)
  // Only entries of a top-level list move; nested sub-items stay where they are.
  if ($pos.depth !== 1 || $pos.parent.type.name !== 'taskList') return null
  const list = $pos.parent
  const listPos = $pos.before(1)

  const tops = topLevel(doc)
  const listIndex = $pos.index(0)
  const h = headingIndex(tops)
  const inSection = h >= 0 && listIndex > h && listIndex < sectionEnd(tops, h)
  const checked = !!item.attrs.checked
  if (checked === inSection) return null

  const tr = state.tr
  if (list.childCount === 1) tr.delete(listPos, listPos + list.nodeSize)
  else tr.delete(pos, pos + item.nodeSize)

  let now = topLevel(tr.doc)
  let heading = headingIndex(now)
  if (checked) {
    if (heading < 0) {
      const at = contentEnd(now, 0, now.length)
      tr.insert(posAt(tr.doc, now, at), schema.nodes.heading.create({ level: 2 }, schema.text(ERLEDIGT)))
      now = topLevel(tr.doc)
      heading = at
    }
    appendItem(tr, now, sectionEnd(now, heading), item, heading + 1)
  } else {
    let last = -1
    for (let i = heading - 1; i >= 0; i--) {
      if (now[i].node.type.name === 'taskList') {
        last = i
        break
      }
    }
    if (last >= 0) appendItem(tr, now, last + 1, item, 0)
    else appendItem(tr, now, heading, item, heading)
  }
  return tr.setMeta(META, true)
}

/** Editor extension: runs the move after a checkbox toggle, only while `isDumpList()` is true. */
export function dumpListMove(isDumpList: () => boolean): AnyExtension {
  return Extension.create({
    name: 'dumpListMove',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: moveKey,
          appendTransaction(trs, oldState, newState) {
            if (!isDumpList()) return null
            if (!trs.some((tr) => tr.docChanged)) return null
            // Programmatic loads/inserts, undo/redo and our own moves never trigger a move.
            if (trs.some((tr) => tr.getMeta('addToHistory') === false || tr.getMeta(META) || isHistoryTransaction(tr))) return null
            const hit = findToggledTaskItem(oldState.doc, newState.doc)
            return hit ? moveTaskItemTr(newState, hit.pos) : null
          }
        })
      ]
    }
  })
}
