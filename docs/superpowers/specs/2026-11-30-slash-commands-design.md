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
   - `↑` / `↓` move the focus and wrap. `Enter` runs the focused command. `Tab` also runs it.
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
   current block like the toolbar button does (`foo /h1` becomes heading `foo `, with the space).
   Link and image are asynchronous (see "Commands" below); for them the `/query` stays until the
   user has chosen, and is then replaced in the same transaction as the insert.
6. **Mouse.** A click on a row runs it. Hovering a row does not move the keyboard focus (no
   jumping). The popup never takes focus from the editor (`mousedown` is prevented).
7. **Round-trip guarantee.** Opening, filtering and closing the menu never creates a transaction
   that changes the document; no autosave, no undo entry. Every command result in every context
   where it is offered saves, reloads and saves again byte-identical (round-trip test matrix).
8. **Availability.** A command is listed only where it can run and its result round-trips:
   `editor.can()` dry run after removing the query, plus a small deny list per context derived
   from the round-trip matrix. Known in advance (F3 follow-ups): inside list items, headings and
   the divider do not survive a save, so they are hidden there. The plan's matrix decides the rest.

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
  them too. They get icons (`table`, `sigma`, `callout`, Lucide style) in `icons.ts`. The toolbar
  is not changed.
- Formula: an empty block formula must not end up in the file as something that loads back
  differently. If an empty `$$\n\n$$` does not round-trip, closing the source field while it is
  still empty removes the formula node (one undo step with the insert is not required here; the
  removal itself must not lose any other text).
- Table and callout content must round-trip with empty cells / empty title / empty body. If an
  empty structure does not round-trip, the plan picks the smallest seed that does (for example a
  header row with `Spalte 1`, `Spalte 2`, `Spalte 3`) and records it as a ruling.
- Link: `LinkController.edit` today replaces a range only when it still reads `[[`. It is
  generalised to take the expected text, so `/query` (or `[[`) is checked before replacing.
  Cancel leaves the `/query` as typed, like a cancelled `[[`.
- Image: `insertImageFiles` gets an optional range; when files are chosen and the range still
  reads `/query`, the images replace it in one transaction. Cancel leaves the `/query`.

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
