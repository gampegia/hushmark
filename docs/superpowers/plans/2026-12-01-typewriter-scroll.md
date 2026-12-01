# Focus mode typewriter scrolling: implementation plan

Spec: `docs/superpowers/specs/2026-12-01-typewriter-scroll-design.md` · Branch: `feature/typewriter-scroll`

Follow TDD for each task: write failing unit tests first, implement the minimal change, and verify with `npx vitest run` and `npm run typecheck`.

## Task 1: Persist `focusTypewriter` in `UiState` and `ConfigStore`

**Files:**
- `src/shared/api.ts`
- `src/main/config.ts`
- `tests/config.test.ts`

**Tests first (`tests/config.test.ts`):**
- Default config has `ui.focusTypewriter === false`.
- Valid `focusTypewriter: true` survives load; malformed values (`'yes'`, `1`, `null`) normalize to `false`.
- `uiForNewVault` preserves `focusTypewriter: true` and defaults missing/malformed values to `false`.

**Implementation:**
- Add `focusTypewriter?: boolean` to `UiState` in `src/shared/api.ts`.
- Add `focusTypewriter: false` to `DEFAULT_UI`, normalize `focusTypewriter: loaded.ui?.focusTypewriter === true` in `ConfigStore`, and preserve in `uiForNewVault`.

## Task 2: Pure centering helper and ProseMirror typewriter plugin

**Files:**
- `src/renderer/src/editor/typewriter-scroll.ts` (new)
- `src/renderer/src/editor/extensions.ts`
- `src/renderer/src/editor/note-editor.ts`
- `src/renderer/src/tabs.ts`
- `tests/editor-typewriter-scroll.test.ts` (new)

**Tests first (`tests/editor-typewriter-scroll.test.ts`):**
- `computeTypewriterScrollTop`:
  - Centers caret below middle by increasing `scrollTop`.
  - Centers caret above middle by decreasing `scrollTop`.
  - Clamps to `0` near top and to `scrollHeight - clientHeight` near bottom.
  - Returns `null` when already centered within `0.5 px`, when `scrollHeight <= clientHeight`, or when `clientHeight <= 0`.
- `typewriterScrollExtension`:
  - Centers on typing and keyboard navigation when enabled.
  - Does nothing when disabled (outside Focus mode or `focusTypewriter` off).
  - Does nothing on mouse click (`mousedown` / `pointerdown` or `tr.getMeta('pointer')`), then resumes on subsequent `keydown`.
  - Skips transactions with `addToHistory: false`, `preventUpdate: true`, `uiEvent: 'drop'`, and `EditorState.create` resets.
  - Does nothing while a `.math-source` input is focused.
  - Round-trip safe: never alters Markdown or undo history.

**Implementation:**
- Create `src/renderer/src/editor/typewriter-scroll.ts`.
- Wire `isFocusTypewriter` through `extensions.ts`, `note-editor.ts`, and `tabs.ts`.

## Task 3: `FocusController`, command registry, `main.ts` wiring, and CSS

**Files:**
- `src/renderer/src/focus-controller.ts`
- `src/renderer/src/commands.ts`
- `src/renderer/src/main.ts`
- `src/renderer/src/styles.css`
- `tests/focus-controller.test.ts`
- `tests/commands.test.ts`
- `tests/palette.test.ts`

**Tests first:**
- `tests/focus-controller.test.ts`: test `typewriter` default (`false`), `typewriterActive`, `load(mode, dim, typewriter)`, `toggleTypewriter()`, and `#app.focus-typewriter` class only present when both `mode` and `typewriter` are true.
- `tests/commands.test.ts`: update `fakeCtx` and `COMMANDS` count (`50`); test `app.focusTypewriter` availability (only in Focus mode), titles (`'Schreibmaschinen-Modus: an'` / `'Schreibmaschinen-Modus: aus'`), group `'App'`, keyword matching (`typewriter`, `schreibmaschine`), and `toggleFocusTypewriter` call.
- `tests/palette.test.ts`: update `fakeCtx` for `focusTypewriter` and `toggleFocusTypewriter`.

**Implementation:**
- Update `FocusController`, `commands.ts`, `main.ts`, and `styles.css` (`#app.focus-mode.focus-typewriter .note-page { padding-bottom: 50vh; }`).

## Task 4: E2E coverage and docs

**Files:**
- `scripts/e2e.mjs`
- `SPEC.md`
- `README.md`

**E2E step (`9i. Focus mode typewriter scrolling` in `scripts/e2e.mjs`):**
- Create a 60-line note and wait for initial save.
- Enable Focus mode (`Ctrl+Shift+D`) and enable `Schreibmaschinen-Modus` via command palette.
- Verify `#app.focus-mode.focus-typewriter` and bottom padding.
- Navigate / type near the end and middle, assert the caret vertical midpoint is close to `.note-view` vertical center (`clientHeight / 2`).
- Click a paragraph with the mouse and verify `.note-view.scrollTop` does not jump-scroll.
- Verify `.md` file content and `mtimeMs` stay untouched after keyboard navigation with typewriter scrolling on (negative check).
- Turn off typewriter scrolling and exit Focus mode cleanly so subsequent E2E steps run in normal mode.
- Assert `focusTaken === 0`.

**Docs:**
- Update Focus mode section in `SPEC.md`.
- Update Focus mode note and project layout table in `README.md`.

## Quality gates

Run all gates cleanly on Windows PowerShell:
- `npm run typecheck`
- `npm run build`
- `npx vitest run --exclude tests/mcp-notes-write.test.ts`
- `npx vitest run tests/mcp-notes-write.test.ts`
- `node scripts/e2e.mjs` (solo)
