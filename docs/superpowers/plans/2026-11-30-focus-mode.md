# Focus mode (L1) – implementation plan

Spec: `docs/superpowers/specs/2026-11-30-focus-mode-design.md` · Branch: `feature/focus-mode`

Each task follows TDD: write failing unit tests first, implement the minimal clean change, verify
`npx vitest run` and `npm run typecheck`, then have a fresh reviewer check the task diff.

## Task 1: Persist `focusMode` and `focusDim` in `UiState` and `ConfigStore`

**Files:**
- `src/shared/api.ts`
- `src/main/config.ts`
- `tests/config.test.ts`

**Tests first (`tests/config.test.ts`):**
- Default config has `ui.focusMode === false` and `ui.focusDim === true`.
- Malformed `focusMode` / `focusDim` values (strings, numbers, null) normalize to `false` / `true`.
- Valid `focusMode: true, focusDim: false` survives load.
- `uiForNewVault` preserves `focusMode` and `focusDim` (and defaults missing values to `false` / `true`).

**Implementation:**
- Add `focusMode?: boolean` and `focusDim?: boolean` to `UiState` in `src/shared/api.ts`.
- Add `focusMode: false, focusDim: true` to `DEFAULT_UI`, normalize in `ConfigStore` constructor,
  and preserve in `uiForNewVault`.

**Acceptance criteria:**
- `npx vitest run tests/config.test.ts` passes.
- `npm run typecheck` passes.

## Task 2: ProseMirror active-block decoration plugin (`focus-dim.ts`) and editor wiring

**Files:**
- `src/renderer/src/editor/focus-dim.ts` (new)
- `src/renderer/src/editor/extensions.ts`
- `src/renderer/src/editor/note-editor.ts`
- `src/renderer/src/tabs.ts`
- `tests/editor-focus-dim.test.ts` (new)

**Tests first (`tests/editor-focus-dim.test.ts`):**
- Disabled (`isFocusDim = () => false`): no `.focus-active` decorations anywhere.
- Paragraphs and headings: collapsed caret marks only the containing top-level block `.focus-active`;
  moving caret updates the decorated block immediately.
- Lists (`bulletList`, `orderedList`, `taskList`): top-level `ul`/`ol` has NO `.focus-active`,
  only the active direct `li` gets `.focus-active`; nested sub-list inside the active `li` stays
  inside that active `li`.
- Special blocks: code block, callout, blockquote, table (`.tableWrapper`), block formula
  (`NodeSelection` on `blockMath`), horizontal rule (`NodeSelection` on `hr`) mark ONLY that one
  block (no adjacent double-lighting).
- Multi-block selection and `Ctrl+A` (`AllSelection`): marks every spanned top-level non-list block
  and spanned direct list item; never marks untouched siblings.
- GapCursor / `$from.depth === 0` fallback (caret at pos `0`, `doc.content.size`, or between two
  atom nodes): highlights the adjacent block instead of leaving the whole doc dimmed.
- `refreshFocusDim(editor)` toggles decorations on and off when `isFocusDim` flips, without
  changing `editor.state.doc`, without triggering `onUpdate` / dirty state, without adding an undo
  step, and without calling `scrollIntoView`.
- Survives `EditorState.create` (tab reload / `loadInto`): fresh state initializes decorations
  according to current `isFocusDim()`.
- Round-trip safety: loading rich Markdown (headings, lists, tasks, callout, code, table, math),
  toggling dimming on/off and moving caret across blocks leaves `editor.getMarkdown()` byte-identical.

**Implementation:**
- Create `src/renderer/src/editor/focus-dim.ts` implementing `focusDecorations`, `focusDimExtension`,
  and `refreshFocusDim`.
- Wire `isFocusDim` through `ExtensionOptions` (`extensions.ts`), `NoteEditorHost` (`note-editor.ts`),
  and `Tabs` (`tabs.ts`, adding `isFocusDim` and `refreshFocusDim()`).

**Acceptance criteria:**
- `npx vitest run tests/editor-focus-dim.test.ts tests/editor-roundtrip.test.ts` passes.
- `npm run typecheck` passes.

## Task 3: Commands, icons, and ribbon focus button

**Files:**
- `src/renderer/src/icons.ts`
- `src/renderer/src/commands.ts`
- `src/renderer/src/ribbon.ts`
- `tests/commands.test.ts`
- `tests/palette.test.ts`
- `tests/ribbon.test.ts`

**Tests first:**
- `tests/commands.test.ts`: update `fakeCtx` and command count (`43`); test `app.focusMode`
  (always available, dynamic title `'Fokus-Modus'` / `'Fokus-Modus beenden'`, shortcut
  `'Ctrl+Shift+D'`, icon `'focus'`, calls `toggleFocusMode`) and `app.focusDim` (available only
  when `focusMode` is true, dynamic title `'Absatz-Fokus: an'` / `'Absatz-Fokus: aus'`, no
  shortcut, calls `toggleFocusDim`).
- `tests/palette.test.ts`: update `fakeCtx` to match new `CommandContext` / `AppActions`.
- `tests/ribbon.test.ts`: verify `.focus-toggle` exists after `.save-status`, has tooltip
  `'Fokus-Modus (Ctrl+Shift+D)'`, is not counted as `.rb`, prevents `mousedown` default, and calls
  `onFocusMode` even when no editor is set (`#ribbon.disabled`).

**Implementation:**
- Add `focus` (Lucide `maximize-2`) and `focusExit` (Lucide `minimize-2`) to `src/renderer/src/icons.ts`.
- Add `focusMode`, `focusDim` to `CommandContext`, `toggleFocusMode`, `toggleFocusDim` to
  `AppActions`, and `app.focusMode` / `app.focusDim` to `COMMANDS`.
- Add `onFocusMode` and `.focus-toggle` button to `Ribbon`.

**Acceptance criteria:**
- `npx vitest run tests/commands.test.ts tests/palette.test.ts tests/ribbon.test.ts` passes.
- `npm run typecheck` passes.

## Task 4: Main UI wiring, focus/popup hygiene, `sidebarWidth` safety, and CSS

**Files:**
- `src/renderer/index.html`
- `src/renderer/src/main.ts`
- `src/renderer/src/styles.css`
- `src/renderer/src/focus-controller.ts` (new, small testable controller for focus state, DOM
  classes, popup close, focus preservation, and `sidebarWidth` safety)
- `tests/focus-controller.test.ts` (new)

**Tests first (`tests/focus-controller.test.ts`):**
- `set(true, true)` adds `focus-mode` and `focus-dim` to `#app`, unhides `#focus-exit`, and calls
  `refreshFocusDim()`.
- `set(true, false)` keeps `focus-mode`, removes `focus-dim`.
- `set(false, true)` removes both `focus-mode` and `focus-dim`, hides `#focus-exit`.
- Toggling closes open menus and slash menu (`onClosePopups`).
- Focus preservation:
  - When focus is inside `.note-view.active` (e.g. `.note-title` or `.math-source` or `.tiptap`),
    toggling leaves `document.activeElement` untouched.
  - When focus is outside `.note-view.active` (e.g. `#tree` or `#focus-exit`), toggling moves
    focus synchronously to the active editor (`focusEditor()`).
- Does not dirty or save any note file.

**Implementation:**
- Add `<button id="focus-exit" class="focus-exit" hidden title="Fokus-Modus beenden (Ctrl+Shift+D)"></button>`
  inside `#main` in `src/renderer/index.html`.
- Implement `FocusController` in `src/renderer/src/focus-controller.ts` and wire in `main.ts`:
  - `Ctrl+Shift+D` (`!e.repeat` guard, `handled = true`),
  - `#focus-exit` (`mousedown` preventDefault + click -> `toggleFocusMode()`),
  - `ribbon.onFocusMode = toggleFocusMode`,
  - `tabs.isFocusDim = () => focus.dimming`,
  - `sidebarWidth` state kept in `main.ts`, updated during `#resizer` `mousemove`, applied before
    opening tabs in `start()`, preserved when `#sidebar` is hidden (`sidebar.offsetWidth || sidebarWidth`),
  - `flushState()` called in `chooseVault()` before `api.chooseVault()`,
  - `focusMode` and `focusDim` loaded and applied in `start()` BEFORE opening/activating tabs.
- Add CSS in `src/renderer/src/styles.css`:
  - `--focus-dim-opacity: 0.35;` in `:root`.
  - `#app.focus-mode` hides `#sidebar`, `#resizer`, `#tabbar`, `#ribbon`; sets `.empty-state { inset: 0; }`
    and `.note-page { padding-top: 56px; }`.
  - `#app.focus-dim` dims inactive top-level non-list blocks (`:not(ul):not(ol):not(.focus-active):not(.ProseMirror-gapcursor)`),
    inactive top-level `> :is(ul, ol) > li:not(.focus-active)`, `.note-title` (when not focused),
    and `.note-meta`; when `.note-view.active:has(.note-title:focus)`, dims `.note-meta`, all
    top-level non-list blocks, and all top-level `> :is(ul, ol) > li` uniformly (zero compounding).
  - `.focus-toggle` shares base button styling with `.rb` (without class `.rb`), `margin-left: 8px`.
  - `.focus-exit` compact ghost pill (`position: absolute; top: 12px; right: 20px; z-index: 20;
    background: var(--bg); opacity: 0.45`), `.focus-exit[hidden] { display: none; }`, hover and
    `:focus-visible` rise to `opacity: 1` with `--bg-hover` and `--border`.
  - Composite-only `opacity 160ms ease-out` transitions (combined with `background-color 120ms ease`
    on `.tiptap .math-block`), all disabled under `@media (prefers-reduced-motion: reduce)`.

**Acceptance criteria:**
- `npx vitest run tests/focus-controller.test.ts` passes.
- `npm run typecheck` and `npm run build` pass.

## Task 5: UI design pass (`impeccable`, `emil-design-eng`, `unslop-ui`)

- Review the focus mode CSS, button ergonomics, spacing on narrow windows (`720px`) and full
  windows (`1280px`), hover/press/focus-visible states, token usage, and reduced-motion rules.
- Verify real screenshots captured during e2e (both normal focus mode with dimmed paragraphs and
  title focus / list focus).

## Task 6: E2E coverage and documentation updates

**Files:**
- `scripts/e2e.mjs`
- `SPEC.md`
- `README.md`

**E2E steps (`scripts/e2e.mjs`):**
- Create a note with multiple paragraphs and a bullet list; capture its file content and `mtimeMs`.
- Toggle focus mode via `Ctrl+Shift+D`:
  - `#sidebar`, `#tabbar`, `#ribbon` are hidden; `#focus-exit` is visible; `#app` has `focus-mode`
    and `focus-dim`.
  - Move caret between paragraphs and list items: verify `.focus-active` moves cleanly and
    computed `opacity` of active vs inactive paragraph matches `1` vs `0.35`.
  - Capture screenshot `11-fokus.png`.
  - Verify note file and `mtimeMs` are untouched (negative check).
- Toggle `Absatz-Fokus` off via command palette (`Ctrl+Shift+P` -> `absatz`): verify `focus-dim`
  is removed and all paragraphs render at `opacity: 1` while `#sidebar` stays hidden.
- Restart persistence check or config check: verify `config.json` stores `ui.focusMode: true`,
  `ui.focusDim: false`, and preserves non-zero `ui.sidebarWidth` (> 0).
- Exit focus mode via `#focus-exit` click: verify chrome returns, `#focus-exit` hides, focus stays
  in editor, and toggle `Absatz-Fokus` back / clean up so subsequent e2e steps run in normal mode.

**Docs (`SPEC.md`, `README.md`):**
- Add "Focus mode" subsection in `SPEC.md`.
- Add `Ctrl+Shift+D` and `src/renderer/src/editor/focus-dim.ts` to `README.md`.

**Acceptance criteria:**
- Full quality gates green (`npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`).
- Fresh whole-branch diff review clean (one fix wave + scoped re-review if needed).
