# Edit tables: implementation plan

Spec: `docs/superpowers/specs/2026-12-05-edit-tables-design.md` · Branch: `feature/edit-tables`

Follow TDD for each task: write failing unit tests first, implement the minimal change, and verify with `npx vitest run` and `npm run typecheck`.

## Task 1: GFM-safe table nodes, guards, keyboard handling, and alignment helpers

**Files:**
- `src/renderer/src/editor/nodes/table.ts` (new)
- `src/renderer/src/editor/extensions.ts`
- `tests/editor-tables.test.ts` (new)

**Tests first (`tests/editor-tables.test.ts`):**
- `SafeTableCell` and `SafeTableHeader` only allow a single `paragraph` (`content: 'paragraph'`), disallowing nested lists, headings, code blocks, or multiple paragraphs inside cells.
- `Enter` inside a cell moves the caret to the same-column cell in the next row; `Enter` on the last row is a no-op (no second paragraph, no `<br>`).
- `ArrowDown` on the last row and `ArrowUp` on row 0 escape the table naturally.
- `Shift-Enter`, `Mod-Enter`, and `setHardBreak()` inside a cell never insert `hardBreak` (`<br>`).
- `canAddRowBefore` and `canDeleteRow` return `false` when selection touches row 0 (and `canDeleteRow` requires `height > 1`), returning `true` on body rows; `guardedAddRowBefore` / `guardedAddRowAfter` copy column `align`.
- `guardedAddColumnBefore` / `guardedAddColumnAfter` on a 1-row header-only table always insert `tableHeader` in row 0.
- `canDeleteColumn` returns `false` on a 1-column table or when all columns are selected, and `true` otherwise; `guardedDeleteColumn` keeps the cursor in the table.
- `setColumnAlignment(editor, 'left' | 'center' | 'right' | null)` updates every cell in the selected column(s) and serializes cleanly as `:---`, `:---:`, `---:`, or `---` without `<br>`.
- `guardedDeleteTable` removes the table cleanly (leaving an empty paragraph if it was the sole block).

**Implementation:**
- Create `src/renderer/src/editor/nodes/table.ts` exporting `SafeTable`, `SafeTableCell`, `SafeTableHeader`, `TableRow`, `TableKeys`, `isInsideTable`, `canAddRowBefore`, `guardedAddRowBefore`, `canAddRowAfter`, `guardedAddRowAfter`, `canDeleteRow`, `guardedDeleteRow`, `canAddColumnBefore`, `guardedAddColumnBefore`, `canAddColumnAfter`, `guardedAddColumnAfter`, `canDeleteColumn`, `guardedDeleteColumn`, `canDeleteTable`, `guardedDeleteTable`, `setColumnAlignment`, and `buildTableMenuEntries`.
- Replace `TableKit.configure({ table: { resizable: false } })` in `src/renderer/src/editor/extensions.ts` with `SafeTable.configure({ resizable: false })`, `TableRow`, `SafeTableCell`, `SafeTableHeader`, `TableKeys`.

## Task 2: Paste flattening inside table cells

**Files:**
- `src/renderer/src/editor/paste/paste-transform.ts`
- `src/renderer/src/editor/nodes/ai-paste.ts`
- `tests/editor-tables.test.ts`

**Tests first:**
- Pasting plain text with newlines (`a\nb`), rich HTML (`<p>a</p><p>b</p>`, `a<br>b`, `<pre><code>a\nb</code></pre>`), or Markdown (`**a**\n**b**`, `- a\n- b`, `$$\nx^2\n$$`) into a single cell flattens into one inline paragraph with spaces (no `<br>` in Markdown, round-trip stable).
- Pasting a multi-cell HTML table (`<table>...</table>` with multi-paragraph or `<br>` cells) into a table populates multiple cells cleanly across rows/columns while keeping each cell as a single inline paragraph without `<br>`.
- Pasting into a multi-cell `CellSelection` flattens non-table text/HTML cleanly without introducing `<br>`.

**Implementation:**
- Update `cleanPastedHtml` in `paste-transform.ts` to normalize multi-block / `<br>` content inside `<td>`/`<th>` before `DOMParser` splits them into extra columns.
- Update `ai-paste.ts` so `transformPasted` and `handlePaste` (`insertMarkdown` and plain-text path) flatten non-table pastes inside cells via `flattenToInline`, while preserving multi-cell table slices (`pastedCells(slice)`) with per-cell flattening.

## Task 3: Calm UI (context menu, command palette, CSS)

**Files:**
- `src/renderer/src/editor/note-editor.ts`
- `src/renderer/src/commands.ts`
- `src/renderer/src/styles.css`
- `tests/editor-tables.test.ts`
- `tests/commands.test.ts`
- `tests/palette.test.ts`
- `tests/theme.test.ts`

**Tests first:**
- Context menu in `note-editor.ts`:
  - Right-clicking an `<a>` inside a table cell opens the link menu, not the table menu.
  - Right-clicking `td, th` opens the table menu with German labels, hiding unavailable row/col items on row 0 or 1-column tables, keeping `Tabelle löschen` (`danger: true`), and preserving an existing multi-cell `CellSelection` when right-clicking inside it (or moving caret when clicking outside).
- Command registry (`tests/commands.test.ts`):
  - Update `COMMANDS` length (`62`), assert `'Tabelle'` sits between `'Einfügen'` and `'App'` in `GROUP_ORDER`, test `available` outside tables (including mock `depth: 0` tabs), on row 0, on body rows, and on 1-column tables, and verify running alignment/row/column/delete commands updates the editor.
- Theme CSS (`tests/theme.test.ts`): verify zero hardcoded colors outside `:root` and `:root[data-theme='dark']`.

**Implementation:**
- Register `listenForTables(editor, element)` in `note-editor.ts` after `listenForLinks`.
- Add `'Tabelle'` to `GROUP_ORDER` and add the 10 `table.*` commands in `commands.ts`.
- Add `.tiptap .tableWrapper { overflow-x: auto; }` and `.tiptap td.selectedCell, .tiptap th.selectedCell { background: var(--bg-active); }` to `styles.css`.
- Verify `ribbon.ts` remains completely untouched.

## Task 4: Round-trip tests, E2E test `9k`, and docs

**Files:**
- `tests/editor-roundtrip.test.ts` (append-only; never alter existing `CASES`)
- `scripts/e2e.mjs`
- `SPEC.md`
- `README.md`

**Implementation:**
- Append aligned-table round-trip cases (`tableAligned`) and post-edit round-trip test (insert table, add/delete rows and columns, align columns, edit cells, verify clean GFM Markdown without `<br>`) to `tests/editor-roundtrip.test.ts`.
- Add section `9k. Tabellen bearbeiten` in `scripts/e2e.mjs`: create note, insert table via `/ta` or palette, type header and body cells, verify `Enter` moves down and stays safe on last row, run row/column/alignment commands via palette and context menu, wait for save, reload note, and assert clean GFM Markdown without `<br>`.
- Update `SPEC.md` and `README.md` (plain English, zero em dashes).

## Quality gates

- `npm run typecheck`
- `npm run build`
- `npx vitest run --exclude tests/mcp-notes-write.test.ts`
- `node scripts/e2e.mjs` (solo verification for `9k`)
