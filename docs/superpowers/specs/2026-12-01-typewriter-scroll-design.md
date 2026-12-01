# Focus mode typewriter scrolling: design

Status: approved 2026-12-01 (manager calls below) · Branch: `feature/typewriter-scroll` · Backlog: Focus mode typewriter scrolling

## Intent

In long notes, typing at the bottom edge of the window forces the eyes to stay pinned to the bottom bezel. Optional typewriter scrolling inside Focus mode keeps the active typing line vertically centered in `.note-view`, so the eye stays at a comfortable reading height while writing or navigating with the keyboard.

Typewriter scrolling is opt-in (off by default), only active while Focus mode is on, never jumps when clicking with the mouse, and never modifies note files or undo history.

## Goals

1. **Persistence (`UiState`).**
   - Manager call: add `UiState.focusTypewriter?: boolean` (default `false`), persisted across restarts and vault switches in `ConfigStore` and `uiForNewVault`, matching `focusDim`.
   - `ConfigStore` normalizes malformed values with `loaded.ui?.focusTypewriter === true`.
   - `start()` in `src/renderer/src/main.ts` loads `focusTypewriter` into `FocusController` alongside `focusMode` and `focusDim` before opening or activating tabs.
2. **Command palette toggle (`app.focusTypewriter`).**
   - Manager call: add command `app.focusTypewriter` in `src/renderer/src/commands.ts` under group `'App'`, right after `app.focusDim`.
   - Dynamic title matches `app.focusDim` phrasing: `'Schreibmaschinen-Modus: an'` when enabled, `'Schreibmaschinen-Modus: aus'` when disabled.
   - `available: (ctx) => ctx.focusMode` (hidden outside Focus mode). No keyboard shortcut.
   - Keywords: `['typewriter', 'schreibmaschine', 'zentrieren', 'center', 'scroll', 'scrollen', 'fokus', 'focus']`.
   - Calls `ctx.app.toggleFocusTypewriter()`.
3. **Vertical centering on typing and keyboard navigation only.**
   - Manager call: vertically center the caret line in `.note-view` ONLY after typing or keyboard navigation, NEVER on mouse clicks.
   - Track pointer interaction via ProseMirror `handleDOMEvents` (`mousedown` and `pointerdown` suppress centering; `keydown`, `beforeinput`, `compositionstart`, `paste`, and `cut` clear suppression) and also check `tr.getMeta('pointer')` and `tr.getMeta('uiEvent') === 'drop'`.
   - Manager call: use instant scroll (`container.scrollTop = next`, no smooth animation) so fast typing never lags and `prefers-reduced-motion: reduce` is respected automatically.
   - Measure the caret via `view.coordsAtPos(view.state.selection.head)` and compute the clamped target `scrollTop` with a pure helper (`computeTypewriterScrollTop`).
   - Ignore sub-pixel deltas (`< 0.5 px`) and non-scrollable or hidden views (`clientHeight <= 0 || scrollHeight <= clientHeight`).
4. **Skip conditions.**
   - Manager call: skip transactions with `tr.getMeta('addToHistory') === false` (such as `replaceContent`, `insertEntry`, `refreshFocusDim`, `refreshLinkStyles`) and programmatic content replacements (`tr.getMeta('preventUpdate')` and `EditorState.create` tab-open/navigation resets).
   - Manager call: while a `.math-source` input or textarea is focused, do nothing.
   - Skip transactions that neither change the document nor change the selection (`!tr.docChanged && !tr.selectionSet`).
   - Skip whenever Focus mode is off or `focusTypewriter` is false.
5. **Bottom overscroll padding.**
   - Manager call: add `#app.focus-mode.focus-typewriter .note-page { padding-bottom: 50vh; }` in `src/renderer/src/styles.css` so the last lines of a note can scroll up to the vertical middle of `.note-view`.
   - `FocusController` toggles `.focus-typewriter` on `#app` only when `this.mode && this.typewriter` is true, guaranteeing zero effect outside Focus mode.
   - Manager call: zero hardcoded colors outside `:root` and `:root[data-theme='dark']` (`tests/theme.test.ts` stays green).
6. **Zero round-trip and history impact.**
   - Manager call: typewriter scrolling is strictly view-only. It never mutates the ProseMirror document, frontmatter, undo history, or `.md` files on disk.

## Non-goals

- Typewriter scrolling outside Focus mode.
- Smooth or animated scroll interpolation.
- Centering on mouse click, drag selection, or wheel scrolling.
- Dedicated toolbar button or global keyboard shortcut.

## Architecture

- **Pure helper and ProseMirror plugin (`src/renderer/src/editor/typewriter-scroll.ts`)**:
  - `CenterScrollInput` and `computeTypewriterScrollTop(input)`: pure function returning the next clamped `scrollTop` or `null` when no scroll is needed.
  - `typewriterScrollKey = new PluginKey<TypewriterState>('typewriterScroll')`.
  - `typewriterScrollExtension(isEnabled: () => boolean)`:
    - Plugin state `{ seq: number }`, initialized to `{ seq: 0 }` (so `EditorState.create` in `tabs.ts:loadInto` resets `seq` to `0` and never triggers a scroll).
    - `apply(tr, old)`: returns `old` if `!isEnabled()`, `(!tr.docChanged && !tr.selectionSet)`, `tr.getMeta('addToHistory') === false`, `tr.getMeta('preventUpdate')`, `tr.getMeta('pointer')`, `tr.getMeta('uiEvent') === 'drop'`, pointer suppression is active, or `.math-source` is focused. Otherwise returns `{ seq: old.seq + 1 }`.
    - `props.handleDOMEvents`: `mousedown` / `pointerdown` set `pointerSuppressed = true`; `keydown` / `beforeinput` / `compositionstart` / `paste` / `cut` set `pointerSuppressed = false`.
    - `view()`: in `update(view, prevState)`, when `cur.seq > 0 && cur.seq !== prev.seq` and `isEnabled()` and not `.math-source` focused, locates `.note-view`, reads `coordsAtPos(view.state.selection.head)` inside `try/catch`, computes `next = computeTypewriterScrollTop(...)`, and assigns `container.scrollTop = next`.
- **Editor and tab wiring**:
  - `src/renderer/src/editor/extensions.ts`: add `isFocusTypewriter?: () => boolean` to `ExtensionOptions`, register `typewriterScrollExtension(opts.isFocusTypewriter ?? (() => false))`.
  - `src/renderer/src/editor/note-editor.ts`: forward `isFocusTypewriter?: () => boolean` in `NoteEditorHost`.
  - `src/renderer/src/tabs.ts`: add `isFocusTypewriter: () => boolean = () => false` and forward to `createNoteEditor`.
- **Controller and main wiring**:
  - `src/renderer/src/focus-controller.ts`: add `typewriter = false`, `get typewriterActive(): boolean`, `load(mode, dim, typewriter = false)`, `toggleTypewriter()`, and `this.app.classList.toggle('focus-typewriter', this.typewriterActive)` in `apply()`.
  - `src/renderer/src/main.ts`: wire `tabs.isFocusTypewriter = () => focus.typewriterActive`, persist `focusTypewriter: focus.typewriter` in `buildState()`, load it in `start()`, and expose `focusTypewriter` + `toggleFocusTypewriter` in `paletteContext()`.
- **Config and commands**:
  - `src/shared/api.ts`: add `focusTypewriter?: boolean` to `UiState`.
  - `src/main/config.ts`: default `focusTypewriter: false` in `DEFAULT_UI`, normalize in `ConfigStore`, preserve in `uiForNewVault`.
  - `src/renderer/src/commands.ts`: add `focusTypewriter` to `CommandContext`, `toggleFocusTypewriter` to `AppActions`, and `app.focusTypewriter` to `COMMANDS`.

## Docs to update

- `SPEC.md`: document typewriter scrolling in the Focus mode section.
- `README.md`: mention typewriter scrolling in Focus mode usage and list `src/renderer/src/editor/typewriter-scroll.ts` in the project layout table.
