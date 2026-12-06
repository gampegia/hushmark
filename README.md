<div align="center">

<img src="resources/icon.png" alt="Hushmark icon" width="72" />

# Hushmark

**A calm, local-first Markdown notes editor for Windows.**

[![Windows 10/11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square)](README.md#install)
[![Local-First](https://img.shields.io/badge/Storage-Local--First-2E7D32?style=flat-square)](README.md#principles)
[![Plain Markdown](https://img.shields.io/badge/Format-Plain%20Markdown-111111?style=flat-square)](README.md#calm-markdown-editor)
[![Offline](https://img.shields.io/badge/Network-100%25%20Offline-455A64?style=flat-square)](README.md#offline-discovery)
[![Electron + TypeScript](https://img.shields.io/badge/Built%20with-Electron%20%2B%20TypeScript-3178C6?style=flat-square)](README.md#development)

[Features](#features) · [Integrations](#integrations--local-tools) · [Install](#install) · [Shortcuts](#keyboard-shortcuts) · [Development](#development)

</div>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/media/hero-light.png" />
    <img src="docs/media/hero-light.png" alt="Hushmark editor showing rich Markdown, KaTeX math, Mermaid diagram, callout, and syntax-highlighted code" width="100%" />
  </picture>
</p>

Notes are plain `.md` files in a folder of your choice (default: `Documents\Hushmark`). No account, no cloud, and no lock-in: any other editor can open your notes.

---

## Principles

<table>
  <tr>
    <td width="33%" valign="top">
      <strong>Quiet by default</strong><br />
      Light and dark mode (System, Light, Dark), one accent color, no clutter. Your text stays in the center.
    </td>
    <td width="33%" valign="top">
      <strong>Your files are the truth</strong><br />
      Plain Markdown with a small frontmatter header. Unknown fields and untouched syntax are never altered on save.
    </td>
    <td width="33%" valign="top">
      <strong>Never lose a word</strong><br />
      Autosave after 500 ms, atomic writes (temp, fsync, rename), local version history, and recycle-bin deletes.
    </td>
  </tr>
</table>

---

## Features

### Overview workflow

Rich Markdown editing, Slash Menu, Command Palette, Offline Semantic Search, Focus Mode, and Dark Mode in one keyboard-first flow.

<p align="center">
  <img src="docs/media/demo-workflow.gif" alt="Hushmark workflow demo: Light mode, Slash menu, Command palette, Semantic search, Focus mode, Dark mode" width="960" />
</p>

### Calm Markdown editor

- **Formulas (KaTeX):** `$x^2$` renders inline and `$$` on its own lines renders a block formula. Click a formula to edit its source; press `Enter` to close (`Ctrl+Enter` in a block formula). Prices like `$5 and $10` stay literal text.
- **AI paste cleanup:** pasting answers from ChatGPT or Claude converts formulas, headings, lists, tables, code, and links into clean Markdown while stripping chat code-block headers and copy buttons. Pasting inside code stays verbatim.
- **Mermaid diagrams:** fenced `mermaid` code blocks render offline and adapt to Light and Dark themes. Click to edit the source, with a quiet `Diagramm-Syntaxfehler` hint on invalid syntax. Exports embed static inline SVGs with zero JavaScript.
- **Syntax highlighting:** code blocks are colored for 19 languages; unknown languages stay uncolored.
- **Callouts:** `> [!NOTE]`, `> [!TIP]`, `> [!WARNING]` and other standard callouts render as boxes with an icon (an empty title shows a German default title for display only).
- **GFM tables:** single-paragraph headers and body cells. `Enter` moves down, `Tab` moves across or adds a row, right-clicking a cell opens the table context menu, and `Ctrl+Shift+P` (`Tabelle` group) runs row, column, alignment, and delete actions. Multi-line pastes into a cell are joined with spaces.
- **Footnotes & emoji shortcodes:** footnotes (`[^a]`) display numbered markers while keeping your labels in the file. Roughly 160 shortcodes (`:smile:`, `:white_check_mark:`, `:rocket:`) render inline in the editor and in exports while keeping `:shortcode:` in the `.md` file.
- **Raw HTML & round-trip safety:** raw HTML is displayed as text, never executed, and saved unchanged. Relative links (`[Todo](../Work/Todo.md)`) rewrite automatically on rename or move, and broken links show dashed.

<table>
  <tr>
    <td width="50%">
      <img src="docs/media/hero-light.png" alt="Hushmark in Light mode" width="100%" />
      <p align="center"><sub>Light mode (<code>Design: Hell</code>)</sub></p>
    </td>
    <td width="50%">
      <img src="docs/media/hero-dark.png" alt="Hushmark in Dark mode" width="100%" />
      <p align="center"><sub>Dark mode (<code>Design: Dunkel</code>)</sub></p>
    </td>
  </tr>
</table>

### Quick Capture, voice dictation & local AI dump lists

Any note with `dump: true` in its frontmatter is a dump list (one note with `dump: global` acts as the general `Allgemein` list, created automatically at `Inbox/Allgemein.md` on first capture).

- Press `Ctrl+Alt+N` anywhere in Windows to open the lightweight capture window without raising the main app. Type a thought, press `Enter`, and Hushmark appends `- [ ] <text>` to the chosen list.
- Press `Ctrl+M` (or click the microphone button) for **offline local voice dictation** via `whisper-cli` or `whisper`.
- Use `Tab` / `Shift+Tab` (or Up/Down arrows) to switch lists, and `Esc` to close without saving (or cancel an active recording). Clicking away keeps your text and list choice as a draft.
- Checking an item in a dump list moves it into the `## Erledigt` section at the bottom in a single undo step; unchecking moves it back.
- Run `Ctrl+Shift+P` -> `Dump-Liste aufräumen …` (or right-click a dump list in the explorer) to group and clean open items with your local `claude` CLI. A 640 px diff modal previews every change while keeping frontmatter and `## Erledigt` untouched.

<p align="center">
  <img src="docs/media/demo-capture-tidy.gif" alt="Quick Capture to Dump List to AI Tidy-Up diff preview modal" width="960" />
</p>

<p align="center">
  <img src="docs/media/feature-dump-tidy.png" alt="AI Dump Tidy-Up diff preview modal" width="960" />
</p>

### Offline discovery

- **Quick Open (`Ctrl+P`):** multi-term, accent- and `ß`-insensitive ranked title search. When empty, shows recent notes and pinned favorites.
- **Full-text & local DE/EN Semantic Search (`Ctrl+Shift+F`):** ranked snippets with match highlights. Switch to `Semantisch` via the chip, `Tab`, or `Ctrl+Shift+P` (`Semantische Suche …`) to search across German and English concepts and synonyms completely offline with score badges and passage snippets.
- **Command Palette (`Ctrl+Shift+P`):** search and run any editor, theme, table, export, or vault command.
- **Backlinks, Favorites & Recents:** notes with incoming links display a quiet collapsible `Verlinkt von …` footer below the text (hidden when empty and in focus mode), and `Ctrl+Shift+P` -> `Rückverweise …` opens them from anywhere.

<p align="center">
  <img src="docs/media/feature-search-semantic.png" alt="Offline DE/EN Semantic Search with score badges and highlighted snippets" width="960" />
</p>

### Focus mode & standalone export

- **Focus mode (`Ctrl+Shift+D`):** hides the sidebar, tabs, and formatting ribbon, dims inactive paragraphs, and supports optional typewriter scrolling via the command palette.
- **Single-note and folder export:** export any note as a self-contained HTML file (with embedded local images, KaTeX fonts, and static Mermaid SVGs) or A4 PDF. Export any folder (or the entire notes folder) as a linked HTML directory tree with a table of contents or a single merged A4 PDF via `Ctrl+Shift+P` or the explorer context menu.

<p align="center">
  <img src="docs/media/feature-focus-mode.png" alt="Hushmark Focus mode with dimmed inactive paragraphs" width="960" />
</p>

### Settings, shortcuts & opt-in backup

- **Settings (`Ctrl+,` or the gear icon in the sidebar footer):** manage your notes folder, Light/Dark/System theme, focus mode options, Windows autostart, local Whisper dictation paths, a live-searchable reference of every keyboard shortcut, and direct access to Backup.
- **Opt-in Backup & Safe Restore:** disabled by default. Back up your vault as SHA-256-verified `.zip` snapshots (or AES-256-GCM encrypted `.hmbackup` files) to local folders, Google Drive for Desktop, Synology Drive, Synology SMB shares (`\\NAS\share\...`), or Synology WebDAV over HTTPS, with automatic retention pruning and non-destructive restore into a new or empty folder.

<table>
  <tr>
    <td width="50%">
      <img src="docs/media/feature-settings.png" alt="Hushmark Settings modal with searchable keyboard shortcuts" width="100%" />
      <p align="center"><sub>Settings &amp; searchable shortcuts (<code>Ctrl+,</code>)</sub></p>
    </td>
    <td width="50%">
      <img src="docs/media/feature-backup.png" alt="Hushmark Opt-in Backup modal for NAS, Google Drive, and WebDAV" width="100%" />
      <p align="center"><sub>Opt-in Backup (NAS / Google Drive / WebDAV)</sub></p>
    </td>
  </tr>
</table>

---

## Integrations & local tools

Every integration runs locally on Windows with no cloud relay, no open network port, and no API key.

### 1. Claude Code & Claude Desktop (MCP server + Skill)

Let Claude search and read notes, append to dump lists, and create notes using your existing Claude subscription. Full reference: [docs/claude-integration.md](docs/claude-integration.md).

<details>
<summary><strong>Step-by-step setup (Claude Code &amp; Claude Desktop)</strong></summary>

1. **Install the Claude Code skill** (teaches vault conventions for direct file edits):
   ```powershell
   Copy-Item -Recurse integrations\claude\skills\hushmark "$env:USERPROFILE\.claude\skills\hushmark"
   ```
2. **Build the MCP server** (`npm run build` outputs `out\mcp\hushmark-mcp.mjs`; the installer ships it at `resources\mcp\hushmark-mcp.mjs`).
3. **Register in Claude Code:**
   ```powershell
   # With Node (from repo):
   claude mcp add --scope user hushmark -- node "<repo>\out\mcp\hushmark-mcp.mjs"

   # Or with the installed app (no Node required):
   claude mcp add --scope user hushmark -e ELECTRON_RUN_AS_NODE=1 -- "$env:LOCALAPPDATA\Programs\Hushmark\Hushmark.exe" "$env:LOCALAPPDATA\Programs\Hushmark\resources\mcp\hushmark-mcp.mjs"
   ```
4. **Register in Claude Desktop:** add this block under `mcpServers` in `%APPDATA%\Claude\claude_desktop_config.json` and restart Claude Desktop from the system tray:
   ```json
   {
     "mcpServers": {
       "hushmark": {
         "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\Hushmark\\Hushmark.exe",
         "args": ["C:\\Users\\<you>\\AppData\\Local\\Programs\\Hushmark\\resources\\mcp\\hushmark-mcp.mjs"],
         "env": { "ELECTRON_RUN_AS_NODE": "1" }
       }
     }
   }
   ```
   *(With Node instead: `"command": "node"`, `"args": ["<repo>\\out\\mcp\\hushmark-mcp.mjs"]`, `"env": {}`.)*

Vault resolution order: `--vault <path>` -> `HUSHMARK_VAULT` -> `%APPDATA%\Hushmark\config.json` -> `%APPDATA%\Notizen\config.json`.

</details>

### 2. Chrome / Edge Web Clipper

Clip web pages, links, selected text, and optional local Claude summaries into Hushmark dump lists with an offline retry queue. Full reference: [docs/web-clipper.md](docs/web-clipper.md).

<details>
<summary><strong>Step-by-step setup (Chrome &amp; Edge on Windows)</strong></summary>

1. Build the local Native Messaging host (or install Hushmark):
   ```powershell
   npm run build
   ```
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and select `integrations\chrome-clipper`.
3. Copy the 32-character extension ID from the extension card.
4. Register the per-user Native Messaging host (no admin rights needed; pass `-Browser chrome` or `-Browser edge` to target one browser):
   ```powershell
   .\integrations\chrome-clipper\install-windows.ps1 -ExtensionId "<32-char-id>"
   ```
5. Press `Alt+Shift+H` (or use the page/link/selection context menu) to clip. Toggle **Mit Claude zusammenfassen** in the popup to summarize the page locally via `claude -p` into a new note linked from the dump list.

</details>

### 3. Logitech MX Master 4 & Actions Ring

Trigger Quick Capture, daily notes, focus mode, and inbox triage straight from your mouse. Full reference: [docs/mx-master-4.md](docs/mx-master-4.md).

<details>
<summary><strong>Step-by-step setup (Stages 1 to 3)</strong></summary>

- **Stage 1 (Logi Options+, no code):**
  1. In **All Applications**, bind a button or Actions Ring slot to `Ctrl+Alt+N` (keep tray autostart enabled).
  2. Add an app-specific profile for `%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe`:
     - Back / Forward (Mouse 4 / 5): keep default **Back** / **Forward** (or `Alt+Left` / `Alt+Right`) for tab history.
     - Thumb wheel: **Horizontal scroll** (or `Ctrl+Tab` / `Ctrl+Shift+Tab`).
     - Gesture button: press `Ctrl+Shift+P` (Command Palette); hold + left/right for tabs; hold + up/down for `Ctrl+Shift+D` (Focus mode) / `Ctrl+P` (Quick Open).
- **Stage 2 (CLI `--action` bridge & .NET 10 Logi Actions SDK plugin):**
  Dispatch actions over Hushmark's single-instance Windows named pipe:
  ```powershell
  "%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe" --action open-today
  "%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe" --action capture:Work
  ```
  Supported actions: `capture`, `capture:<list>`, `open-today`, `focus-mode`, `where-was-i`, `inbox-triage`.
  Build the C# `.NET 10` Actions Ring plugin scaffold in [integrations/logi-actions/](integrations/logi-actions/README.md):
  ```powershell
  dotnet build integrations\logi-actions\HushmarkPlugin.csproj -c Release
  ```
- **Stage 3 (Haptic feedback):** hardware-verification checklist for `HasHapticMapping`, `events/eventMapping.yaml` (`captureSaved`, `captureError`, `focusTimerTick`), and `PluginEvents.RaiseEvent` on physical MX Master 4 hardware is documented in [docs/mx-master-4.md](docs/mx-master-4.md).

</details>

### 4. Local voice dictation (Quick Capture `Ctrl+M`)

Dictate directly in Quick Capture with zero cloud requests, no API key, and no `ffmpeg`.

<details>
<summary><strong>Step-by-step setup (whisper.cpp / whisper-cli)</strong></summary>

1. Install a local `whisper-cli` (from `whisper.cpp`) or `whisper` executable and ensure it is on `PATH`, or note its full path.
2. Download a local GGML model (for example `ggml-small.bin`, `ggml-base.bin`, or `ggml-large-v3-turbo.bin`) into `%LOCALAPPDATA%\whisper` or point to it via the `HUSHMARK_WHISPER_MODEL` environment variable.
3. Alternatively, configure paths explicitly in `%APPDATA%\Hushmark\config.json`:
   ```json
   {
     "dictation": {
       "command": "C:\\Tools\\whisper\\whisper-cli.exe",
       "modelPath": "C:\\Tools\\whisper\\models\\ggml-small.bin",
       "language": "de"
     }
   }
   ```
4. Open Quick Capture (`Ctrl+Alt+N`) and press `Ctrl+M` (or click the microphone icon) to start and stop recording.

</details>

### 5. Local AI Dump Tidy-Up

Clean and group open dump list entries with a live diff preview before saving.

<details>
<summary><strong>Setup requirements</strong></summary>

1. Install **Claude Code** so the local `claude` CLI is available on `PATH` and signed in to your Claude subscription (no API key required).
2. If `claude` is installed in a custom location, set the `HUSHMARK_CLAUDE_BIN` environment variable to its full path.
3. Open any dump list and run `Ctrl+Shift+P` -> `Dump-Liste aufräumen …` (or right-click the dump list in the explorer). Frontmatter and `## Erledigt` are never sent or modified.

</details>

### 6. Opt-in Backup (Synology NAS, Google Drive & local folders)

Back up your notes as verified `.zip` snapshots (or optional AES-256-GCM encrypted `.hmbackup` files) with zero cloud lock-in. Disabled by default until you turn it on.

<details>
<summary><strong>Step-by-step setup (Google Drive, Synology SMB &amp; Synology WebDAV)</strong></summary>

1. Open the Backup dialog via **Settings** (`Ctrl+,` or the gear icon bottom-left) -> `Backup einrichten …`, via `Ctrl+Shift+P` -> `Backup einrichten …`, or from the sidebar folder menu.
2. Turn on **Automatische Sicherung** and choose a target:
   - **Google Drive for Desktop / OneDrive / Synology Drive / local folder:** pick a folder or click one of the detected sync-root chips (such as `Google Drive` or `Synology Drive`).
   - **Synology NAS over SMB (LAN):** enter a UNC path such as `\\NAS\Backups\Hushmark` (or select a mapped drive).
   - **Synology NAS over WebDAV (HTTPS):** switch to **Synology WebDAV (HTTPS)**, enter your HTTPS endpoint (for example `https://nas.example.com:5006/Hushmark`), username, and password (stored encrypted via Windows DPAPI).
3. Choose a schedule (**Manuell**, **Beim Beenden**, or **Täglich**), retention count (default 14), optional encryption passphrase, and whether to include `.notes/history`.
4. Click **Verbindung testen** and then **Jetzt sichern**.
5. To restore safely, open **Wiederherstellen …** (or `Ctrl+Shift+P` -> `Backup wiederherstellen …`), pick a snapshot, and choose a **new or empty folder**. Every file's SHA-256 hash is verified before extraction; your active notes folder is never overwritten.

</details>

---

## Install

1. Run `dist\Hushmark-Setup-<version>.exe` (no admin rights needed).
2. Windows SmartScreen may warn about an unknown publisher (the installer is not signed): click **More info -> Run anyway**.

**Upgrading from the old "Notizen" app:** Hushmark picks up your existing `Documents\Notizen` folder and settings automatically. You can uninstall "Notizen" afterwards (Settings -> Apps); your notes stay where they are.

**Desktop behavior:**
- **System tray & autostart:** closing the window keeps Hushmark in the system tray so `Ctrl+Alt+N` always works. Tray menu: `Öffnen`, `Schnell erfassen (Ctrl+Alt+N)`, `Neue Notiz in Inbox`, `Notizordner im Explorer öffnen`, `Mit Windows starten`, `Beenden`. Quit completely via right-click on the tray icon -> `Beenden`.
- **Theme & settings:** press `Ctrl+,` or click the gear icon in the sidebar footer to open Settings (vault folder, System/Light/Dark theme, focus mode options, Windows autostart, searchable keyboard shortcuts, local Whisper dictation, and local integrations). Theme can also be switched in the command palette (`Design: Dunkel` / `Design: Hell` / `Design: System`) or from the folder menu (`Darstellung`). Both the main window and Quick Capture follow immediately.
- **Templates:** click the arrow next to `Neue Notiz` to pick or edit a template. Placeholders: `{{date}}`, `{{time}}`, `{{title}}`, `{{cursor}}`.
- **Version history:** last 20 states per note (at least 5 min apart) are stored in `<notes folder>\.notes\history\<id>\`.

---

## Keyboard shortcuts

<details>
<summary><strong>Show full keyboard shortcuts table</strong></summary>

| Shortcut | Action |
|---|---|
| `Ctrl+N` | New note (in the selected folder) |
| `Ctrl+Alt+N` | Quick capture into a dump list, works anywhere in Windows |
| `Ctrl+M` | Toggle local voice dictation inside Quick Capture |
| `Ctrl+P` | Open note by title (multi-term, accent/`ß`-insensitive, ranked; empty query shows recent notes and favorites) |
| `Ctrl+Shift+F` | Full-text search (multi-term, accent/`ß`-insensitive, ranked snippets with match highlights); switch to `Semantisch` via chip, `Tab`, or `Ctrl+Shift+P` (`Semantische Suche …`) for local DE/EN concept and passage search |
| `Ctrl+Shift+P` | Command palette: search and run any action |
| `Ctrl+,` | Open Settings (general, keyboard shortcuts, dictation, integrations) |
| `Ctrl+Shift+D` | Toggle focus mode (hide sidebar/tabs/toolbar, dim inactive paragraphs, optional typewriter scrolling via palette) |
| `Ctrl+Tab` / `Ctrl+W` | Switch / close tab |
| `Ctrl+1/2/3` | Heading 1 to 3 |
| `Ctrl+B/I/E` | Bold / italic / inline code |
| `Ctrl+K` | Insert link (note or web address) |
| `/` | Slash menu: insert heading, list, table, formula, link, image, and more at the caret |
| `[[` | Link picker while typing |
| `Ctrl+Shift+H` | Highlight (yellow) |
| Click a link | Open (note in same tab, web link in browser) |
| `Ctrl+Click` / middle click | Open note in new tab |
| `Alt+←` / `Alt+→` (mouse buttons 4/5) | Back / forward in this tab |
| `Ctrl+V` | Paste image from clipboard (or clean AI Markdown paste) |

</details>

---

## Development

Requires **Node.js 22.12 or newer**.

```bash
npm ci                                  # install exact versions from package-lock.json
node node_modules/electron/install.js   # once: download the Electron binary
npm run dev                             # run with live reload
npm test                                # unit tests (file system, Markdown round-trip, config)
npm run typecheck                       # TypeScript check across main, preload, renderer, mcp, clipper
npm run build && node scripts/e2e.mjs   # UI test against the real app
                                        # (build also creates out/mcp/hushmark-mcp.mjs and out/clipper/hushmark-clipper-host.mjs)
npm run dist                            # build the installer into dist\
```

**Rule for changes:** unknown frontmatter fields and untouched Markdown must always survive a save. Run `npm test` before every editor change: the round-trip test protects existing notes.

See [SPEC.md](SPEC.md) for the full specification and roadmap.

<details>
<summary><strong>Project layout</strong></summary>

| Path | Content |
|---|---|
| `src/main/vault.ts` | All file operations (no Electron, fully tested) |
| `src/main/atomic.ts` | Safe writes (temp -> fsync -> rename) |
| `src/main/config.ts` | App settings in `%APPDATA%\Hushmark\config.json` |
| `src/main/backup/` | Pure Electron-free backup core: UTF-8 ZIP, AES-256-GCM `.hmbackup`, snapshots, Folder/SMB & WebDAV targets, sync-root detector, scheduler |
| `src/shared/dump.ts` | Dump list markers, entry text, Erledigt splitting, and append/join helpers, no Electron, fully tested |
| `src/main/dump-lists.ts` | Finds dump lists in the notes folder |
| `src/main/dump-tidy.ts` | Local `claude` CLI runner for tidying open dump list entries |
| `src/main/capture-service.ts` | Capture logic: list order, draft, appending entries |
| `src/main/capture-window.ts` | The capture window (created hidden at startup) |
| `src/main/dictation.ts` | Local speech-to-text runner (`whisper-cli` / `whisper`) for Quick Capture |
| `src/renderer/src/capture/` | Capture window UI, WAV encoder, and microphone recorder |
| `src/mcp/` | Local MCP server for Claude (stdio, six tools), bundled to `out/mcp/hushmark-mcp.mjs` |
| `src/clipper/` | Chrome Native Messaging host (4-byte stdio framing, link formatting, optional `claude -p` summary), bundled to `out/clipper/hushmark-clipper-host.mjs` |
| `integrations/chrome-clipper/` | Manifest V3 Chrome/Edge extension, offline retry queue, and Windows HKCU installer |
| `integrations/claude/` | Claude Code skill with the vault conventions |
| `integrations/logi-actions/` | C# .NET 10 Logi Actions SDK plugin scaffold for MX Master 4 Actions Ring |
| `src/main/single-instance.ts` | Single-instance named pipe and CLI `--action` protocol |
| `src/main/action-dispatcher.ts` | Pure dispatcher for external actions (`capture`, `open-today`, `focus-mode`, `where-was-i`, `inbox-triage`) |
| `src/main/index.ts` | Window, tray, shortcuts, shutdown handling, IPC |
| `src/shared/links.ts`, `src/shared/link-rewrite.ts` | Link resolving and rewriting, no Electron, fully tested |
| `src/shared/search-match.ts` | Multi-term accent/`ß`-insensitive search matching, 5-tier ranking, snippet extraction, and XSS-safe `<mark>` highlighting, no Electron, fully tested |
| `src/shared/semantic-search.ts` | Zero-dependency DE/EN stemming, concept clusters, Markdown passage chunker, BM25 + TF-IDF cosine ranking, and XSS-safe highlighting |
| `src/main/semantic-index.ts` | Lazy incremental semantic search index persisted in `.notes/semantic-index.json` with `mtimeMs`/`size` diffing |
| `src/shared/backlinks.ts` | Backlink extraction, snippet cleaning, and reverse index building, no Electron, fully tested |
| `src/main/backlink-index.ts` | Lazy incremental backlink index over the vault |
| `src/renderer/src/backlinks-view.ts` | Quiet collapsible backlinks footer below the editor |
| `src/renderer/src/link-picker.ts` | Link picker (`Ctrl+K`, `[[`, link button) |
| `src/renderer/src/note-memory.ts` | Recent notes and favorites: lists, recording, id resolving. No DOM |
| `src/renderer/src/favorites-panel.ts` | Sidebar favorites block |
| `src/renderer/src/tabs.ts` | Tabs + autosave queue |
| `src/renderer/src/tidy-modal.ts` | Progress dialog and diff preview modal for tidying dump lists |
| `src/renderer/src/backup-modal.ts` | Opt-in Backup configuration, connection test, snapshot list, and Safe Restore modal |
| `src/renderer/src/settings-modal.ts` | Settings modal (general, searchable keyboard shortcuts, dictation/AI, local integrations, backup link) |
| `src/renderer/src/editor/extensions.ts` | Editor features (one list, also used by tests) |
| `src/renderer/src/commands.ts` | Command registry: titles, shortcuts, actions. Toolbar tooltips read it |
| `src/renderer/src/command-match.ts` | Palette matching, no DOM, fully tested |
| `src/renderer/src/palette.ts` | Command palette (`Ctrl+Shift+P`) |
| `src/renderer/src/editor/slash.ts` | Slash menu editor plugin: trigger, query, close rules, keys |
| `src/renderer/src/editor/focus-dim.ts` | Focus mode dimming plugin: active block and list-item decorations |
| `src/renderer/src/editor/typewriter-scroll.ts` | Focus mode typewriter scrolling: vertical caret centering on typing and keyboard navigation |
| `src/renderer/src/focus-controller.ts` | Focus mode state, DOM classes, exit button and focus preservation |
| `src/renderer/src/slash-items.ts` | Slash menu commands, availability per context, filtering |
| `src/renderer/src/slash-menu.ts` | Slash menu popup |
| `src/renderer/src/ribbon.ts` | Formatting toolbar: add the command in `commands.ts`, then its id in `GROUPS` |
| `src/renderer/src/editor/syntax/` | Markdown scanners: formulas, callouts, footnotes, raw HTML, escaping |
| `src/renderer/src/editor/paste/` | Paste handling: HTML cleanup and TeX recovery, Markdown detection |
| `src/renderer/src/editor/nodes/` | Editor nodes and views: table, math, callout, footnote, emoji shortcodes, raw HTML, code highlighting, Mermaid diagrams, AI paste |
| `src/shared/emoji-shortcodes.ts` | Curated zero-dependency emoji shortcode map and boundary-safe scanner |
| `src/shared/mermaid.ts` | Shared Mermaid language check and SVG XSS sanitizer |
| `src/shared/theme.ts` | Theme modes (`system`, `light`, `dark`), normalization, window background colors, no Electron |
| `src/main/katex-assets.ts` | Loads KaTeX CSS and inlines `.woff2` fonts for standalone export |
| `src/main/export-mermaid.ts` | Collects Mermaid blocks and pre-renders static SVGs in a locked-down hidden window for export |
| `src/main/export-html.ts` | Pure Markdown-to-HTML export pipeline (KaTeX, callouts, footnotes, code colors, light print CSS) |
| `src/main/export-folder.ts` | Folder export pipeline: linked HTML directory tree and single merged A4 PDF builder |
| `src/main/export-pdf.ts` | Locked-down hidden window printing exported HTML to A4 PDF |
| `src/renderer/src/styles.css` | Design tokens at the top in `:root` and `:root[data-theme='dark']` |
| `scripts/capture-readme-media.mjs` | Reproducible script that builds the showcase vault and captures all README screenshots and GIFs |

</details>

## Tech

Electron + TypeScript, editor built on [TipTap 3](https://tiptap.dev) with `@tiptap/markdown`, bundled with electron-vite.
