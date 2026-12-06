# Hushmark

A calm, simple Markdown notes editor for Windows that helps you stay focused instead of drowning in clutter.

Notes are plain `.md` files in a folder of your choice (default: `Documents\Hushmark`).
No account, no cloud, no lock-in: any other editor can open your notes.

## Principles

- **Quiet by default**: light and dark mode (System, Light, Dark), one accent color, no clutter, the text is the center.
- **Your files are the truth**: plain Markdown with a small frontmatter header. Unknown fields and syntax are never dropped.
- **Never lose a word**: autosave after 500 ms, atomic writes, version history, deletes go to the recycle bin.

## Install

1. Run `dist\Hushmark-Setup-<version>.exe` (no admin rights needed).
2. Windows SmartScreen may warn about an unknown publisher (the installer is not signed):
   **More info → Run anyway**.

Upgrading from the old "Notizen" app: Hushmark picks up your existing `Documents\Notizen` folder and settings automatically.
Uninstall "Notizen" afterwards (Settings → Apps); your notes stay where they are.

## Usage

| Shortcut | Action |
|---|---|
| `Ctrl+N` | New note (in the selected folder) |
| `Ctrl+Alt+N` | Quick capture into a dump list, works anywhere in Windows |
| `Ctrl+P` | Open note by title (multi-term, accent/`ß`-insensitive, ranked; empty query: recent notes and favorites) |
| `Ctrl+Shift+F` | Full-text search (multi-term, accent/`ß`-insensitive, ranked snippets with match highlights); switch to `Semantisch` via chip, `Tab`, or `Ctrl+Shift+P` ("Semantische Suche …") for local DE/EN concept and passage search |
| `Ctrl+Shift+P` | Command palette: search and run any action |
| `Ctrl+Shift+D` | Toggle focus mode (hide sidebar/tabs/toolbar, dim inactive paragraphs, optional typewriter scrolling via palette) |
| `Ctrl+Tab` / `Ctrl+W` | Switch / close tab |
| `Ctrl+1/2/3` | Heading 1–3 |
| `Ctrl+B/I/E` | Bold / italic / code |
| `Ctrl+K` | Insert link (note or web address) |
| `/` | Slash menu: insert heading, list, table, formula, link, image … at the caret |
| `[[` | Link picker while typing |
| `Ctrl+Shift+H` | Highlight (yellow) |
| Click a link | Open (note in same tab, web link in browser) |
| `Ctrl+Click` / middle click | Open note in new tab |
| `Alt+←` / `Alt+→` (mouse buttons 4/5) | Back / forward in this tab |
| `Ctrl+V` | Paste image from clipboard |

Markdown rendering:

- Formulas: `$x^2$` is an inline formula, `$$` on its own lines is a block formula. Click a formula to edit its source, `Enter` closes it (`Ctrl+Enter` in a block formula). Prices like `$5 and $10` stay text.
- Pasting an AI answer (ChatGPT, Claude): formulas, headings, lists, tables, code and links arrive as clean Markdown. Chat code-block headers and copy buttons are removed. Pasting into code stays verbatim.
- Code blocks are colored for 19 languages. Unknown languages stay uncolored.
- Mermaid diagrams: fenced `mermaid` code blocks render offline in the editor (theme-aware, click to edit the underlying code, quiet `Diagramm-Syntaxfehler` hint on invalid or empty source) and export as static inline SVGs in HTML and PDF without adding JavaScript to exported files.
- Callouts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]` and others) are shown as boxes with an icon. An empty title shows a German default title (display only).
- Tables: GFM tables with a single-paragraph header row and body cells. `Enter` moves to the cell below, `Tab` moves across cells or adds a row at the end, right-clicking a cell (links keep precedence) opens the table context menu, and the command palette (`Ctrl+Shift+P`, `Tabelle` group) provides row, column, alignment, and delete actions. Multi-line pastes into a single cell are joined with spaces so cells never insert `<br>`.
- Footnotes (`[^a]`) show a number. The numbers are display only, the file keeps your labels.
- Emoji shortcodes (`:smile:`, `:white_check_mark:`, `:rocket:` and ~160 common shortcodes) render as inline emoji in the editor and in HTML/PDF export, while the file keeps the `:shortcode:` syntax unchanged. Unknown shortcodes, times, URLs, code, and math stay literal text.
- Raw HTML in a note is shown as text and saved unchanged. It is never rendered.

Links are standard relative Markdown links (`[Todo](../Work/Todo.md)`). They are updated automatically when notes or folders are renamed or moved. Broken links are shown dashed. Notes with incoming links show a quiet collapsible "Verlinkt von …" footer below the text (hidden when empty and in focus mode); `Ctrl+Shift+P` → "Rückverweise …" also lists them from anywhere.

- Dump lists: a note with `dump: true` in its frontmatter is a dump list. One note with `dump: global` is the general list, shown as `Allgemein`. `Ctrl+Alt+N` opens a small capture window: type a thought, press `Enter`, and it is added as `- [ ] <text>` to the chosen list. `Ctrl+M` or the microphone button toggles local dictation (requires a local `whisper-cli` or `whisper` binary and model on `PATH` or configured under `dictation` in `%APPDATA%\Hushmark\config.json`, or `HUSHMARK_WHISPER_MODEL`, with no API key and no `ffmpeg`). `Tab` / `Shift+Tab` (or the down / up arrow) switch the list, `Esc` closes without saving (or cancels an active recording without closing). The main window does not open. If no general list exists, the first capture creates `Inbox/Allgemein.md`. To make a project list, right-click a folder → "Dump-Liste hier anlegen". Checking an entry in a dump list moves it to the `## Erledigt` section at the bottom (one undo step); unchecking it there moves it back. To tidy open items with your local `claude` CLI (`HUSHMARK_CLAUDE_BIN` optional), use `Ctrl+Shift+P` → "Dump-Liste aufräumen …" or right-click a dump list in the explorer: a diff modal previews the changes while keeping frontmatter and `## Erledigt` untouched. If you click away from the capture window, your text and list choice are kept as a draft.
- Tray menu: Öffnen, Schnell erfassen (Ctrl+Alt+N), Neue Notiz in Inbox, Notizordner im Explorer öffnen, Mit Windows starten, Beenden.
- Closing the window keeps Hushmark running in the system tray. Quit via right-click on the tray icon → Quit.
- Autostart: Hushmark starts hidden in the tray at login so `Ctrl+Alt+N` always works.
  Turn it off via right-click on the tray icon → "Start with Windows".
- Theme: switch between System (default), Light, and Dark in the command palette (`Ctrl+Shift+P` → "Design: Dunkel" / "Design: Hell" / "Design: System") or from the folder menu at the bottom of the sidebar ("Darstellung"). Both the main window and Quick Capture follow immediately.
- Export: export any note as a self-contained HTML file (with embedded local images and KaTeX fonts) or A4 PDF, or export an entire folder (or the whole notes folder) as a linked HTML directory tree with a table of contents or a single merged A4 PDF via the command palette (`Ctrl+Shift+P`) or by right-clicking a note, folder, or empty area in the explorer.
- Templates: arrow next to "New note" → pick or edit a template.
  Placeholders: `{{date}}` `{{time}}` `{{title}}` `{{cursor}}`.
- Claude: a local MCP server and a Claude Code skill let Claude (Claude Code and Claude Desktop, subscription, no API key) search and read notes, append to dump lists and create notes. Setup: [docs/claude-integration.md](docs/claude-integration.md).
- Web clipper: a Chrome/Edge Manifest V3 extension and local Native Messaging host clip web links, notes, and optional local Claude summaries into dump lists, with an offline retry queue. Setup: [docs/web-clipper.md](docs/web-clipper.md).
- Logitech MX Master 4: Logi Options+ bindings, CLI `--action` triggers (`capture`, `capture:<list>`, `open-today`, `focus-mode`, `where-was-i`, `inbox-triage`) over the single-instance named pipe, and a C# .NET 10 Logi Actions SDK plugin scaffold. Setup: [docs/mx-master-4.md](docs/mx-master-4.md).
- Version history (last 20 states, at least 5 min apart): `<notes folder>\.notes\history\<id>\`.

## Development

Requires **Node.js 22.12 or newer**.

```bash
npm ci                                  # install exact versions from package-lock.json
node node_modules/electron/install.js   # once: download the Electron binary
npm run dev                             # run with live reload
npm test                                # unit tests (file system, Markdown round-trip, config)
npm run build && node scripts/e2e.mjs   # UI test against the real app
                                        # (build also creates out/mcp/hushmark-mcp.mjs and out/clipper/hushmark-clipper-host.mjs)
npm run dist                            # build the installer into dist\
```

## Project layout

| Path | Content |
|---|---|
| `src/main/vault.ts` | All file operations (no Electron, fully tested) |
| `src/main/atomic.ts` | Safe writes (temp → fsync → rename) |
| `src/main/config.ts` | App settings in `%APPDATA%\Hushmark\config.json` |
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

**Rule for changes:** unknown frontmatter fields and Markdown must always survive a save.
Run `npm test` before every editor change: the round-trip test protects existing notes.

See [SPEC.md](SPEC.md) for the full specification and roadmap.

## Tech

Electron + TypeScript, editor built on [TipTap 3](https://tiptap.dev) with `@tiptap/markdown`, bundled with electron-vite.
