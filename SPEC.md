# Hushmark – Specification

A local, simple notes app for Windows. Notes are plain `.md` files.
Goal: help you keep focus and stay organized without getting chaotic.

---

## 1. Decisions (fixed)

| Topic | Decision |
|---|---|
| Editor | **WYSIWYG** (like Typora): Markdown characters hidden |
| File name | **= title**, renamed automatically when the title changes |
| Timestamps | **Created + modified** below the title, automatic, not editable |
| Links between notes | **Standard Markdown links**, relative, kept valid on rename/move. Web links clickable |
| Highlight | **`==text==`**, yellow only |
| Taskbar | App icon **+ tray icon + global shortcut for quick capture** |
| Storage | **One folder, freely chosen** (OneDrive allowed, no sync logic) |
| Tables | **Editable** via right-click menu and command palette, no toolbar button |
| Design | Light and dark mode (System / Light / Dark), modern, 1 accent color |
| Tech | **Electron + TypeScript** (instead of Tauri: Rust/MSVC were missing), editor: TipTap 3 with `@tiptap/markdown` |

---

## 2. File format

```markdown
---
id: 01JC8ZK4M2X7Q9
title: Meeting with Team Alpha
created: 2026-11-06T14:32:00+01:00
updated: 2026-11-06T15:10:00+01:00
template: meeting
schema: 1
---

## Agenda
- [ ] Discuss budget
- **Important:** ==Deadline Friday==

![Sketch](_assets/2026-11-06-143512-sketch.png)
```

- **Frontmatter** = metadata. Not shown as text in the app.
- **`id`** (ULID) never changes. Tabs, history and future links refer to the ID, not the name.
- **`dump`** (optional): `true` marks a dump list, `global` marks the general list (`Allgemein`). Only quick capture and the Erledigt move look at it. Hushmark never adds the flag to an existing note.
- **Unknown frontmatter fields and Markdown elements are preserved unchanged on save.**

**Markdown kept as written.** The editor renders most standard Markdown, but the file keeps what you wrote:
- Raw HTML (blocks, including `<details>` up to its closing tag, and inline tags) is shown as text and saved verbatim. It is never rendered.
- Footnotes (`[^a]` and `[^a]: text`) stay in place with their labels. A footnote definition with several paragraphs is kept as raw text.
- Emoji shortcodes (`:smile:`, `:white_check_mark:`, `:rocket:` and ~160 common GitHub/Slack shortcodes) render as inline emoji in the editor and in HTML/PDF export, and always save back as `:shortcode:` without converting to raw Unicode. Unknown shortcodes, times (`12:30:00`), URLs, namespaces (`std::vector`), code, math, and raw HTML stay untouched plain text.
- `~x~` stays literal (no rendered subscript) and `[[…]]` is not escaped.
- Brackets in text (`[1]`, `a[i]`, `[Option]`) stay bare. A backslash is added only where bare brackets would read back as something else: `]` before `(` or `[`, `[` before `^`, a line that would read as a link definition, a checkbox at the start of a bullet item, a label that matches a link definition in the file. Bracket escapes the file already has are kept.
- Link reference definitions (`[1]: https://… "Title"`) are kept in place, byte for byte, shown as raw text. Links that use them save inline; the definition stays.
- Bare web addresses (`https://…`, `www.…`) and bare e-mail addresses (`hans@example.com`) stay bare as typed; `<hans@example.com>` normalises to `hans@example.com`.
- A heading that starts a list item (`- # H`) stays a heading in the item. A rule after item text keeps its blank line. A setext heading inside an item saves as ATX (`- ## a`); a heading never stores a line break (lines are joined with a space).
- Numeric ordered lists keep start `0` (`0. a`) and the `)` delimiter (`1) a`). Item lines after a line that blocks lazy continuation (such as `#tag`) keep the item indent so they stay in the item. A lone `&nbsp;` paragraph between two top-level lists is kept so the lists stay separate.
- Callout markers (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]` and so on) are saved as written. The German default title for an empty title is display only and never written.
- Code language tags (`python`, `ts`, …) are kept, also for languages without colors and for `mermaid` / `Mermaid` diagram fences.
- Formulas are saved in the form they were loaded in. `\( \)` and `\[ \]` inside a file are kept as written (escaped text, not converted). On paste they become formulas (`$…$`, `$$…$$`).
- A single-line `$$x$$` is inline math with `$$` delimiters, shown as a block when it is alone in its paragraph. A formula directly followed by a digit is saved as `$$x$$2`.
- Price rule: inline math needs a closing `$` on the same line and no space right inside the delimiters. A digit right after the closing `$` also makes it text. `$5 and $10` stays text.
- Known normalisations on save (no characters are lost): blank lines between a list item and a following block (quote, code, formula) are dropped, and continuation indentation in ordered lists is normalised.

### Folder structure

```
<notes folder>/
├─ Work/
│  ├─ Alpha/
│  │  ├─ Meeting with Team Alpha.md
│  │  └─ _assets/            ← images of the notes in this folder
│  └─ Todo.md
├─ Inbox/                    ← target of quick notes
├─ .templates/               ← templates (plain .md files)
└─ .notes/
   ├─ history/               ← version history
   ├─ semantic-index.json    ← local semantic search cache (can always be rebuilt)
   └─ config.json            ← settings (can always be rebuilt)
```

`_assets`, `.templates` and `.notes` are hidden in the explorer.

### File name rules

1. File name = title, sanitized
2. Forbidden characters `< > : " / \ | ? *` → removed; trailing dot/space → removed
3. Reserved names (`CON`, `NUL`, `COM1`…) → `_` appended
4. Collision in the same folder (case-insensitive) → `Name (2).md`
5. Empty title → `Unbenannt.md`; path > 240 characters → title shortened in the name

---

## 3. Data safety

1. **Autosave** 500 ms after the last keystroke + on tab switch, focus loss, close
2. **Atomic writes**: temp file → `fsync` → rename. Never half-written files
3. **Windows shutdown** (`WM_QUERYENDSESSION`) → save everything immediately
4. **Version history**: last 20 states per note in `.notes/history/<id>/`
5. **Delete** = Windows recycle bin, with a confirmation showing the contents ("Folder X with 12 notes")
6. **Single instance** (via named pipe `\\.\pipe\hushmark-<sha1(userData)>`, not Electron's lock, which can stay stuck after a crash): a second start sends `'show'` (bringing the existing window to the front) or a newline-delimited JSON action `{"type":"action","action":"<spec>"}\n` (4 KB line cap, single-line JSON ack) when started with `--action <spec>`
7. **File watching**: external change → reload; conflicting change → ask
8. **Opt-in Backup & Safe Restore**: disabled by default (`enabled: false`). Creates verified UTF-8 `.zip` snapshots (or optional AES-256-GCM `.hmbackup` envelopes using `scrypt`) with `manifest.json` (SHA-256 per file) into a local/USB/cloud-synced folder, a Synology SMB UNC share (`\\NAS\share\...`), or a Synology WebDAV HTTPS endpoint. Excludes rebuildable caches (`.notes/semantic-index.json`, `.notes/config.json`, `*.tmp`, symlinks); optionally includes `.notes/history/`. Supports manual, on-quit, and daily schedules with dirty-check skips, retention pruning (default 14, only after a new snapshot succeeds), calm offline status (`idle`/`ok`/`offline`/`error`), DPAPI-encrypted secrets (`safeStorage`), and Safe Restore that only extracts into a new or empty folder after verifying every SHA-256 hash.

Target: on crash/power loss at most ~0.5 s of typing lost, never a broken file.

---

## 4. Interface

```
┌──────────────────────────────────────────────────────────────┐
│ B I S │ H1 H2 H3 │ • 1. ☑ │ <> {} │ ❝ 🔗 🖼 ─ │ 🖍              │ Toolbar
├────────────┬─────────────────────────────────────────────────┤
│ 🔍 Search   │ [Meeting Alpha ×] [Groceries ×]                 │ Tabs
│ ▾ Work     ├─────────────────────────────────────────────────┤
│   ▸ Alpha  │   Meeting with Team Alpha                       │
│   • Todo   │   06.11.2026, 14:32 · modified 15:10            │
│ ▸ Inbox    │                                                 │
│ + Note ▾   │   ## Agenda …                           ✓ saved │
└────────────┴─────────────────────────────────────────────────┘
```

### Explorer
- Tree: folders first, then alphabetical
- Drag & drop to move (notes + folders)
- Right-click: New note · From template · New folder · Rename · Delete · Show in Explorer
- Moving a note moves its images and updates image paths

### Tabs
- `Ctrl+Tab` switch · `Ctrl+W` / middle click close
- Open tabs are restored on start

### Toolbar
| Group | Buttons | Shortcuts |
|---|---|---|
| Text | Bold, italic, strikethrough, highlight | `Ctrl+B/I/Shift+S/Shift+H` |
| Headings | H1, H2, H3 | `Ctrl+1/2/3` |
| Lists | Bullet, numbered, checklist | `Ctrl+Shift+8/7/9` |
| Code | Inline code, code block | `Ctrl+E`, `Ctrl+Alt+C` |
| Insert | Quote, link, image, divider | `Ctrl+Shift+B` (quote), `Ctrl+K` (link) |

Toolbar tooltips and the command palette read titles and shortcuts from `src/renderer/src/commands.ts`.

Back and forward arrows sit at the left end of the toolbar. The link button and `Ctrl+K` open the link picker.

Markdown shortcuts while typing: `# ` → H1, `- ` → list, `[] ` → checkbox, `` ` `` → code.

### Markdown rendering
- **Formulas:** `$…$` inline, `$$…$$` as a block, drawn with KaTeX (bundled, no network). Click a formula to edit its source: `Enter` closes it (`Ctrl+Enter` in a block formula), arrow keys leave it at its edges. A changed source that would not load back as a formula (a `$` without `\` before it) keeps the field open, marked invalid; an unchanged source always closes. On window close such a source is kept as text right after the formula. A multi-line paste into an inline source is joined into one line, `%` comments dropped.
- **Callouts:** `> [!NOTE]` and the other kinds show a box with an icon and a title. An empty title shows a German default title (display only). The title stays one line.
- **Footnotes:** reference and definition show a number. The numbers are display only. `Enter` in a footnote definition inserts a line break.
- **Tables:** GFM tables with one single-paragraph header row and body cells, no toolbar button. `Enter` moves to the same-column cell in the next row (`Shift+Enter` and `Ctrl+Enter` are ignored so cells never insert `<br>`). `Tab` moves across cells and adds a row after the last cell (preserving column alignment). Right-clicking inside a cell (links keep precedence) opens the context menu, and the command palette exposes the `Tabelle` group (rows, columns, left/center/right alignment, delete). Unavailable edits (such as deleting or inserting above row 0, or deleting the last column) are hidden.
- **Emoji shortcodes:** recognized `:shortcode:` tokens render as inline emoji (with `:shortcode:` tooltip) on load and while typing outside code, math, and URLs, and always serialize back as `:shortcode:`.
- **Raw HTML:** shown as text, block and inline, kept verbatim.
- **Code colors:** 19 languages are colored with the design tokens. Unknown languages get no colors.
- **Mermaid diagrams:** fenced code blocks tagged `mermaid` (case-insensitive, exact fence tag casing kept on disk) render offline as theme-aware diagrams (display only) using bundled Mermaid (`securityLevel: 'strict'`, `startOnLoad: false`, `htmlLabels: false`). Click a diagram to edit its ProseMirror code directly (native undo, paste, autosave); leaving the block or pressing `Escape` returns to the preview. Invalid or empty source shows the code plus a quiet hint `Diagramm-Syntaxfehler`.
- **Paste rules:** HTML wins when it has a TeX annotation or rich structure (headings, lists, tables, bold or italic, code, links). Otherwise the text is read as Markdown if it looks like Markdown (including `\( \)` and `\[ \]` formulas), otherwise it is pasted as plain text. Pasting into code (block or inline) stays verbatim; in inline code, line breaks become spaces. Pasting into a heading or into a table cell joins lines and breaks with spaces so headings and cells stay one line without `<br>`; pasting an HTML table across grid cells keeps the table structure. Chat code-block headers and copy buttons are removed; a `<pre>` with several `<code>` elements keeps all of them. Prices like `$5` stay text. Pasted inline TeX that would not load back as a formula after a save stays as its TeX source in plain text; multi-line inline TeX is joined into one line with `%` comments dropped.

### Links
- URLs, `www.` addresses and e-mail addresses are detected automatically; plain addresses stay plain in the file
- Link picker: `Ctrl+K`, the link button, or `[[` while typing. Search notes by title, or type a web address
- Written as standard relative Markdown links (`[Todo](../Work/Todo.md)`). Umlauts stay readable in the `href`. Links from other editors are read too (`<Work/My note.md>`, vault-root paths)
- Click opens a note in the same tab (web link: browser). `Ctrl+Click` or middle click opens a note in a new tab. One tab per note: if the note is already open, any click switches to it
- `Alt+←` / `Alt+→` and mouse buttons 4/5 go back / forward within the tab
- Right-click on a link: open, open in new tab, edit, remove, copy address
- Links to missing or ambiguous notes are shown dashed and muted
- Renaming or moving a note or folder rewrites the affected links in other notes (history snapshot first, `updated` unchanged)

### Backlinks
- Derived purely from standard Markdown links in the vault using the same link scanner and resolver as Links (F1). Note files, frontmatter, editor state, and undo history are never modified
- Shown as a quiet collapsible footer below the editor body (outside the ProseMirror DOM). Hidden when a note has 0 backlinks, on template tabs, and on missing tabs
- Collapsed by default when opening or navigating to a note (`Verlinkt von 1 Notiz` / `Verlinkt von N Notizen`). Preserves its expanded state across live updates of the same note and auto-collapses if the count drops to 0
- Each entry represents one linking note (deduplicated to the first matching link), showing its title, folder path, and an optional 1-line cleaned context snippet (omitted if the line holds only the bare link). Self-links and templates/hidden folders are excluded. Entries are sorted in German locale by title, then path
- Click opens the linking note in the same tab (pushing onto tab history so `Alt+←` returns, or switching to an existing tab if already open). `Ctrl+Click` or middle click opens it in a new tab
- Hidden in Focus mode. The command palette offers `nav.backlinks` ("Rückverweise …", group Navigation) to search and jump to backlinks from anywhere, including Focus mode (`Ctrl+Enter` / `Ctrl+Click` opens in a new tab; shows "Keine Rückverweise" when none exist)
- Indexed lazily in the main process on first request and updated incrementally on saves, renames, moves, deletes, and file-watcher changes

### Export (PDF and HTML)
- Single-note export to standalone `.html` or `.pdf` (A4, always light-mode paper styling independent of Dark Mode), plus folder export (HTML directory tree or single merged A4 PDF)
- Triggered from the command palette (`note.exportPdf` "Als PDF exportieren …", `note.exportHtml` "Als HTML exportieren …", `folder.exportPdf` "Ordner als PDF exportieren …", `folder.exportHtml` "Ordner als HTML exportieren …", group Notiz) or by right-clicking any note, folder, or the explorer empty area (vault root). Templates (`.templates/`) are excluded and the toolbar stays untouched
- Before exporting an open tab or folder, pending formula fields, DOM edits, pending title renames, and unsaved edits are flushed (3-pass folder flush so link rewrites settle); clean notes are never written to disk (`mtimeMs` unchanged)
- Save/open dialogs default to the user's Documents folder (remembering the last export directory in memory for the session) and write atomically; canceling is silent. Folder export rejects target paths inside or equal to the notes folder and rejects empty folders before opening a dialog
- Rendered in the main process using the same syntax scanners, KaTeX, and 19 highlight.js languages as the editor, without ProseMirror artifacts or pseudo-element text that breaks PDF selection. When a note or folder contains non-empty Mermaid blocks, light-mode SVGs are pre-rendered once in a locked-down hidden `BrowserWindow` (sandboxed, ephemeral session blocking all network and non-allowed file requests, timeout guard) and embedded as sanitized `<figure class="mermaid-diagram">` elements (falling back to `<pre><code class="language-mermaid">` on invalid syntax), keeping exported HTML static and free of JavaScript. Zero Mermaid blocks trigger no extra window.
- Standalone `.html` files inline local vault images (base64 data URLs with symlink and 25 MB guards) and KaTeX CSS/WOFF2 fonts (only when the note contains math); raw HTML is escaped, link reference definitions resolve and are omitted from reader output, relative `.md` links render as `.note-link` spans, and disallowed URL schemes are stripped
- Folder HTML export creates a fresh `<folder>-export` subfolder with a root `index.html` (or `_index.html` on collision) table of contents, mirrors subfolders in German-collated book order (direct notes before subfolders, empty subfolders omitted), rewrites intra-folder `.md` links to relative `.html` hrefs using the full-vault index so ambiguous bare links stay `.note-link`, and keeps every note self-contained
- Folder PDF export merges up to 250 notes (128 MB HTML cap) into a single A4 PDF with cover header, clickable table of contents, PDF document outline, page-broken sections with folder breadcrumbs, per-note footnote prefixes, intra-PDF cross-note links, and page-number footers
- PDF export prints through a locked-down hidden `BrowserWindow` (`javascript: false`, `sandbox: true`, ephemeral session blocking all network and non-temp file requests)

### Images
- Insert via `Ctrl+V` (screenshot) or drag & drop
- Stored in `_assets/` in the note's folder, named `YYYY-MM-DD-HHMMSS-<name>.png`

### Templates
- `.md` files in `.templates/`, editable in the app
- Placeholders: `{{date}}` `{{time}}` `{{title}}` `{{cursor}}`
- Picked from the dropdown next to "+ Note"

### Tray & quick capture
- Window X → app keeps running in the tray; quit via tray menu
- Global shortcut `Ctrl+Alt+N` opens a small capture window (560 × 96 px), also while the main window is hidden. The main window never appears or takes focus. Focus returns to the previous program when the window closes.
- Keys: `Enter` appends the text and closes (empty input just closes), `Esc` closes without saving, `Tab` / `ArrowDown` next list, `Shift+Tab` / `ArrowUp` previous list. `ArrowLeft` / `ArrowRight` move the text cursor. The input is a single line.
- Lists offered: every note with `dump: true` or `dump: global` in the notes folder. The global list is first and preselected, always labelled `Allgemein`; the others follow, most recently used first. Only a restored draft preselects another list.
- Global list: the note with `dump: global`, wherever it lives (first by path if several). If none exists, the first capture creates `Inbox/Allgemein.md` with `dump: global`.
- Labels: the name of the folder containing the list. If two lists share a folder name, the label becomes `Folder / Note title`.
- Entry format: `- [ ] <text>`, written as typed, inserted after the last open entry (before `## Erledigt` if present, otherwise at the end of the note). Writes are atomic and history snapshots keep working.
- A list open in a tab (clean or with unsaved edits) shows the new entry and keeps the user's edits; no "changed outside" notice appears.
- Clicking away hides the window and keeps text and list as a draft in the app config; the next `Ctrl+Alt+N` restores it. `Esc` and a successful `Enter` clear the draft.
- Dictation: clicking the microphone button (`#capture-mic`) or pressing `Ctrl+M` toggles local speech-to-text (`idle`, `recording`, `transcribing`). The capture renderer records 16 kHz mono WAV in TypeScript and sends up to 10 MB via `capture:transcribe` to the main process (`media` permission is granted strictly to `capture.html`). Main runs a local `whisper-cli` or `whisper` binary (`config.dictation` or auto-detected on `PATH` with models in `HUSHMARK_WHISPER_MODEL`, `%LOCALAPPDATA%\whisper\`, or `~/.cache/whisper/`, `windowsHide: true`, 30 s timeout, zero API keys, zero `ffmpeg`) and inserts the transcript at the caret, scheduling a draft save. `Esc` while recording cancels without closing; `Enter` while recording stops and transcribes without submitting; `blur` stops and discards the microphone stream cleanly.
- Explorer: right-click a folder → "Dump-Liste hier anlegen" creates a note `Dump` with `dump: true` and opens it. If the folder already has a dump list, that one opens.
- In dump lists only: checking an open entry moves it, with nested items, to the end of the `## Erledigt` section at the bottom (heading created if missing). Unchecking an entry there moves it back to the end of the open entries. Each move is one undo step.
- Local AI tidy-up (dump lists only): the command palette (`dump.tidy` "Dump-Liste aufräumen …", group `Notiz`, active dump-list tab only) and the explorer note context menu ("Dump-Liste aufräumen …") flush open tab edits, split the body at the last `## Erledigt` outside code fences, and send only the open section via `stdin` to the local `claude` CLI (`-p --no-session-persistence --tools "" --output-format text`, `windowsHide: true`, 45 s timeout, 2 MB buffer, overridable with `HUSHMARK_CLAUDE_BIN`). Empty open sections skip calling `claude`. A cancelable progress dialog (`Esc` or `Abbrechen` aborts the process) is followed by a before/after diff modal (`max-width: 640px`, displaying "Frontmatter und „Erledigt“ bleiben unverändert."). Applying verifies a SHA-256 `baseHash`, writes an unconditional history snapshot first, preserves frontmatter bytes (`splitFrontmatter` + `setUpdatedLine`) and `## Erledigt` byte-for-byte, writes atomically, updates `known`, and cleanly reloads an open tab.
- Tray menu: Öffnen · Schnell erfassen · Neue Notiz in Inbox · Notizordner im Explorer öffnen · Mit Windows starten · Beenden

### Claude integration
- A local stdio MCP server (`out/mcp/hushmark-mcp.mjs`, shipped as `resources/mcp/hushmark-mcp.mjs`) lets Claude Desktop and Claude Code work with the notes folder. No API key, no network, no open port. A Claude Code skill (`integrations/claude/skills/hushmark`) teaches the file conventions. Setup: `docs/claude-integration.md`.
- Notes folder: `--vault <path>`, then `HUSHMARK_VAULT`, then `vaultPath` in `%APPDATA%\Hushmark\config.json`, then the old `%APPDATA%\Notizen\config.json`. The server never creates the folder and never writes the app config.
- Paths are relative to the notes folder. Segments starting with `.` and `_assets` are refused.

| Tool | Does |
|---|---|
| `list_folder` | Folders and notes directly in a folder |
| `search_notes` | Title matches first, then full text |
| `read_note` | Title, dates, dump kind, Markdown body |
| `list_dump_lists` | Dump lists, `Allgemein` first |
| `append_to_dump_list` | One `- [ ] <text>` entry, same rules as quick capture |
| `create_note` | New note with title and body |

- Not supported: delete, rename, move, edit of existing notes, appending to ordinary notes.
- Writes use the same atomic write and history snapshot as the app. An append changes only the entry line and `updated:`.
- Caveat: if the target note is open in a tab with unsaved edits, the user's version wins and Claude's version stays in history (toast in the app). A clean tab reloads.

### Web clipper
- A Chrome/Edge Manifest V3 extension (`integrations/chrome-clipper`) connects to a local stdio Native Messaging host (`out/clipper/hushmark-clipper-host.mjs`, shipped as `resources/clipper/hushmark-clipper-host.mjs`) registered per user under `HKCU` via `integrations/chrome-clipper/install-windows.ps1` (`ch.glm.hushmark.clipper`).
- Framing: 4-byte `UInt32LE` length-prefixed UTF-8 JSON over stdio (max 4 MB incoming, max 1 MB outgoing, zero `console.log` to stdout). Supports `ping`, `list_lists`, and `clip`.
- URLs and formatting: accepts only `http:` and `https:` schemes, escapes `[` / `]` in titles and `(` / `)` / spaces in URLs, and formats dump entries as `[Title](url)` or `[Title](url) · note`.
- Popup (`popup.html`, `popup.css`, `popup.js`): styled with light and dark CSS tokens, matches Quick Capture chooser keys (`Tab`/`Shift+Tab`/`ArrowUp`/`ArrowDown` to switch dump lists, `Enter` to hand off to `background.js`, `Esc` to close), and includes an optional Claude summary toggle.
- Service worker (`background.js`): persists submitted clips and context-menu captures ("Seite in Hushmark merken", "Link in Hushmark merken", "Auswahl in Hushmark merken") in a `chrome.storage.local` offline retry queue before sending to the native host, retrying on startup and popup open.
- Optional Claude summary (`src/clipper/summarize.ts`): invokes local `claude -p` over `stdin` (`cwd: os.tmpdir()`, `windowsHide: true`, 45 s timeout, zero API keys), creates a Markdown summary note in the target dump list's folder, and links it from the dump list via `noteHref`. If summarization fails, the plain link entry is saved with a warning so no clip is lost. Setup: `docs/web-clipper.md`.

### Search
- `Ctrl+P`: open note by title or folder path. With an empty query it shows recent notes and favorites
- `Ctrl+Shift+F`: full-text search across note titles, folder paths, and bodies
- `Semantisch` chip (`Tab` cycles `Titel` -> `Volltext` -> `Semantisch` -> `Titel`, or command palette `nav.semanticSearch` "Semantische Suche …"): local offline meaning-and-concept search across titles, folders, headings, and ~40 to 500 character Markdown-cleaned passages
- Semantic matching applies DE/EN diacritic/`ß` folding, `ae`/`oe`/`ue` normalization, lightweight DE/EN rule-based stemming, query stopword filtering (falling back to all terms when all query words are stopwords), curated DE/EN synonym clusters (1.0 original stem weight, 0.45 synonym weight), and German compound matching. Results rank via BM25 (`k1=1.2, b=0.75`), TF-IDF cosine similarity, phrase/proximity bonuses, and title/heading/folder boosts normalized to a 0 to 100 score, selecting the best passage per note
- Semantic hits render title, folder path, percentage score (`.hit-score`), optional heading breadcrumb (`.hit-heading`), and a highlighted passage snippet (`.hit-snippet.semantic`). Indexed lazily in `.notes/semantic-index.json` with `mtimeMs`/`size` diffing and updated incrementally without ever modifying `.md` files
- Matching in `Ctrl+P` and `Ctrl+Shift+F` is multi-term (every whitespace-separated term must match) and case-, accent-, and `ß`-insensitive (`ubersicht` finds "Übersicht", `strasse` finds "Straße")
- Deterministic 5-tier ranking with German locale tie-breaking: exact title > title prefix > all terms in title (contiguous phrase > word boundary > earlier position) > title/folder + body > body-only (contiguous phrase > tight multi-term span within 120 characters > word start)
- Full-text body hits show a ~140-character plain-text snippet anchored on the tightest match cluster with Markdown markers stripped and links unwrapped (title-only hits omit the snippet). Matching terms are highlighted with `<mark>` in titles, folder paths, and snippets

### Recently opened and favorites
- `Ctrl+P` with an empty query lists two sections. "Zuletzt geöffnet": up to 8 notes, most recent first, without the note in the active tab (so `Ctrl+P`, `Enter` goes back to the previous note). "Favoriten": all favorites not already listed above, in the order they were added. Every favorite row shows a star, in both sections. Section headers cannot be focused: `↑` / `↓` and `Enter` work over the note rows only. Each row shows title and folder like a search hit
- With no recent notes and no favorites the box shows the placeholder "Titel eingeben …". Typing a query gives the normal title search, `Volltext` is unchanged
- A note counts as opened when it becomes the active tab: tab click, `Ctrl+Tab`, a link in the same tab, back/forward, a new note, the restored active tab at start. Background tabs restored at start do not count. Template tabs and notes without an id never count. Recording the note already at the top changes nothing
- Sidebar: a "Favoriten" block between the new-note buttons and the tree, only while at least one favorite exists. Rows look like tree note rows with a star. Click opens the note, the active note is highlighted, right-click offers "Öffnen" and "Aus Favoriten entfernen". The block is at most a third of the viewport high and scrolls inside
- Toggling: explorer note menu ("Zu Favoriten" / "Aus Favoriten entfernen"), command `note.favorite` in the palette (needs an active note). The palette command `nav.recent` ("Zuletzt geöffnet …") opens `Ctrl+P` with an empty query. There is no extra shortcut
- Storage: `UiState.recentNotes` (most recent first, at most 20) and `UiState.favorites` (order added, no cap) in the app config. Each entry is the note id plus the last known path as a hint. Both lists survive a change of notes folder
- Renaming or moving a note, in the app or outside it, keeps its entry, because entries follow the id. Deleted notes and notes from another folder are hidden everywhere, not removed from the list, so a note restored from the recycle bin comes back
- Note files never change: favorites are not frontmatter

### Command palette
- `Ctrl+Shift+P` opens it from anywhere in the main window, editor focused or not. It does nothing while another overlay (search, link picker, dialog) is open. Pressing it again closes it
- Keys: typing filters. `↑` / `↓` move the focus and wrap. `Enter` runs the focused command. `Esc` closes without running. A click on a row runs it. `Tab` does nothing. Other app shortcuts are ignored while it is open, but characters typed with `AltGr` (`@`, `{`, `[` and so on) still reach the input
- Matching is case- and accent-insensitive (`loschen` finds "Löschen"). Every space-separated term must match the title or a keyword (English keywords included), as a substring or as the start letters of words (`nn` finds "Neue Notiz")
- Order with an empty query: the 5 most recently used commands, then all commands in the groups Notiz, Navigation, Format, Einfügen, Tabelle, App. With a query: title starts with it, a title word starts with it, substring in the title, keyword match, word-start letters. Ties go to recent use, then to list order
- Each row shows icon, title, group and shortcut. Commands that cannot run now (for example formatting with no note open, or "Zurück" without history) are hidden, not greyed out
- "Neue Notiz aus Vorlage …" turns the same box into a second step that lists the templates plus "Neue Vorlage …"
- Recently used command ids are kept in the UI state (at most 20)
- Opening and closing the palette never changes a note: no edit, no autosave, undo history untouched
- The palette also offers "Tabelle", "Formel" and "Hinweisbox" (group Einfügen), the same commands as the slash menu

### Slash commands
- Trigger: typing `/` opens a menu at the caret. The `/` must be typed (not pasted, not an IME composition), the selection must be empty, and the character before it must be the start of the block, a space, a tab, a non-breaking space or a line break. So `https://`, `1/2` and `a/b` never open it. It works in paragraphs and headings, not in code blocks, tables, callout titles or footnotes, and not with a code mark active
- Commands, in this order: Überschrift 1, Überschrift 2, Überschrift 3, Aufzählung, Nummerierte Liste, Checkliste, Zitat, Hinweisbox, Codeblock, Formel, Tabelle, Trennlinie, Link …, Bild …. Titles, icons and shortcuts come from the command registry
- The text after the `/` is the query and filters the list like the palette (case- and accent-insensitive, English keywords included: `/h2`, `/todo`, `/table`). With a query the best match comes first
- Keys: `↑` / `↓` move the focus and wrap. `Enter` runs the focused command; `Tab` keeps its normal job (indent in lists). `Esc` closes the menu and keeps `/query` as typed (it reaches the editor as usual while the menu is hidden); that `/` does not reopen the menu. A click on a row runs it, hovering does not move the focus, and the menu never takes focus from the note
- The menu closes silently, keeping the text as typed, when: a space follows the `/` directly (`Seite 1 / 2`), a space is typed and nothing matches, the query is longer than 30 characters, the `/` is deleted, the caret or selection leaves `/query`, the editor loses focus, the tab switches or closes, or the note is replaced. `Enter` with no match closes the menu and works as a normal `Enter`. While nothing matches the menu is hidden but still tracking, so `Backspace` can bring it back
- Running a command replaces `/query` in the same step as the command, so one `Ctrl+Z` restores `/query` and the previous block. Block commands act on the current block and remove a space (or tab, non-breaking space, hard break) directly before a `/query` that ends the block. Inserted blocks (table, divider, callout, formula) always remove those blanks directly before the `/` and directly after the query, so `foo /tabl bar` becomes `foo`, the table, `bar`. Link and image keep them. Table, callout and formula are not offered in the command palette while the caret is in a table cell, code block or callout title
- Table: 3 × 3 with a header row, caret in the first header cell. Hinweisbox: `NOTE` with an empty body, caret in the body. Formel: block formula, the source field opens right away; closing it while empty removes the formula, so an empty formula is never saved
- Link opens the link picker and Bild opens the file chooser. The chosen link or images replace `/query`. Cancel leaves `/query` as typed
- A command is hidden where it cannot run or would not survive save and reload. Hidden in list items: Überschrift 1-3, Trennlinie. Also in task items: Formel. Hidden in callout bodies: Trennlinie. Hidden in quotes: Zitat. Hidden in a heading: the command for the same level. A command that cannot run at the caret (dry run) is hidden too
- Opening, filtering and closing the menu never change the note: no edit, no autosave, no undo step

### Focus mode
- `Ctrl+Shift+D`, the focus icon at the right end of the toolbar, or the palette command `app.focusMode` ("Fokus-Modus" / "Fokus-Modus beenden") hides the sidebar, resizer, tab bar and toolbar. `Ctrl+P`, `Ctrl+Shift+F`, `Ctrl+Shift+P`, `Ctrl+Tab`, `Ctrl+W`, `Ctrl+N`, `Alt+←/→` and `/` keep working as usual
- While focus mode is active, a quiet "Fokus beenden" button sits in the top-right corner of the main area (faint at rest, full contrast on hover or keyboard focus). Plain `Esc` never exits focus mode
- Paragraph dimming is on by default in focus mode and dims everything except the current top-level block (or current top-level list item in bullet, numbered and task lists) to `--focus-dim-opacity`. Multi-block selections highlight all spanned blocks; focusing the title dims the body uniformly. The palette command `app.focusDim` ("Absatz-Fokus: an" / "Absatz-Fokus: aus", shown while focus mode is on) toggles dimming without leaving focus mode
- Optional typewriter scrolling is off by default and toggled via `app.focusTypewriter` ("Schreibmaschinen-Modus: an" / "Schreibmaschinen-Modus: aus", shown while focus mode is on). While active in focus mode, typing and keyboard navigation keep the caret line vertically centered in `.note-view` using instant scroll (never on mouse clicks, programmatic reloads, or while a `.math-source` input is focused), and `.note-page` gains `50vh` bottom padding so the last lines can scroll to the middle. It has zero effect outside focus mode
- Dimming uses a composite-only opacity transition and respects `prefers-reduced-motion: reduce`. Focus mode uses ProseMirror decorations and view-only scroll adjustments, and never modifies or saves note files
- Storage: `UiState.focusMode` (default `false`), `UiState.focusDim` (default `true`) and `UiState.focusTypewriter` (default `false`) survive restarts and vault switches; hiding the sidebar preserves the saved `sidebarWidth`

### CLI actions & Logitech MX Master 4
- `--action <name>` / `--action=<name>` triggers one of six actions directly in a running instance over the single-instance named pipe (returning `{"ok":true}\n` or `{"ok":false,"error":"..."}\n`), or handles it on cold start:
  - `capture` and `capture:<list>`: open Quick Capture (with `<list>` matched case-insensitively against dump list keys, `Allgemein`, and labels while preserving any draft text). On cold start these suppress the main window, just like `--hidden`
  - `open-today`: opens an existing note matching today's `DD.MM.YYYY` or `YYYY-MM-DD` date (filename or frontmatter title) or creates `Inbox/DD.MM.YYYY.md` from `Tagesnotiz`
  - `focus-mode`: shows the main window and toggles Focus mode
  - `where-was-i`: shows the main window and focuses the active tab's editor, opens the most recent existing note from `NoteMemory`, or opens Quick Open (`Zuletzt geöffnet`)
  - `inbox-triage`: opens the global dump list or creates `Inbox/Allgemein.md`
- Cold-start non-capture actions defer `app-action` IPC onto `did-finish-load` and queue in the renderer until startup tab restoration finishes
- Setup guide for Logi Options+ and Stage 3 haptics hardware verification: `docs/mx-master-4.md`; C# .NET 10 Logi Actions SDK plugin scaffold: `integrations/logi-actions/`

### Settings
- Opened from the gear button (`#settings-btn`) in `.sidebar-foot` next to `#vault-btn`, via `Ctrl+,`, or via the command palette (`app.settings` "Einstellungen …", group `App`)
- Accessible modal (`role="dialog"`, `aria-modal="true"`, `max-width: 720px`, `Tab`/`Shift+Tab` focus trap, `Esc` closes and restores focus without touching or dirtying open notes) with 4 tabs:
  - **Allgemein**: vault path (`Ordner wechseln …`, `Im Explorer zeigen`), theme (`System`, `Hell`, `Dunkel`), focus mode options (`Inaktive Absätze abdunkeln`, `Schreibmaschinen-Modus`), and Windows autostart (`Mit Windows starten`)
  - **Tastenkürzel**: live-searchable (`Filter …`, case-, accent-, and `ß`-insensitive) shortcut overview built from `COMMANDS` plus global, editor, and table shortcuts rendered with `<kbd>` chips
  - **Diktat & KI**: local Whisper dictation settings (`command`, `modelPath`, `language` persisted to `config.json`'s `dictation` block while preserving any custom `argsTemplate`) and local `claude` CLI tidy-up reference (`HUSHMARK_CLAUDE_BIN`)
  - **Integrationen**: concise local overview for Claude MCP, Chrome/Edge Web Clipper, and Logitech MX Master 4 (`--action` CLI / Actions Ring)

---

## 5. Design

- Theme modes: `system` (default, follows Windows), `light`, and `dark`. Switched via the command palette (`Design: System`, `Design: Hell`, `Design: Dunkel`) or the sidebar footer menu (`Darstellung`). Applied immediately via Electron `nativeTheme.themeSource` to the main window, Windows titlebar, native context menus, and Quick Capture window.
- Light mode: background `#FFFFFF`, explorer `#F7F7F8`, text `#1F2328`, accent `#3B6FE0`, highlight yellow `#FFF3A3`.
- Dark mode: background `#181A1F`, explorer `#13151A`, elevated surfaces `#20232A`, text `#E4E7ED`, accent `#7FAAFF` (solid buttons `#3563CC`), warm amber highlight `#483A14`. All foreground/background pairs meet WCAG 2.1 AA (>= 4.5:1).
- Font: Inter / Segoe UI Variable; code: Cascadia Code / Consolas.
- Text width max. 760 px, centered; corners 6–8 px; hardly any borders.
- All colors are defined as CSS variables in `src/renderer/src/styles.css` (`:root` and `:root[data-theme='dark']`).
- Storage: `UiState.theme` (default `'system'`) survives restarts and vault switches; switching themes never touches note files.

---

## 6. Maintainability

1. Files are the only source of truth; index/cache can be deleted anytime
2. Separate modules: `storage` · `explorer` · `tabs` · `editor` · `tray`
3. **Round-trip tests**: load sample notes → save → content must stay identical
4. `schema` in the frontmatter for future migrations
5. Unknown content (fields, Markdown syntax) is never discarded

---

## 7. Scope

### Version 1
1. Choose notes folder, explorer, tabs, WYSIWYG editor with toolbar
2. Full data safety (section 3)
3. Images, templates, title + timestamps, automatic file names
4. Tray, quick-note shortcut, search
5. Windows installer with icon
6. Links between notes (V2 feature F1)

### Later (V2+)
1. Favorites / recently opened
2. Edit tables
3. Dark mode
4. Export (PDF/HTML)
