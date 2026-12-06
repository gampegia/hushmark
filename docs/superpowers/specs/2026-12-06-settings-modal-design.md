# Settings button and modal: design

Status: approved 2026-12-06 (manager calls below) · Branch: `feature/settings-modal`

## Intent

Hushmark currently scatters settings across the sidebar footer vault menu (`Notizordner wechseln`, `Darstellung`, `Mit Windows starten`), command palette (`Focus` options), and manual `config.json` edits (`dictation`), and offers no in-app reference for keyboard shortcuts or local integrations. Adding a calm gear button next to the vault button and a central Settings modal brings every setting, the complete shortcut reference, dictation configuration, and local integration overview into one keyboard-accessible place.

## Goals

1. **Sidebar footer button, shortcut, and command (`src/renderer/index.html`, `icons.ts`, `commands.ts`, `main.ts`, `styles.css`).**
   - Manager call: place `#settings-btn` inside `.sidebar-foot` next to `#vault-btn`, using a Lucide `settings` icon, `title="Einstellungen (Ctrl+,)"`, `aria-label="Einstellungen"`, and matching hover, press, and focus-visible states while preserving vault path truncation.
   - Manager call: bind `Ctrl+,` globally in `src/renderer/src/main.ts` (ignored while another `.overlay` is open) and add `app.settings` (`'Einstellungen …'`, group `'App'`, shortcut `'Ctrl+,'`) in `src/renderer/src/commands.ts`.
2. **Backend config and IPC (`src/shared/api.ts`, `src/preload/index.ts`, `src/main/config.ts`, `src/main/index.ts`).**
   - Manager call: add `AppSettings` (`vaultPath`, `theme`, `focusDim`, `focusTypewriter`, `autostart`, `dictation`) plus `getSettings()` and `setDictationConfig(dictation)` on `NotesApi`, reusing existing `setTheme`, `chooseVault`, `reveal`, `getAutostart`, `setAutostart`, and `saveState` IPC channels without breaking existing IPC or `config.json` compatibility.
   - Manager call: add `ConfigStore.setDictation(raw)` in `src/main/config.ts` using `normalizeDictation`, preserving any existing `argsTemplate` in `config.json` and removing `dictation` when all fields are cleared.
3. **Calm Settings modal (`src/renderer/src/settings-modal.ts`, `src/renderer/src/styles.css`).**
   - Manager call: render a centered `max-width: 720px` modal bounded inside the viewport (`role="dialog"`, `aria-modal="true"`, `Esc` closes and restores focus, `Tab`/`Shift+Tab` focus trap, token-only CSS in `:root` and `:root[data-theme='dark']` with zero hardcoded colors).
   - Manager call: organize into 4 sections via a left tab rail (`role="tablist"`, arrow-key and click navigation):
     1. **Allgemein**: vault path (`Ordner wechseln …`, `Im Explorer zeigen`), theme (`System` / `Hell` / `Dunkel`), focus options (`Inaktive Absätze abdunkeln`, `Schreibmaschinen-Modus`), and Windows autostart (`Mit Windows starten`, disabled with hint when `autostart === null`).
     2. **Tastenkürzel**: live-searchable reference (`Filter …` input, accent- and `ß`-insensitive) built automatically from `COMMANDS` (grouped under `Notiz`, `Navigation`, `Format`, `Einfügen`, `Tabelle`, `Ansicht`, `App`) plus editor/global shortcuts (`Ctrl+Shift+P` Befehlspalette, `Ctrl+Alt+N` Schnell erfassen, `Ctrl+M` Diktieren in Schnell erfassen, `Ctrl+,` Einstellungen, `/` Slash-Menü, `[[` Link-Auswahl, `Alt+←` / `Alt+→` Verlauf, `Ctrl+Klick` In neuem Tab öffnen, `Ctrl+V` Bild / KI-Markdown einfügen, and table `Tab` / `Shift+Tab` / `Enter`) with `<kbd>` chips.
     3. **Diktat & KI**: local Whisper dictation inputs (`whisper-cli`-Befehl, Modell-Pfad `.bin`, Sprache) with `Speichern` button and quiet offline/optional note, plus concise info on local AI Dump Tidy-Up (`claude`-CLI / `HUSHMARK_CLAUDE_BIN`).
     4. **Integrationen**: concise local overview for Claude MCP, Chrome/Edge Web Clipper, and Logitech MX Master 4 (`--action` CLI / Actions Ring) referencing existing repo docs and paths.
4. **Tests, E2E, and documentation.**
   - Add `tests/settings-modal.test.ts`, update `tests/commands.test.ts`, `tests/palette.test.ts`, and `tests/config.test.ts`, and verify `tests/theme.test.ts`.
   - Add an E2E step in `scripts/e2e.mjs` (not executed directly by the worker).
   - Update `SPEC.md` and `README.md` in plain English with zero em dashes.

## Non-goals

- Removing the existing `#vault-btn` footer popup menu or existing command palette theme/vault commands.
- Adding a file-picker dialog for Whisper binaries/models or cloud API key inputs.
- Modifying note files or editor state when opening, filtering, or closing Settings.

## Architecture

- `src/shared/api.ts`, `src/preload/index.ts`, `src/main/config.ts`, `src/main/index.ts`: `AppSettings`, `getSettings`, `setDictationConfig`, `ConfigStore.setDictation`.
- `src/renderer/src/settings-modal.ts`: `openSettingsModal`, `buildShortcutEntries`, `SHORTCUT_GROUPS`, `filterShortcuts`.
- `src/renderer/index.html`, `src/renderer/src/icons.ts`, `src/renderer/src/commands.ts`, `src/renderer/src/main.ts`, `src/renderer/src/styles.css`: `#settings-btn`, `Ctrl+,`, `app.settings`, modal and footer styles using design tokens only.
