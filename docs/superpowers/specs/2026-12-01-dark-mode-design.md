# Dark mode – design

Status: approved 2026-12-01 (the user delegated all design decisions; every decision below is a
manager call; settled after builder check) · Branch: `feature/dark-mode`

## Intent

Hushmark is a calm Markdown notes editor for Windows. In low-light environments or on Windows setups
running dark mode, a bright white canvas breaks focus and causes eye strain. Dark mode adds a
low-glare, neutral-charcoal theme that keeps the same quiet hierarchy, one blue accent family, and
zero-clutter layout as light mode, while keeping light mode pixel-identical to before.

Switching themes must apply immediately to the main window, Windows titlebar, native context menus,
and Quick Capture window without flashing white on startup or reopen, and without touching any note
file.

## Goals

1. **Three theme modes, system by default.**
   - Manager call: define `ThemeMode = 'system' | 'light' | 'dark'`, with `DEFAULT_THEME = 'system'`
     in a pure shared module `src/shared/theme.ts` (re-exported from `src/shared/api.ts`).
   - `system` follows the Windows color mode automatically; `light` forces light mode; `dark` forces
     dark mode.
2. **Single source of truth via Electron `nativeTheme.themeSource` and `data-theme`.**
   - Manager call: drive the app from `nativeTheme.themeSource` in `src/main/index.ts`, and mirror
     the resolved theme (`'light' | 'dark'` from `nativeTheme.shouldUseDarkColors`) onto
     `document.documentElement.dataset.theme` in both `index.html` and `capture.html`.
   - Setting `nativeTheme.themeSource` updates the Windows titlebar, native context menus, DevTools,
     and `nativeTheme.shouldUseDarkColors`. Mirroring the resolved theme onto `data-theme` ensures
     both windows update immediately even when Chromium's `prefers-color-scheme` media query is
     overridden (for example by DevTools or Playwright CDP media emulation).
   - Both `src/preload/index.ts` and `src/preload/capture.ts` read the initial resolved theme
     synchronously via `ipcRenderer.sendSync('getResolvedTheme')` before first paint and listen to
     `'theme-changed'` for live updates (`src/preload/capture.ts` keeps zero runtime imports beyond
     `electron`).
   - Light mode stays pixel-identical to today: `:root` declares `color-scheme: light` and the
     existing light palette; `:root[data-theme='dark']` declares `color-scheme: dark` and the single
     dark token block (zero duplicated tokens).
3. **Zero white flash on startup and theme switches.**
   - Manager call: add `<meta name="color-scheme" content="light dark" />` to both
     `src/renderer/index.html` and `src/renderer/capture.html`.
   - Apply `nativeTheme.themeSource = normalizeTheme(config.data.ui.theme)` in `src/main/index.ts`
     right after `new ConfigStore(...)` and strictly before `createWindow()` and `createCapture()`.
   - Set `BrowserWindow` `backgroundColor` dynamically using `windowBackground(nativeTheme.shouldUseDarkColors)`
     (`'#181a1f'` in dark mode, `'#ffffff'` in light mode) for both the main window and Quick
     Capture.
   - Builder catch #6: add `backgroundColor?: () => string` to `CaptureWindowOptions` and
     `setBackgroundColor(color: string): void` to `CaptureWindow` in `src/main/capture-window.ts`.
     In `src/main/index.ts`, listen to `nativeTheme.on('updated', ...)` and call
     `win?.setBackgroundColor(bg)` and `capture?.setBackgroundColor(bg)` (and also sync right after
     changing `nativeTheme.themeSource` in `setTheme`). If the capture window is ever recreated
     after destruction, `make()` reads the fresh `opts.backgroundColor?.()`.
4. **Monotonic dark surface ladder and WCAG AA contrast.**
   - Builder catch #1 (monotonic dark surface elevation ladder):
     `--bg-sidebar: #13151a` < `--bg: #181a1f` < `--bg-elevated: #20232a` < `--bg-subtle: #242831`
     < `--bg-hover: #2a2f3a`. This ensures `.search-hit:hover` (`--bg-subtle`) and
     `.palette-row:hover` (`--bg-subtle`) on elevated cards (`--bg-elevated`) step visibly brighter,
     and `.focus` (`--bg-hover`) steps clearly brighter again.
   - Manager call: split button fill tokens (`--accent-solid`, `--accent-solid-hover`,
     `--on-accent`, `--on-accent-divider`, `--danger-solid`, `--danger-solid-hover`, `--on-danger`)
     from text/link tokens (`--accent`, `--accent-hover`, `--danger`, `--danger-hover`). In light
     mode the solid tokens match `--accent` / `--danger` (100% pixel-identical). In dark mode, text
     uses light blue `#7faaff` and coral `#f07587` on dark surfaces while solid buttons use deeper
     `#3563cc` / `#bd364d` with white `#ffffff` text, so every foreground/background pair passes
     WCAG 2.1 AA (`>= 4.5:1`).
   - Elevated surfaces (`.menu`, `.slash-menu`, `.dialog`, `.search-box`, `.link-picker`, `kbd`)
     use `var(--bg-elevated)` (`#ffffff` in light mode, `#20232a` in dark mode). `.dialog`,
     `.search-box`, and `.link-picker` add `1px solid var(--border-elevated)` (`transparent` in
     light mode, `#2b2f3a` in dark mode) for crisp separation against the dark backdrop.
   - Builder catch #2: `.btn` and `.chip` switch `background` to `var(--bg-elevated)` so secondary
     buttons inside dialogs and search chips inside `.search-box` sit cleanly on elevated cards in
     dark mode while staying `#ffffff` in light mode.
   - Builder catch #3: add `.tiptap .ProseMirror-gapcursor::after { border-top-color: var(--text); }`
     to override TipTap's hardcoded `black` gap cursor, and `::-webkit-scrollbar-corner { background: transparent; }`
     so two-axis scrollbars never paint a white corner square in dark mode.
   - Builder catch #4: `.toast` adds `border: 1px solid var(--toast-border)` (`transparent` in
     light mode, `#3c4252` in dark mode) and `.toast.error` explicitly sets
     `background: var(--danger-solid); color: var(--on-danger); border-color: transparent;`.
   - Inputs (`.dialog input`, `.search-input`, `.lp-search`, `.lp-web`) declare explicit
     `background`, `color: var(--text)`, and `::placeholder { color: var(--text-faint); }` so
     native Chromium dark styles never clash with the card surface.
   - Manager call: eliminate every hardcoded hex, rgb/rgba, hsl/hsla, or named color outside `:root`
     and `:root[data-theme='dark']` in both `src/renderer/src/styles.css` and
     `src/renderer/src/capture/capture.css`.
   - Promote `.menu-hint` and `.lp-hint` from `--text-faint` to `--text-muted` on `:hover`, `.focus`,
     and `:active` so hints stay above WCAG AA (`>= 4.5:1`) on `--bg-hover` and `--bg-active`.
   - Manager call: leave editor `::selection` native (controlled by `color-scheme: dark`) and leave
     `.tiptap img` raw (no color inversion, filters, or artificial white cards).
5. **Switching UI: Command Palette and sidebar footer menu.**
   - Manager call: add Lucide stroke icons `monitor`, `sun`, and `moon` to
     `src/renderer/src/icons.ts`.
   - Manager call: add 3 commands in `src/renderer/src/commands.ts` (group `App`, no keyboard
     shortcut, always available):
     - `app.themeSystem`: `'Design: System'` (or `'Design: System (aktiv)'` when active), icon
       `'monitor'`.
     - `app.themeLight`: `'Design: Hell'` (or `'Design: Hell (aktiv)'` when active), icon `'sun'`.
     - `app.themeDark`: `'Design: Dunkel'` (or `'Design: Dunkel (aktiv)'` when active), icon
       `'moon'`.
     - Keywords include German and English search terms (`theme`, `design`, `darstellung`, `dark`,
       `light`, `dunkel`, `hell`, `system`, `modus`, `farbe`, `nacht`, `tag`).
   - Manager call: add a separated `Darstellung` section to the `#vault-btn` footer menu in
     `src/renderer/src/main.ts` showing all three modes (`System`, `Hell`, `Dunkel`) with their
     icons (`monitor`, `sun`, `moon`) and `hint: currentTheme === mode ? 'aktiv' : undefined`.
6. **Immediate IPC, persistence, and race prevention.**
   - Manager call: expose `setTheme(mode: ThemeMode): Promise<ThemeMode>` on `NotesApi`
     (`src/shared/api.ts`, `src/preload/index.ts`, `src/main/index.ts`) so theme changes apply
     immediately without waiting for the 300 ms `saveState` debounce.
   - `setTheme` validates/normalizes the mode via `normalizeTheme`, writes `config.data.ui.theme`,
     saves `config`, updates `nativeTheme.themeSource`, syncs window backgrounds, and returns the
     normalized `ThemeMode`.
   - Persist `theme?: ThemeMode` in `UiState` (`DEFAULT_UI.theme = 'system'`). `ConfigStore`
     normalizes missing or malformed values to `'system'`. `uiForNewVault` preserves valid `theme`
     and normalizes malformed values to `'system'`, so switching vaults keeps the user's theme.
   - Builder catch #5 (prevent `setTheme` vs debounced `saveState` race):
     - In `src/renderer/src/main.ts`, track `let currentTheme: ThemeMode = DEFAULT_THEME`, loaded
       from `normalizeTheme(state.theme)` at startup before tabs open, updated synchronously inside
       `setTheme(mode)`, and included in `buildState()`.
     - In `src/main/index.ts`, the `saveState` IPC handler preserves the persisted theme:
       `config.data.ui = { ...s, theme: config.data.ui.theme }`, making `setTheme` the sole writer
       of `config.data.ui.theme` so a queued `saveState` can never clobber an immediate `setTheme`.

## Dark token palette

All values inside `:root[data-theme='dark'] { ... }`:

| Group | Tokens |
|---|---|
| Surfaces | `--bg-sidebar: #13151a`, `--bg: #181a1f`, `--bg-elevated: #20232a`, `--bg-subtle: #242831`, `--bg-hover: #2a2f3a`, `--bg-active: #1e2a42` |
| Borders | `--border: #2b2f3a`, `--border-strong: #3a3f4d`, `--border-elevated: #2b2f3a` |
| Text | `--text: #e4e7ed`, `--text-muted: #a3a9b8`, `--text-faint: #858b99` |
| Accent | `--accent: #7faaff`, `--accent-hover: #9bbdff`, `--accent-soft: #1e2c48`, `--accent-solid: #3563cc`, `--accent-solid-hover: #4170db`, `--on-accent: #ffffff`, `--on-accent-divider: rgba(255, 255, 255, 0.25)`, `--link-underline: rgba(127, 170, 255, 0.40)` |
| Danger | `--danger: #f07587`, `--danger-hover: #f591a0`, `--danger-solid: #bd364d`, `--danger-solid-hover: #cf4259`, `--on-danger: #ffffff` |
| Highlight | `--highlight: #483a14` |
| Code | `--code-bg: #1f232b`, `--code-keyword: #8ab0ff`, `--code-function: #a3c1ff`, `--code-type: #70c4d4`, `--code-attr: #a8b8e6`, `--code-string: #7cc7a1`, `--code-number: #e0aa6e`, `--code-comment: #8c93a3`, `--code-meta: #b0a8d9` |
| Raw HTML & math | `--raw-bg: #20242c`, `--raw-text: #989fae`, `--raw-border: #3e4454`, `--math-error: #f0788a`, `--math-edit-bg: #1d2536`, `--math-edit-ring: #354b75` |
| Callouts | Note `#82abff`/`#192235`, Tip `#66c291`/`#16271f`, Important `#b099f2`/`#221d33`, Warning `#e0a94c`/`#2a2214`, Caution `#f07d88`/`#2e1a1e`, Other `#a3a9b8`/`#20232a` |
| Chrome & shadows | `--backdrop: rgba(6, 8, 12, 0.60)`, `--toast-bg: #2a2f3a`, `--toast-text: #f0f2f6`, `--toast-border: #3c4252`, `--scrollbar: #343946`, `--scrollbar-hover: #4a5163`, `--shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.28)`, `--shadow-md: 0 12px 32px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.32)` |

## Verification

- `tests/theme.test.ts`:
  - Unit tests for `isThemeMode`, `normalizeTheme`, `windowBackground`.
  - Automated WCAG 2.1 AA contrast check (`>= 4.5:1`) for all dark-mode foreground/background pairs
    parsed directly from `src/renderer/src/styles.css`.
  - Automated CSS token audit scanning both `src/renderer/src/styles.css` and
    `src/renderer/src/capture/capture.css`, failing if any hex, rgb/rgba, hsl/hsla, or named color
    appears outside `:root` or `:root[data-theme='dark']`.
  - Monotonic dark surface luminance ladder assertion (`--bg-sidebar` < `--bg` < `--bg-elevated` <
    `--bg-subtle` < `--bg-hover`).
- `tests/config.test.ts`: default `ui.theme === 'system'`, valid load, malformed normalization, and
  `uiForNewVault` preservation and normalization.
- `tests/capture-window.test.ts`: dynamic `backgroundColor` option and `setBackgroundColor()`
  forwarding to `BrowserWindow`.
- `tests/commands.test.ts` and `tests/palette.test.ts`: updated `CommandContext` (`theme`) and
  `AppActions` (`setTheme`), command count `46`, active-state titles, icons, and `setTheme` calls.
- `scripts/e2e.mjs` section `9f. Dunkelmodus`: switches to dark mode via Command Palette, verifies
  persisted `ui.theme`, computed `--bg` (`rgb(24, 26, 31)`), untouched note file and `mtimeMs`,
  captures dark main-window and Quick Capture screenshots, switches back to light mode (`rgb(255, 255, 255)`),
  and restores `'system'`.
