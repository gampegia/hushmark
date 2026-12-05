// GFM-safe table schema, keyboard handling, guarded row/column/table commands, column alignment, and context menu entries.
import { Extension, findParentNodeClosestToPos, type Editor } from '@tiptap/core'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import {
  CellSelection,
  TableMap,
  addColumn,
  addRow,
  cellAround,
  deleteColumn,
  deleteRow,
  deleteTable,
  isInTable,
  nextCell,
  selectedRect,
  tableNodeTypes,
  type TableRect
} from '@tiptap/pm/tables'
import type { MenuEntry } from '../../ui'

export type TableCellAlign = 'left' | 'center' | 'right' | null

export { TableRow }

export const SafeTableCell = TableCell.extend({
  content: 'paragraph'
})

export const SafeTableHeader = TableHeader.extend({
  content: 'paragraph'
})

function normalizeAlign(value: unknown): TableCellAlign {
  return value === 'left' || value === 'center' || value === 'right' ? value : null
}

function keepCursorInTable(tr: Transaction, tablePos: number): void {
  const mappedTablePos = tr.mapping.map(tablePos)
  const stillInTable = findParentNodeClosestToPos(tr.selection.$from, (node) => node.type.name === 'table')
  if (stillInTable?.pos === mappedTablePos) return
  const tableNode = tr.doc.nodeAt(mappedTablePos)
  if (!tableNode) return
  const endOfTable = mappedTablePos + tableNode.nodeSize - 1
  tr.setSelection(TextSelection.near(tr.doc.resolve(endOfTable), -1))
}

function safeRect(state: EditorState): TableRect | null {
  if (!isInTable(state)) return null
  try {
    return selectedRect(state)
  } catch {
    return null
  }
}

function addSafeRow(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, before: boolean): boolean {
  const rect = safeRect(state)
  if (!rect) return false
  if (before && rect.top <= 0) return false
  if (!dispatch) return true

  const insertRow = before ? rect.top : rect.bottom
  const refRow = before ? rect.top : rect.bottom - 1
  const colAligns: TableCellAlign[] = []
  for (let col = 0; col < rect.map.width; col++) {
    const refCell = rect.table.nodeAt(rect.map.map[refRow * rect.map.width + col])
    let align = normalizeAlign(refCell?.attrs.align)
    if (!align) {
      for (let r = 0; r < rect.map.height && !align; r++) {
        align = normalizeAlign(rect.table.nodeAt(rect.map.map[r * rect.map.width + col])?.attrs.align)
      }
    }
    colAligns.push(align)
  }

  const tr = state.tr
  addRow(tr, rect, insertRow)
  const newTable = tr.doc.nodeAt(rect.tableStart - 1)
  if (newTable && insertRow < newTable.childCount) {
    const newMap = TableMap.get(newTable)
    const cellType = tableNodeTypes(state.schema).cell
    const seen = new Set<number>()
    for (let col = 0; col < newMap.width; col++) {
      const cellPos = newMap.map[insertRow * newMap.width + col]
      if (seen.has(cellPos)) continue
      seen.add(cellPos)
      if (insertRow > 0 && newMap.map[(insertRow - 1) * newMap.width + col] === cellPos) continue
      const cell = newTable.nodeAt(cellPos)
      const align = colAligns[col] ?? null
      if (cell && (cell.type !== cellType || normalizeAlign(cell.attrs.align) !== align)) {
        tr.setNodeMarkup(rect.tableStart + cellPos, cellType, { ...cell.attrs, align })
      }
    }
  }
  dispatch(tr)
  return true
}

function addSafeColumn(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, before: boolean): boolean {
  const rect = safeRect(state)
  if (!rect) return false
  if (!dispatch) return true

  const insertCol = before ? rect.left : rect.right
  const tr = state.tr
  addColumn(tr, rect, insertCol)
  const newTable = tr.doc.nodeAt(rect.tableStart - 1)
  if (newTable) {
    const newMap = TableMap.get(newTable)
    const types = tableNodeTypes(state.schema)
    const seen = new Set<number>()
    for (let row = 0; row < newMap.height; row++) {
      const cellPos = newMap.map[row * newMap.width + insertCol]
      if (seen.has(cellPos)) continue
      seen.add(cellPos)
      if (insertCol > 0 && newMap.map[row * newMap.width + insertCol - 1] === cellPos) continue
      const cell = newTable.nodeAt(cellPos)
      const targetType = row === 0 ? types.header_cell : types.cell
      if (cell && (cell.type !== targetType || normalizeAlign(cell.attrs.align) !== null)) {
        tr.setNodeMarkup(rect.tableStart + cellPos, targetType, { ...cell.attrs, align: null })
      }
    }
  }
  dispatch(tr)
  return true
}

function deleteSafeRow(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const rect = safeRect(state)
  if (!rect || rect.top <= 0 || rect.map.height <= 1) return false
  const table = findParentNodeClosestToPos(state.selection.$from, (node) => node.type.name === 'table')
  return deleteRow(
    state,
    dispatch &&
      ((tr) => {
        if (table) keepCursorInTable(tr, table.pos)
        dispatch(tr)
      })
  )
}

function deleteSafeColumn(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined): boolean {
  const rect = safeRect(state)
  if (!rect || rect.map.width <= 1 || rect.right - rect.left >= rect.map.width) return false
  const table = findParentNodeClosestToPos(state.selection.$from, (node) => node.type.name === 'table')
  return deleteColumn(
    state,
    dispatch &&
      ((tr) => {
        if (table) keepCursorInTable(tr, table.pos)
        dispatch(tr)
      })
  )
}

export const SafeTable = Table.extend({
  addCommands() {
    return {
      ...this.parent?.(),
      addRowBefore: () => ({ state, dispatch }) => addSafeRow(state, dispatch, true),
      addRowAfter: () => ({ state, dispatch }) => addSafeRow(state, dispatch, false),
      deleteRow: () => ({ state, dispatch }) => deleteSafeRow(state, dispatch),
      addColumnBefore: () => ({ state, dispatch }) => addSafeColumn(state, dispatch, true),
      addColumnAfter: () => ({ state, dispatch }) => addSafeColumn(state, dispatch, false),
      deleteColumn: () => ({ state, dispatch }) => deleteSafeColumn(state, dispatch),
      deleteTable: () => ({ state, dispatch }) => deleteTable(state, dispatch),
      toggleHeaderRow: () => () => false,
      toggleHeaderColumn: () => () => false,
      toggleHeaderCell: () => () => false,
      mergeCells: () => () => false,
      splitCell: () => () => false,
      mergeOrSplit: () => () => false
    }
  }
})

function dirtyCellParagraphs(trs: readonly Transaction[], doc: PMNode): number[] {
  let ranges: [number, number][] = []
  for (const tr of trs) {
    for (const map of tr.mapping.maps) {
      ranges = ranges.map(([a, b]) => [map.map(a, -1), map.map(b, 1)])
      map.forEach((_a, _b, from, to) => ranges.push([from, to]))
    }
  }
  const found = new Set<number>()
  for (const [a, b] of ranges) {
    doc.nodesBetween(Math.max(0, a - 1), Math.min(doc.content.size, b + 1), (node, pos) => {
      const role = node.type.spec.tableRole
      if (role !== 'cell' && role !== 'header_cell') return !node.isTextblock
      const para = node.firstChild
      if (para && para.type.name === 'paragraph') {
        let hasBreak = false
        para.forEach((child) => {
          if (child.type.name === 'hardBreak' || (child.isText && /[\r\n]/.test(child.text ?? ''))) hasBreak = true
        })
        if (hasBreak) found.add(pos + 1)
      }
      return false
    })
  }
  return [...found].sort((x, y) => y - x)
}

function stripCellBreaks(state: EditorState, paragraphs: number[]): Transaction | null {
  const tr = state.tr
  for (const paraPos of paragraphs) {
    const para = tr.doc.nodeAt(paraPos)
    if (!para || para.type.name !== 'paragraph') continue
    const edits: Array<{ from: number; to: number; node: PMNode }> = []
    para.forEach((child, offset) => {
      const from = paraPos + 1 + offset
      const to = from + child.nodeSize
      if (child.type.name === 'hardBreak') {
        edits.push({ from, to, node: state.schema.text(' ') })
      } else if (child.isText && /[\r\n]/.test(child.text ?? '')) {
        const cleaned = (child.text ?? '').replace(/[ \t]*\r?\n+[ \t]*/g, ' ')
        if (cleaned !== child.text) edits.push({ from, to, node: state.schema.text(cleaned, child.marks) })
      }
    })
    for (let i = edits.length - 1; i >= 0; i--) {
      const e = edits[i]
      tr.replaceWith(e.from, e.to, e.node)
    }
  }
  return tr.steps.length > 0 ? tr : null
}

/**
 * Keeps table cells single-paragraph and free of `<br>` line breaks.
 * Priority 1000 ensures Enter/Shift-Enter/Mod-Enter run before HardBreak and StarterKit.
 */
export const TableKeys = Extension.create({
  name: 'tableKeys',
  priority: 1000,

  addKeyboardShortcuts() {
    const blockBreak = (): boolean => isInTable(this.editor.state)
    return {
      Enter: () => {
        const { state, view } = this.editor
        if (!isInTable(state)) return false
        if (state.selection instanceof CellSelection) return true
        const $cell = cellAround(state.selection.$from)
        if (!$cell) return true
        const $next = nextCell($cell, 'vert', 1)
        if (!$next) return true
        view.dispatch(state.tr.setSelection(Selection.near($next, 1)).scrollIntoView())
        return true
      },
      'Shift-Enter': blockBreak,
      'Mod-Enter': blockBreak
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('tableCellOneLine'),
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((tr) => tr.docChanged)) return null
          const paragraphs = dirtyCellParagraphs(trs, state.doc)
          return paragraphs.length ? stripCellBreaks(state, paragraphs) : null
        }
      })
    ]
  }
})

/** True when selection sits inside a table; safe on partial/mock selections (e.g. `depth: 0`). */
export function isInsideTable(editor: Editor | null | undefined): boolean {
  if (!editor || editor.isDestroyed) return false
  const sel = editor.state?.selection as
    | {
        $from?: { depth?: number; node?: (d: number) => { type?: { name?: string; spec?: { tableRole?: string } } } }
        $anchorCell?: unknown
      }
    | undefined
  if (!sel) return false
  if (sel.$anchorCell) return true
  const $from = sel.$from
  if (!$from || typeof $from.depth !== 'number' || typeof $from.node !== 'function') return false
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node?.type?.spec?.tableRole === 'table' || node?.type?.name === 'table') return true
  }
  return false
}

export function getTableRect(editor: Editor | null | undefined): TableRect | null {
  if (!isInsideTable(editor)) return null
  return safeRect(editor!.state)
}

export function canAddRowBefore(editor: Editor | null | undefined): boolean {
  const rect = getTableRect(editor)
  return !!rect && rect.top > 0
}

export function guardedAddRowBefore(editor: Editor | null | undefined): boolean {
  if (!canAddRowBefore(editor)) return false
  return editor!.chain().focus().addRowBefore().run()
}

export function canAddRowAfter(editor: Editor | null | undefined): boolean {
  return !!getTableRect(editor)
}

export function guardedAddRowAfter(editor: Editor | null | undefined): boolean {
  if (!canAddRowAfter(editor)) return false
  return editor!.chain().focus().addRowAfter().run()
}

export function canDeleteRow(editor: Editor | null | undefined): boolean {
  const rect = getTableRect(editor)
  return !!rect && rect.top > 0 && rect.map.height > 1
}

export function guardedDeleteRow(editor: Editor | null | undefined): boolean {
  if (!canDeleteRow(editor)) return false
  return editor!.chain().focus().deleteRow().run()
}

export function canAddColumnBefore(editor: Editor | null | undefined): boolean {
  return !!getTableRect(editor)
}

export function guardedAddColumnBefore(editor: Editor | null | undefined): boolean {
  if (!canAddColumnBefore(editor)) return false
  return editor!.chain().focus().addColumnBefore().run()
}

export function canAddColumnAfter(editor: Editor | null | undefined): boolean {
  return !!getTableRect(editor)
}

export function guardedAddColumnAfter(editor: Editor | null | undefined): boolean {
  if (!canAddColumnAfter(editor)) return false
  return editor!.chain().focus().addColumnAfter().run()
}

export function canDeleteColumn(editor: Editor | null | undefined): boolean {
  const rect = getTableRect(editor)
  return !!rect && rect.map.width > 1 && rect.right - rect.left < rect.map.width
}

export function guardedDeleteColumn(editor: Editor | null | undefined): boolean {
  if (!canDeleteColumn(editor)) return false
  return editor!.chain().focus().deleteColumn().run()
}

export function canDeleteTable(editor: Editor | null | undefined): boolean {
  return isInsideTable(editor)
}

export function guardedDeleteTable(editor: Editor | null | undefined): boolean {
  if (!canDeleteTable(editor)) return false
  return editor!.chain().focus().deleteTable().run()
}

export function setColumnAlignment(editor: Editor | null | undefined, align: TableCellAlign, dry = false): boolean {
  const rect = getTableRect(editor)
  if (!rect) return false
  const updates: Array<{ pos: number; attrs: Record<string, unknown> }> = []
  const seen = new Set<number>()
  for (let row = 0; row < rect.map.height; row++) {
    for (let col = rect.left; col < rect.right; col++) {
      const cellPos = rect.map.map[row * rect.map.width + col]
      if (seen.has(cellPos)) continue
      seen.add(cellPos)
      const cell = rect.table.nodeAt(cellPos)
      if (!cell) continue
      if (normalizeAlign(cell.attrs.align) !== align) {
        updates.push({ pos: rect.tableStart + cellPos, attrs: { ...cell.attrs, align } })
      }
    }
  }
  if (updates.length === 0) return false
  if (dry) return true
  return editor!
    .chain()
    .focus()
    .command(({ tr }) => {
      for (const u of updates) tr.setNodeMarkup(u.pos, null, u.attrs)
      return true
    })
    .run()
}

export function buildTableMenuEntries(editor: Editor): MenuEntry[] {
  if (!isInsideTable(editor)) return []
  const rows: MenuEntry[] = []
  if (canAddRowBefore(editor)) rows.push({ label: 'Zeile darüber einfügen', action: () => guardedAddRowBefore(editor) })
  if (canAddRowAfter(editor)) rows.push({ label: 'Zeile darunter einfügen', action: () => guardedAddRowAfter(editor) })
  if (canDeleteRow(editor)) rows.push({ label: 'Zeile löschen', action: () => guardedDeleteRow(editor) })

  const cols: MenuEntry[] = []
  if (canAddColumnBefore(editor)) cols.push({ label: 'Spalte links einfügen', action: () => guardedAddColumnBefore(editor) })
  if (canAddColumnAfter(editor)) cols.push({ label: 'Spalte rechts einfügen', action: () => guardedAddColumnAfter(editor) })
  if (canDeleteColumn(editor)) cols.push({ label: 'Spalte löschen', action: () => guardedDeleteColumn(editor) })

  const entries: MenuEntry[] = [...rows]
  if (rows.length > 0 && cols.length > 0) entries.push({ separator: true })
  entries.push(...cols)
  if (entries.length > 0) entries.push({ separator: true })
  entries.push({ label: 'Tabelle löschen', danger: true, action: () => guardedDeleteTable(editor) })
  return entries
}
