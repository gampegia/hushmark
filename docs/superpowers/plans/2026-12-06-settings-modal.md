# Settings button and modal implementation plan

Spec: `docs/superpowers/specs/2026-12-06-settings-modal-design.md`
Branch: `feature/settings-modal`

## Steps

1. **Backend settings IPC and config persistence (`src/shared/api.ts`, `src/preload/index.ts`, `src/main/config.ts`, `src/main/index.ts`)**
   - Add `AppSettings` interface and `getSettings` / `setDictationConfig` methods to `NotesApi` and `src/preload/index.ts`.
   - Add `ConfigStore.setDictation(raw)` in `src/main/config.ts` with `argsTemplate` preservation and cleanup when empty.
   - Register `getSettings` and `setDictationConfig` IPC handlers in `src/main/index.ts`.
   - Add unit tests for `ConfigStore.setDictation` in `tests/config.test.ts`.

2. **Icons, commands, sidebar button, and keyboard shortcut (`src/renderer/index.html`, `src/renderer/src/icons.ts`, `src/renderer/src/commands.ts`, `src/renderer/src/main.ts`)**
   - Add Lucide icons (`settings`, `keyboard`, `mic`, `plug`) in `src/renderer/src/icons.ts`.
   - Add `openSettings` to `AppActions` and `app.settings` (`'Einstellungen …'`, group `'App'`, shortcut `'Ctrl+,'`) to `COMMANDS` in `src/renderer/src/commands.ts`.
   - Add `#settings-btn` inside `.sidebar-foot` in `src/renderer/index.html` and wire click + `Ctrl+,` shortcut + Settings modal callbacks in `src/renderer/src/main.ts`.
   - Update `tests/commands.test.ts` and `tests/palette.test.ts` for `app.settings` and `openSettings`.

3. **Settings modal UI and token-only styles (`src/renderer/src/settings-modal.ts`, `src/renderer/src/styles.css`)**
   - Implement `buildShortcutEntries`, `filterShortcuts`, and `openSettingsModal` in `src/renderer/src/settings-modal.ts` with 4 accessible tabs (`Allgemein`, `Tastenkürzel`, `Diktat & KI`, `Integrationen`), `Tab`/`Shift+Tab` focus trap, arrow-key tab navigation, `Esc` close, and focus restoration.
   - Style `.sidebar-foot` layout, `#settings-btn`, and `.settings-modal` in `src/renderer/src/styles.css` using `:root` / `:root[data-theme='dark']` tokens only (zero hardcoded colors).
   - Add `tests/settings-modal.test.ts` covering tabs, shortcut building and filtering, callbacks, focus trap, and `Esc` close.

4. **E2E step, documentation, and verification (`scripts/e2e.mjs`, `SPEC.md`, `README.md`)**
   - Add an E2E step in `scripts/e2e.mjs` testing `#settings-btn`, `Tastenkürzel` tab, shortcut filter, and `Esc` close without dirtying the active note (without running `node scripts/e2e.mjs`).
   - Update `SPEC.md` and `README.md` with `Ctrl+,` and Settings modal documentation in plain English with zero em dashes.
   - Run `npm run typecheck`, `npm run build`, `node --check scripts/e2e.mjs`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit cleanly on `feature/settings-modal`.
