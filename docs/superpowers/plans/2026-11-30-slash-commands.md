# Slash commands implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Typing `/` where a block can start opens a small menu at the caret that inserts heading, list, checklist, quote, callout, code block, formula, table, divider, link or image, and every way out without choosing leaves the text exactly as typed.

**Architecture:** An editor plugin (`editor/slash.ts`) opens a session only on a typed `/` that passes the trigger rules, maps it through transactions, closes it on the structural rules, decorates `/query` and hands arrow / Enter / Tab to hooks. A logic module (`slash-items.ts`) decides which registry commands are offered (`can()` dry run plus a deny list), filters them with `matchCommands`, holds the focused row and runs a command with the query range. The popup (`slash-menu.ts`) only renders that model. Commands come from the registry (`commands.ts`): `edit(editor, host, range?, dry?)` builds every chain through `at()`, which deletes the query in the same transaction and starts a new undo step.

**Tech Stack:** Electron 45, TypeScript 5.9 (strict, `noUnusedLocals/Parameters`), TipTap 3 + `@tiptap/markdown`, `@tiptap/pm` (`closeHistory`, `undoDepth` from `@tiptap/pm/history`), vitest 5 + happy-dom, playwright-core e2e in `scripts/e2e.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-30-slash-commands-design.md`

## Global constraints

- UI text German (`Tabelle`, `Formel`, `Hinweisbox`); repo docs English, plain, no em dashes, sentence-case headings; new code comments may be English.
- Colors only via the tokens at the top of `src/renderer/src/styles.css`. No new hex values outside `:root`.
- The popup adds no capture-phase `document` listener. It never takes focus (`mousedown` prevented on the popup root).
- Opening, filtering, moving the focus and closing never dispatch a doc-changing transaction: no autosave, no undo entry. The only doc change before a command runs is the typed `/` and the typed query.
- Running a command replaces `/query` in the same transaction as the command; one `Ctrl+Z` brings back `/query` and the previous block type.
- Round-trip guarantee: every slash result in every offered context saves, reloads and saves again byte-identical. No new `NORMALISED` entries for slash inserts.
- The slash menu lists exactly these registry ids in this order (empty query): `format.h1`, `format.h2`, `format.h3`, `format.bulletList`, `format.orderedList`, `format.taskList`, `format.quote`, `insert.callout`, `format.codeBlock`, `insert.formula`, `insert.table`, `insert.hr`, `insert.link`, `insert.image`. With a query: `matchCommands(items, query, [])`.
- Toolbar and command palette behave as before (calls without a range). The toolbar keeps its `H1` / `H2` / `H3` text buttons.
- Quality gates: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review focus

1. **Tab switch or tab close while the menu is open**: the popup disappears, the other tab never shows it, no error from a destroyed editor. Pinned in Task 7 (`switching tabs closes the popup`, `closing the tab closes the popup`).
2. **The note view scrolls or the window resizes while the menu is open**: the popup follows the `/`, it does not float at the old place. Pinned in Task 7 (`popup follows the slash on scroll`).
3. **`/` typed right after an inline atom** (image, inline formula, footnote reference): no menu, because the character before is not a space or block start. Pinned in Task 4 (`no trigger after an inline node`).
4. **Command run within 500 ms of typing the query** (history would merge them): one `Ctrl+Z` still brings back exactly `/query`, never the empty block. Pinned in Task 1 (`edit with a range is its own undo step`) and Task 4 (`undo after a slash command restores /query`).
5. **Autosave fires while a freshly inserted, still empty formula field is open**: the saved file contains no `$$\n\n$$`. Pinned in Task 2 (`autosave never writes an empty formula`).

---

## File structure

| File | Responsibility |
|---|---|
| `src/renderer/src/commands.ts` | `EditRange`, `at()`, `edit(editor, host, range?, dry?)`, new `insert.table` / `insert.formula` / `insert.callout`, `SLASH_IDS`, `EditorHost.editLink(editor, range?)`, `pickImage(editor, range?)`. |
| `src/renderer/src/icons.ts` | `heading1`, `heading2`, `heading3`, `table`, `sigma`, `callout`. |
| `src/renderer/src/ribbon.ts` | Text label wins over icon (keeps `H1`). |
| `src/renderer/src/editor/nodes/math-view.ts` | Empty formula is removed on every close path. |
| `src/renderer/src/editor/nodes/math.ts` | `markdownForSave(editor)`. |
| `src/renderer/src/tabs.ts` | Saves use `markdownForSave`; `slashHooks` handed to new editors. |
| `src/renderer/src/link-controller.ts` | Replace range with `expect`; `editAt(editor, fromPath, range)`. |
| `src/renderer/src/editor/note-editor.ts` | `insertImages` / `insertImageFiles` with a mapped range; `slash` hooks into `createExtensions`. |
| `src/renderer/src/editor/slash.ts` (new) | Plugin: trigger, session, close rules, keys via hooks, decoration, `slashReplaceRange`. |
| `src/renderer/src/editor/extensions.ts` | `ExtensionOptions.slash`, installs `slashCommands`. |
| `src/renderer/src/slash-items.ts` (new) | `SLASH_INLINE`, `SLASH_DENY`, `slashAvailable`, `slashMatches`, `runSlash`, `SlashMenuModel`. |
| `src/renderer/src/slash-menu.ts` (new) | Popup DOM, one per window. |
| `src/renderer/src/main.ts` | One shared `editorHost`, creates the slash menu, wires it into `tabs`. |
| `src/renderer/src/styles.css` | `.slash-menu`, `.slash-query`. |
| `tests/commands.test.ts`, `tests/ribbon.test.ts`, `tests/editor-math-view.test.ts`, `tests/tabs-flush.test.ts`, `tests/link-controller.test.ts`, `tests/editor-image.test.ts`; new `tests/editor-slash.test.ts`, `tests/slash-items.test.ts`, `tests/slash-matrix.test.ts`, `tests/slash-menu.test.ts` | Unit tests. |
| `scripts/e2e.mjs`, `SPEC.md`, `README.md`, `docs/BACKLOG.md` | E2E and docs. |

Code facts verified on this branch (use them):
- `ribbon.ts` renders `cmd.icon ? icon(...) : def.text`, so giving the heading commands an icon would replace the `H1` labels unless the order flips.
- `COMMANDS` has 36 entries today (`tests/commands.test.ts` pins it).
- `math-view.ts` `commit()` returns `close(side)` when `el.value === current.attrs.latex` before the `latex === ''` delete branch; `Escape` calls `close(1)` without committing; `Ctrl+Z` with an untouched field calls `close(0)` then `editor.commands.undo()`.
- `@tiptap/markdown` exposes `editor.markdown.serialize(json)`.
- `Tabs` writes `tab.editor.getMarkdown()` in `save`, `saveInQueue` and `flushSync`. `loadInto` replaces the `EditorState` after `setContent` (fresh history, fresh plugin state); `replaceContent` replaces the whole doc with `addToHistory: false`.
- Tests simulate typing with `view.someProp('handleTextInput', (f) => f(view, from, to, ch, () => tr))` and fall back to `insertText` (see `tests/editor-links.test.ts`).
- Table node names: `table`, `tableRow`, `tableHeader`, `tableCell`. Footnotes: `footnoteDef`, `footnoteGroup`.

---

### Task 1: Registry: range, `at()`, new commands, icons, slash ids

**Implementer model:** opus

**Files:**
- Modify: `src/renderer/src/commands.ts`, `src/renderer/src/icons.ts`, `src/renderer/src/ribbon.ts:68`
- Test: `tests/commands.test.ts`, `tests/ribbon.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  ```ts
  export interface EditRange { from: number; to: number }
  export interface EditorHost { editLink(editor: Editor, range?: EditRange): void }
  /** editor.chain().focus() (or editor.can().chain() when dry); with a range: closeHistory + deleteRange(range) first */
  export function at(editor: Editor, range?: EditRange, dry?: boolean): ChainedCommands
  // Command.edit changes to:
  edit?(editor: Editor, host: EditorHost, range?: EditRange, dry?: boolean): boolean
  export const SLASH_IDS: readonly string[]   // the 14 ids from Global constraints, in that order
  export function pickImage(editor: Editor, range?: EditRange): void   // forwards range to insertImageFiles (Task 3)
  ```

Ruling: `edit` gets a fourth parameter `dry` and returns `boolean` (the chain's `run()` result). Why: availability needs `editor.can()` "after removing the query" (spec goal 8), and building that chain a second time outside the registry would duplicate every command. `dry` uses `editor.can().chain()` without `focus()` and without `closeHistory`. `insert.link` and `insert.image` return `true` in dry mode and do nothing.

Ruling: with a range, `at()` calls `closeHistory(tr)` before `deleteRange`. Why: `/query` is typed a few ms earlier; without it the history plugin merges typing and command into one undo group and `Ctrl+Z` would remove `/query` as well (spec goal 5).

New commands, appended after `insert.hr` in group `Einfügen`, no shortcut:

| id | title | icon | keywords | chain after `at()` |
|---|---|---|---|---|
| `insert.table` | Tabelle | table | table, tabelle, grid, raster | `insertTable({ rows: 3, cols: 3, withHeaderRow: true })` |
| `insert.formula` | Formel | sigma | formula, formel, math, latex, gleichung | insert `blockMath { latex: '' }`, then a `NodeSelection` on it |
| `insert.callout` | Hinweisbox | callout | callout, hinweis, note, box, tipp, warnung | insert `callout { type: 'NOTE' }` with `[calloutTitle, paragraph]`, caret in the body paragraph |

Heading commands get icons `heading1` / `heading2` / `heading3`. Icon paths (Lucide):
- `heading1`: `<path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="m17 12 3-2v8"/>`
- `heading2`: `<path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1"/>`
- `heading3`: `<path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2"/><path d="M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2"/>`
- `table`: `<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>`
- `sigma`: `<path d="M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2"/>`
- `callout` (Lucide `panel-top`): `<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/>`

- [ ] **Step 1: Write the failing tests** in `tests/commands.test.ts` (mounted editor via `mountEditor` from `tests/helpers/round-trip.ts`, KaTeX `compatMode` hoist as in `tests/editor-math-view.test.ts`, `host = { editLink: vi.fn() }`):

```ts
it('ids are unique and groups follow GROUP_ORDER', () => { /* existing, now */ expect(COMMANDS).toHaveLength(39) })
it('slash ids exist, have edit, in spec order', () => {
  expect(SLASH_IDS).toEqual(['format.h1', 'format.h2', 'format.h3', 'format.bulletList', 'format.orderedList', 'format.taskList',
    'format.quote', 'insert.callout', 'format.codeBlock', 'insert.formula', 'insert.table', 'insert.hr', 'insert.link', 'insert.image'])
  for (const id of SLASH_IDS) expect(typeof commandById(id).edit).toBe('function')
})
it('new commands: titles, icons, group', () => {
  expect(['insert.table', 'insert.formula', 'insert.callout'].map((i) => [commandById(i).title, commandById(i).icon, commandById(i).group]))
    .toEqual([['Tabelle', 'table', 'Einfügen'], ['Formel', 'sigma', 'Einfügen'], ['Hinweisbox', 'callout', 'Einfügen']])
  expect(commandById('format.h2').icon).toBe('heading2')
})
it('edit with a range deletes it in the same step', () => {
  const e = mountEditor('foo /h1')                         // "/h1" = 5..8
  commandById('format.h1').edit!(e, host, { from: 4, to: 8 })
  expect(e.getMarkdown()).toBe('# foo')
})
it('edit with a range is its own undo step', () => {
  const e = mountEditor('foo')
  e.commands.insertContentAt(4, ' /h1')                   // typing, same history group window
  commandById('format.h1').edit!(e, host, { from: 4, to: 8 })
  e.commands.undo()
  expect(e.getMarkdown()).toBe('foo /h1')
  expect(e.state.doc.firstChild!.type.name).toBe('paragraph')
})
it('dry run changes nothing and reports can()', () => {
  const e = mountEditor('- foo /q')
  const before = e.getMarkdown()
  expect(commandById('format.quote').edit!(e, host, { from: 7, to: 9 }, true)).toBe(false)
  expect(commandById('format.h1').edit!(mountEditor('foo /q'), host, { from: 4, to: 7 }, true)).toBe(true)
  expect(e.getMarkdown()).toBe(before)
})
it('insert.table: 3 x 3 with header row, caret in the first header cell', () => {
  const e = mountEditor('/ta')
  commandById('insert.table').edit!(e, host, { from: 1, to: 4 })
  const $f = e.state.selection.$from
  expect($f.node(-1).type.name).toBe('tableHeader'); expect($f.index(-2)).toBe(0)
  expect(e.getMarkdown().match(/\| --- /g)).toHaveLength(3)
  expect(e.getMarkdown()).not.toContain('/ta')
})
it('insert.callout: NOTE, empty title, caret in the body paragraph', () => { /* doc.firstChild is callout type NOTE; $from.parent is paragraph at index 1 of the callout; markdown starts with '> [!NOTE]' */ })
it('insert.formula: empty block formula, node selected, field open', () => {
  const e = mountEditor('/fo'); document.body.append(e.view.dom)
  commandById('insert.formula').edit!(e, host, { from: 1, to: 4 })
  expect(e.state.selection).toBeInstanceOf(NodeSelection)
  expect((e.state.selection as NodeSelection).node.type.name).toBe('blockMath')
  expect(e.view.dom.querySelector('textarea.math-source')).not.toBeNull()
})
it('insert.link passes the range to the host', () => {
  commandById('insert.link').edit!(e, host, { from: 1, to: 4 }); expect(host.editLink).toHaveBeenCalledWith(e, { from: 1, to: 4 })
})
```

In `tests/ribbon.test.ts`: `it('heading buttons keep their text label', …)`: the three heading buttons' `textContent` are `H1`, `H2`, `H3`; the existing tooltip test stays green.

- [ ] **Step 2: Run** `npx vitest run tests/commands.test.ts tests/ribbon.test.ts`. Expected: FAIL (`SLASH_IDS` not exported, 36 commands).
- [ ] **Step 3: Implement** `EditRange`, `at()`, the `edit` signature on every editor command (each existing chain becomes `at(e, range, dry).<cmd>().run()`), the three commands, `SLASH_IDS`, the icons, and `ribbon.ts` rendering `def.text ?? icon(cmd.icon)`. The ribbon click and `editorCmd.run` keep calling `edit(editor, host)`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS (palette, ribbon and round-trip suites unchanged).
- [ ] **Step 5: Run** `npm run typecheck`. Expected: no errors.
- [ ] **Step 6: Commit** `git add src/renderer/src/commands.ts src/renderer/src/icons.ts src/renderer/src/ribbon.ts tests/commands.test.ts tests/ribbon.test.ts && git commit -m "feat: registry edits take a range; table, formula and callout commands"`

---

### Task 2: Empty formulas never stay and never save

**Implementer model:** opus

**Files:**
- Modify: `src/renderer/src/editor/nodes/math-view.ts` (`commit`, `onKey` Escape), `src/renderer/src/editor/nodes/math.ts`, `src/renderer/src/tabs.ts` (`save`, `saveInQueue`, `flushSync`)
- Test: `tests/editor-math-view.test.ts`, `tests/tabs-flush.test.ts`

**Interfaces:**
- Consumes: `commandById('insert.formula')`, `EditRange` (Task 1).
- Produces:
  ```ts
  // math.ts
  /** Markdown for a file write: getMarkdown(), minus inline or block formulas whose latex is empty or blank. */
  export function markdownForSave(editor: Editor): string
  ```

Ruling: the save path drops empty formulas from a JSON copy (`editor.markdown.serialize(json)`) instead of skipping the save. Why: skipping would also hold back other unsaved edits, and `Tabs.close` saves and then destroys the editor; a dropped empty formula loses nothing the user typed. Without an empty formula, `markdownForSave` returns `editor.getMarkdown()` unchanged (same string, no second serializer path).

Ruling: an empty formula is one whose saved `latex` is `''` after `trim()`. In `commit`, the empty check runs before the "unchanged" early return: a prepared `latex === ''` deletes the node on every path (Enter, `Ctrl+Enter`, blur, arrows out, `MATH_FLUSH`). `Escape` on a formula whose saved latex is empty deletes it too (the "old source" to keep is empty), caret at the old position. `Ctrl+Z` with an untouched field keeps today's order (`close(0)` without deleting, then `undo`), so the undo removes the insert itself.

- [ ] **Step 1: Write the failing tests** in `tests/editor-math-view.test.ts` (new `describe('Leere Formel')`; `empty(ed)` inserts `{ type: 'blockMath', attrs: { latex: '' } }` into a mounted `mountEditor('a\n\nb')` between the paragraphs and node-selects it):

```ts
it('an untouched empty formula is removed on Escape', () => { const f = empty(ed); key(f, 'Escape'); expect(ed.getMarkdown()).toBe('a\n\nb'); expect(types(ed)).not.toContain('blockMath') })
it('an untouched empty formula is removed on blur', () => { /* f.dispatchEvent(new Event('blur')) → no blockMath */ })
it('an untouched empty formula is removed on Ctrl+Enter', () => { /* key(f, 'Enter', { ctrlKey: true }) */ })
it('an untouched empty formula is removed when the arrow leaves it', () => { /* key(f, 'ArrowUp') at position 0 */ })
it('text typed into an empty formula then Escape removes it', () => { /* f.value = 'x'; input; Escape → no blockMath */ })
it('Ctrl+Z in an untouched empty formula undoes the insert, not a removal', () => {
  const e = mountEditor('foo /fo'); document.body.append(e.view.dom)
  commandById('insert.formula').edit!(e, { editLink: () => {} }, { from: 4, to: 8 })
  key(e.view.dom.querySelector('textarea.math-source')!, 'z', { ctrlKey: true })
  expect(e.getMarkdown()).toBe('foo /fo')
})
it('a filled formula still saves', () => { /* f.value = 'x^2'; Ctrl+Enter → markdown contains '$$\nx^2\n$$' */ })
it('markdownForSave drops an empty formula, otherwise equals getMarkdown', () => {
  const f = empty(ed); expect(markdownForSave(ed)).toBe('a\n\nb'); expect(roundTrip(markdownForSave(ed))).toBe('a\n\nb')
  const plain = mountEditor('a $x$ b\n\n$$\ny\n$$'); expect(markdownForSave(plain)).toBe(plain.getMarkdown())
})
```

In `tests/tabs-flush.test.ts`: `it('autosave never writes an empty formula', …)`: open a note with body `a`, insert an empty `blockMath` with the field open, `await tabs.save(tab)`, expect the last `saveNote` body to be `a` and not to contain `$$`; same for `flushSync` with `saveNoteSync`.

- [ ] **Step 2: Run** `npx vitest run tests/editor-math-view.test.ts tests/tabs-flush.test.ts`. Expected: FAIL (Escape and unchanged-empty paths keep the node; `markdownForSave` missing).
- [ ] **Step 3: Implement** the `commit` reorder, the Escape rule, `markdownForSave`, and use it in `Tabs.save`, `Tabs.saveInQueue`, `Tabs.flushSync`. Other `getMarkdown()` calls in `tabs.ts` stay.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, including the existing `empty source deletes the formula` and `an unchanged source creates no transaction`.
- [ ] **Step 5: Commit** `git add src/renderer/src/editor/nodes/math-view.ts src/renderer/src/editor/nodes/math.ts src/renderer/src/tabs.ts tests/editor-math-view.test.ts tests/tabs-flush.test.ts && git commit -m "fix: an empty formula is removed on close and never saved"`

---

### Task 3: Link and image take the slash range

**Implementer model:** opus

**Files:**
- Modify: `src/renderer/src/link-controller.ts`, `src/renderer/src/editor/note-editor.ts`, `src/renderer/src/commands.ts` (`pickImage` forwards the range), `src/renderer/src/main.ts` (one shared `editorHost`)
- Test: `tests/link-controller.test.ts`, `tests/editor-image.test.ts`

**Interfaces:**
- Consumes: `EditRange`, `EditorHost.editLink(editor, range?)` (Task 1).
- Produces:
  ```ts
  // link-controller.ts
  edit(editor: Editor, fromPath: string, replace?: { from: number; to: number; expect?: string }, at?: { x: number; y: number }): Promise<void>  // expect default '[['
  /** Picker at range.to; replaces range when it still reads what it reads now. */
  editAt(editor: Editor, fromPath: string, range: EditRange): Promise<void>
  // note-editor.ts
  export function insertImageFiles(editor: Editor, files: File[], range?: EditRange): void
  // main.ts
  const editorHost: EditorHost  // used by paletteContext().app.editLink, ribbon.onLink and the slash menu (Task 7)
  ```

Ruling: the link range is not mapped while the picker is open. Why: the picker is a modal overlay (the same as for `[[` today); the `expect` check alone protects against a reload in between.

Ruling: the image range is mapped through every editor transaction while files are being saved (`from` with assoc 1, `to` with assoc -1; a deleted side drops the range). The first image that saves successfully replaces the range in one transaction when the mapped range still reads the text captured at the call; otherwise it is inserted at the selection and `/query` stays. Later images go to the selection as today. The listener is removed when the batch ends, also on errors.

`trigger` in `LinkController.host` reuses the `at` computation that `editAt` uses (one private helper `pickerAt(editor, pos)`).

- [ ] **Step 1: Write the failing tests.** `tests/link-controller.test.ts`, in `describe('edit')`:

```ts
it('editAt: "/li" is replaced by the chosen link', async () => {
  const e = make('foo /li'); const p = links.editAt(e, 'Root.md', { from: 5, to: 8 }); search('Todo'); await p
  expect(e.getMarkdown()).toBe('foo [Meine Aufgaben](Work/Todo.md)')
})
it('editAt: cancel keeps "/li" as typed', async () => { /* key('Escape') → 'foo /li' */ })
it('editAt: text changed meanwhile, link goes to the cursor, nothing else replaced', async () => { /* replace '/li' by '/lx' before picking → '/lx' still in the markdown */ })
it('"[[" without expect still checks "[["', async () => { /* existing behavior unchanged */ })
```

`tests/editor-image.test.ts` (new `describe('Bild über den Slash-Befehl')`; `window.api = { saveImage: vi.fn(() => deferred) }` before a dynamic import of `note-editor`; editor from `createNoteEditor(div, 'Text /bi', { getPath: () => 'N.md', onChange() {} })`; file `new File([new Uint8Array([1])], 'a.png', { type: 'image/png' })`):

```ts
it('the first image replaces /query after the save', async () => {
  insertImageFiles(e, [file], { from: 6, to: 9 }); resolve('_assets/a.png'); await flush()
  expect(e.getMarkdown()).toBe('Text ![](_assets/a.png)')
})
it('typing before the range during the save: range is mapped', async () => {
  insertImageFiles(e, [file], { from: 6, to: 9 }); e.commands.insertContentAt(1, 'Mehr '); resolve('_assets/a.png'); await flush()
  expect(e.getMarkdown()).toBe('Mehr Text ![](_assets/a.png)')
})
it('range text changed during the save: image at the selection, /query stays', async () => { /* change '/bi' to '/bx' → markdown contains '/bx' and the image */ })
it('two images: second follows at the selection', async () => { /* both images present, '/bi' gone */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/link-controller.test.ts tests/editor-image.test.ts`. Expected: FAIL (`editAt` missing; `insertImageFiles` ignores the range).
- [ ] **Step 3: Implement** `expect`, `editAt`, `pickerAt`, the mapped image range, `pickImage(e, range)`, and `editorHost` in `main.ts`: `editLink: (e, range) => { const p = tabs.active?.path; if (p === undefined) return; void (range ? links.editAt(e, p, range) : links.edit(e, p)) }`; `ribbon.onLink` and `paletteContext().app.editLink` use it.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/link-controller.ts src/renderer/src/editor/note-editor.ts src/renderer/src/commands.ts src/renderer/src/main.ts tests/link-controller.test.ts tests/editor-image.test.ts && git commit -m "feat: link and image replace a given range when it still reads the same"`

---

### Task 4: Slash editor plugin (`src/renderer/src/editor/slash.ts`)

**Implementer model:** opus

**Files:**
- Create: `src/renderer/src/editor/slash.ts`
- Modify: `src/renderer/src/editor/extensions.ts` (`ExtensionOptions.slash`, install before `noteLinks`)
- Test: `tests/editor-slash.test.ts` (new, happy-dom)

**Interfaces:**
- Consumes: `commandById`, `EditorHost` (Task 1) in tests only. The plugin imports nothing from the registry.
- Produces:
  ```ts
  export interface SlashSession { from: number; to: number; query: string }  // from = position of '/', to = end of query
  export type SlashKey = 'ArrowUp' | 'ArrowDown' | 'Enter' | 'Tab'
  export interface SlashHooks {
    /** After each view update in which the session changed (opened, query or range changed, closed = null). */
    onChange(editor: Editor, session: SlashSession | null): void
    /** Plain arrow / Enter / Tab while a session is active. true = handled (default prevented). */
    onKey(editor: Editor, key: SlashKey): boolean
  }
  export const slashKey: PluginKey<SlashSession | null>
  export function slashSession(state: EditorState): SlashSession | null
  /** Ends the session with a meta-only transaction (no doc change, addToHistory false). No-op without a session or on a destroyed editor. */
  export function closeSlash(editor: Editor): void
  /** Range a command replaces: from..to; block commands also take the run of spaces/tabs before '/' when `to` is the end of the textblock. */
  export function slashReplaceRange(state: EditorState, s: SlashSession, block: boolean): EditRange
  export function slashCommands(hooks?: SlashHooks): AnyExtension   // name 'slashCommands', priority 1001
  // extensions.ts
  interface ExtensionOptions { /* existing */ slash?: SlashHooks }
  ```

Ruling: the extension is always installed; without hooks it tracks and decorates but delegates no keys. Why: round-trip and matrix tests then run the real trigger path through `createExtensions()`.

Ruling: the plugin inserts the typed `/` itself (`handleTextInput` returns `true` after dispatching `tr.insertText('/', from, to).setMeta(slashKey, { open: from })`), like the `[[` trigger. Why: the session then starts in the same transaction as the character, so there is never a frame where the `/` exists without its session. Characters other than `/` are not handled.

Ruling: the decoration (`Decoration.inline(from, to, { class: 'slash-query' })`) is shown while a session exists, including the "no match, popup hidden" state. Why: the plugin does not know the matches, and the hidden state still owns the text (Backspace can bring the popup back).

Trigger (all must hold): `text === '/'`; `from === to`; `!view.composing`; `$from.parent.type.name` is `paragraph` or `heading`; no ancestor named `table`, `footnoteDef`, `footnoteGroup`; no mark with `spec.code` in `state.storedMarks ?? $from.marks()`; and `$from.parentOffset === 0`, or the character before is `' '`, `'\t'` or `'\u00a0'`, or `$from.nodeBefore` is a `hardBreak`. Any other inline node before (image, formula, footnote reference) does not trigger.

Session rules in `apply` (in this order): meta `close` → `null`. Meta `open` → `{ from, to: from + 1, query: '' }`. With a session: map `from` (`mapResult(from, 1)`, deleted → `null`) and `to` (`map(to, 1)`); `null` when the doc no longer has `/` at `from`, when `from` and `to` are not in the same textblock, when the selection is not empty, when the selection head is outside `[from + 1, to]`, or when the query (`textBetween(from + 1, to)`) is longer than 30 characters. The "no match after a space" and "Enter with no match" rules live in the model (Task 5).

Keys (`handleKeyDown`, session active, no Ctrl/Alt/Meta/Shift): `Escape` → `closeSlash`, return `true`. `ArrowUp`, `ArrowDown`, `Enter`, `Tab` → `hooks.onKey(editor, key)`. Everything else → `false`. `handleDOMEvents.blur` → `closeSlash`, return `false`. Plugin view `update` calls `hooks.onChange` when the session value changed (compare `from`, `to`, `query`); `destroy` calls `onChange(editor, null)` when a session was active.

- [ ] **Step 1: Write the failing tests** in `tests/editor-slash.test.ts`. Helpers: `make(md, hooks?)` mounts `new Editor({ element, extensions: createExtensions({ slash: hooks }) })`; `type(e, s)` per character as in `tests/editor-links.test.ts`; `caretEnd(e)`; `fake()` returns `{ onChange: vi.fn(), onKey: vi.fn(() => true) }`; `docTrs(e)` counts transactions with `docChanged` via `e.on('transaction')`.

```ts
describe('trigger', () => {
  it.each([['', '/'], ['foo', ' /'], ['foo', '\t/'], ['foo', '\u00a0/']])('opens in %j after typing %j', (md, typed) => { /* session not null, query '' */ })
  it('opens after a hard break', () => { /* 'a' + setHardBreak, type '/' */ })
  it('opens in a heading, list item, task item, quote and callout body', () => { /* each md, caret end, type ' /' */ })
  it.each(['https:/', 'x 1/', 'a/', 'C:/'])('no trigger in %j', (typed) => { /* session null; markdown ends with typed */ })
  it('no trigger in a code block, inline code, a stored code mark, a table cell, a callout title, a footnote definition', () => { /* each: session null */ })
  it('no trigger after an inline node', () => { /* '![](a.png)' caret after the image, type '/' → null */ })
  it('no trigger with a non-empty selection', () => { /* select "foo", type '/' → null, '/' replaces the selection */ })
  it('no trigger while composing', () => { /* Object.defineProperty(e.view, 'composing', { get: () => true }) */ })
  it('a pasted or programmatic "/" does not open', () => { /* e.commands.insertContent(' /') → null */ })
  it('the "/" is inserted once, as text, in one transaction', () => { /* 'foo' + ' /' → markdown 'foo /'; one docChanged tr for the '/' */ })
})
describe('session', () => {
  it('the query follows typing, spaces included', () => { /* ' /code bl' → query 'code bl' */ })
  it('Backspace past the "/" closes', () => {})
  it('caret before the "/" or after the query end closes', () => {})
  it('a non-empty selection closes', () => {})
  it('a query longer than 30 characters closes', () => {})
  it('Enter splitting the block closes', () => { /* hooks.onKey returns false; dispatch splitBlock */ })
  it('replacing the document closes', () => { /* setContent('x', { emitUpdate: false }) */ })
  it('blur closes', () => { /* e.view.dom.dispatchEvent(new FocusEvent('blur')) */ })
  it('Escape closes, keeps "/query", and typing on does not reopen', () => {
    /* type ' /ta', Escape handled true, markdown 'foo /ta', type 'x' → session null, markdown 'foo /tax' */
  })
  it('opening, filtering and closing add no undo step besides the typed text', () => {
    /* undoDepth after typing ' /ta' equals undoDepth after Escape and after closeSlash; closeSlash tr.docChanged false */
  })
  it('hooks: onChange on open, query change and close; onKey only for plain keys while active', () => {})
  it('decoration covers "/query" while active and is gone after close', () => { /* el.querySelector('.slash-query').textContent === '/ta' */ })
})
describe('replace range', () => {
  it('block command at the block end takes the spaces before "/"', () => { /* 'foo  /h1' → { from: 4, to: 9 } */ })
  it('not at the block end, or inline: only "/query"', () => {})
  it('undo after a slash command restores /query', () => {
    const e = make('foo'); caretEnd(e); type(e, ' /h1')
    const s = slashSession(e.state)!
    commandById('format.h1').edit!(e, host, slashReplaceRange(e.state, s, true))
    expect(e.getMarkdown()).toBe('# foo')
    e.commands.undo()
    expect(e.getMarkdown()).toBe('foo /h1')
  })
  it('loading a note is not an undo step', async () => {
    /* Tabs with fake api as in tests/tabs-flush.test.ts; open body 'foo'; type ' /h1'; run h1 with the range;
       undo 5 times → markdown is 'foo', never '' */
  })
})
```

- [ ] **Step 2: Run** `npx vitest run tests/editor-slash.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `slash.ts` per the rules above and install `slashCommands(opts.slash)` in `createExtensions` right before `noteLinks(opts)`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, including every existing round-trip and link-trigger test (typed `/` in existing tests now goes through the plugin).
- [ ] **Step 5: Commit** `git add src/renderer/src/editor/slash.ts src/renderer/src/editor/extensions.ts tests/editor-slash.test.ts && git commit -m "feat: slash plugin with typed trigger, close rules and key hooks"`

---

### Task 5: Offered commands and menu model (`src/renderer/src/slash-items.ts`)

**Implementer model:** opus

**Files:**
- Create: `src/renderer/src/slash-items.ts`
- Test: `tests/slash-items.test.ts` (new, happy-dom)

**Interfaces:**
- Consumes: `SLASH_IDS`, `commandById`, `Command`, `EditorHost`, `EditRange` (Task 1); `matchCommands` (`command-match.ts`); `SlashSession`, `SlashHooks`, `SlashKey`, `closeSlash`, `slashReplaceRange` (Task 4).
- Produces:
  ```ts
  export const SLASH_INLINE: ReadonlySet<string>          // 'insert.link', 'insert.image'
  /** Ids hidden while the '/' sits inside a node of this type (any ancestor counts). */
  export const SLASH_DENY: Readonly<Record<string, readonly string[]>>
  export function slashAvailable(editor: Editor, s: SlashSession, host: EditorHost): Command[]   // SLASH_IDS order
  export function slashMatches(editor: Editor, s: SlashSession, host: EditorHost): Command[]     // matchCommands(available, s.query, [])
  /** Closes the session, then runs cmd.edit with the replace range (block commands per slashReplaceRange). */
  export function runSlash(editor: Editor, s: SlashSession, cmd: Command, host: EditorHost): void
  export interface SlashView { editor: Editor; session: SlashSession; items: readonly Command[]; focus: number }
  export class SlashMenuModel implements SlashHooks {
    constructor(host: () => EditorHost, render: (view: SlashView | null) => void)
    onChange(editor: Editor, session: SlashSession | null): void
    onKey(editor: Editor, key: SlashKey): boolean
    choose(index: number): void   // mouse click on a row
    close(): void                 // closeSlash on the current editor (tab switch)
  }
  ```

Ruling: `SLASH_DENY` starts with `{ listItem: ['format.h1', 'format.h2', 'format.h3', 'insert.hr'], taskItem: ['format.h1', 'format.h2', 'format.h3', 'insert.hr'], callout: ['insert.hr'] }`. Every ancestor of the `/` counts (a list inside a callout gets both rows). Task 6 may add entries; each needs a one-line comment with the failing matrix cell. Why: spec goal 8 lists these from the builder check; ancestor union is the simple rule that never offers a command one level up the tree already refuses.

Ruling: availability is `!deny && cmd.edit(editor, host, slashReplaceRange(state, s, !SLASH_INLINE.has(id)), true)`, computed on each `onChange` (14 dry runs per keystroke).

Model rules:
- `onChange(e, null)` → `render(null)`, forget the editor.
- `onChange(e, s)`: `items = slashMatches(...)`. Focus resets to 0 when the query changed, stays otherwise. When `items` is empty and `s.query.endsWith(' ')` → `closeSlash(e)` (the following `onChange(null)` renders `null`). When `items` is empty otherwise → `render(null)` but keep tracking (hidden). Else `render({ editor, session, items, focus })`.
- `onKey`: with items: `ArrowDown` / `ArrowUp` move and wrap, re-render, `true`; `Enter` / `Tab` → `runSlash` with the focused command, `true`. Without items: `Enter` → `closeSlash`, return `false` (Enter does its normal job); arrows and `Tab` → `false`.
- `choose(i)` runs `items[i]` like `Enter`.

- [ ] **Step 1: Write the failing tests** in `tests/slash-items.test.ts` (`make(md, slash)` and `type` as in Task 4; `host = { editLink: vi.fn() }`; model built with `render = vi.fn()` and passed as the `slash` hooks):

```ts
const ids = (cs: Command[]) => cs.map((c) => c.id)
it('paragraph: all 14 offered in spec order', () => { /* 'foo' + ' /' → ids(slashAvailable) toEqual SLASH_IDS */ })
it('bullet and task item: no headings, no divider, no quote', () => {
  /* '- foo' + ' /' → not containing format.h1..h3, insert.hr, format.quote; '- [ ] foo' same */
})
it('callout body: no divider', () => {})
it('matching: /ta puts Tabelle first, Checkliste offered', () => { /* ids(slashMatches)[0] 'insert.table', contains 'format.taskList' */ })
it('matching: /h2, /todo, /table, /uberschrift, /code block', () => {
  /* first id: format.h2, format.taskList, insert.table, format.h1, format.codeBlock */
})
describe('SlashMenuModel', () => {
  it('renders items with focus 0 on open', () => {})
  it('arrows wrap, same query keeps the focus, a new query resets it', () => {})
  it('no match: hidden, still tracking; Backspace brings it back', () => { /* ' /xy' → render(null), slashSession not null; Backspace → render with items */ })
  it('no match and a typed space closes', () => { /* ' /xy ' → slashSession null; markdown 'foo /xy ' unchanged */ })
  it('Enter with no match closes and returns false', () => {})
  it('Enter and Tab run the focused command, "/query" is gone in one step', () => {
    /* ' /ta' Enter → table, markdown has no '/ta'; undo → 'foo /ta' */
  })
  it('choose(i) runs that row', () => {})
  it('link: host gets the "/query" range, nothing replaced yet', () => { /* ' /li' Enter → editLink(e, { from: 5, to: 8 }); markdown still 'foo /li' */ })
  it('block command removes the space before "/" at the block end, link keeps it', () => {})
})
```

- [ ] **Step 2: Run** `npx vitest run tests/slash-items.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `slash-items.ts` per the rules.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/slash-items.ts tests/slash-items.test.ts && git commit -m "feat: slash menu model with availability, matching and keys"`

---

### Task 6: Round-trip matrix for every slash command in every context

**Implementer model:** opus

**Files:**
- Create: `tests/slash-matrix.test.ts` (happy-dom, KaTeX `compatMode` hoist)
- Modify: `src/renderer/src/slash-items.ts` (`SLASH_DENY` entries only, if a cell fails), or the node / command code when a failing cell has a small, local fix

**Interfaces:**
- Consumes: `SLASH_IDS` (Task 1); `markdownForSave` (Task 2); `slashSession` (Task 4); `slashAvailable`, `runSlash`, `SLASH_DENY` (Task 5); `roundTrip`, `mountEditor` (`tests/helpers/round-trip.ts`); `applyLink` (`editor/link-commands.ts`).

Contexts (markdown, then caret at the end of the doc and type the text in the third column character by character through `handleTextInput`):

| name | markdown | typed |
|---|---|---|
| empty | `''` | `/` + query |
| paragraph | `foo` | ` /` + query |
| bullet | `- foo` | ` /` + query |
| task | `- [ ] foo` | ` /` + query |
| ordered | `1. foo` | ` /` + query |
| quote | `> foo` | ` /` + query |
| callout | `> [!NOTE]\n> foo` | ` /` + query |
| heading | `## foo` | ` /` + query |

Query per command: `id.split('.')[1].slice(0, 4)` (`/h1`, `/bull`, `/tabl`, …); it only sets the range length, availability does not depend on it.

Running: every id goes through `runSlash` with a fake host. `insert.link`'s fake `editLink(e, r)` calls `applyLink(e, { href: 'https://x.ch', text: 'x' }, r)`. `insert.image` is run as `e.chain().focus().insertContentAt(range, { type: 'image', attrs: { src: '_assets/a.png', alt: '' } }).run()` with `range = slashReplaceRange(state, s, false)` (the file chooser cannot run in a test; the result is the same document). `insert.formula` gets `x` typed into the open field and committed with `Ctrl+Enter`.

Assertions per offered cell: `md1 = markdownForSave(e)`; `md2 = roundTrip(md1)`; `md3 = roundTrip(md2)`; `md1 === md2 === md3`; `md1` contains no `/`; the reloaded document (`mountEditor(md1)`) holds the expected node: heading of that level, `bulletList`, `orderedList`, `taskList`, `blockquote`, `callout`, `codeBlock`, `blockMath`, `table`, `horizontalRule`, a `link` mark, an `image`.

Ruling: the expected offered set per context is pinned as a literal table in the test (`OFFERED: Record<context, string[]>`) and compared with `ids(slashAvailable(...))`, so a hidden command is asserted hidden and any change shows up as a diff. Start from the Task 5 deny list; fill the literal from the first run, then check each cell.

Ruling: a failing offered cell is fixed when the fix is local to the command or node and keeps every existing round-trip test green; otherwise the id goes into `SLASH_DENY` for that context with a comment naming the cell. Never add a `NORMALISED` entry. List every added deny entry and every fix in the task report so the manager can review them.

- [ ] **Step 1: Write the test** with `describe.each(CONTEXTS)` and `it.each(SLASH_IDS)` per context: hidden ids assert absence from `slashAvailable`, offered ids run the stability assertions. Add `it('offered set per context', …)` comparing with `OFFERED`.
- [ ] **Step 2: Run** `npx vitest run tests/slash-matrix.test.ts`. Expected: either PASS, or FAIL cells that Step 3 resolves.
- [ ] **Step 3: Resolve** each failing cell per the ruling (fix or deny entry with comment), updating `OFFERED` to match.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, `NORMALISED` in `tests/editor-roundtrip.test.ts` unchanged (`git diff --stat tests/editor-roundtrip.test.ts` empty).
- [ ] **Step 5: Commit** `git add tests/slash-matrix.test.ts src/renderer/src/slash-items.ts && git commit -m "test: slash command round-trip matrix over all contexts"` (add any fixed source file to the `git add`).

---

### Task 7: Popup, wiring and styles

**Implementer model:** sonnet

**Files:**
- Create: `src/renderer/src/slash-menu.ts`
- Modify: `src/renderer/src/editor/note-editor.ts` (`NoteEditorHost.slash?: SlashHooks` → `createExtensions({ slash })`), `src/renderer/src/tabs.ts` (`slashHooks: SlashHooks | null = null`, passed to `createNoteEditor`), `src/renderer/src/main.ts`, `src/renderer/src/styles.css`
- Test: `tests/slash-menu.test.ts` (new, happy-dom)

**Interfaces:**
- Consumes: `SlashMenuModel`, `SlashView` (Task 5); `editorHost` (Task 3); `icon` (`icons.ts`); `el` (`ui.ts`).
- Produces:
  ```ts
  export class SlashMenu {
    constructor(host: () => EditorHost)
    readonly hooks: SlashHooks       // the model; handed to tabs.slashHooks
    close(): void                    // tab switch
    isOpen(): boolean                // popup element in the DOM
  }
  ```

Ruling: rows reuse the palette row classes (`palette-row`, `palette-ico`, `palette-title`, `palette-keys` with `<kbd>` per shortcut part), inside a new container `.slash-menu`. Why: spec "same tokens and feel as the palette rows"; one row style to polish.

Popup rules:
- One element `div.slash-menu` (`role="listbox"`), appended to `document.body` while a view is rendered, removed on `render(null)`. Rows `role="option"`, the focused one `.focus` and `aria-selected="true"`, scrolled with `scrollIntoView({ block: 'nearest' })`.
- Position: `position: fixed`; `left` = `coordsAtPos(session.from).left`; `top` = caret line bottom + 4 px; when that would end below `window.innerHeight`, place it above the line (`bottom` edge 4 px over the line top). Clamp `left` so the popup stays inside the window. Re-position on every render, on `scroll` of the editor's `.note-view` ancestor and on window `resize` (both bubble-phase listeners added while open, removed on close).
- `mousedown` on the root → `preventDefault()`. A row `click` → `model.choose(i)`. No `mouseover` handler touches the focus.
- Width 260 px, at most 8 rows visible (`max-height` from the row height), `overflow-y: auto`.
- No animation (`.slash-menu` has no transition or keyframes). `.slash-query`: `background: var(--accent-soft)`, `border-radius: 3px`.
- `main.ts`: `const slash = new SlashMenu(() => editorHost)`, `tabs.slashHooks = slash.hooks` before any tab opens, and `slash.close()` in `tabs.onActiveChange`.
- CSS: `.slash-menu { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-md); padding: 4px; z-index: 200 }`, tokens only.

- [ ] **Step 1: Write the failing tests** in `tests/slash-menu.test.ts` (Tabs with fake api as in `tests/tabs-flush.test.ts`, `tabs.slashHooks = menu.hooks`, notes `A.md` body `foo`, `B.md` body `bar`; `coordsAtPos` stubbed to fixed rects):

```ts
it('typing " /ta" shows rows with Tabelle focused, icon and title', () => {})
it('rows show the shortcut as kbd', () => { /* ' /check' → Checkliste row has kbd Ctrl, Shift, 9 */ })
it('mousedown on the popup is prevented, the editor keeps focus', () => {})
it('a click on a row runs it', () => { /* click second row → its command ran, popup gone */ })
it('hover does not move the focus', () => { /* mouseover/mousemove on row 2 → row 1 still .focus */ })
it('opens below the line, above it when there is no room', () => { /* window.innerHeight small → popup bottom above the caret top */ })
it('popup follows the slash on scroll', () => { /* change the stub, dispatch scroll on .note-view → new top */ })
it('switching tabs closes the popup', async () => { /* open B via tabs.activate → isOpen false, A's session null */ })
it('closing the tab closes the popup', async () => { /* tabs.close(tabA) → isOpen false, no throw */ })
it('no capture-phase document listener', () => {
  /* spy on document.addEventListener; after opening, no call has a third argument true or { capture: true } */
})
it('the query is decorated while open', () => { /* '.slash-query' text '/ta' */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/slash-menu.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `slash-menu.ts`, the hook path `main.ts` → `tabs.slashHooks` → `createNoteEditor` → `createExtensions({ slash })`, and the CSS.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/slash-menu.ts src/renderer/src/editor/note-editor.ts src/renderer/src/tabs.ts src/renderer/src/main.ts src/renderer/src/styles.css tests/slash-menu.test.ts && git commit -m "feat: slash menu popup wired into every note editor"`

---

### Task 8: E2E steps

**Implementer model:** sonnet

**Files:**
- Modify: `scripts/e2e.mjs` (new section `9c. Slash-Befehle` right after `9b. Befehlspalette`)

**Interfaces:**
- Consumes: the running app; `.slash-menu`, `.palette-row.focus .palette-title` (Task 7); helpers `waitForFile`, `findMd`, `check`, `sleep` already in the script.

Steps (German check messages like the rest of the script):
1. `Control+Shift+P`, type `neue notiz`, `Enter`; title `Slash`, `Enter`.
2. Type `Datum 1/2 und https://x.ch/a`. Right after each `/` typed (type in pieces), `check((await win.locator('.slash-menu').count()) === 0, 'Slash: kein Menü bei 1/2')` and `… bei https://`. Then `Enter`.
3. Type `/x`; wait for `.slash-menu`. `Escape`; check `.slash-menu` count 0. Type `y`; check count still 0 (`Slash: Esc lässt /xy stehen, kein neues Menü`). `Enter`.
4. Type `/ta`; wait for `.slash-menu .palette-row.focus`; check its title is `Tabelle`; screenshot `9-slash.png`; `Enter`.
5. `const slashText = await waitForFile(() => findMd('Slash.md'), (t) => t.includes('| --- | --- | --- |'))`; check it contains `Datum 1/2 und https://x.ch/a`, contains `/xy`, and does not contain `/ta`.

- [ ] **Step 1: Add the steps.**
- [ ] **Step 2: Run** `npm run build && node scripts/e2e.mjs`. Expected: `ALLE TESTS OK`.
- [ ] **Step 3: Commit** `git add scripts/e2e.mjs && git commit -m "test: e2e for slash commands"`

---

> **UI design pass (outside this plan).** After Task 8 the manager runs the design pass on the popup (`impeccable`, `emil-design-eng`, then `unslop-ui`, per `CLAUDE.md`). Its changes land as their own commits on this branch before Task 9. Placeholder: no task here.

---

### Task 9: Docs

**Implementer model:** sonnet

**Files:**
- Modify: `SPEC.md` (section 4 Interface), `README.md` (shortcut table, file table), `docs/BACKLOG.md`

Content:
- `SPEC.md`: a `### Slash commands` subsection after `### Command palette`, with the trigger (typed `/` at block start or after a space, tab, non-breaking space or line break, in paragraphs and headings, not in code, tables, callout titles, footnotes), the 14 commands in menu order, the keys (`↑` / `↓`, `Enter`, `Tab`, `Esc` keeps `/query` and does not reopen), the silent close rules (space with no match, more than 30 characters, caret leaves, focus lost, tab switch), one `Ctrl+Z` restores `/query`, the per-context hiding (from `SLASH_DENY` after Task 6), and "opening, filtering and closing never change the note". In `### Command palette` add one line: the palette also offers "Tabelle", "Formel" and "Hinweisbox".
- `README.md`: shortcut row ``| `/` | Slash menu: insert heading, list, table, formula, link, image … at the caret |``; file rows for `editor/slash.ts`, `slash-items.ts`, `slash-menu.ts`.
- `docs/BACKLOG.md`: remove the L4 row from "Later"; add to "Now": ``| L4 | Slash commands (`/`) | review | `feature/slash-commands` | [spec](superpowers/specs/2026-11-30-slash-commands-design.md) / [plan](superpowers/plans/2026-11-30-slash-commands.md) |``. No other row changes.

- [ ] **Step 1: Edit the three files.**
- [ ] **Step 2: Run** `npm test && npm run typecheck`. Expected: PASS (no code touched).
- [ ] **Step 3: Commit** `git add SPEC.md README.md docs/BACKLOG.md && git commit -m "docs: slash commands in spec, readme and backlog"`

---

## Final gate

- [ ] `npm test` → all pass.
- [ ] `npm run typecheck` → no errors.
- [ ] `npm run build && node scripts/e2e.mjs` → `ALLE TESTS OK`.
- [ ] `git diff main -- tests/editor-roundtrip.test.ts` shows no new `NORMALISED` entry.
