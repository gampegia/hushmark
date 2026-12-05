# Edit tables: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/edit-tables` · Backlog: Edit tables

## Intent

Hushmark already displays GFM tables and inserts a 3 x 3 table from `/table` or the command palette (`insert.table`). Editing an existing table currently lacks row/column commands, exposes GFM-breaking defaults from stock `prosemirror-tables` (phantom `<br>` line breaks on `Enter`/`Shift+Enter`/paste, deleting or inserting above header row 0, and inserting `tableCell` instead of `tableHeader` in 1-row tables), and has no visual feedback for multi-cell selections or wide tables.

This change makes GFM table editing complete, predictable, and round-trip safe while keeping the toolbar (`ribbon.ts`) completely untouched.

## Verified `@tiptap/markdown` table and alignment behavior

Inspection of `@tiptap/extension-table` (`dist/table/index.js`, `dist/cell/index.js`, `dist/header/index.js`) and `@tiptap/markdown` (`dist/index.js`) confirms:

1. **Parsing (`parseMarkdown`)**: `marked` parses the GFM separator row (`:---`, `:---:`, `---:`, `---`) into `token.align` (`'left' | 'center' | 'right' | null`). `Table.parseMarkdown` passes that `align` attribute onto every `tableHeader` (row 0) and `tableCell` (rows 1+) in that column.
2. **DOM rendering (`createAlignAttribute`)**: `TableCell` and `TableHeader` serialize non-null `align` as inline `style="text-align: <align>"`, overriding the stylesheet default `text-align: left` on `th, td`.
3. **Markdown serialization (`renderTableToMarkdown`)**:
   - Column widths are padded to `w = Math.max(3, maxCellTextLength)`.
   - Column alignment is read from the first cell in each column that has a non-null `align`, and emitted in the separator row as `:${'-'.repeat(w)}` (`left`), `:${'-'.repeat(w)}:` (`center`), `${'-'.repeat(w)}:` (`right`), or `'-'.repeat(w)` (`null`).
   - Because `renderTableToMarkdown` uses the first non-null cell `align` in a column while the browser renders each cell's own `align`, `setColumnAlignment` must update all cells in the selected column(s) together, and row insertion must copy `align` from the reference row so DOM display and saved Markdown never diverge.
   - Multi-paragraph cells or `hardBreak` (`\n`) inside a cell are joined with `<br>` by `renderTableToMarkdown`, which `RawHtmlInline` reloads as literal `<br>` text (`SPEC.md` section 2). Single-paragraph cells without line breaks are therefore mandatory for round-trip fidelity.

## Goals

1. **GFM-safe schema (`src/renderer/src/editor/nodes/table.ts`, `extensions.ts`).**
   - Manager call: replace `TableKit` registration with `SafeTable.configure({ resizable: false })`, `TableRow`, `SafeTableCell`, `SafeTableHeader`, and `TableKeys`.
   - Manager call: `SafeTableCell` and `SafeTableHeader` restrict `content: 'paragraph'` (single paragraph only, preventing multi-block cells, lists, headings, or block math inside cells).
   - Keep `resizable: false`. Never expose `toggleHeaderRow`, `toggleHeaderColumn`, `toggleHeaderCell`, `mergeCells`, `splitCell`, or `mergeOrSplit` in the UI or palette (and override those commands in `SafeTable` to return `false`).
2. **Keyboard behavior inside cells (`TableKeys` at priority 1000).**
   - Manager call: `Enter` inside a table cell moves the caret to the same-column cell in the next row (`Selection.near($next, 1)`); if on the last row (or on a `CellSelection`), `Enter` returns `true` (no-op) so it never creates a second paragraph or `<br>`. `ArrowDown` and `ArrowUp` retain stock `prosemirror-tables` behavior and continue to escape the table naturally at its top/bottom edges.
   - Manager call: `Shift-Enter` and `Mod-Enter` return `true` inside table cells so `HardBreak` never inserts `<br>`.
   - Add an `appendTransaction` guard on changed cells that converts any stray `hardBreak` or `\n` in a cell paragraph into a single space, protecting against programmatic `setHardBreak()` calls or drops.
3. **Guarded table commands and column alignment (`src/renderer/src/editor/nodes/table.ts`).**
   - Manager call: guard all table mutations and export reusable predicates and commands for both the context menu and the command palette:
     - `isInsideTable(editor)`: safely walks `$from.depth` (and detects `CellSelection`), never throwing on partial/mock selections with `depth: 0`.
     - `canAddRowBefore` / `guardedAddRowBefore`: allowed only when `rect.top > 0` (never inserts a `tableCell` row above header row 0); copies `align` from the reference row.
     - `canAddRowAfter` / `guardedAddRowAfter`: allowed inside a table; copies `align` from the reference row (including row 0 when inserting into a 1-row table). Overrides `SafeTable`'s `addRowAfter` so `Tab` in the last cell also preserves column alignment.
     - `canDeleteRow` / `guardedDeleteRow`: allowed only when `rect.top > 0 && rect.map.height > 1` (header row 0 can never be deleted; keeps cursor inside table via `keepCursorInTable`).
     - `canAddColumnBefore` / `guardedAddColumnBefore` and `canAddColumnAfter` / `guardedAddColumnAfter`: wrap `addColumn` so newly inserted cells in row 0 are always `tableHeader` (even on a 1-row header-only table, where stock `prosemirror-tables` inserts `tableCell`), cells in rows 1+ are `tableCell`, and column `align` starts cleanly as `null`.
     - `canDeleteColumn` / `guardedDeleteColumn`: allowed only when `rect.map.width > 1 && (rect.right - rect.left) < rect.map.width` (at least one column remains; keeps cursor inside table).
     - `canDeleteTable` / `guardedDeleteTable`: allowed whenever inside a table.
     - `setColumnAlignment(editor, align)`: sets `align` (`'left' | 'center' | 'right' | null`) across every cell in all selected column(s) (`rect.left .. rect.right - 1`).
4. **Paste flattening inside table cells (`src/renderer/src/editor/nodes/ai-paste.ts`, `paste-transform.ts`).**
   - Manager call: when pasting non-table content (plain text with newlines, Markdown with multiple blocks/headings/lists/block math, or rich HTML with `<p>`/`<br>`/`<pre>`) into a table cell, flatten it into one inline run using `flattenToInline` (joining lines/blocks with spaces and converting `blockMath` to `inlineMath` when round-trip safe), matching `sanitizeHeadingSlice`.
   - Manager call: when pasting multi-cell table content (`pastedCells(slice)` non-null, e.g. cells copied from another table or spreadsheet HTML), preserve the `table`/`tableRow`/`tableCell`/`tableHeader` grid so `prosemirror-tables` `handlePaste` populates cells across rows and columns, while sanitizing each pasted cell's inner content to a single inline paragraph. In `cleanPastedHtml`, flatten multi-block or `<br>` content inside `<td>`/`<th>` elements before `DOMParser` runs so multi-paragraph HTML cells do not split into extra columns under `content: 'paragraph'`.
5. **Calm UI without toolbar bloat.**
   - `src/renderer/src/ribbon.ts` remains completely untouched (`SPEC.md` section 1).
   - **Right-click context menu (`src/renderer/src/editor/note-editor.ts`)**:
     - Precedence: right-clicking an `<a>` inside a table cell opens the link menu (never the table menu). Otherwise, right-clicking inside `td, th` preserves an existing `CellSelection` if the clicked cell is inside it, or moves the caret to the clicked cell, and opens `showMenu` with German labels hiding unavailable actions:
       - `Zeile darüber einfügen` (if `canAddRowBefore`)
       - `Zeile darunter einfügen` (if `canAddRowAfter`)
       - `Zeile löschen` (if `canDeleteRow`)
       - separator (only if at least one row item and one column item are visible)
       - `Spalte links einfügen` (if `canAddColumnBefore`)
       - `Spalte rechts einfügen` (if `canAddColumnAfter`)
       - `Spalte löschen` (if `canDeleteColumn`)
       - separator
       - `Tabelle löschen` (`danger: true`)
   - **Command palette (`src/renderer/src/commands.ts`)**:
     - Manager call: add `'Tabelle'` to `GROUP_ORDER`: `['Notiz', 'Navigation', 'Format', 'Einfügen', 'Tabelle', 'App']`.
     - Add 10 commands in group `'Tabelle'`, each returning `false` from `available(ctx)` when it cannot run at the current selection (outside a table, row-0 guards, or 1-column table):
       - `table.addRowBefore` ("Zeile darüber einfügen")
       - `table.addRowAfter` ("Zeile darunter einfügen")
       - `table.deleteRow` ("Zeile löschen")
       - `table.addColumnBefore` ("Spalte links einfügen")
       - `table.addColumnAfter` ("Spalte rechts einfügen")
       - `table.deleteColumn` ("Spalte löschen")
       - `table.alignLeft` ("Spalte linksbündig")
       - `table.alignCenter` ("Spalte zentrieren")
       - `table.alignRight` ("Spalte rechtsbündig")
       - `table.delete` ("Tabelle löschen")
   - **CSS (`src/renderer/src/styles.css`)**:
     - Add `.tiptap .tableWrapper { overflow-x: auto; }` for wide tables.
     - Add `.tiptap td.selectedCell, .tiptap th.selectedCell { background: var(--bg-active); }` using existing design tokens only (zero hardcoded colors outside `:root` and `:root[data-theme='dark']`).

## Non-goals

- Adding any table button or dropdown to the formatting toolbar (`ribbon.ts`).
- Column drag resizing (`resizable: true`), merged cells (`colspan` / `rowspan` UI), or headerless tables (not valid GFM).
- Editing HTML/PDF export table styling beyond existing `marked` alignment support.

## Docs to update

- `SPEC.md`: update the Tables row in section 1 and document table editing, keyboard navigation, context menu, and `'Tabelle'` palette commands in section 4.
- `README.md`: document table editing in Usage and list `src/renderer/src/editor/nodes/table.ts` in the project layout table.
