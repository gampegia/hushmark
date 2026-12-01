# Backlinks ("Rückverweise") - design

Status: approved 2026-12-01 (the user delegated all design decisions; every decision below is a
manager call; settled after builder check) · Branch: `feature/backlinks`

## Intent

Hushmark links notes using standard relative Markdown links (F1). Today links are one-way: when
reading a note, you cannot see which other notes link to it without running a full-text search.
Backlinks ("Rückverweise") surface incoming links calmly and accurately without touching any `.md`
note file, frontmatter, ProseMirror document state, or undo history.

Backlinks are derived purely from standard Markdown links in the vault using the existing
`findLinks` (`src/shared/link-rewrite.ts`) and `createNoteIndex` / `resolveLink`
(`src/shared/links.ts`), guaranteeing 100% parity with F1 link resolution.

## Goals and design decisions

### 1. Placement, default state, and focus mode

- **Manager call (placement):** Do not add a right sidebar (a third column hurts narrow and
  split-screen windows at `minWidth: 720`, adds toggle/resizer chrome, and puts navigation noise in
  peripheral vision while writing). Instead, mount a quiet collapsible footer `.note-backlinks`
  inside `.note-page` directly after `.note-editor`, strictly outside the ProseMirror DOM so it
  can never dirty a tab, create an undo step, or affect Markdown round-trip.
- **Manager call (zero clutter by default):**
  - Hide `.note-backlinks` completely when a note has 0 backlinks, on template tabs
    (`isTemplatePath`), and on missing tabs (`tab.missing`). Unlinked and new notes look identical
    to before.
  - Collapse by default on every note open or navigation: show a single muted toggle button with a
    chevron icon and count (`Verlinkt von 1 Notiz` / `Verlinkt von N Notizen`,
    `aria-expanded="false"`).
  - Give generous vertical separation (`margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--border)`),
    building on `.tiptap`'s `min-height: 300px`.
- **Manager call (toggle state lifecycle, Builder catch #4):**
  - Preserve expanded state across live refreshes of the same note (autosave, watcher, rename, or
    path reconciliation). Do not reset on `path` changes.
  - Call explicit `reset()` only when loading a new note (`loadInto`) or marking a tab missing
    (`setMissing(tab, true)`), and auto-collapse when the backlink count drops to `0`.
  - Do not persist expanded state in `UiState` so arriving at any note is always calm.
  - Keep the toggle `<button>` DOM node stable (mutate text, `aria-expanded`, and chevron in place)
    and skip rebuilding `.bl-list` when the incoming `Backlink[]` matches the last rendered list
    (`path`, `title`, `snippet`), so keyboard focus is never lost on redundant refreshes.
  - Use a monotonic request sequence counter per `BacklinksView` to discard stale async responses.
- **Manager call (Command Palette integration, Builder catch #5):**
  - Add command `nav.backlinks` (`Rückverweise …`, group `'Navigation'`, icon `'link'`, no global
    shortcut, `available: hasNote`, no `'neue'` or `'vorlage'` in title or keywords).
  - Reuse the palette's second-step picker (`showPick` in `src/renderer/src/palette.ts`), extended
    with optional `Command.pickMeta: { placeholder, empty, error }`, optional `PickItem.detail`,
    and `PickItem.run(newTab?: boolean): void`.
  - Show `pickMeta.empty` (`'Keine Rückverweise'`) when the source list has 0 items, and
    `'Nichts gefunden'` when a non-empty list filters to 0 items.
  - Render `PickItem.detail` in a dedicated `.palette-detail` span (not `.palette-group`, to keep
    ellipsis and existing palette tests intact).
  - Support `Ctrl+Enter` / `Cmd+Enter` and `Ctrl+Click` / `Cmd+Click` in pick mode so users can
    open a backlink in the same tab or a new tab from the palette.
  - Include folder path and snippet in backlink `PickItem.keywords`.
- **Manager call (Focus Mode interaction, Builder catch #6):**
  - CSS: `#app.focus-mode .note-backlinks { display: none; }` hides the footer cleanly in Focus
    Mode (even when paragraph dimming is turned off) and restores it with prior state on exit.
  - Builder catch in `src/renderer/src/focus-controller.ts`: `toggleMode()` currently treats any
    focus inside `.note-view.active` as "inside note" and skips `focusEditor()`. Exclude
    `.note-backlinks` (`!active.closest('.note-backlinks')`) so entering Focus Mode while focus is
    on a backlink button moves focus into the editor instead of falling back to `<body>`.

### 2. Data shape, snippet extraction, and click behavior

- **Manager call (shared type in `src/shared/api.ts`, mirroring `SearchHit`):**
  ```ts
  export interface Backlink {
    path: string    // vault-relative path of the linking note ("/" separator)
    title: string   // frontmatter title, fallback filename without .md
    snippet: string // optional 1-line plain-text context around the first link ('' if none)
  }
  ```
- **Manager call (deduplication, exclusion, and ordering):**
  - Exclude self-links (`targetKey === sourceKey`) and templates/hidden folders (`.templates`,
    `.notes`, `_assets`) as both sources and targets.
  - Deduplicate to 1 entry per linking note, keeping the first matching link's snippet.
  - Sort deterministically with `Intl.Collator('de', { numeric: true, sensitivity: 'base' })` by
    `title`, then `path`.
- **Manager call (snippet extraction in `src/shared/backlinks.ts`, Builder catch #3):**
  - Slice the single line containing the link from `lastIndexOf('\n', link.textStart - 1) + 1` to
    `indexOf('\n', link.hrefEnd)` (handling multiline links cleanly by collapsing `\r?\n` to spaces),
    so surrounding bullets or headings never bleed in.
  - Strip inline Markdown links on that line by reusing `findLinks(line)` (plus an image pass for
    `![alt](src)` -> `alt`) rather than a naive regex, preserving parentheses in URLs and nested
    brackets.
  - Strip leading list, checkbox, quote, and heading markers (`- `, `* `, `+ `, `1. `, `- [x] `,
    `> `, `### `), strip inline emphasis/code/highlight markers (`**`, `__`, `~~`, `==`, `` ` ``),
    collapse table pipes (`|`) to ` · `, and collapse whitespace.
  - Clean `link.text` with the same inline stripper before checking bare-link-only equality
    (e.g. `- [**Meeting Alpha**](Meeting%20Alpha.md)` -> `''`), so bare links do not repeat the
    target note's title as a redundant snippet.
  - For long lines, window ~45 chars before and ~95 chars after the link (prefixing `…` when
    trimmed on the left), paired with CSS `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`.
- **Manager call (row layout and click parity with `note-editor.ts`):**
  - Each row is a semantic `<button type="button" class="bl-row">` showing title + muted folder
    path on line 1 and optional muted 1-line snippet on line 2.
  - Plain click: open in same tab via `tabs.navigate(tab, b.path)` (pushes onto `tab.history` so
    `Alt+←` returns; switches to an existing tab if already open).
  - `Ctrl+Click` / `Cmd+Click`: open in new tab via `tabs.open(b.path)`.
  - Middle click: `mousedown` (`button === 1`) calls `preventDefault()` (blocks Windows autoscroll)
    and `auxclick` (`button === 1`) opens in new tab via `tabs.open(b.path)`.

### 3. Main-process IPC, incremental index, and freshness

- **Manager call (two-layer lazy incremental `BacklinkIndex` in `src/main/backlink-index.ts`,
  mirroring `DumpIndex`):**
  1. **Per-file parsed cache (`entries: Map<string, NoteLinkEntry>`):**
     - Lazy init on the first `forTarget()` call (0 ms startup cost).
     - Builder catch #2: `BacklinkIndex.update(paths)` must early-return when `!this.initialized`
       so saves and watcher events before the first `forTarget()` never trigger a startup scan or
       partially populate the cache.
     - Fast path: notes without `](` store `links: []` without running `findLinks` or `parseNote`
       (their paths remain in `entries` so `createNoteIndex` knows them for unique-basename
       resolution). Notes with `](` run `findLinks(text)` and apply a `.md` pre-filter mirroring
       `links.ts:42-58` (trim, unwrap `<...>`, reject web/other schemes, slice before `#`, test
       `/\.md$/i`). Skip `parseNote()` YAML parsing if there are 0 `.md` candidates. Title
       fallback: `getStr(doc, 'title').trim() || basename(rel, extname(rel))`.
  2. **Safe raw read (`Vault.readNoteRaw(rel)` in `src/main/vault.ts`, Builder catch #1):**
     - Reject hidden folders (`.templates`, `.notes`, `_assets`), non-`.md`, paths outside the
       vault, and symlinks on both the file itself (`lstatSync(file).isFile()`) and every parent
       directory segment inside the vault (matching `src/mcp/notes.ts:49`).
     - Never touch `this.known`, preserving external-change conflict detection.
  3. **Derived reverse map (`reverse: Map<string, Backlink[]> | null`):**
     - Lazily rebuilt in `forTarget()` only when invalidated (`reverse = null` on any `update`).
     - Builds `NoteIndex` from all cached entry paths and resolves every raw link with
       `resolveLink(raw.href, entry.path, noteIndex)`. Broken links automatically resolve once the
       target note is later created.
- **Manager call (freshness with zero watcher race conditions, Builder catch #2):**
  - `openVault()` creates a fresh `backlinkIndex = new BacklinkIndex(vault)`.
  - `watchVault` updates `backlinkIndex.update(paths)` inside its own `try/catch` before sending
    `'tree-changed'` (covering external edits, MCP writes, and Quick Capture).
  - `quickNote()` calls `backlinkIndex.update([note.path])`.
  - Synchronous `backlinkIndex.update(...)` immediately in IPC handlers after `saveNote`
    (`[req.path, r.path]`), `saveNoteSync`, `setTitle` (`[p, r.path, ...r.rewritten]`),
    `createNote` (`[r.path]`), `createDumpList` (`[r.path]`), `renameFolder`
    (`[p, r.path, ...r.rewritten]`), `move` (`[p, r.path, ...r.rewritten]`), and `async trash`
    (`await vault.trash(p); backlinkIndex.update([p])`).
  - Expose `backlinks(path: string): Promise<Backlink[]>` via IPC (`src/main/index.ts`) and preload
    (`src/preload/index.ts`).
  - Renderer freshness (`src/renderer/src/tabs.ts`, `src/renderer/src/main.ts`, Builder catch #4):
    - Inject `tabs.backlinksLoader` (defaulting to `null` so existing `tabs-*.test.ts` mocks stay
      unchanged) and fire `tabs.onSaved` in both `save()` and `saveInQueue()`.
    - Refresh active tab backlinks immediately on open/activate/navigate (`loadInto` calls
      `reset()`), cancel any pending debounced refresh on `onActiveChange`, and schedule a
      debounced (~120 ms) refresh on `tabs.onSaved`, `tabs.onPathsChanged`, and
      `explorer.onTreeLoaded`.
    - In `setMissing(tab, true)`, call `tab.backlinks.reset()` to hide immediately; on
      `setMissing(tab, false)`, refresh if `tab === this.active`.

### 4. Visual design and dark-mode contrast

- **Manager call (Builder catch #6):**
  - Use only existing `:root` CSS tokens in `src/renderer/src/styles.css` (zero hardcoded colors,
    enforced by `tests/theme.test.ts`).
  - Explicit `[hidden]` guards: `.note-backlinks[hidden], .bl-list[hidden] { display: none; }`.
  - Maintain WCAG 2.1 AA contrast in both light and dark modes: keep interactive hover/focus hints
    and snippets on `--text-muted` (never `--text-faint` on `--bg-hover` or `--bg-active`).
  - Add `@media (prefers-reduced-motion: reduce)` guards for any chevron/row transitions.

## Non-goals

- Unlinked mentions (plain-text search for the note title).
- Graph view or right-hand inspector pane.
- Storing backlinks in frontmatter or on disk.
- Showing backlinks on template tabs or inside Focus Mode.

## Verification

- Unit tests: `tests/backlinks.test.ts`, `tests/backlink-index.test.ts`,
  `tests/backlinks-view.test.ts`, plus updates to `tests/commands.test.ts`, `tests/palette.test.ts`,
  and `tests/focus-controller.test.ts` (and `tests/theme.test.ts` continues passing).
- E2E section `9g. Rückverweise` in `scripts/e2e.mjs` covering footer collapse/expand, snippet,
  negative round-trip check (`mtimeMs` + content unchanged), Focus Mode hide + palette jump,
  same-tab click + `Alt+←` + `Ctrl+Click` new tab, live removal hiding the footer, and screenshot
  `out/e2e/13-backlinks.png`.
