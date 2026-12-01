# Backlinks ("Rückverweise") - implementation plan

Spec: `docs/superpowers/specs/2026-12-01-backlinks-design.md` · Branch: `feature/backlinks`

Each task follows TDD: write failing unit tests first, implement the minimal clean change, and
verify with Vitest and `npm run typecheck`.

## Task 1: Shared types and pure backlink extraction/building

**Files:**
- `src/shared/api.ts`
- `src/shared/backlinks.ts` (new)
- `tests/backlinks.test.ts` (new)

**Tests first (`tests/backlinks.test.ts`):**
- F1 link parity: relative links, `../`, `<...>`, vault-root `/...`, umlauts, `%20`, `#fragment`,
  case-insensitive Windows paths, unique-basename fallback, broken/ambiguous links ignored.
- Ignored contexts: frontmatter, fenced code blocks, indented code blocks, inline code spans,
  images `![alt](x.md)`, escaped `\[`.
- Nested brackets in link text and parentheses in URLs.
- Exclusions and deduplication: self-links excluded, hidden/template paths excluded as source and
  target, multiple links from one note deduplicated to 1 entry using the first link's snippet.
- Snippet cleaning: strips list/checkbox/quote/heading/emphasis/code/highlight markers; replaces
  inline links and images cleanly (reusing `findLinks` + image pass); collapses table pipes to
  ` · `; cleans `link.text` before bare-link-only equality check (`''`); handles multiline links;
  windows long lines (~45 chars before / ~95 chars after with `…` prefix).
- Deterministic German sort (`Intl.Collator('de', { numeric: true, sensitivity: 'base' })`) by
  `title`, then `path`.

**Implementation:**
- Add `Backlink` interface and `backlinks(path: string): Promise<Backlink[]>` to `NotesApi` in
  `src/shared/api.ts`.
- Create `src/shared/backlinks.ts` exporting `RawNoteLink`, `NoteLinkEntry`, `isMdLinkCandidate`,
  `extractRawLinks`, `extractBacklinkSnippet`, and `buildBacklinks`.

**Acceptance criteria:**
- `npx vitest run tests/backlinks.test.ts` passes.

## Task 2: Safe `Vault.readNoteRaw` and incremental `BacklinkIndex`

**Files:**
- `src/main/vault.ts`
- `src/main/backlink-index.ts` (new)
- `tests/backlink-index.test.ts` (new)
- `tests/vault.test.ts` (verify existing tests stay green)

**Tests first (`tests/backlink-index.test.ts`):**
- Lazy init: constructing `BacklinkIndex` does 0 reads; calling `update()` before first
  `forTarget()` is a no-op (does not scan or partially populate).
- Incremental updates: `saveNote`, `createNote`, `setTitle` (rewritten links + renamed target),
  `move` (note and folder), `renameFolder`, `trash`, external edits.
- Broken link resolves automatically once target note is created.
- `.templates/` and hidden paths excluded as both source and target.
- `Vault.readNoteRaw` leaves `known` untouched (`changedOutside` stays accurate) and rejects
  hidden dirs, non-`.md`, outside-vault paths, and symlinks (file and parent folder).
- Fast path: notes without `](` skip `parseNote`, and notes with only web links skip `parseNote`;
  title fallback uses filename without `.md` when frontmatter title is empty/missing.

**Implementation:**
- Add `readNoteRaw(rel: string): string | null` to `Vault` (`src/main/vault.ts`) with `lstatSync`
  symlink checks on every segment from `this.root` to `file` (never touching `this.known`).
- Create `src/main/backlink-index.ts` with `BacklinkSource` and two-layer lazy `BacklinkIndex`.

**Acceptance criteria:**
- `npx vitest run tests/backlink-index.test.ts tests/vault.test.ts` passes.

## Task 3: Main process wiring and preload API

**Files:**
- `src/main/index.ts`
- `src/preload/index.ts`

**Implementation:**
- Instantiate `backlinkIndex = new BacklinkIndex(vault)` inside `openVault()`.
- Update `backlinkIndex.update(paths)` inside `watchVault` (wrapped in its own `try/catch`, before
  sending `'tree-changed'`).
- Update `backlinkIndex.update([note.path])` in `quickNote()`.
- Update `backlinkIndex` synchronously in IPC handlers: `saveNote`, `saveNoteSync`, `setTitle`,
  `createNote`, `createDumpList`, `renameFolder`, `move`, and `async trash`.
- Register IPC handler `h('backlinks', (p: string) => backlinkIndex.forTarget(p))`.
- Expose `backlinks: invoke('backlinks') as NotesApi['backlinks']` in `src/preload/index.ts`.

**Acceptance criteria:**
- `npm run typecheck` passes for main and preload.

## Task 4: `BacklinksView` footer widget and `Tabs` integration

**Files:**
- `src/renderer/src/backlinks-view.ts` (new)
- `src/renderer/src/tabs.ts`
- `tests/backlinks-view.test.ts` (new)

**Tests first (`tests/backlinks-view.test.ts`, `happy-dom`):**
- Hidden when 0 backlinks; visible and collapsed by default when >= 1 backlinks.
- German singular/plural label (`Verlinkt von 1 Notiz` / `Verlinkt von 2 Notizen`) and
  `aria-expanded` toggles on click.
- Row rendering: title, muted folder path (hidden at vault root), optional snippet.
- Click handling: plain click -> `open(path, false)`, `Ctrl+Click` / `Cmd+Click` -> `open(path, true)`,
  middle click (`mousedown` `button === 1` calls `preventDefault()`, `auxclick` `button === 1` ->
  `open(path, true)`).
- Toggle `<button>` DOM node stays stable and `.bl-list` is not rebuilt when identical `Backlink[]`
  arrives (keyboard focus preserved).
- Expanded state preserved on same-note refresh, auto-collapsed at 0, reset on explicit `reset()`.
- Stale async response discarded via monotonic sequence counter.

**Implementation:**
- Create `src/renderer/src/backlinks-view.ts` (`BacklinksView`).
- In `src/renderer/src/tabs.ts`:
  - Add `backlinks: BacklinksView` to `Tab`, mounted inside `.note-page` directly after
    `.note-editor`.
  - Add `backlinksLoader: ((path: string) => Promise<Backlink[]>) | null = null` and
    `onSaved: () => void = () => {}` (fired in both `save()` and `saveInQueue()`).
  - Add `refreshBacklinks(tab)` and `refreshActiveBacklinks()`; call `tab.backlinks.reset()` in
    `loadInto()` and `setMissing(tab, true)`; refresh active tab on `activate`, `loadInto` (when
    active), and `setMissing(tab, false)` (when active).

**Acceptance criteria:**
- `npx vitest run tests/backlinks-view.test.ts tests/tabs-links.test.ts` passes.

## Task 5: Command palette `nav.backlinks`, Focus Mode guard, `main.ts`, and CSS

**Files:**
- `src/renderer/src/commands.ts`
- `src/renderer/src/palette.ts`
- `src/renderer/src/focus-controller.ts`
- `src/renderer/src/main.ts`
- `src/renderer/src/styles.css`
- `tests/commands.test.ts`
- `tests/palette.test.ts`
- `tests/focus-controller.test.ts`

**Tests first:**
- `tests/commands.test.ts`: add `backlinks` + `openBacklink` to `fakeCtx`, update `COMMANDS` length
  `46 -> 47`, test `nav.backlinks` availability (`hasNote`), `pickMeta`, `pick` item mapping
  (title, detail, keywords, `run(newTab)`), and verify no `'neue'`/`'vorlage'` collision.
- `tests/palette.test.ts`: add `backlinks` + `openBacklink` to `fakeCtx`, test `pickMeta`
  (`placeholder`, `empty` when 0 items vs `'Nichts gefunden'` when filtered to 0, `error` toast),
  `.palette-detail` rendering (while `.palette-group` stays `''`), and `Ctrl+Enter` / `Ctrl+Click`
  forwarding `newTab = true`.
- `tests/focus-controller.test.ts`: verify entering Focus Mode while focus is inside
  `.note-backlinks` calls `focusEditor()`.

**Implementation:**
- Extend `commands.ts` (`AppActions`, `PickItem`, `Command.pickMeta`, `nav.backlinks`) and
  `palette.ts` (`showPick`, `.palette-detail`, `Ctrl+Enter`/`Ctrl+Click`).
- Update `focus-controller.ts` `toggleMode()` to exclude `.note-backlinks`.
- Wire `tabs.backlinksLoader`, debounced refresh triggers (`onActiveChange`, `onSaved`,
  `onPathsChanged`, `explorer.onTreeLoaded`), and `paletteContext` (`backlinks`, `openBacklink`) in
  `src/renderer/src/main.ts`.
- Add `.note-backlinks` / `.bl-*`, `.palette-detail`, `#app.focus-mode .note-backlinks`, and
  `prefers-reduced-motion` styles using only existing `:root` tokens in `src/renderer/src/styles.css`.

**Acceptance criteria:**
- `npx vitest run tests/commands.test.ts tests/palette.test.ts tests/focus-controller.test.ts tests/theme.test.ts` passes.

## Task 6: E2E coverage, documentation, and final verification

**Files:**
- `scripts/e2e.mjs`
- `SPEC.md`
- `README.md`

**Implementation:**
- Add section `9g. Rückverweise` in `scripts/e2e.mjs` right after `9f. Dunkelmodus` and before
  delete (`8. Löschen mit Bestätigung`).
- Add `### Backlinks` under section 4 of `SPEC.md`, and update `README.md` (usage notes + project
  layout table) in plain English with zero em dashes.
- Run targeted Vitest suite, `npm run typecheck`, and `npm run build`.
