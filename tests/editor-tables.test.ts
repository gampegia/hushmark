// @vitest-environment happy-dom
// Table editing: GFM-safe schema, keyboard navigation, guarded commands, alignment, paste flattening, context menu.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { CellSelection } from '@tiptap/pm/tables'

// KaTeX refuses quirks mode; happy-dom reports no compatMode.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))
;(window as any).api = { saveImage: vi.fn() }

const { mountEditor, roundTrip } = await import('./helpers/round-trip')
const { createNoteEditor } = await import('../src/renderer/src/editor/note-editor')
type EditorLinkHost = import('../src/renderer/src/editor/note-editor').EditorLinkHost
const { closeMenu } = await import('../src/renderer/src/ui')
const {
  isInsideTable,
  canAddRowBefore,
  guardedAddRowBefore,
  canAddRowAfter,
  guardedAddRowAfter,
  canDeleteRow,
  guardedDeleteRow,
  canAddColumnBefore,
  guardedAddColumnBefore,
  canAddColumnAfter,
  guardedAddColumnAfter,
  canDeleteColumn,
  guardedDeleteColumn,
  canDeleteTable,
  guardedDeleteTable,
  setColumnAlignment,
  buildTableMenuEntries
} = await import('../src/renderer/src/editor/nodes/table')

const editors: Editor[] = []
afterEach(() => {
  closeMenu()
  for (const e of editors.splice(0)) {
    e.view.dom.remove()
    e.destroy()
  }
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function mount(md: string): Editor {
  const e = mountEditor(md)
  document.body.append(e.view.dom)
  editors.push(e)
  return e
}

/** Finds start of the paragraph inside cell `(row, col)` (0-based) of the first table. */
function cellTextStart(ed: Editor, row: number, col: number): number {
  const table = ed.state.doc.firstChild!
  let pos = 1 // inside table
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize
  const rowNode = table.child(row)
  pos += 1 // inside row
  for (let c = 0; c < col; c++) pos += rowNode.child(c).nodeSize
  return pos + 2 // inside cell -> inside paragraph
}

/** Finds position directly before cell `(row, col)` of the first table. */
function cellPos(ed: Editor, row: number, col: number): number {
  return cellTextStart(ed, row, col) - 2
}

function placeInCell(ed: Editor, row: number, col: number, offset = 0): void {
  ed.commands.setTextSelection(cellTextStart(ed, row, col) + offset)
}

function press(ed: Editor, combo: string): boolean {
  const parts = combo.split('-')
  const key = parts.pop()!
  const ev = new KeyboardEvent('keydown', {
    key,
    shiftKey: parts.includes('Shift'),
    ctrlKey: parts.includes('Mod') || parts.includes('Ctrl'),
    bubbles: true,
    cancelable: true
  })
  return !!ed.view.someProp('handleKeyDown', (f) => f(ed.view, ev))
}

function cellTypesInRow(ed: Editor, row: number): string[] {
  const table = ed.state.doc.firstChild!
  const rowNode = table.child(row)
  const types: string[] = []
  for (let i = 0; i < rowNode.childCount; i++) types.push(rowNode.child(i).type.name)
  return types
}

function colAligns(ed: Editor, col: number): Array<string | null> {
  const table = ed.state.doc.firstChild!
  const aligns: Array<string | null> = []
  for (let r = 0; r < table.childCount; r++) {
    aligns.push((table.child(r).child(col).attrs.align as string | null) ?? null)
  }
  return aligns
}

describe('table schema and keyboard navigation', () => {
  it('restricts TableCell and TableHeader content to a single paragraph', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |')
    expect(e.schema.nodes.tableCell.spec.content).toBe('paragraph')
    expect(e.schema.nodes.tableHeader.spec.content).toBe('paragraph')

    placeInCell(e, 1, 0, 1)
    expect(e.can().toggleBulletList()).toBe(false)
    expect(e.can().toggleHeading({ level: 1 })).toBe(false)
    expect(e.can().toggleCodeBlock()).toBe(false)
  })

  it('Enter moves to the same-column cell in the next row, and is a no-op on the last row', () => {
    const e = mount('| A | B |\n| --- | --- |\n| r1a | r1b |\n| r2a | r2b |')
    placeInCell(e, 0, 1, 1)
    expect(press(e, 'Enter')).toBe(true)
    expect(e.state.selection.$from.parent.textContent).toBe('r1b')

    expect(press(e, 'Enter')).toBe(true)
    expect(e.state.selection.$from.parent.textContent).toBe('r2b')

    const beforeDoc = e.state.doc
    const beforePos = e.state.selection.from
    expect(press(e, 'Enter')).toBe(true)
    expect(e.state.doc.eq(beforeDoc)).toBe(true)
    expect(e.state.selection.from).toBe(beforePos)
    expect(e.getMarkdown()).not.toContain('<br>')
  })

  it('ArrowDown escapes the last row and ArrowUp escapes row 0 naturally', () => {
    const e = mount('Before\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nAfter')
    // Table is second child (index 1)
    const beforeNode = e.state.doc.child(0)
    const tableStart = beforeNode.nodeSize + 1
    const row0 = e.state.doc.child(1).child(0)
    // Put caret in row 0 col 0
    e.commands.setTextSelection(tableStart + 1 + 2)
    expect(press(e, 'ArrowUp')).toBe(true)
    expect(e.state.selection.$from.parent.textContent).toBe('Before')

    // Put caret in row 1 col 0
    e.commands.setTextSelection(tableStart + row0.nodeSize + 1 + 2 + 1)
    expect(press(e, 'ArrowDown')).toBe(true)
    expect(e.state.selection.$from.parent.textContent).toBe('After')
  })

  it('Shift-Enter, Mod-Enter, and setHardBreak never insert <br> inside a cell', () => {
    const e = mount('| A | B |\n| --- | --- |\n| ab | cd |')
    for (const combo of ['Shift-Enter', 'Mod-Enter']) {
      placeInCell(e, 1, 0, 1)
      expect(press(e, combo)).toBe(true)
      expect(e.getMarkdown()).not.toContain('<br>')
      expect(e.state.doc.firstChild!.child(1).child(0).childCount).toBe(1)
    }
    placeInCell(e, 1, 0, 1)
    e.commands.setHardBreak()
    expect(e.getMarkdown()).not.toContain('<br>')
    expect(roundTrip(e.getMarkdown())).toBe(e.getMarkdown())
  })

  it('disables non-GFM commands (toggleHeader*, mergeCells, splitCell)', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |')
    placeInCell(e, 0, 0)
    expect(e.commands.toggleHeaderRow()).toBe(false)
    expect(e.commands.toggleHeaderColumn()).toBe(false)
    expect(e.commands.toggleHeaderCell()).toBe(false)
    expect(e.commands.mergeCells()).toBe(false)
    expect(e.commands.splitCell()).toBe(false)
    expect(e.commands.mergeOrSplit()).toBe(false)
  })
})

describe('guarded table commands and column alignment', () => {
  it('isInsideTable handles null, destroyed, partial depth-0 selections, and real table selections', () => {
    expect(isInsideTable(null)).toBe(false)
    expect(isInsideTable(undefined)).toBe(false)
    const mockDepth0 = { isDestroyed: false, state: { selection: { $from: { depth: 0 } } } } as unknown as Editor
    expect(isInsideTable(mockDepth0)).toBe(false)

    const e = mount('Outside\n\n| A | B |\n| --- | --- |\n| 1 | 2 |')
    e.commands.setTextSelection(2)
    expect(isInsideTable(e)).toBe(false)

    const tablePos = e.state.doc.child(0).nodeSize
    e.commands.setTextSelection(tablePos + 4)
    expect(isInsideTable(e)).toBe(true)
  })

  it('guards addRowBefore and deleteRow on row 0 and height === 1', () => {
    const e = mount('| A   | B   |\n| :--- | ---: |\n| 1   | 2   |')
    // Caret in row 0 (header)
    placeInCell(e, 0, 0)
    expect(canAddRowBefore(e)).toBe(false)
    expect(guardedAddRowBefore(e)).toBe(false)
    expect(canDeleteRow(e)).toBe(false)
    expect(guardedDeleteRow(e)).toBe(false)
    expect(canAddRowAfter(e)).toBe(true)

    // Caret in row 1 (body)
    placeInCell(e, 1, 0)
    expect(canAddRowBefore(e)).toBe(true)
    expect(canDeleteRow(e)).toBe(true)

    // Multi-row CellSelection touching row 0 -> cannot addRowBefore or deleteRow
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cellPos(e, 0, 0), cellPos(e, 1, 1))))
    expect(canAddRowBefore(e)).toBe(false)
    expect(canDeleteRow(e)).toBe(false)

    // Delete row 1 -> leaves 1-row header-only table, where deleteRow is now disallowed
    placeInCell(e, 1, 0)
    expect(guardedDeleteRow(e)).toBe(true)
    expect(e.state.doc.firstChild!.childCount).toBe(1)
    expect(cellTypesInRow(e, 0)).toEqual(['tableHeader', 'tableHeader'])
    expect(canDeleteRow(e)).toBe(false)
    expect(canAddRowBefore(e)).toBe(false)
  })

  it('addRowBefore and addRowAfter copy column align from reference row (including Tab on last cell)', () => {
    const e = mount('| L   | C   | R   |\n| :--- | :---: | ---: |\n| 1   | 2   | 3   |')
    placeInCell(e, 1, 0)
    expect(guardedAddRowBefore(e)).toBe(true)
    expect(colAligns(e, 0)).toEqual(['left', 'left', 'left'])
    expect(colAligns(e, 1)).toEqual(['center', 'center', 'center'])
    expect(colAligns(e, 2)).toEqual(['right', 'right', 'right'])
    expect(cellTypesInRow(e, 1)).toEqual(['tableCell', 'tableCell', 'tableCell'])

    // Tab in the very last cell appends a row and copies alignment
    placeInCell(e, 2, 2, 1)
    expect(press(e, 'Tab')).toBe(true)
    expect(e.state.doc.firstChild!.childCount).toBe(4)
    expect(colAligns(e, 0)).toEqual(['left', 'left', 'left', 'left'])
    expect(colAligns(e, 1)).toEqual(['center', 'center', 'center', 'center'])
    expect(colAligns(e, 2)).toEqual(['right', 'right', 'right', 'right'])
    expect(cellTypesInRow(e, 3)).toEqual(['tableCell', 'tableCell', 'tableCell'])

    // Clean round-trip
    const md = e.getMarkdown()
    expect(md).not.toContain('<br>')
    expect(roundTrip(md)).toBe(md)
  })

  it('addRowAfter on a 1-row header-only table creates tableCell row copying row-0 align', () => {
    const e = mount('| A   | B   |\n| :---: | ---: |')
    expect(e.state.doc.firstChild!.childCount).toBe(1)
    placeInCell(e, 0, 0)
    expect(guardedAddRowAfter(e)).toBe(true)
    expect(e.state.doc.firstChild!.childCount).toBe(2)
    expect(cellTypesInRow(e, 0)).toEqual(['tableHeader', 'tableHeader'])
    expect(cellTypesInRow(e, 1)).toEqual(['tableCell', 'tableCell'])
    expect(colAligns(e, 0)).toEqual(['center', 'center'])
    expect(colAligns(e, 1)).toEqual(['right', 'right'])
  })

  it('addColumnBefore and addColumnAfter on a 1-row table always insert tableHeader in row 0', () => {
    const e = mount('| A   |\n| :--- |')
    expect(e.state.doc.firstChild!.childCount).toBe(1)
    placeInCell(e, 0, 0)
    expect(canAddColumnBefore(e)).toBe(true)
    expect(guardedAddColumnBefore(e)).toBe(true)
    expect(cellTypesInRow(e, 0)).toEqual(['tableHeader', 'tableHeader'])
    expect(colAligns(e, 0)).toEqual([null])
    expect(colAligns(e, 1)).toEqual(['left'])

    expect(canAddColumnAfter(e)).toBe(true)
    expect(guardedAddColumnAfter(e)).toBe(true)
    expect(cellTypesInRow(e, 0)).toEqual(['tableHeader', 'tableHeader', 'tableHeader'])
    expect(colAligns(e, 2)).toEqual([null])
    expect(roundTrip(e.getMarkdown())).toBe(e.getMarkdown())
  })

  it('guards deleteColumn when width === 1 or all columns are selected', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |')
    placeInCell(e, 1, 0)
    expect(canDeleteColumn(e)).toBe(true)

    // Select both columns -> cannot delete all columns
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cellPos(e, 0, 0), cellPos(e, 1, 1))))
    expect(canDeleteColumn(e)).toBe(false)
    expect(guardedDeleteColumn(e)).toBe(false)

    // Delete 1 column -> width === 1 -> deleteColumn now disallowed
    placeInCell(e, 1, 1)
    expect(guardedDeleteColumn(e)).toBe(true)
    expect(e.state.doc.firstChild!.child(0).childCount).toBe(1)
    expect(canDeleteColumn(e)).toBe(false)
    expect(guardedDeleteColumn(e)).toBe(false)
  })

  it('setColumnAlignment updates all cells in selected column(s) and serializes cleanly', () => {
    const e = mount('| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |')
    placeInCell(e, 0, 0)
    expect(setColumnAlignment(e, 'center')).toBe(true)
    expect(colAligns(e, 0)).toEqual(['center', 'center'])
    expect(e.getMarkdown()).toContain('| :---: | --- | --- |')

    // Multi-column CellSelection sets both columns at once
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cellPos(e, 1, 1), cellPos(e, 1, 2))))
    expect(setColumnAlignment(e, 'right')).toBe(true)
    expect(colAligns(e, 1)).toEqual(['right', 'right'])
    expect(colAligns(e, 2)).toEqual(['right', 'right'])
    expect(e.getMarkdown()).toContain('| :---: | ---: | ---: |')

    // Setting same alignment again returns false (no-op)
    expect(setColumnAlignment(e, 'right')).toBe(false)

    // Clearing alignment to null
    expect(setColumnAlignment(e, null)).toBe(true)
    expect(colAligns(e, 1)).toEqual([null, null])
    expect(e.getMarkdown()).toContain('| :---: | --- | --- |')
    expect(roundTrip(e.getMarkdown())).toBe(e.getMarkdown())
  })

  it('guardedDeleteTable removes the table cleanly', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |')
    placeInCell(e, 0, 0)
    expect(canDeleteTable(e)).toBe(true)
    expect(guardedDeleteTable(e)).toBe(true)
    expect(isInsideTable(e)).toBe(false)
    expect(e.getMarkdown().trim()).toBe('')
  })

  it('buildTableMenuEntries filters unavailable actions and separates row, column, and delete groups', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |')
    placeInCell(e, 0, 0)
    const labelsRow0 = buildTableMenuEntries(e).map((entry) => ('separator' in entry ? '---' : 'label' in entry ? entry.label : ''))
    expect(labelsRow0).toEqual([
      'Zeile darunter einfügen',
      '---',
      'Spalte links einfügen',
      'Spalte rechts einfügen',
      'Spalte löschen',
      '---',
      'Tabelle löschen'
    ])

    placeInCell(e, 1, 0)
    const labelsRow1 = buildTableMenuEntries(e).map((entry) => ('separator' in entry ? '---' : 'label' in entry ? entry.label : ''))
    expect(labelsRow1).toEqual([
      'Zeile darüber einfügen',
      'Zeile darunter einfügen',
      'Zeile löschen',
      '---',
      'Spalte links einfügen',
      'Spalte rechts einfügen',
      'Spalte löschen',
      '---',
      'Tabelle löschen'
    ])

    const deleteItem = buildTableMenuEntries(e).at(-1)!
    expect('danger' in deleteItem && deleteItem.danger).toBe(true)
  })
})

function fakeEvent(data: Record<string, string>): ClipboardEvent {
  const clipboardData = { getData: (t: string) => data[t] ?? '', files: [] as unknown as FileList, types: Object.keys(data) }
  return { clipboardData, preventDefault: () => {} } as unknown as ClipboardEvent
}

function pasteText(ed: Editor, text: string): void {
  ed.view.pasteText(text, fakeEvent({ 'text/plain': text }))
}

function pasteHTML(ed: Editor, html: string, text = ''): void {
  ed.view.pasteHTML(html, fakeEvent({ 'text/html': html, 'text/plain': text }))
}

describe('table cell paste flattening', () => {
  it('flattens plain text with line breaks inside a single cell without creating <br>', () => {
    const e = mount('| A | B |\n| --- | --- |\n| x | y |')
    placeInCell(e, 1, 0, 1)
    pasteText(e, '\nline1\n\nline2')
    expect(e.state.doc.firstChild!.child(1).child(0).childCount).toBe(1)
    const md = e.getMarkdown()
    expect(md).not.toContain('<br>')
    expect(md).toContain('x line1 line2')
    expect(roundTrip(md)).toBe(md)
  })

  it('flattens multi-paragraph, <br>, and code HTML into a single cell without <br>', () => {
    const e = mount('| A | B |\n| --- | --- |\n| start | end |')
    placeInCell(e, 1, 0, 5)
    pasteHTML(e, '<p> eins</p><p>zwei<br>drei</p>', ' eins\nzwei\ndrei')
    expect(e.state.doc.firstChild!.child(1).child(0).childCount).toBe(1)
    const md = e.getMarkdown()
    expect(md).not.toContain('<br>')
    expect(md).toContain('start eins zwei drei')
    expect(roundTrip(md)).toBe(md)

    const e2 = mount('| A | B |\n| --- | --- |\n|  |  |')
    placeInCell(e2, 1, 0, 0)
    pasteHTML(e2, '<pre><code>foo\nbar</code></pre>', 'foo\nbar')
    const md2 = e2.getMarkdown()
    expect(md2).not.toContain('<br>')
    expect(md2).toContain('foo bar')
    expect(roundTrip(md2)).toBe(md2)
  })

  it('flattens multi-line Markdown and block math inside a single cell into inline content', () => {
    const e = mount('| A | B |\n| --- | --- |\n|  |  |')
    placeInCell(e, 1, 0, 0)
    pasteText(e, '**Fett**\n\n- eins\n- zwei')
    expect(e.state.doc.firstChild!.child(1).child(0).childCount).toBe(1)
    const md = e.getMarkdown()
    expect(md).not.toContain('<br>')
    expect(md).toContain('**Fett** eins zwei')
    expect(roundTrip(md)).toBe(md)

    const e2 = mount('| A | B |\n| --- | --- |\n|  |  |')
    placeInCell(e2, 1, 0, 0)
    pasteText(e2, '$$\nx^2\n$$')
    const md2 = e2.getMarkdown()
    expect(md2).not.toContain('<br>')
    expect(md2).toContain('$x^2$')
    expect(roundTrip(md2)).toBe(md2)
  })

  it('preserves multi-cell HTML table paste across cells while flattening each cell', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |')
    placeInCell(e, 1, 0, 0)
    pasteHTML(
      e,
      '<table><tbody><tr><td><p>X1</p><p>X2</p></td><td>Y1<br>Y2</td></tr><tr><td>Z1</td><td>W1</td></tr></tbody></table>',
      'X1 X2\tY1 Y2\nZ1\tW1'
    )
    const table = e.state.doc.firstChild!
    // Must stay 2 columns wide (not split X1 and X2 into extra columns)
    expect(table.child(0).childCount).toBe(2)
    expect(table.child(1).child(0).textContent).toBe('X1 X2')
    expect(table.child(1).child(1).textContent).toBe('Y1 Y2')
    expect(table.child(2).child(0).textContent).toBe('Z1')
    expect(table.child(2).child(1).textContent).toBe('W1')
    const md = e.getMarkdown()
    expect(md).not.toContain('<br>')
    expect(roundTrip(md)).toBe(md)
  })

  it('flattens non-table paste into a multi-cell CellSelection without <br>', () => {
    const e = mount('| A | B |\n| --- | --- |\n| 1 | 2 |')
    e.view.dispatch(e.state.tr.setSelection(CellSelection.create(e.state.doc, cellPos(e, 1, 0), cellPos(e, 1, 1))))
    pasteHTML(e, '<p>alpha</p><p>beta</p>', 'alpha\nbeta')
    const table = e.state.doc.firstChild!
    expect(table.child(1).child(0).textContent).toBe('alpha beta')
    expect(table.child(1).child(1).textContent).toBe('alpha beta')
    expect(e.getMarkdown()).not.toContain('<br>')
    expect(roundTrip(e.getMarkdown())).toBe(e.getMarkdown())
  })
})

function mountNote(md: string, links?: EditorLinkHost): { editor: Editor; element: HTMLElement } {
  const element = document.createElement('div')
  document.body.append(element)
  const editor = createNoteEditor(element, md, {
    getPath: () => 'Test.md',
    onChange: () => {},
    links
  })
  editors.push(editor)
  return { editor, element }
}

function rightClick(target: Element): MouseEvent {
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 30 })
  target.dispatchEvent(ev)
  return ev
}

describe('table right-click context menu in note-editor', () => {
  it('opens the table context menu, moves caret to clicked cell, and hides row-0 disallowed actions', () => {
    const { editor, element } = mountNote('| A | B |\n| --- | --- |\n| 1 | 2 |')
    placeInCell(editor, 1, 1) // start caret in (1, 1)
    const th = element.querySelector('th')! // row 0 col 0
    const ev = rightClick(th)
    expect(ev.defaultPrevented).toBe(true)

    // Caret moved to clicked cell (0, 0) -> row 0 guards hide addRowBefore and deleteRow
    expect(editor.state.selection.$from.node(-1).textContent).toBe('A')
    const labels = [...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent?.trim())
    expect(labels).toEqual([
      'Zeile darunter einfügen',
      'Spalte links einfügen',
      'Spalte rechts einfügen',
      'Spalte löschen',
      'Tabelle löschen'
    ])

    // Clicking a menu item applies the edit and closes the menu
    const addColRight = [...document.querySelectorAll<HTMLButtonElement>('.menu .menu-item')].find(
      (b) => b.textContent?.trim() === 'Spalte rechts einfügen'
    )!
    addColRight.click()
    expect(document.querySelector('.menu')).toBeNull()
    expect(editor.state.doc.firstChild!.child(0).childCount).toBe(3)
    expect(editor.getMarkdown()).not.toContain('<br>')
  })

  it('gives <a> inside a table cell precedence for the link context menu', () => {
    const menu = vi.fn()
    const links: EditorLinkHost = { kind: () => 'web', open: vi.fn(), menu, trigger: vi.fn() }
    const { element } = mountNote('| A | B |\n| --- | --- |\n| [Link](https://example.com) | 2 |', links)
    const a = element.querySelector('td a')!
    const ev = rightClick(a)
    expect(ev.defaultPrevented).toBe(true)
    expect(menu).toHaveBeenCalledOnce()
    expect(menu.mock.calls[0][1]).toBe('https://example.com')
    // Table context menu did NOT replace it
    expect(document.querySelector('.menu')).toBeNull()
  })

  it('preserves a multi-cell CellSelection when right-clicking inside it, or collapses when clicking outside', () => {
    const { editor, element } = mountNote('| A | B |\n| --- | --- |\n| 1 | 2 |')
    // Select both columns in row 1
    editor.view.dispatch(
      editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cellPos(editor, 1, 0), cellPos(editor, 1, 1)))
    )
    const cells = element.querySelectorAll('td')
    rightClick(cells[0])
    expect(editor.state.selection).toBeInstanceOf(CellSelection)
    // Because both columns remain selected, "Spalte löschen" stays hidden
    const labelsAllCols = [...document.querySelectorAll('.menu .menu-item')].map((b) => b.textContent?.trim())
    expect(labelsAllCols).not.toContain('Spalte löschen')

    // Now select row 0 col 0 + row 0 col 1? No, select row 1 col 0 + col 1 and right-click outside in row 0 col 0
    closeMenu()
    editor.view.dispatch(
      editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cellPos(editor, 1, 0), cellPos(editor, 1, 1)))
    )
    rightClick(element.querySelector('th')!)
    expect(editor.state.selection).not.toBeInstanceOf(CellSelection)
    expect(editor.state.selection.$from.node(-1).textContent).toBe('A')
  })
})

