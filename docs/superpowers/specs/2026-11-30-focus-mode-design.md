# Focus mode – design

Status: approved 2026-11-30 (the user delegated all design decisions; every decision below is a
manager call; settled after builder check) · Branch: `feature/focus-mode` · Backlog: L1

## Intent

Writing with ADHD means every visible sidebar folder, open tab and formatting button competes for
attention with the sentence you are trying to finish. Focus mode clears the window down to the
writing column and softly dims everything outside the block you are currently working on, so one
paragraph owns the screen.

Entering and leaving focus mode must be effortless (one shortcut, one palette command, or one
click), never get in the way of normal navigation (`Ctrl+P`, `Ctrl+Shift+P`, `Ctrl+Tab`, `/`), and
never touch the note file.

## Goals

1. **Hide chrome (sidebar, tabs, toolbar).** When focus mode is active (`#app.focus-mode`), the
   sidebar (`#sidebar`), resizer (`#resizer`), tab bar (`#tabbar`), and formatting toolbar
   (`#ribbon`) are hidden. The centered writing column (`.note-page`, max-width `--page-width`)
   stays in place with slightly extra top breathing room (`padding-top: 56px`) so the top-right
   exit button clears the note title even on a narrow 720 px split-screen window.
   - Manager call: hide `#ribbon` together with `#sidebar` and `#tabbar`. Formatting remains
     reachable via Markdown shortcuts, `/` slash commands, `Ctrl+B/I/E/K/1/2/3`, and `Ctrl+Shift+P`.
   - Manager call: keep save errors visible via the existing error toast (`z-index: 300`); hide the
     routine `gespeichert` / `speichert …` indicator along with `#ribbon`.
   - If no note is open (`#empty` visible), focus mode still works cleanly: chrome hides,
     `#app.focus-mode .empty-state { inset: 0; }` centers the card, and `Ctrl+N` / `Ctrl+P` /
     `Ctrl+Shift+P` work as usual.
2. **Dim inactive blocks ("current paragraph focus").** While focus mode and paragraph dimming are
   both on (`#app.focus-dim`), every block outside the current selection is dimmed to
   `--focus-dim-opacity` (`0.35`).
   - Manager call on active-block granularity:
     - Top-level non-list blocks (`paragraph`, `heading`, `codeBlock`, `blockquote`, `callout`,
       `table` via `.tableWrapper`, `blockMath`, `rawBlock`, `footnoteGroup`, `horizontalRule`):
       the block containing the selection stays at full opacity (`class: 'focus-active'`); sibling
       top-level non-list blocks dim.
     - Top-level lists (`bulletList`, `orderedList`, `taskList`): top-level `ul` and `ol` stay
       permanently at `opacity: 1` (they have no background or border of their own), and only
       their direct child `li` items dim unless marked `.focus-active`. Keeping `ul`/`ol` always
       opaque avoids any flash when the caret leaves a list and prevents opacity compounding. A
       nested sub-list inside an active `li` stays bright with its parent item (one logical
       thought/task).
     - Multi-block selection (including `Ctrl+A`, `NodeSelection`, `CellSelection`): every
       top-level non-list block and every direct `li` in any top-level list whose range strictly
       overlaps `[from, to]` (`end > from && pos < to`) stays at full opacity.
     - Collapsed caret (`from === to`): the block (or top-level `li`) strictly enclosing the caret
       (`pos < from && from < end`) gets `.focus-active`. If `$from.depth === 0` (e.g. a gapcursor
       at doc start, doc end, or between two top-level atom nodes like `hr` / `blockMath`), the
       adjacent top-level block (`pos === from`, else `end === from`) is marked `.focus-active`
       so the whole document never dims at once. `.ProseMirror-gapcursor` itself is excluded from
       dimming in CSS.
     - Editing a formula (`.math-source` input/textarea): the ProseMirror `NodeSelection` remains
       on the formula node, so its block stays at full opacity while editing LaTeX.
     - Note title and metadata: never put `opacity` on `.tiptap` itself (that would compound
       `0.35 * 0.35 = 0.1225` on inactive blocks). Instead:
       - When `.note-title` does NOT have focus: `.note-title` and `.note-meta` dim to
         `--focus-dim-opacity`, and inactive top-level blocks / top-level `li` dim to
         `--focus-dim-opacity`.
       - When `.note-title` HAS focus (`.note-view.active:has(.note-title:focus)`): `.note-title`
         stays at `opacity: 1`, while `.note-meta`, every top-level non-list block in `.tiptap`,
         and every top-level `> li` in `.tiptap` dim uniformly to `--focus-dim-opacity`.
   - Manager call: dimming is strictly caret/focus-driven, never hover-driven on editor paragraphs
     (moving the mouse across the page must not flicker paragraphs).
3. **Shortcut and commands.**
   - Manager call for shortcut: **`Ctrl+Shift+D`** (free across Hushmark, TipTap, Electron, Windows,
     and German QWERTZ with no `AltGr` conflict; left-hand chord next to `Ctrl+Shift+F` and
     `Ctrl+Shift+S`). Works from anywhere in the main window while no `.overlay` is open. Ignores
     key repeat (`if (!e.repeat)`) while still preventing default so holding the key does not
     strobe focus mode.
   - Commands in `src/renderer/src/commands.ts` (group `App`):
     - `app.focusMode` (always available): dynamic title `'Fokus-Modus beenden'` when on,
       `'Fokus-Modus'` when off; shortcut `'Ctrl+Shift+D'`; icon `'focus'`; keywords `['focus',
       'fokus', 'zen', 'ruhe', 'ablenkungsfrei', 'distraction', 'schreiben']`.
     - `app.focusDim` (available while `ctx.focusMode` is true): dynamic title `'Absatz-Fokus: an'`
       / `'Absatz-Fokus: aus'`; no shortcut; keywords `['absatz', 'dim', 'dimmen', 'paragraph',
       'fokus', 'focus', 'hervorheben']`. Toggles paragraph dimming without leaving focus mode.
4. **Mouse entry and quiet exit.**
   - Entry: a quiet icon button `.focus-toggle` at the right end of `#ribbon` (after `.save-status`
     with `margin-left: 8px`). It shares base icon-button styling with `.rb` but does NOT carry
     class `.rb`, so `#ribbon.disabled .rb` leaves it clickable even when no note is open and
     existing `.rb` tests stay exact. Tooltip: `'Fokus-Modus (Ctrl+Shift+D)'` (composed statically,
     not via `tooltip()` which falls back to `cmd.id` for dynamic titles). Prevents `mousedown`
     default so clicking never steals focus unnecessarily before toggling.
   - Exit: while focus mode is active, a compact ghost pill `#focus-exit` sits at the top-right
     corner of `#main` (`position: absolute; top: 12px; right: 20px; z-index: 20`, clearing the
     10 px scrollbar). It renders the `focusExit` icon plus the short label `Fokus beenden` on a
     clean `--bg` surface (so scrolling text never bleeds through), with `opacity: 0.45` at rest
     and full opacity plus `--bg-hover` / `--border` on hover or `:focus-visible`. Explicitly
     declares `.focus-exit[hidden] { display: none; }`. Tooltip: `'Fokus-Modus beenden
     (Ctrl+Shift+D)'`. Prevents `mousedown` default.
5. **Focus and popup hygiene on toggle.**
   - Toggling focus mode calls `closeMenu()` and `slash.close()` so no context menu or fixed-pos
     slash menu is left stranded after the layout shifts.
   - Focus preservation: if `document.activeElement` is already inside `.note-view.active` (e.g.
     `.tiptap`, `.note-title`, or `.math-source`), toggling focus mode leaves focus untouched
     (never blurs `.note-title` into a rename, never closes `.math-source`). If focus was outside
     `.note-view.active` (e.g. `#tree`, `#sidebar`, `#ribbon`, or `#focus-exit` after keyboard
     activation) and `tabs.active` exists, move focus synchronously to `tabs.active.editor.view.focus()`.
6. **Persistence (`UiState`).**
   - Manager call: persist both booleans in `UiState` (`focusMode?: boolean`, default `false`;
     `focusDim?: boolean`, default `true`), so focus mode survives a restart and vault switch
     (`uiForNewVault` preserves both, like `recent` and `favorites`).
   - `ConfigStore` normalizes malformed values: `focusMode: loaded.ui?.focusMode === true`,
     `focusDim: loaded.ui?.focusDim !== false`.
   - Startup order: `start()` in `main.ts` reads `sidebarWidth`, `focusMode`, and `focusDim` from
     `state` and applies them to `#app` **before** opening or activating tabs, so startup
     `saveState()` never clobbers persisted values and restored tabs initialize with the right
     dimming state.
   - `sidebarWidth` preservation: keep `let sidebarWidth = 260` in `main.ts`, initialized from
     `state.sidebarWidth || 260`, updated inside the `#resizer` `mousemove` handler (not only
     `mouseup`), and saved via `sidebarWidth = sidebar.offsetWidth || sidebarWidth` so saving
     while `#sidebar` is hidden never writes `0`.
   - Flush pending UI state immediately (canceling `stateTimer`) in `chooseVault()` before calling
     `api.chooseVault()` so a toggle right before switching vaults is not lost in the 300 ms
     debounce.
7. **Motion and reduced motion.**
   - Dimming uses a composite-only `opacity` transition (`150ms cubic-bezier(0.23, 1, 0.32, 1)`) on
     direct `.tiptap` non-list children, direct `.tiptap > :is(ul, ol) > li` items, `.note-title`,
     and `.note-meta`.
   - Combine `.tiptap .math-block`'s existing `background-color 120ms ease` with `opacity 150ms
     cubic-bezier(0.23, 1, 0.32, 1)` so neither transition overrides the other.
   - Entering/leaving focus mode hides/shows chrome instantly (no sluggish width/height reflow).
   - Under `@media (prefers-reduced-motion: reduce)`, all focus-mode opacity, math-block, and
     exit-button transitions are disabled (`transition: none`).
8. **Round-trip guarantee and zero side effects.**
   - Dimming uses ProseMirror `Decoration.node` only. Toggling focus mode, toggling paragraph
     dimming, or moving the caret across blocks never modifies the ProseMirror document, never
     adds an undo step, never marks a tab dirty, and never writes to any `.md` file.
   - `refreshFocusDim(editor)` never calls `.scrollIntoView()`.

## Non-goals

- Typewriter scrolling (keeping the active line vertically centered on every keystroke).
- Sentence-level dimming (noisy with abbreviations like `z. B.` and formulas).
- OS fullscreen (`BrowserWindow.setFullScreen`). Split-screen on Windows stays untouched.
- Dimming when focus mode is off. Turning focus mode off always restores full-contrast text.

## Anti-goals

- **Never bind plain `Esc` to exit focus mode.** `Esc` already closes menus, overlays, the slash
  menu, and formula source editors.
- **Never animate sidebar/tabbar width or height.**
- **Never apply `opacity` to an ancestor whose descendant must stay opaque** (no opacity on
  `.tiptap`, `ul`, or `ol`).
- **Never overwrite `sidebarWidth` with `0` when saving `UiState` while `#sidebar` is hidden.**

## Approaches considered

1. **ProseMirror decoration plugin + CSS classes on `#app` (chosen).**
   A small ProseMirror plugin (`src/renderer/src/editor/focus-dim.ts`) computes `Decoration.node`
   `.focus-active` classes from `state.selection` only when dimming is enabled. CSS under
   `#app.focus-mode` hides chrome, and `#app.focus-dim` dims inactive top-level non-list blocks and
   inactive top-level list items.
   - Pros: exact ProseMirror node boundaries (paragraphs, headings, tables via `.tableWrapper`,
     callouts, math blocks, code blocks, lists, multi-block selections), zero DOM mutation of note
     content, zero impact on Markdown round-trip, easy to unit test in happy-dom.
2. **Pure CSS `:has()` / `Selection` DOM walk outside ProseMirror.**
   Rejected: mutating ProseMirror-owned DOM classes fights ProseMirror's reconciler, breaks when
   focus is in an overlay or `.math-source`, and handles lists poorly.
3. **Overlay / spotlight mask.**
   Rejected: breaks on scrolling, multi-block selections, tall blocks, and tables.

## Architecture and facts for the builder

- **New module `src/renderer/src/editor/focus-dim.ts`**:
  - Exports `focusDimExtension(isEnabled: () => boolean)`, `refreshFocusDim(editor: Editor)`, and
    `focusDecorations(doc: PMNode, selection: Selection): DecorationSet`.
  - Plugin state: `{ enabled: boolean; deco: DecorationSet }` with `key = new PluginKey('focusDim')`.
  - `init(_, state)`: reads `enabled = isEnabled()` and returns `{ enabled, deco: enabled ?
    focusDecorations(state.doc, state.selection) : DecorationSet.empty }` (survives
    `EditorState.create` in `tabs.ts:loadInto`).
  - `apply(tr, old, _oldState, newState)`: reads `enabled = isEnabled()`; if `!enabled`, returns
    `old.enabled ? { enabled: false, deco: DecorationSet.empty } : old`. If `enabled` became true,
    or `tr.getMeta(focusDimKey) === 'refresh'`, or `tr.selectionSet`, or `tr.docChanged`,
    recomputes `{ enabled: true, deco: focusDecorations(newState.doc, newState.selection) }`;
    otherwise returns `old`.
  - `focusDecorations(doc, selection)`:
    - If `doc.childCount === 0`, returns `DecorationSet.empty`.
    - Helper `intersects(pos, end)`:
      - Non-empty (`from < to`): `end > from && pos < to`.
      - Collapsed (`from === to`): `pos < from && from < end`.
    - Walk top-level children of `doc` via `doc.forEach((node, offset) => ...)`:
      - `pos = offset`, `end = offset + node.nodeSize`.
      - If `intersects(pos, end)`:
        - If `LIST_TYPES.has(node.type.name)` (`bulletList`, `orderedList`, `taskList`): walk
          direct children of `node` (`itemPos = pos + 1 + itemOffset`, `itemEnd = itemPos +
          item.nodeSize`) and add `Decoration.node(itemPos, itemEnd, { class: 'focus-active' })`
          for each item matching `intersects(itemPos, itemEnd)`. If no direct item matched (e.g.
          `NodeSelection` on the list itself), mark all direct items of that list active.
        - Else: add `Decoration.node(pos, end, { class: 'focus-active' })`.
    - Fallback when `from === to` and no decoration was added (e.g. `$from.depth === 0` gapcursor
      at start, end, or between two atom blocks): find the top-level child with `pos === from`,
      else `end === from`, and decorate it (or its first/last direct `li` if it is a list).
  - `refreshFocusDim(editor)`: if `!editor.isDestroyed`, dispatches
    `editor.state.tr.setMeta(focusDimKey, 'refresh').setMeta('addToHistory', false)` (no
    `scrollIntoView`, no doc change).
- **Wiring**:
  - `src/renderer/src/editor/extensions.ts`: add `isFocusDim?: () => boolean` to `ExtensionOptions`,
    register `focusDimExtension(opts.isFocusDim ?? (() => false))`.
  - `src/renderer/src/editor/note-editor.ts`: forward `isFocusDim?: () => boolean` in `NoteEditorHost`.
  - `src/renderer/src/tabs.ts`: add `isFocusDim: () => boolean = () => false` and
    `refreshFocusDim(): void` calling `refreshFocusDim(t.editor)` for every open tab.
- **Commands & tests**:
  - `src/renderer/src/commands.ts`: add `focusMode: boolean; focusDim: boolean` to `CommandContext`,
    `toggleFocusMode(): void; toggleFocusDim(): void` to `AppActions`, and `app.focusMode` /
    `app.focusDim` under group `'App'`.
  - Update `fakeCtx()` in both `tests/commands.test.ts` (update expected count `41` -> `43` and
    add tests for both commands) and `tests/palette.test.ts`.
- **Icons (`src/renderer/src/icons.ts`)**:
  - Add `focus` (Lucide `maximize-2`) and `focusExit` (Lucide `minimize-2`).
- **Ribbon (`src/renderer/src/ribbon.ts`)**:
  - Add `onFocusMode: () => void = () => {}` and a `.focus-toggle` button after `.save-status`.
  - Update `tests/ribbon.test.ts` with a test for `.focus-toggle`.
- **Main UI (`src/renderer/index.html`, `src/renderer/src/main.ts`, `src/renderer/src/styles.css`)**:
  - Add `#focus-exit` inside `#main` in `index.html`.
  - Wire `focusMode`, `focusDim`, `applyFocus()`, `toggleFocusMode()`, `toggleFocusDim()`,
    `Ctrl+Shift+D`, `#focus-exit`, `ribbon.onFocusMode`, `sidebarWidth` preservation, startup
    order, and `flushState()` before `chooseVault()` in `main.ts`.
- **Config (`src/shared/api.ts`, `src/main/config.ts`, `tests/config.test.ts`)**:
  - Add `focusMode?: boolean` and `focusDim?: boolean` to `UiState`, `DEFAULT_UI`, `ConfigStore`,
    and `uiForNewVault`.

## Docs to update

- `SPEC.md`: add "Focus mode" subsection under Interface, mention `Ctrl+Shift+D` and palette
  commands.
- `README.md`: add `Ctrl+Shift+D` to the shortcut table and `src/renderer/src/editor/focus-dim.ts`
  to the project layout table.
- `docs/BACKLOG.md` & `docs/MANAGER.md`: move L1 to Done in a follow-up `chore/backlog-l1-done` PR
  after merging `feature/focus-mode`.
