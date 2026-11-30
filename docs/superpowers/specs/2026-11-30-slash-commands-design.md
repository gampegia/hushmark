# Slash commands – design

Status: approved 2026-11-30 (the user delegated all design decisions; every decision below is a
manager call) · Branch: `feature/slash-commands` · Backlog: L4

## Intent

Typing `/` in a note opens a small menu right at the caret that inserts a block or element:
heading, list, checklist, quote, callout, code block, formula, table, divider, link, image. The
hands stay on the keyboard and the eyes stay in the text. The toolbar and the command palette
(L3) stay as they are; the slash menu is the third way to reach the same editor commands, and it
reuses their titles, icons and TipTap chains from `src/renderer/src/commands.ts`.

The user writes a lot of plain text with slashes in it (URLs, dates like `1/2`, paths,
`Lehrer/innen`), so the menu must never get in the way: it opens only where a slash command makes
sense, and every way of leaving it without choosing keeps the text exactly as typed.

## Goals

1. **Trigger.** Typing `/` opens the menu when all of these hold:
   - the `/` was typed (keyboard input, not paste, not an input rule, not an IME composition);
   - the selection was empty;
   - the character before the `/` is the start of the textblock, a space, a tab, a non-breaking
     space, or a hard break (so `https://`, `1/2`, `a/b`, `C:/x` never open it);
   - the textblock is a `paragraph` or `heading` (not a code block, callout title, table cell,
     footnote definition or raw HTML block) and not inside a table;
   - no code mark (`code`, `texSource`, any mark with `spec.code`) is active or stored at the cursor.
   The `/` itself is inserted as normal text. The menu never changes the document by itself.
   ```
   Das ist /ta_
           ┌───────────────────────────────┐
           │ ▦  Tabelle                    │  ← focused
           │ ✓  Checkliste    Ctrl+Shift+9 │
           └───────────────────────────────┘
   ```
2. **Query.** The text between the `/` and the caret is the query. Typing filters the list with
   the palette matcher (`matchCommands` from `command-match.ts`, no recent list): accent- and
   case-insensitive, keywords included (`/h2`, `/todo`, `/table`, `/uberschrift`). The query may
   contain spaces (`/code block`) as long as something still matches.
3. **Keys while open** (handled by the editor plugin, before every other editor keymap):
   - `↑` / `↓` move the focus and wrap. `Enter` runs the focused command. `Tab` keeps its editor meaning (indent in lists); review of PR #12.
   - `Esc` closes the menu. The `/` and the query stay exactly as typed, and this `/` will not
     reopen the menu (typing on just extends the text).
   - Any other key goes to the editor as usual. Typed text extends the query.
   - App shortcuts (`Ctrl+B`, `Ctrl+Shift+P`, …) work as usual and close the menu if they change
     the selection away from the query.
4. **The menu closes without changing anything** when:
   - the query no longer matches any command and the last typed character is a space, or the
     query is longer than 30 characters (it was plain text after all);
   - the `/` is deleted (Backspace past it), or the caret / selection leaves the range from the
     `/` to the end of the query, or the selection becomes non-empty;
   - the editor loses focus, the tab switches or closes, or the document is replaced (reload,
     external change);
   - `Enter` is pressed while nothing matches: the menu closes and `Enter` does its normal job.
   While nothing matches (and no space was typed yet), the popup is hidden but still tracking;
   Backspace that brings a match back shows it again.
5. **Running a command** replaces the `/query` text in the same transaction as the command, so one
   `Ctrl+Z` brings back exactly `/query` and the previous block type. Block commands act on the
   current block like the toolbar button does. When the `/query` ends the block and a space comes
   right before the `/`, block commands remove that space too: `foo /h1` becomes heading `foo`,
   not `foo ` (a trailing space would be saved once and dropped on the next load, which breaks
   goal 7). Block inserts (table, divider, callout, formula) split a block when the `/query` sits
   in its middle, so they always remove the spaces, tabs, NBSP and hard breaks directly before the
   `/` and directly after the query: `## foo /tabl bar` becomes heading `foo`, the table, heading
   `bar`. Link and image keep the space.
   Link and image are asynchronous (see "Commands" below); for them the `/query` stays until the
   user has chosen, and is then replaced in the same transaction as the insert.
6. **Mouse.** A click on a row runs it. Hovering a row does not move the keyboard focus (no
   jumping). The popup never takes focus from the editor (`mousedown` is prevented).
7. **Round-trip guarantee.** Opening, filtering and closing the menu never creates a transaction
   that changes the document; no autosave, no undo entry. Every command result in every context
   where it is offered saves, reloads and saves again byte-identical (round-trip test matrix).
8. **Availability.** A command is listed only where it can run and its result round-trips:
   `editor.can()` dry run after removing the query, plus a small deny list per context derived
   from the round-trip matrix. Known from the builder check (main 542c55a): the divider is hidden
   in list items, task items and callout bodies (unstable trailing lines); headings are hidden in
   list items (`toggleHeading` lifts the block out of the list, which is surprising); quote in a
   list item fails `can()`. The plan's matrix decides the rest and pins it in tests.
   The command palette hides table, callout and formula while the caret is in a table cell, code
   block or callout title (same context check as the slash trigger).

## Commands

The slash menu lists registry commands by id, in this fixed order (like `ribbon.ts` `GROUPS`).
Titles, icons, keywords and shortcuts come from the registry; nothing is duplicated.

| Id | Title | Result |
|---|---|---|
| `format.h1` / `h2` / `h3` | Überschrift 1/2/3 | `toggleHeading` |
| `format.bulletList` | Aufzählung | `toggleBulletList` |
| `format.orderedList` | Nummerierte Liste | `toggleOrderedList` |
| `format.taskList` | Checkliste | `toggleTaskList` |
| `format.quote` | Zitat | `toggleBlockquote` |
| `insert.callout` (new) | Hinweisbox | callout `NOTE`, empty title, empty body paragraph, caret in body |
| `format.codeBlock` | Codeblock | `toggleCodeBlock` |
| `insert.formula` (new) | Formel | block formula, source field opens right away |
| `insert.table` (new) | Tabelle | 3 × 3 table with header row, caret in the first header cell |
| `insert.hr` | Trennlinie | `setHorizontalRule` |
| `insert.link` | Link … | link picker at the caret; chosen link replaces `/query` |
| `insert.image` | Bild … | file chooser; chosen images replace `/query` |

- The three new commands go into the registry in group `Einfügen`, so the command palette offers
  them too. New icons in `icons.ts` (Lucide style): `table`, `sigma`, `callout`, and `heading1`,
  `heading2`, `heading3` for the heading commands (the toolbar keeps its `H1` text buttons).
- "Fixed order" means the order above for an empty query; with a query the matcher's tiers decide
  (recent list `[]`).
- Formula: an empty `$$\n\n$$` does not load back as a formula (`scanBlockMath` rejects it), so
  an empty formula must never stay in the document. Insert = `blockMath` with `latex: ''` plus a
  node selection, which opens the source field (`math-view.ts` `selectNode`). Closing the field
  while the source is still empty (Esc, Enter, blur, arrow out) removes the node. Today `commit()`
  in `math-view.ts` returns early when the value is unchanged, before its empty-delete branch;
  that order is fixed so an untouched empty formula is deleted too. The save path must also never
  write an empty formula (for example autosave while the field is open): it is skipped or the
  node is not saved until it has a source; the plan picks one and tests it.
- Table (3 × 3, empty cells) and callout (`> [!NOTE]` with empty body) round-trip as they are;
  no seed text. A table at the start of a note serializes with a leading blank line; that is
  stable and accepted.
- Link: `LinkController.edit` today replaces a range only when it still reads `[[`. The replace
  range gets an optional `expect` text (default `[[`), and `EditorHost.editLink` gets the range,
  so `/query` is checked before replacing.
  Cancel leaves the `/query` as typed, like a cancelled `[[`.
- Image: `insertImageFiles` / `insertImages` (`note-editor.ts`) get an optional range. The range
  is mapped through transactions that happen during the async file saves; when the files are
  saved and the mapped range still reads `/query`, the first image replaces it in one
  transaction, later images follow at the selection as today. Cancel leaves the `/query`.

## Approaches considered

1. **Own ProseMirror plugin, typed-trigger only (chosen).** `handleTextInput` sees the typed `/`,
   checks the trigger rules and stores `{ from }` in plugin state; `apply` maps it through each
   transaction and ends the session when a rule in goal 4 breaks. A small DOM popup reads the
   plugin state in a view `update`. Fits the existing `[[` trigger in `extensions.ts`, no new
   dependency, fully testable in jsdom like the other editor tests. Only a typed `/` ever opens
   it, so moving the caret into an old `/usr/bin` never pops a menu.
2. **`@tiptap/suggestion`.** Official utility (used by mentions). Not installed today; it detects
   the trigger by regex on every transaction, so clicking into existing text like ` /usr` opens
   it, and its Esc / space semantics would need overriding anyway. Rejected: a dependency for
   behaviour we would mostly patch.
3. **Open the command palette prefilled.** Least code, but the overlay steals focus, the text is
   not typed into the note, and Esc semantics ("leave `/query` as typed") would need faking.
   Rejected.

## Registry change

`Command.edit` gets an optional third parameter `range?: { from: number; to: number }`. Every
editor command builds its chain through one helper, `at(editor, range)` = `editor.chain().focus()`
plus `.deleteRange(range)` when a range is given. The toolbar and the palette call `edit` without
a range, so their behaviour is unchanged. `EditorHost` (link) and `pickImage` get the range
forwarded. A unit test asserts every slash id exists in the registry and has `edit`.

## UI

- Popup: a small floating list below the caret line (above it when there is no room), left edge
  at the `/`. Width about 260 px, at most 8 rows visible, scrolls beyond. Each row: icon, title,
  shortcut as `<kbd>` like the palette (dim). No group labels, no header, no footer hint.
- Same tokens and feel as the palette rows (focus background, radius, shadow from the overlay
  card). It appears without animation delay (it must keep up with typing); a very short fade is
  allowed only if it never delays the first frame.
- The typed `/query` gets a subtle decoration (inline class `slash-query`) while the menu is
  open, so it is clear what will be replaced.
- One popup instance per window; a tab switch closes it.

## Facts for the builder

- Trigger pattern to copy: `noteLinks` `handleTextInput` in `src/renderer/src/editor/extensions.ts`
  (priority 1000, code-mark checks). The slash extension gets its own plugin with the same or
  higher priority so `Enter`, `Tab` and arrows reach it before list and table keymaps.
- The plugin is pure editor logic (state, trigger, close rules, key handling via callbacks); the
  popup DOM lives in `src/renderer/src/slash-menu.ts`; wiring (tab editor → popup, ctx host)
  follows how `link-controller.ts` hands `onLinkTrigger` into `createExtensions`.
- Command ids not yet in the registry: `insert.table`, `insert.formula`, `insert.callout`.
- `deleteRange(r).<command>()` in one chain is one undo step for all listed commands (checked).
  Tabs load notes with `setContent`; the plan checks that loading is not an undo step, so the
  first `Ctrl+Z` after a slash command never empties the note, and adds a test.
- Global keys: `main.ts` keydown ignores keys without Ctrl, so Esc, Enter, Tab and arrows reach
  the editor. List, table and task keymaps run at default priority 100; a slash plugin at 1000
  wins. The popup must not add a capture-phase document listener (unlike palette and picker).
- Wiring: `onLinkTrigger` reaches `createExtensions` via `note-editor.ts`, `tabs.ts` and `main.ts`;
  the slash menu needs the same path.
- Round-trip tests live in `tests/editor-roundtrip.test.ts` style; accepted normalisations go into
  `NORMALISED`, but a slash insert must not need any.

## Out of scope

- Recent-first ordering in the slash menu (fixed order keeps positions learnable).
- Slash commands inside table cells, callout titles, footnotes, code.
- Inline formula, emoji, date/time stamps, templates via `/` (possible follow-ups).
- Changing the toolbar.

## Docs to update

- `SPEC.md`: "Slash commands" subsection under Interface; mention the new palette commands.
- `README.md`: add `/` to the shortcut list.
- `docs/BACKLOG.md`: L4 status (only that row).
