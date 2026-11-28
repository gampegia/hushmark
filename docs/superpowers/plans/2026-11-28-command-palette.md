# Command Palette Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `Ctrl+Shift+P` opens a search box in the main window that finds and runs every Hushmark action (36 commands in 5 groups), shows each command's shortcut, and never changes a note by itself.

**Architecture:** A pure matcher (`command-match.ts`: accent folding, tiered scoring, recent-use order) and a command registry (`commands.ts`: one entry per command with title, group, keywords, shortcut label, icon, `available(ctx)` and `run(ctx)`) carry the logic. The registry never imports `Tabs` or `Explorer`: `main.ts` builds a `CommandContext` snapshot with an `app` object of callbacks that call the existing code. `palette.ts` is the overlay (plain DOM, the `Ctrl+P` box's markup and classes). The toolbar reads its tooltips and editor chains from the registry, so palette and toolbar run the same TipTap chain and cannot drift apart. Recent command ids live in `UiState.recent`.

**Tech Stack:** Electron 45, TypeScript 5.9 (strict, `noUnusedLocals/Parameters`), TipTap 3 + `@tiptap/markdown`, `@tiptap/pm` (`undoDepth` from `@tiptap/pm/history`), electron-vite 6, vitest 5 (+ happy-dom for DOM and editor tests, not jsdom), playwright-core e2e in `scripts/e2e.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-28-command-palette-design.md` (its "Builder check rulings" section overrides earlier lines)

## Global Constraints

- `Ctrl+Shift+P` opens the palette from anywhere in the main window, editor focused or not. It does nothing while another overlay (search, link picker, dialog) is open. Pressing it again while the palette is open closes it.
- Keys: typing filters; `↑` / `↓` move the focus and wrap; `Enter` runs the focused command and closes the palette; `Esc` closes without running; a click on a row runs it; `Tab` does nothing.
- Matching is case-insensitive and accent-insensitive (`loschen` finds "Löschen", `uberschrift` finds "Überschrift"). Every space-separated term must match the title or one of the keywords, as a substring or as a subsequence of word starts (`nn` → "Neue Notiz").
- Order: empty query = the last 5 used commands (most recent first, available ones only), then all available commands in the fixed group order `Notiz`, `Navigation`, `Format`, `Einfügen`, `App`, in registry order. With a query: title starts with the query > a title word starts with it > substring in title > keyword match > word-start subsequence; ties by recent use, then registry order.
- Recent use: `UiState.recent?: string[]`, command ids, most recent first, at most 20; unknown or duplicate ids dropped on load.
- Rows: icon (where `icons.ts` has one), German title, group name (muted), shortcut right-aligned in `kbd` style. No descriptions. Empty result: `Kein Befehl gefunden`.
- Unavailable commands are hidden, never greyed out.
- The palette closes (removed from the DOM) and restores the editor focus and selection before a command runs. Editor commands call the same TipTap chain as the toolbar.
- The palette swallows every other app shortcut while open, except `Ctrl+Shift+P` (closes it). "Notiz öffnen …" and "Volltextsuche" close the palette first, then open the search overlay.
- "Neue Notiz aus Vorlage …" turns the same box into a second step listing the templates plus "Neue Vorlage …"; `Enter` creates the note, `Esc` closes.
- "Neue Notiz", "Neuer Ordner", "Neue Notiz aus Vorlage …" use `explorer.targetFolder` (like `Ctrl+N`); "Dump-Liste im Ordner der Notiz anlegen" uses the active note's folder.
- Anti-goal: opening and closing the palette (including `Esc`) leaves document, selection and undo history untouched and triggers no autosave. Filtering is synchronous. Same look as the `Ctrl+P` box.
- Plain DOM, no framework. Colors only via the design tokens in `src/renderer/src/styles.css`; reduced motion respected.
- UI text German; repo docs English, plain, no em dashes, sentence-case headings; new code comments may be English.
- Markdown round-trip guarantee unchanged; existing round-trip tests must still pass.
- Non-goals: rebinding shortcuts, searching notes in the palette, a `>` mode in `Ctrl+P`, slash commands (L4), context-menu commands with other targets, palette in the capture window.
- Quality gates: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review Focus

1. **Palette opened while the title input (not the editor) is focused, or with no tab open**: `Esc` puts the focus back into the title input, no rename or save happens, and with no tab the Format and Einfügen groups are absent. Pinned in Task 4 (`Esc returns focus to the title input`, `no tab hides editor commands`).
2. **The remembered tab is closed while the palette is open** (note deleted outside, reconcile closes the tab): `Enter` on "Fett" does nothing and throws nothing. Pinned in Task 4 (`editor command on a closed tab is a no-op`).
3. **Odd queries**: only spaces behaves like an empty query; `ÜBERSCHRIFT 2`, `strasse`-style `ß`, and a term that matches nothing anywhere (one failing term hides the command). Pinned in Task 1 (`blank query`, `uppercase umlauts`, `every term must match`).
4. **A hand-edited or stale `recent` list in `config.json`** (not an array, numbers, duplicates, removed ids, 30 entries, a recent command that is now unavailable): loads as a clean list of at most 20 known ids; the top 5 are filled from the next available recent ids. Pinned in Task 1 (`recent skips unavailable`) and Task 3 (`sanitizeRecent`, `config keeps only strings`).
5. **`Enter` with no result, or a click on the empty message**: nothing runs, the palette stays open, no error. Pinned in Task 4 (`Enter on no result keeps the palette open`).

---

## File structure

| File | Responsibility |
|---|---|
| `src/renderer/src/command-match.ts` (new) | Pure: `fold`, `Matchable`, `matchCommands`. No DOM, no imports from the app. |
| `src/renderer/src/commands.ts` (new) | Registry: `Command`, `CommandContext`, `AppActions`, `EditorHost`, `COMMANDS`, `GROUP_ORDER`, `commandById`, `commandTitle`, `tooltip`, `pickImage` (moved from `ribbon.ts`). |
| `src/renderer/src/recent-commands.ts` (new) | Pure: `RECENT_MAX`, `RECENT_SHOWN`, `sanitizeRecent`, `pushRecent`. |
| `src/renderer/src/palette.ts` (new) | Overlay: `openPalette`, `isPaletteOpen`. |
| `src/renderer/src/ribbon.ts` | Buttons reference registry ids; tooltips and chains from the registry. |
| `src/renderer/src/explorer.ts` | Public `activeNote`, `renameActiveNote`, `deleteActiveNote`. |
| `src/renderer/src/main.ts` | `Ctrl+Shift+P`, context builder, shared `saveAll` / `chooseVault` / `toggleAutostart`, recent list in `saveState`. |
| `src/shared/api.ts` | `UiState.recent`, `NotesApi.openCapture`. |
| `src/main/config.ts`, `src/main/index.ts`, `src/preload/index.ts` | `DEFAULT_UI.recent`, load hygiene, keep recent on vault switch, `openCapture` IPC. |
| `src/renderer/src/styles.css` | Palette rows (tokens only). |
| `tests/command-match.test.ts`, `tests/commands.test.ts`, `tests/recent-commands.test.ts`, `tests/palette.test.ts`, `tests/explorer-active.test.ts` (new); `tests/editor-roundtrip.test.ts`, `tests/ribbon.test.ts`, `tests/config.test.ts` | Unit tests. |
| `scripts/e2e.mjs`, `SPEC.md`, `README.md`, `docs/BACKLOG.md` | E2E and docs. |

Code facts verified on this branch (use them):
- `main.ts` keydown handler (capture phase on `document`) returns at once when `document.querySelector('.overlay')` exists. Context menus (`.menu`) are not overlays. `Ctrl+Shift+P` reaches `ribbon.handleKey` today and is ignored.
- `ui.ts` `dialog` and `link-picker.ts` listen on `document` in the capture phase and call `preventDefault` + `stopPropagation`; `search.ts` listens on its input. `openSearch` is a no-op while a `.search-box` exists.
- `Tabs.markDirty` runs only from the editor's `onUpdate` (doc changes) and the title input's `input` event; `SAVE_DELAY` is 500 ms. `commitTitle` on blur does nothing when the title is unchanged.
- `Explorer.renameNote(node)` and `Explorer.remove(node)` are private and take a `TreeNode`; `activePath` is private. The tree hides `.templates`, so a template tab has no tree node.
- `api.createDumpList('')` throws in main ("Kein Ordner angegeben"); the folder menu offers it only for non-root folders.
- `chooseVault` in `src/main/index.ts` resets `config.data.ui = { ...DEFAULT_UI }`. `saveState` replaces `config.data.ui` with the renderer's payload.
- TipTap shortcuts match `ribbon.ts`: strike `Ctrl+Shift+S`, code block `Ctrl+Alt+C`, quote `Ctrl+Shift+B` (stock extensions, not overridden). `SPEC.md`'s toolbar table is wrong for strike and code block.

---

### Task 1: Matcher (`src/renderer/src/command-match.ts`)

**Files:**
- Create: `src/renderer/src/command-match.ts`
- Test: `tests/command-match.test.ts` (node environment)

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export interface Matchable { id: string; title: string; keywords: readonly string[] }
  export const RECENT_SHOWN = 5
  /** NFD, strip combining marks, lowercase, ß → ss */
  export function fold(s: string): string
  /** Filters and orders; items must already be in group/registry order. */
  export function matchCommands<T extends Matchable>(items: readonly T[], query: string, recent: readonly string[]): T[]
  ```

Ruling: scoring is per term and the worst term decides. Each term gets a tier, the command's tier is the highest (worst) tier over all terms, a term with no tier hides the command. For a one-word query this is exactly the spec order; for several words it keeps "every term must match" and never ranks a command above one whose every term matches better. Why: the spec fixes the order only for "the query"; per term is the simplest rule that holds for both cases.

Ruling: folding is `s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss')`, no `ae/oe/ue` transliteration (keywords can carry those if ever needed). Words are the folded title split on `/[^a-z0-9]+/`, empty parts dropped.

Ruling: with an empty query the recent block is the first 5 ids of `recent` that exist in `items` (so an unavailable recent command is skipped and the next one fills its place); those commands are not repeated further down.

Tiers for a folded term `t` (lower is better):

```
0  folded title starts with t
1  some title word starts with t
2  folded title includes t
3  some folded keyword includes t
4  t is a subsequence of the word initials (words.map(w => w[0]).join(''))
-  no match: command hidden
```

A term's tier is the lowest one that applies. Sort key with a query: `(tier, recentIndex, inputIndex)`, `recentIndex` = position in `recent` or `Infinity`.

- [ ] **Step 1: Write the failing tests** in `tests/command-match.test.ts`:

```ts
const c = (id: string, title: string, keywords: string[] = []) => ({ id, title, keywords })
const items = [
  c('note.new', 'Neue Notiz', ['new', 'note']),
  c('note.fromTemplate', 'Neue Notiz aus Vorlage …', ['template']),
  c('note.delete', 'Notiz löschen', ['delete', 'entfernen']),
  c('format.bold', 'Fett', ['bold']),
  c('format.highlight', 'Markieren', ['highlight']),
  c('format.h1', 'Überschrift 1', ['h1', 'heading']),
  c('format.h2', 'Überschrift 2', ['h2', 'heading']),
  c('format.taskList', 'Checkliste', ['checkbox', 'todo'])
]
const ids = (q: string, recent: string[] = []) => matchCommands(items, q, recent).map((i) => i.id)

it('fold', () => {
  expect(fold('Überschrift')).toBe('uberschrift'); expect(fold('LÖSCHEN')).toBe('loschen'); expect(fold('Straße')).toBe('strasse')
})
it('accent-insensitive', () => {
  expect(ids('loschen')).toEqual(['note.delete'])
  expect(ids('uberschrift')).toEqual(['format.h1', 'format.h2'])
})
it('uppercase umlauts', () => expect(ids('ÜBERSCHRIFT 2')).toEqual(['format.h2']))
it('keywords: English and synonyms', () => {
  expect(ids('bold')).toEqual(['format.bold']); expect(ids('entfernen')).toEqual(['note.delete'])
  expect(ids('todo')).toEqual(['format.taskList']); expect(ids('h1')).toEqual(['format.h1'])
})
it('word-start subsequence', () => expect(ids('nn')[0]).toBe('note.new'))
it('every term must match', () => {
  expect(ids('neue vorlage')).toEqual(['note.fromTemplate'])
  expect(ids('fett xyz')).toEqual([])
})
it('tier order: prefix > word start > substring > keyword > subsequence', () => {
  const t = [c('sub', 'Abcmark'), c('kw', 'Zzz', ['mark']), c('word', 'Text mark'), c('pre', 'Markieren'), c('seq', 'Mehr Arbeit Rund Kurz')]
  expect(matchCommands(t, 'mark', []).map((i) => i.id)).toEqual(['pre', 'word', 'sub', 'kw', 'seq'])
})
it('ties: recent first, then input order', () => {
  expect(ids('neue')).toEqual(['note.new', 'note.fromTemplate'])
  expect(ids('neue', ['note.fromTemplate'])).toEqual(['note.fromTemplate', 'note.new'])
})
it('empty query: 5 recent first, then the rest in input order, no duplicates', () => {
  const recent = ['format.h2', 'format.bold', 'x.gone', 'note.delete', 'format.h1', 'note.new', 'format.taskList']
  expect(ids('', recent)).toEqual(['format.h2', 'format.bold', 'note.delete', 'format.h1', 'note.new',
    'note.fromTemplate', 'format.highlight', 'format.taskList'])
})
it('recent skips unavailable', () => expect(ids('', ['x.gone', 'format.bold'])[0]).toBe('format.bold'))
it('blank query', () => expect(ids('   ')).toEqual(ids('')))
```

- [ ] **Step 2: Run** `npx vitest run tests/command-match.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `fold`, `matchCommands` per the tiers above. Split the query on `/\s+/` after `trim()`, fold each term.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/command-match.ts tests/command-match.test.ts && git commit -m "feat: accent-insensitive command matcher with tiered scoring"`

---

### Task 2: Command registry (`src/renderer/src/commands.ts`) and toolbar tooltips

**Files:**
- Create: `src/renderer/src/commands.ts`
- Modify: `src/renderer/src/ribbon.ts` (buttons by id, `pickImage` moves out)
- Test: `tests/commands.test.ts` (`// @vitest-environment happy-dom`), `tests/ribbon.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Consumes: `Matchable` (Task 1); `Tab` from `tabs.ts` (type only); `insertImageFiles` from `editor/note-editor.ts`; `IconName`.
- Produces:
  ```ts
  export type CommandGroup = 'Notiz' | 'Navigation' | 'Format' | 'Einfügen' | 'App'
  export const GROUP_ORDER: readonly CommandGroup[]   // ['Notiz', 'Navigation', 'Format', 'Einfügen', 'App']
  export interface EditorHost { editLink(editor: Editor): void }
  export interface AppActions extends EditorHost {
    newNote(): void; newFolder(): void; templates(): Promise<string[]>; newNoteFromTemplate(template: string): void
    newTemplate(): void; renameNote(): void; deleteNote(): void; reveal(path: string): void
    createDumpList(folder: string): void; saveAll(): void; openSearch(mode: 'title' | 'text'): void
    back(): void; forward(): void; cycleTab(dir: 1 | -1): void; closeTab(): void
    openCapture(): void; chooseVault(): void; toggleAutostart(): void
  }
  export interface CommandContext {
    tab: Tab | null            // active tab when the palette opened
    activeNote: string | null  // path of the active tab's note in the tree; null for templates or no tab
    tabCount: number
    canBack: boolean; canForward: boolean
    autostart: boolean | null  // null = unsupported
    app: AppActions
  }
  export interface PickItem extends Matchable { icon?: IconName; run(): void }
  export interface Command {
    id: string
    title: string | ((ctx: CommandContext) => string)
    group: CommandGroup
    keywords: readonly string[]
    shortcut?: string          // label, e.g. 'Ctrl+Shift+H'
    hint?: string              // extra tooltip text
    icon?: IconName
    /** Editor commands only: the TipTap chain, shared with the toolbar */
    edit?(editor: Editor, host: EditorHost): void
    available(ctx: CommandContext): boolean
    run(ctx: CommandContext): void
    /** Second palette step (templates); when set, run is not called */
    pick?(ctx: CommandContext): Promise<PickItem[]>
  }
  export const COMMANDS: readonly Command[]
  export function commandById(id: string): Command          // throws on unknown id
  export function commandTitle(cmd: Command, ctx: CommandContext): string
  export function tooltip(cmd: Command): string
  export function pickImage(editor: Editor): void
  ```

Ruling: the context is a plain snapshot built by `main.ts` (Task 5), with every side effect behind `ctx.app`. Why: commands and their availability become testable with `vi.fn()` fakes, and `commands.ts` never imports `Tabs`, `Explorer` or `window.api`.

Ruling: shortcut labels are plain strings. Why: they are display only; key handling stays in `main.ts`, `ribbon.ts` and TipTap keymaps.

Ruling: editor commands carry `edit(editor, host)`; their `run(ctx)` is `ctx.tab && !ctx.tab.editor.isDestroyed && edit(ctx.tab.editor, ctx.app)`. The toolbar button calls the same `edit` with `{ editLink: (e) => this.onLink(e) }`. `ribbon.handleKey` stays unchanged. Why: one chain per action, which is what the spec's "same document as the toolbar" needs.

Ruling: `tooltip(cmd)` = the title without a trailing ` …`, then ` (<shortcut, hint joined by ', '>)` when either exists. All existing toolbar tooltips stay the same except the image button, which becomes `Bild (oder einfach Ctrl+V / hineinziehen)` (was "Bild einfügen …"), because the spec fixes the title "Bild …".

Ruling: headings get no icon (none in `icons.ts`; the spec says "where one exists").

Ruling: "Tab schliessen" needs an active tab (template tabs included), not an active note; "Nächster Tab" / "Vorheriger Tab" need at least 2 tabs. Why: `Ctrl+W` closes any tab, and a command must not differ from its shortcut (builder ruling 1).

Ruling: "Notiz umbenennen", "Notiz löschen", "Im Explorer zeigen" need `activeNote`, so they are hidden on a template tab. "Dump-Liste im Ordner der Notiz anlegen" also needs `dirOf(activeNote) !== ''` (main refuses the vault root, the folder menu hides it there too).

The registry, in this order (groups in `GROUP_ORDER`). Availability: `always`, `tab` = `ctx.tab !== null`, `note` = `ctx.activeNote !== null`. `run` calls the named `ctx.app` member; editor commands run the chain shown.

| id | title | shortcut | icon | keywords | available | run / edit |
|---|---|---|---|---|---|---|
| `note.new` | Neue Notiz | Ctrl+N | plus | new, note, erstellen, anlegen | always | `newNote()` |
| `note.fromTemplate` | Neue Notiz aus Vorlage … | | template | template, vorlage, new | always | `pick`: templates + "Neue Vorlage …" |
| `note.newFolder` | Neuer Ordner | | folderPlus | folder, new, erstellen | always | `newFolder()` |
| `note.rename` | Notiz umbenennen | | | rename, titel, title | note | `renameNote()` |
| `note.delete` | Notiz löschen | | | delete, entfernen, papierkorb, trash, remove | note | `deleteNote()` |
| `note.reveal` | Im Explorer zeigen | | folder | reveal, explorer, finder, ordner, show | note | `reveal(activeNote)` |
| `note.dumpList` | Dump-Liste im Ordner der Notiz anlegen | | listChecks | dump, inbox, erfassen, liste | note and folder not root | `createDumpList(dirOf(activeNote))` |
| `note.saveAll` | Alles speichern | Ctrl+S | | save, speichern | always | `saveAll()` |
| `nav.open` | Notiz öffnen … | Ctrl+P | file | open, suchen, find, quick open | always | `openSearch('title')` |
| `nav.search` | Volltextsuche | Ctrl+Shift+F | search | search, find, suchen, text | always | `openSearch('text')` |
| `nav.back` | Zurück | Alt+← | arrowLeft | back, verlauf, history | `canBack` | `back()` |
| `nav.forward` | Vorwärts | Alt+→ | arrowRight | forward, vor, verlauf, history | `canForward` | `forward()` |
| `nav.nextTab` | Nächster Tab | Ctrl+Tab | | next, tab, wechseln | `tabCount > 1` | `cycleTab(1)` |
| `nav.prevTab` | Vorheriger Tab | Ctrl+Shift+Tab | | previous, tab, wechseln | `tabCount > 1` | `cycleTab(-1)` |
| `nav.closeTab` | Tab schliessen | Ctrl+W | x | close, tab, schliessen | tab | `closeTab()` |
| `format.bold` | Fett | Ctrl+B | bold | bold, strong | tab | `toggleBold` |
| `format.italic` | Kursiv | Ctrl+I | italic | italic, emphasis | tab | `toggleItalic` |
| `format.strike` | Durchgestrichen | Ctrl+Shift+S | strike | strikethrough, strike | tab | `toggleStrike` |
| `format.highlight` | Markieren | Ctrl+Shift+H | highlight | highlight, mark, gelb | tab | `toggleHighlight` |
| `format.code` | Code | Ctrl+E | code | code, inline | tab | `toggleCode` |
| `format.h1` / `h2` / `h3` | Überschrift 1 / 2 / 3 | Ctrl+1 / 2 / 3 | | heading, titel, h1 / h2 / h3 | tab | `toggleHeading({ level })` |
| `format.bulletList` | Aufzählung | Ctrl+Shift+8 | list | bullet, list, liste | tab | `toggleBulletList` |
| `format.orderedList` | Nummerierte Liste | Ctrl+Shift+7 | listOrdered | numbered, ordered, list, liste | tab | `toggleOrderedList` |
| `format.taskList` | Checkliste | Ctrl+Shift+9 | listChecks | checkbox, todo, task, aufgabe | tab | `toggleTaskList` |
| `format.quote` | Zitat | Ctrl+Shift+B | quote | quote, blockquote | tab | `toggleBlockquote` |
| `format.codeBlock` | Codeblock | Ctrl+Alt+C | codeBlock | code block, codeblock, pre | tab | `toggleCodeBlock` |
| `insert.link` | Link … | Ctrl+K | link | link, url, verknüpfung | tab | `host.editLink(editor)` |
| `insert.image` | Bild … (hint `oder einfach Ctrl+V / hineinziehen`) | | image | image, bild, picture, foto | tab | `pickImage(editor)` |
| `insert.hr` | Trennlinie | | hr | divider, rule, hr, linie | tab | `setHorizontalRule` |
| `app.capture` | Schnell erfassen | Ctrl+Alt+N | | capture, dump, inbox, quick | always | `openCapture()` |
| `app.revealVault` | Notizordner im Explorer öffnen | | folder | vault, ordner, explorer | always | `reveal('')` |
| `app.chooseVault` | Anderen Notizordner wählen … | | | vault, ordner, wechseln, switch | always | `chooseVault()` |
| `app.autostart` | `Mit Windows starten: an` / `: aus` (current state) | | | autostart, windows, start, login | `autostart !== null` | `toggleAutostart()` |
| `app.newTemplate` | Neue Vorlage … | | template | template, vorlage, new | always | `newTemplate()` |

Every chain is `editor.chain().focus().<cmd>().run()`, copied from today's `GROUPS` in `ribbon.ts`.

`note.fromTemplate.pick(ctx)` returns `[...templates.map((t) => ({ id: 'template:' + t, title: t, keywords: [], icon: 'template', run: () => ctx.app.newNoteFromTemplate(t) })), { id: 'template:new', title: 'Neue Vorlage …', keywords: ['new'], icon: 'plus', run: () => ctx.app.newTemplate() }]` from `await ctx.app.templates()`.

- [ ] **Step 1: Write the failing tests** in `tests/commands.test.ts` (set `(window as any).api = {}` before a dynamic import, like `tests/ribbon.test.ts`; `fakeCtx(over)` returns a context with `tab: null`, `activeNote: null`, `tabCount: 0`, both nav flags false, `autostart: false`, and every `app` member a `vi.fn()`; `templates` resolves `['Meeting', 'Projekt']`):

```ts
it('ids are unique and groups follow GROUP_ORDER', () => {
  expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
  const g = COMMANDS.map((c) => GROUP_ORDER.indexOf(c.group))
  expect(g).toEqual([...g].sort((a, b) => a - b)); expect(g).not.toContain(-1)
  expect(COMMANDS).toHaveLength(36)
})
it('titles and shortcuts as in the spec', () => {
  const s = (id: string) => [commandById(id).title, commandById(id).shortcut]
  expect(s('format.strike')).toEqual(['Durchgestrichen', 'Ctrl+Shift+S'])
  expect(s('format.codeBlock')).toEqual(['Codeblock', 'Ctrl+Alt+C'])
  expect(s('nav.back')).toEqual(['Zurück', 'Alt+←']); expect(s('nav.forward')).toEqual(['Vorwärts', 'Alt+→'])
  expect(s('app.capture')).toEqual(['Schnell erfassen', 'Ctrl+Alt+N'])
})
it('availability without a tab: no editor or note commands', () => {
  const ids = COMMANDS.filter((c) => c.available(fakeCtx())).map((c) => c.id)
  expect(ids.some((i) => i.startsWith('format.') || i.startsWith('insert.'))).toBe(false)
  for (const i of ['note.rename', 'note.delete', 'note.reveal', 'note.dumpList', 'nav.closeTab', 'nav.back', 'nav.nextTab']) expect(ids).not.toContain(i)
  expect(ids).toContain('note.new'); expect(ids).toContain('app.autostart')
})
it('template tab: editor and close tab yes, note commands no', () => { /* tab set, activeNote null → format.bold, nav.closeTab in; note.rename out */ })
it('dump list hidden for a note at the vault root', () => {
  expect(commandById('note.dumpList').available(fakeCtx({ tab, activeNote: 'Root.md' }))).toBe(false)
  expect(commandById('note.dumpList').available(fakeCtx({ tab, activeNote: 'P/A.md' }))).toBe(true)
})
it('autostart: hidden when unsupported, title shows the state', () => {
  expect(commandById('app.autostart').available(fakeCtx({ autostart: null }))).toBe(false)
  expect(commandTitle(commandById('app.autostart'), fakeCtx({ autostart: true }))).toBe('Mit Windows starten: an')
  expect(commandTitle(commandById('app.autostart'), fakeCtx({ autostart: false }))).toBe('Mit Windows starten: aus')
})
it('run calls the app action', () => {
  const ctx = fakeCtx({ tab, activeNote: 'P/A.md' })
  commandById('note.dumpList').run(ctx); expect(ctx.app.createDumpList).toHaveBeenCalledWith('P')
  commandById('note.reveal').run(ctx); expect(ctx.app.reveal).toHaveBeenCalledWith('P/A.md')
  commandById('nav.prevTab').run(ctx); expect(ctx.app.cycleTab).toHaveBeenCalledWith(-1)
})
it('template step lists templates plus "Neue Vorlage …"', async () => {
  const ctx = fakeCtx(); const items = await commandById('note.fromTemplate').pick!(ctx)
  expect(items.map((i) => i.title)).toEqual(['Meeting', 'Projekt', 'Neue Vorlage …'])
  items[0].run(); expect(ctx.app.newNoteFromTemplate).toHaveBeenCalledWith('Meeting')
})
it('editor command on a destroyed editor does nothing', () => { /* tab.editor.isDestroyed true → run does not throw, chain not called */ })
it('tooltip', () => {
  expect(tooltip(commandById('format.bold'))).toBe('Fett (Ctrl+B)')
  expect(tooltip(commandById('insert.link'))).toBe('Link (Ctrl+K)')
  expect(tooltip(commandById('insert.hr'))).toBe('Trennlinie')
  expect(tooltip(commandById('insert.image'))).toBe('Bild (oder einfach Ctrl+V / hineinziehen)')
})
```

In `tests/ribbon.test.ts` add:

```ts
it('Tooltips kommen aus der Befehlsliste', () => {
  const titles = [...root.querySelectorAll<HTMLButtonElement>('button.rb')].map((b) => b.title)
  expect(titles).toEqual(['Zurück (Alt+←)', 'Vorwärts (Alt+→)', 'Fett (Ctrl+B)', 'Kursiv (Ctrl+I)', 'Durchgestrichen (Ctrl+Shift+S)',
    'Markieren (Ctrl+Shift+H)', 'Überschrift 1 (Ctrl+1)', 'Überschrift 2 (Ctrl+2)', 'Überschrift 3 (Ctrl+3)', 'Aufzählung (Ctrl+Shift+8)',
    'Nummerierte Liste (Ctrl+Shift+7)', 'Checkliste (Ctrl+Shift+9)', 'Code (Ctrl+E)', 'Codeblock (Ctrl+Alt+C)', 'Zitat (Ctrl+Shift+B)',
    'Link (Ctrl+K)', 'Bild (oder einfach Ctrl+V / hineinziehen)', 'Trennlinie'])
})
```

In `tests/editor-roundtrip.test.ts` add a `describe('Befehle über die Befehlsliste', …)` block (needs `(window as any).api = {}` before a dynamic import of `ribbon` and `commands`):

```ts
const md = 'Erster Absatz mit Wort drin\n\nZweiter Absatz'
for (const id of ['format.bold', 'format.italic', 'format.strike', 'format.highlight', 'format.code', 'format.h1', 'format.h2', 'format.h3',
  'format.bulletList', 'format.orderedList', 'format.taskList', 'format.quote', 'format.codeBlock', 'insert.hr']) {
  it(`${id} via the registry gives the toolbar's document`, () => {
    const a = mountEditor(md), b = mountEditor(md)
    for (const e of [a, b]) e.commands.setTextSelection({ from: 19, to: 23 })   // "Wort"
    commandById(id).run(ctxWithTab(a))                                          // fake tab { editor: a }
    const ribbon = new Ribbon(document.body.appendChild(document.createElement('div'))); ribbon.setEditor(b)
    ribbonButton(ribbon, id).click()                                            // button whose title === tooltip(commandById(id))
    expect(a.getMarkdown()).toBe(b.getMarkdown()); expect(a.getMarkdown()).not.toBe(md)
    expect(roundTrip(a.getMarkdown())).toBe(a.getMarkdown())
    a.destroy(); b.destroy()
  })
}
it('bold via the registry writes **Wort**', () => { /* same setup → getMarkdown() contains 'Erster Absatz mit **Wort** drin' */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/commands.test.ts tests/ribbon.test.ts tests/editor-roundtrip.test.ts`. Expected: FAIL (module `commands` not found; ribbon tooltip test fails on the image button).
- [ ] **Step 3: Implement `commands.ts`** per the table and rulings. Move `pickImage` from `ribbon.ts` here unchanged.
- [ ] **Step 4: Rewire `ribbon.ts`.** `Button` becomes `{ id: string; text?: string; active?: (e: Editor) => boolean }`; `GROUPS` keeps today's layout as ids (`format.bold`, `format.italic`, `format.strike`, `format.highlight` | `format.h1..h3` with `text: 'H1'..` | lists | `format.code`, `format.codeBlock` | `format.quote`, `insert.link`, `insert.image`, `insert.hr`). Icon and tooltip come from `commandById(id)`; the click calls `cmd.edit!(this.editor, { editLink: (e) => this.onLink(e) })`. The nav buttons take their titles from `tooltip(commandById('nav.back' | 'nav.forward'))`.
- [ ] **Step 5: Run** `npx vitest run` (all). Expected: PASS, including the existing ribbon and round-trip tests.
- [ ] **Step 6: Commit** `git add src/renderer/src/commands.ts src/renderer/src/ribbon.ts tests/commands.test.ts tests/ribbon.test.ts tests/editor-roundtrip.test.ts && git commit -m "feat: command registry; toolbar reads titles, shortcuts and chains from it"`

---

### Task 3: Recent commands in `UiState`

**Files:**
- Create: `src/renderer/src/recent-commands.ts`
- Modify: `src/shared/api.ts` (`UiState.recent`), `src/main/config.ts` (`DEFAULT_UI`, load hygiene), `src/main/index.ts` (`chooseVault` keeps `recent`)
- Test: `tests/recent-commands.test.ts`, `tests/config.test.ts`

**Interfaces:**
- Consumes: nothing (ids are plain strings).
- Produces:
  ```ts
  // api.ts
  interface UiState { /* existing */ recent?: string[] }   // command ids, most recent first
  // config.ts
  export const DEFAULT_UI: UiState   // adds recent: []
  // recent-commands.ts
  export const RECENT_MAX = 20
  export function sanitizeRecent(raw: unknown, known: ReadonlySet<string>): string[]  // strings only, known only, first occurrence wins, max 20
  export function pushRecent(recent: readonly string[], id: string): string[]          // id first, earlier copy removed, max 20
  ```

Ruling: unknown ids are dropped in the renderer (`sanitizeRecent` at start in `main.ts`, Task 5), because only the renderer knows the registry; `config.ts` only keeps string entries so a broken file cannot crash the load. Why: the spec says "dropped on load" but main has no command list.

Ruling: switching the vault keeps `recent` (`config.data.ui = { ...DEFAULT_UI, recent: config.data.ui.recent ?? [] }` in `chooseVault`). Why: commands are app-wide, not per vault; the reset exists for tabs and folders.

Ruling: a command counts as used when it runs; for the template step the parent id `note.fromTemplate` is recorded when a template (or "Neue Vorlage …") is picked, nothing on `Esc`.

- [ ] **Step 1: Write the failing tests.** `tests/recent-commands.test.ts`:

```ts
const known = new Set(['a', 'b', 'c'])
it('sanitizeRecent', () => {
  expect(sanitizeRecent(['b', 'x', 'a', 'b', 3, null, 'c'], known)).toEqual(['b', 'a', 'c'])
  expect(sanitizeRecent('a', known)).toEqual([]); expect(sanitizeRecent(undefined, known)).toEqual([])
  const many = Array.from({ length: 30 }, (_, i) => `id${i}`)
  expect(sanitizeRecent(many, new Set(many))).toEqual(many.slice(0, 20))
})
it('pushRecent', () => {
  expect(pushRecent(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
  expect(pushRecent([], 'a')).toEqual(['a'])
  const full = Array.from({ length: 20 }, (_, i) => `id${i}`)
  expect(pushRecent(full, 'new')).toEqual(['new', ...full.slice(0, 19)])
})
```

`tests/config.test.ts`:

```ts
it('ui.recent defaults to [] and keeps only strings', () => {
  expect(new ConfigStore(join(dir, 'new'), 'D:/v').data.ui.recent).toEqual([])
  writeConfig('a', { ui: { tabs: [], active: null, expanded: [], sidebarWidth: 260, recent: ['format.bold', 7, 'nav.open'] } })
  expect(new ConfigStore(join(dir, 'a'), 'D:/v').data.ui.recent).toEqual(['format.bold', 'nav.open'])
  writeConfig('b', { ui: { recent: 'kaputt' } })
  expect(new ConfigStore(join(dir, 'b'), 'D:/v').data.ui.recent).toEqual([])
})
```

- [ ] **Step 2: Run** `npx vitest run tests/recent-commands.test.ts tests/config.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `config.ts` the load becomes `ui: { ...DEFAULT_UI, ...(loaded.ui ?? {}), recent: strings(loaded.ui?.recent) }` with a small `strings(raw: unknown): string[]` helper (array of strings or `[]`). Change `chooseVault` in `src/main/index.ts` per the ruling.
- [ ] **Step 4: Run** the same command plus `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/recent-commands.ts src/shared/api.ts src/main/config.ts src/main/index.ts tests/recent-commands.test.ts tests/config.test.ts && git commit -m "feat: remember recently used commands in the UI state"`

---

### Task 4: Palette overlay (`src/renderer/src/palette.ts`)

**Files:**
- Create: `src/renderer/src/palette.ts`
- Modify: `src/renderer/src/styles.css` (functional row layout only; polish in Task 7)
- Test: `tests/palette.test.ts` (`// @vitest-environment happy-dom`)

**Interfaces:**
- Consumes: `matchCommands`, `RECENT_SHOWN` (Task 1); `Command`, `CommandContext`, `PickItem`, `commandTitle` (Task 2); `el`, `escapeHtml`, `toast` from `ui.ts`; `icon`.
- Produces:
  ```ts
  export interface PaletteOptions {
    commands: readonly Command[]
    ctx: CommandContext
    recent: readonly string[]
    onRun(id: string): void           // called once, right before a command runs
  }
  export function openPalette(opts: PaletteOptions): void   // no-op while any .overlay exists
  export function isPaletteOpen(): boolean
  export function closePalette(): void                     // restores focus, runs nothing
  ```

Markup (reuses the search box styles): `.overlay` > `.search-box.palette` > `.search-head` (`<span class="ico">` with `icon('chevronRight', 17)`, `input.search-input.palette-input`) + `.search-results.palette-results` with rows `.palette-row` (`.focus` on the focused one, `data-id`) holding `.palette-ico`, `.palette-title`, `.palette-group`, `.palette-keys` (one `<kbd>` per `+`-separated part of the shortcut). Empty: `.search-empty` with `Kein Befehl gefunden`.

Ruling: placeholder `Befehl suchen …`; in the template step `Vorlage wählen …`, the input is cleared, group and shortcut cells stay empty. If `templates()` rejects: `toast('Vorlagen konnten nicht geladen werden', 'error')` and the palette closes.

Ruling: at open the palette stores `prev = document.activeElement`. Closing without a run (`Esc`, `Ctrl+Shift+P`, backdrop mousedown) removes the overlay, then focuses `prev` again: when `prev` is inside `ctx.tab.editor.view.dom`, via `ctx.tab.editor.view.focus()` (no transaction, the stored selection is reused); otherwise `prev.focus()` if it is still connected. Running removes the overlay, does the same focus restore, then calls `onRun(id)` and `cmd.run(ctx)` (or the pick item's `run`). Why: ProseMirror keeps the selection in the state while the input has focus, so restoring is a DOM focus only and creates no step.

Ruling: one `keydown` listener on `document` in the capture phase (like `link-picker.ts`), removed on close. `Escape` closes; `ArrowDown` / `ArrowUp` wrap; `Enter` runs the focused row (nothing when there is none); `Tab` and `Shift+Tab` are prevented and do nothing; `Ctrl+Shift+P` closes. Any other key with `Ctrl`, `Alt` or `Meta` gets `stopPropagation()`, and `preventDefault()` unless it is a text-editing key (`Ctrl` + `a`, `c`, `v`, `x`, `z`, `y`, `Backspace`, `Delete`, `ArrowLeft`, `ArrowRight`, `Home`, `End`, with or without `Shift`). Why: app shortcuts are already blocked by `main.ts`'s `.overlay` check; this also blocks Chromium defaults and keeps editing in the input working.

Ruling: rows get `mousedown` `preventDefault` (input keeps focus), `click` runs that row. Hover only styles (`:hover`), it does not move `.focus`.

Ruling: open without the overlay fade, like the link picker (`.overlay:has(.palette) { animation: none; }`). Why: opened many times a day; also makes reduced motion moot for open and close.

- [ ] **Step 1: Write the failing tests** in `tests/palette.test.ts`. Setup: `(window as any).api = {}` then dynamic imports; `afterEach(() => { closePalette(); document.body.innerHTML = '' })`; a mounted editor from `mountEditor('Erster Absatz mit Wort drin')` placed in `document.body`, with a fake tab `{ path: 'P/A.md', editor }`; `ctx = fakeCtx({ tab, activeNote: 'P/A.md', tabCount: 1 })` as in Task 2; `open = (recent = []) => openPalette({ commands: COMMANDS, ctx, recent, onRun })`; `type(q)` sets the input value and dispatches `input`; `key(k, init)` dispatches a bubbling `keydown` on the input.

```ts
it('shows rows with title, group and shortcut keys', () => {
  open(); type('fett')
  const row = q('.palette-row.focus')
  expect(row.querySelector('.palette-title')!.textContent).toBe('Fett')
  expect(row.querySelector('.palette-group')!.textContent).toBe('Format')
  expect([...row.querySelectorAll('.palette-keys kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'B'])
})
it('empty result', () => { open(); type('qqqq'); expect(q('.search-empty').textContent).toBe('Kein Befehl gefunden') })
it('arrows wrap', () => {
  open(); type('neue')                               // Neue Notiz, Neue Notiz aus Vorlage …, Neuer Ordner, Neue Vorlage …
  key('ArrowUp'); expect(q('.palette-row.focus').dataset.id).toBe('app.newTemplate')
  key('ArrowDown'); expect(q('.palette-row.focus').dataset.id).toBe('note.new')
})
it('Enter closes first, then runs, and records the id', () => {
  const order: string[] = []
  onRun.mockImplementation(() => order.push(`onRun:${!!document.querySelector('.overlay')}`))
  ctx.app.saveAll = vi.fn(() => order.push(`run:${!!document.querySelector('.overlay')}`))
  open(); type('speichern'); key('Enter')
  expect(order).toEqual(['onRun:false', 'run:false']); expect(onRun).toHaveBeenCalledWith('note.saveAll')
})
it('Fett on a selection gives the Ctrl+B document', () => {
  editor.commands.setTextSelection({ from: 19, to: 23 })
  open(); type('fett'); key('Enter')
  expect(editor.getMarkdown()).toContain('Erster Absatz mit **Wort** drin')
  expect(undoDepth(editor.state)).toBe(1)              // exactly one step, like Ctrl+B
})
it('Esc leaves document, selection and undo history untouched', () => {
  editor.commands.setTextSelection({ from: 19, to: 23 })
  const doc = editor.state.doc, sel = editor.state.selection, depth = undoDepth(editor.state)
  const updates = vi.fn(); editor.on('update', updates)
  open(); type('fett'); key('Escape')
  expect(document.querySelector('.overlay')).toBeNull()
  expect(editor.state.doc).toBe(doc); expect(editor.state.selection.eq(sel)).toBe(true)
  expect(undoDepth(editor.state)).toBe(depth); expect(updates).not.toHaveBeenCalled(); expect(onRun).not.toHaveBeenCalled()
})
it('Esc returns focus to the title input', () => {
  const title = document.body.appendChild(document.createElement('input')); title.focus()
  open(); key('Escape'); expect(document.activeElement).toBe(title)
})
it('Ctrl+Shift+P closes; Tab does nothing', () => {
  open(); key('Tab'); expect(isPaletteOpen()).toBe(true)
  key('P', { ctrlKey: true, shiftKey: true }); expect(isPaletteOpen()).toBe(false)
})
it('swallows other app shortcuts, keeps text editing keys', () => {
  const outer = vi.fn(); document.addEventListener('keydown', outer)
  open()
  const n = new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true, cancelable: true }); q('.palette-input').dispatchEvent(n)
  expect(n.defaultPrevented).toBe(true); expect(outer).not.toHaveBeenCalled(); expect(isPaletteOpen()).toBe(true)
  const a = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }); q('.palette-input').dispatchEvent(a)
  expect(a.defaultPrevented).toBe(false)
  document.removeEventListener('keydown', outer)
})
it('does nothing while another overlay is open', () => {
  document.body.append(Object.assign(document.createElement('div'), { className: 'overlay' }))
  open(); expect(document.querySelector('.palette')).toBeNull()
})
it('click on a row runs it; backdrop mousedown closes', () => { /* click row note.new → ctx.app.newNote called; reopen, mousedown on .overlay → closed, nothing run */ })
it('recent commands come first on an empty query', () => {
  open(['format.italic', 'nav.open']); const ids = [...document.querySelectorAll<HTMLElement>('.palette-row')].map((r) => r.dataset.id)
  expect(ids.slice(0, 2)).toEqual(['format.italic', 'nav.open']); expect(ids.filter((i) => i === 'nav.open')).toHaveLength(1)
})
it('no tab hides editor commands', () => {
  ctx = fakeCtx(); open(); type('fett'); expect(document.querySelector('.palette-row')).toBeNull()
})
it('editor command on a closed tab is a no-op', () => {
  open(); type('fett'); editor.destroy(); expect(() => key('Enter')).not.toThrow(); expect(isPaletteOpen()).toBe(false)
})
it('Enter on no result keeps the palette open', () => {
  open(); type('qqqq'); key('Enter'); q('.search-empty').click()
  expect(isPaletteOpen()).toBe(true); expect(onRun).not.toHaveBeenCalled()
})
it('template step: lists templates, filters, Enter creates, records the parent id', async () => {
  open(); type('vorlage'); key('Enter')                // focused: note.fromTemplate (tier 1 tie with app.newTemplate, registry order)
  await vi.waitFor(() => expect(q<HTMLInputElement>('.palette-input').placeholder).toBe('Vorlage wählen …'))
  expect([...document.querySelectorAll('.palette-title')].map((t) => t.textContent)).toEqual(['Meeting', 'Projekt', 'Neue Vorlage …'])
  type('proj'); key('Enter')
  expect(ctx.app.newNoteFromTemplate).toHaveBeenCalledWith('Projekt'); expect(onRun).toHaveBeenCalledWith('note.fromTemplate')
})
it('template step: Esc closes without running', async () => { /* as above, Escape in step 2 → closed, onRun not called */ })
it('template load failure: toast and close', async () => { /* ctx.app.templates rejects → .toast.error text 'Vorlagen konnten nicht geladen werden', palette closed */ })
```

Test hygiene: happy-dom may lack `scrollIntoView`; call it as `scrollIntoView?.({ block: 'nearest' })` in `palette.ts`, as `link-picker.ts` does. The focus restore must skip a destroyed editor (`editor.isDestroyed`).

Also add one test with real `Tabs` (copy the `fakeApi` + `afterEach` teardown from `tests/tabs-flush.test.ts`): open a tab, `openPalette` with `ctx.tab` = that tab, type, `Escape`, wait 700 ms (`SAVE_DELAY` is 500): `expect(fakeApi.saveNote).not.toHaveBeenCalled()` and `expect(tab.dirty).toBe(false)`. Name: `open and Esc trigger no autosave`.

- [ ] **Step 2: Run** `npx vitest run tests/palette.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `palette.ts`** per the rulings. Rows are built from `opts.commands.filter((c) => c.available(ctx))` mapped to `{ id, title: commandTitle(c, ctx), keywords, cmd }` once at open (availability is a snapshot), then `matchCommands(rows, input.value, recent)` on every `input` event. Focus index resets to 0 on input. Add the functional CSS: `.palette-row` as a flex row (icon 16 px slot, title, muted group, keys pushed right with `margin-left: auto`), `.palette-row.focus, .palette-row:hover { background: var(--bg-hover) }`, `.palette-group { color: var(--text-faint) }`, and the no-animation rule.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/palette.ts src/renderer/src/styles.css tests/palette.test.ts && git commit -m "feat: command palette overlay"`

---

### Task 5: App wiring (`main.ts`, explorer wrappers, `openCapture` IPC)

**Files:**
- Modify: `src/renderer/src/main.ts`, `src/renderer/src/explorer.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/main/index.ts`
- Test: `tests/explorer-active.test.ts` (new, happy-dom, same fake pattern as `tests/explorer-dump.test.ts`)

**Interfaces:**
- Consumes: `openPalette`, `isPaletteOpen` (Task 4); `COMMANDS`, `CommandContext`, `AppActions` (Task 2); `sanitizeRecent`, `pushRecent` (Task 3).
- Produces:
  ```ts
  // explorer.ts (class Explorer)
  get activeNote(): TreeNode | null      // node of the active tab's path when it is a note in the tree, else null
  renameActiveNote(): Promise<void>      // renameNote(activeNote); no-op when null
  deleteActiveNote(): Promise<void>      // remove(activeNote) incl. the recycle-bin confirmation; no-op when null
  // api.ts (NotesApi)
  openCapture(): Promise<void>
  // preload: openCapture: invoke('openCapture'); main: h('openCapture', () => capture?.open())
  ```

Ruling: no folder rename command and no public `renameFolder` wrapper. Why: the spec's command list has none; builder ruling 6 lists it only as a fact.

Ruling: `Ctrl+Shift+P` while a context menu is open closes the menu (`closeMenu()`) and opens the palette. Why: a menu is not an overlay, and leaving it floating over the palette would be wrong.

Ruling: `main.ts` caches the autostart state (`let autostart: boolean | null`, loaded in `start()` with `api.getAutostart()`, updated by `toggleAutostart`), so the palette opens synchronously. The vault menu keeps reading `api.getAutostart()` and also updates the cache.

- [ ] **Step 1: Write the failing tests** in `tests/explorer-active.test.ts` (`setActive` calls `scrollIntoView`; stub `Element.prototype.scrollIntoView ??= () => {}` if happy-dom lacks it; fake api with `listTree`, `readNote`, `trash`, `setTitle`; tree with `P/A.md`; fake tabs `{ find: () => undefined, open: vi.fn(), runExclusive: (fn) => fn(), closeUnder: vi.fn(), relink: vi.fn() }`):

```ts
it('activeNote follows setActive and ignores templates', async () => {
  await explorer.refresh(); explorer.setActive('P/A.md'); expect(explorer.activeNote?.path).toBe('P/A.md')
  explorer.setActive('.templates/Meeting.md'); expect(explorer.activeNote).toBeNull()
  explorer.setActive(null); expect(explorer.activeNote).toBeNull()
})
it('deleteActiveNote asks first; cancel trashes nothing', async () => {
  await explorer.refresh(); explorer.setActive('P/A.md')
  const p = explorer.deleteActiveNote()
  expect(document.querySelector('.dialog h3')!.textContent).toBe('Notiz löschen?')
  document.querySelector<HTMLButtonElement>('.dialog .btn')!.click(); await p
  expect(fakeApi.trash).not.toHaveBeenCalled()
})
it('renameActiveNote prompts with the current title', async () => { /* readNote → title 'A'; prompt input value 'A'; cancel → setTitle not called */ })
it('wrappers do nothing without an active note', async () => { /* setActive(null); both resolve, no .dialog */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/explorer-active.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the explorer wrappers, `openCapture` in `api.ts`, the preload and `src/main/index.ts`** (next to `createDumpList`'s handler).
- [ ] **Step 4: Wire `main.ts`.**
  - Extract from today's code, unchanged in behaviour: `saveAll()` (the `Ctrl+S` branch: `flushAll` then toast `Alles gespeichert`), `chooseVault()` (the vault menu's "Anderen Notizordner wählen …" action), `toggleAutostart()` (the vault menu's autostart action incl. its toasts). The `Ctrl+S` branch and the vault menu call them.
  - `let recentCommands: string[] = []`; in `start()` after `loadState`: `recentCommands = sanitizeRecent(state.recent, new Set(COMMANDS.map((c) => c.id)))`. `saveState` payload adds `recent: recentCommands`.
  - `paletteContext(): CommandContext` builds the snapshot: `tab: tabs.active`, `activeNote: explorer.activeNote?.path ?? null`, `tabCount: tabs.tabs.length`, nav flags from `tabs.active?.history`, `autostart`, and `app` mapping to `explorer.newNote()`, `explorer.newFolder()`, `api.listTemplates()`, `explorer.newNote(explorer.targetFolder, t)`, `explorer.newTemplate()`, `explorer.renameActiveNote()`, `explorer.deleteActiveNote()`, `api.reveal(p)`, `explorer.createDumpList(f)`, `saveAll()`, `openSearch(explorer, tabs, mode)`, `tabs.back()` / `tabs.forward()` (with `closeMenu()` first, like `Alt+←`), `tabs.cycle(dir)`, `tabs.active && tabs.close(tabs.active)`, `api.openCapture()`, `chooseVault()`, `toggleAutostart()`, `editLink: (e) => tabs.active && void links.edit(e, tabs.active.path)`.
  - In the keydown handler, after the `.overlay` check and the `ctrl` check: `if (k === 'p' && e.shiftKey && !e.altKey) { closeMenu(); openPalette({ commands: COMMANDS, ctx: paletteContext(), recent: recentCommands, onRun: (id) => { recentCommands = pushRecent(recentCommands, id); saveState() } }) }`, marked handled. The existing `k === 'p' && !e.shiftKey` branch stays.
- [ ] **Step 5: Verify.** `npm test && npm run typecheck && npm run build`. Expected: PASS. Manual with `npm start`: `Ctrl+Shift+P` opens the palette with the editor focused and from the tree; `Ctrl+Shift+P` again closes it; "Schnell erfassen" opens the capture window and the main window stays; "Notiz löschen" shows the recycle-bin dialog; "Mit Windows starten" is absent in dev mode (`getAutostart()` is `null` there).
- [ ] **Step 6: Commit** `git add src/renderer/src/main.ts src/renderer/src/explorer.ts src/shared/api.ts src/preload/index.ts src/main/index.ts tests/explorer-active.test.ts && git commit -m "feat: open the command palette with Ctrl+Shift+P"`

---

### Task 6: E2E step (`scripts/e2e.mjs`)

**Files:**
- Modify: `scripts/e2e.mjs`

**Interfaces:**
- Consumes: `.palette`, `.palette-input`, `.palette-row`, `.palette-title` (Task 4); `ui.recent` in `config.json` (Task 3).
- Produces: e2e section "9b. Befehlspalette" and screenshot `8-palette.png`.

Ruling: the section goes after "9. Schnell erfassen" and before "8. Löschen", like 9 did. Why: it needs an open tab and must run before the final delete and focus checks.

- [ ] **Step 1: Add section "9b. Befehlspalette"** with these checks:
  1. `Control+Shift+P`, type `neue notiz`, `Enter` → a new note opens with the title focused; type `Palette`, `Enter`, type `Ein fettes Wort`, then `Shift+ArrowLeft` four times (selects `Wort`).
  2. `Control+Shift+P`, type `fett`; check the focused row's `.palette-title` is `Fett`; screenshot `8-palette.png`; `Enter`. `await waitForFile(() => findMd('Palette.md'), (t) => t.includes('**Wort**'))` → check it contains `Ein fettes **Wort**`; check `.overlay` count is 0.
  3. No change on `Esc`: record `readFileSync` text and `statSync(...).mtimeMs` of `Palette.md`; `Control+Shift+P`, type `kursiv`, `Escape`; `sleep(900)` (a negative check, like the footnote step 7g); check text and mtime unchanged and `document.activeElement.closest('.tiptap')` is not null.
  4. Recent: `Control+Shift+P` → the first `.palette-row` title is `Fett`; `Escape`. Poll `readConfig().ui.recent?.[0]` every 100 ms up to 5 s → `format.bold`.
  5. Toggle: `Control+Shift+P` twice → `.palette` count 0.
- [ ] **Step 2: Run** `npm run build && node scripts/e2e.mjs`. Expected: all checks `OK`, final line `ALLE TESTS OK`. Look at `out/e2e/8-palette.png`.
- [ ] **Step 3: Commit** `git add scripts/e2e.mjs && git commit -m "test: e2e for the command palette"`

---

### Task 7: UI design pass on the palette

**Files:**
- Modify: `src/renderer/src/styles.css` (palette rules only), `src/renderer/src/palette.ts` only for markup or copy the skills ask for

**Interfaces:**
- Consumes: the palette markup from Task 4.
- Produces: final palette styles; class names and test selectors unchanged.

- [ ] **Step 1: Run `impeccable`** on the palette (hierarchy of title / group / keys, row height and density next to `.search-hit`, empty state copy, focus visibility). It must look like the `Ctrl+P` box (anti-goal "second app inside the app").
- [ ] **Step 2: Run `emil-design-eng`** for interaction details: focus row vs hover, press state on click, scroll of the focused row into view (`scrollIntoView({ block: 'nearest' })`), no open animation (Task 4 ruling).
- [ ] **Step 3: Run `unslop-ui --surface`** on the palette. Keep German copy; no new decorative chrome.
- [ ] **Step 4: Check the constraints.** Colors only via `:root` tokens (grep the new rules for `#` and `rgb`); any transition sits behind `@media (prefers-reduced-motion: reduce) { … transition: none }`; `kbd` styling reuses the global `kbd` rule.
- [ ] **Step 5: Run** `npm test && npm run build && node scripts/e2e.mjs`. Expected: PASS; compare `out/e2e/8-palette.png` with the search screenshot `out/e2e/5-suche.png`.
- [ ] **Step 6: Commit** `git add src/renderer/src/styles.css src/renderer/src/palette.ts && git commit -m "style: command palette polish"`

---

### Task 8: Docs (`SPEC.md`, `README.md`, `docs/BACKLOG.md`) and quality gates

**Files:**
- Modify: `SPEC.md`, `README.md`, `docs/BACKLOG.md`

**Interfaces:**
- Consumes: final behaviour of Tasks 1 to 7.
- Produces: docs.

- [ ] **Step 1: `SPEC.md`.**
  - Replace the line `- Future: a command palette will use \`Ctrl+Shift+P\`` (section "Links") with nothing, and add a subsection `### Command palette` after `### Search`: `Ctrl+Shift+P` opens it from anywhere in the main window (not while another overlay is open), again closes it; keys (`↑`/`↓` wrap, `Enter`, `Esc`, click); matching (case- and accent-insensitive, every term, substring or word starts, English keywords); order (empty: 5 recent, then groups Notiz, Navigation, Format, Einfügen, App; query: the five tiers, then recent, then list order); rows (icon, title, group, shortcut); unavailable commands hidden; templates as a second step; recent ids in the UI state (max 20); the palette never changes a note by itself.
  - Fix the toolbar table: Text row `Ctrl+B/I/Shift+S/Shift+H`; Code row `Ctrl+E`, `Ctrl+Alt+C`; Insert row `Ctrl+Shift+B` (quote), `Ctrl+K` (link). Add one line under the table: toolbar tooltips and the palette read titles and shortcuts from `src/renderer/src/commands.ts`.
- [ ] **Step 2: `README.md`.** Shortcut table: add `| \`Ctrl+Shift+P\` | Command palette: search and run any action |` after `Ctrl+Shift+F`. Project layout: rows for `src/renderer/src/commands.ts` (command registry: titles, shortcuts, actions; toolbar tooltips read it), `src/renderer/src/command-match.ts` (palette matching, no DOM, fully tested), `src/renderer/src/palette.ts` (command palette, `Ctrl+Shift+P`). Change the `ribbon.ts` row to: Formatting toolbar: add the command in `commands.ts`, then its id in `GROUPS`.
- [ ] **Step 3: `docs/BACKLOG.md`.** Add to "Now": `| L3 | Command palette (\`Ctrl+Shift+P\`) | review | \`feature/command-palette\` | [spec](superpowers/specs/2026-11-28-command-palette-design.md) / [plan](superpowers/plans/2026-11-28-command-palette.md) |`. Remove the L3 row from "Later".
- [ ] **Step 4: Check the docs style.** No em dashes in the changed lines (`grep -nP "\x{2014}" SPEC.md README.md docs/BACKLOG.md` shows no new hits), sentence-case headings.
- [ ] **Step 5: Run all quality gates.** `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`. Expected: all pass, e2e prints `ALLE TESTS OK`.
- [ ] **Step 6: Commit** `git add SPEC.md README.md docs/BACKLOG.md && git commit -m "docs: command palette in SPEC, README and backlog"`

---

## Self-review

- **Spec coverage:** goal 1 (open, overlay guard, toggle) Tasks 4 and 5; goal 2 keys Task 4; goal 3 matching Task 1; goal 4 order and recent Tasks 1 and 3; goal 5 rows and empty text Task 4; goal 6 availability Task 2; goal 7 editor state and same chain Tasks 2 and 4; goal 8 command list Task 2 (36 rows); goal 9 one source of truth Task 2 (toolbar tooltips and chains); anti-goals Task 4 (`Esc leaves …`, `no autosave`) and Task 6 step 3; e2e Task 6; builder rulings 1 to 6 Tasks 2, 3, 4, 5; docs Task 8; design pass Task 7.
- **Types:** `CommandContext`, `AppActions`, `Command`, `PickItem` defined once in Task 2 and used unchanged in Tasks 4 and 5; `RECENT_SHOWN` lives in `command-match.ts` (Task 1), `RECENT_MAX` in `recent-commands.ts` (Task 3).
- **Review Focus:** each of the five lines has a named test in its owning task.
