# Export (PDF and HTML) - design

Status: approved 2026-12-01 (every design decision below is a manager call, settled after builder check) · Branch: `feature/export`

## Intent

Hushmark notes live as plain `.md` files with custom syntax extensions (KaTeX formulas, callouts, highlights, footnotes, syntax-highlighted code blocks, task lists, raw HTML displayed verbatim, and relative images in `_assets/`). Sharing a note outside Hushmark requires self-contained output that renders every Hushmark feature faithfully without needing Hushmark, network access, or separate asset folders, and without ever modifying or touching the source `.md` file.

## Goals and design decisions

### 1. Scope, entry points, and save flow

- **Manager call (v1 single-note scope):** Export a single note to standalone `.html` or `.pdf`. Defer folder or batch export (merged PDF with table of contents vs. file tree vs. ZIP, cross-note link rewriting, progress UI) to a separate follow-up item.
- **Manager call (exclude templates):** Templates under `.templates/*.md` contain placeholders (`{{date}}`, `{{cursor}}`) and are excluded via `hasNote` (`ctx.activeNote !== null`, matching `note.rename`, `note.delete`, `note.reveal`, `note.favorite`, and `note.dumpList`).
- **Manager call (calm UI entry points, zero toolbar bloat):**
  - Keep `#ribbon` strictly for navigation, formatting, save status, and focus mode (`tests/ribbon.test.ts` stays untouched).
  - Add Lucide `download` icon to `src/renderer/src/icons.ts`.
  - Add two commands to `src/renderer/src/commands.ts` (group `'Notiz'`, `available: hasNote`, no global shortcut so `Ctrl+P` remains Quick Open):
    - `note.exportPdf`: `'Als PDF exportieren …'`, icon `'download'`, keywords `['export', 'exportieren', 'pdf', 'drucken', 'print', 'speichern', 'save', 'teilen', 'share']`.
    - `note.exportHtml`: `'Als HTML exportieren …'`, icon `'download'`, keywords `['export', 'exportieren', 'html', 'web', 'seite', 'page', 'speichern', 'save']`.
  - Add `'Als PDF exportieren …'` and `'Als HTML exportieren …'` (with icon `'download'`) to the Explorer note context menu (`src/renderer/src/explorer.ts` `noteMenu`, in a separated section above `'Löschen'`). Works on any note in the tree (active tab, background tab, or closed).
- **Manager call (save dialog and feedback):**
  - Trigger `dialog.showSaveDialog(win!, ...)` in the main process (`NotesApi.exportNote(path, format)` has no `targetPath` parameter, so the renderer cannot write to arbitrary paths).
  - Default folder: `lastExportDir || app.getPath('documents')` (never inside the vault by default, avoiding accidental OneDrive/vault pollution; `lastExportDir` is remembered in memory for the session).
  - Default filename: `sanitizeName(note.title || basename(note.path, '.md')) + (format === 'pdf' ? '.pdf' : '.html')`.
  - Filters: PDF uses `[{ name: 'PDF-Dokument', extensions: ['pdf'] }]`; HTML uses `[{ name: 'HTML-Dokument', extensions: ['html', 'htm'] }]`.
  - Write output via `atomicWrite(filePath, data)` (`src/main/atomic.ts`).
  - Cancel returns `{ ok: true, canceled: true }` silently (no toast). Success shows `'Als PDF exportiert'` or `'Als HTML exportiert'`. Errors show `'Export fehlgeschlagen: …'`.
  - Guard concurrent exports with a main-process `exporting` mutex (Builder Check #5) so rapid triggers never stack Save dialogs or collide on the shared PDF partition.

### 2. Shared pure modules and HTML rendering pipeline

- **Manager call (main-process pure Markdown-to-HTML pipeline + hidden `BrowserWindow.printToPDF`):**
  - Render directly from Markdown in the main process using `marked` v17, `katex`, `lowlight` (19 grammars), and Hushmark's shared syntax scanners, rather than scraping TipTap's live DOM. This works on closed notes, runs in pure Node unit tests, produces zero ProseMirror DOM artifacts (`contenteditable`, `.ProseMirror-separator`, `.math-source`, `.focus-active`, CSS pseudo-element titles/numbers that break PDF text selection, or `vault://` URLs), uses one rendering pipeline for both HTML and PDF, and adds zero `package.json` dependencies (`electron-vite` already bundles `devDependencies` into `out/main/index.js`).
- **Shared pure modules (zero duplicated logic):**
  - `src/shared/code-languages.ts`: 19 `highlight.js` grammars + `lowlight`, reused by `src/renderer/src/editor/nodes/code-highlight.ts` (which re-exports `LANGUAGES` and `lowlight` for existing tests) and `src/main/export-html.ts`.
  - `src/shared/note-meta.ts`: `formatMeta(created, updated)`, reused by `src/renderer/src/tabs.ts` and `src/main/export-html.ts`.
  - `src/shared/callout-meta.ts`: `CALLOUT_ICON_PATHS`, `CALLOUT_KIND_ICON`, `CALLOUT_KIND_LABEL`, `calloutDefaultLabel`, `calloutIconSvg`, reused by `src/renderer/src/icons.ts`, `src/renderer/src/editor/nodes/callout.ts`, and `src/main/export-html.ts`.
  - `src/shared/syntax/`: canonical source for `callout-scan.ts`, `math-scan.ts` (including `prevMathChar`, `texSpan`, `scanKeptEscape`), `footnote-scan.ts` (including `atTopLevel`, `itemFootnoteText`), `footnote-numbers.ts`, `html-scan.ts`, and `tilde-scan.ts` (`tokenizeTilde`). Thin re-exports stay in `src/renderer/src/editor/syntax/` so all existing editor imports and `tests/editor-roundtrip.test.ts` remain green and untouched.

### 3. Feature parity and Builder Check hardening in `src/main/export-html.ts`

- **Title and metadata:** Render `<header class="doc-header">` with `<h1 class="doc-title">` (when `note.title.trim()` is non-empty; untitled notes omit an empty `<h1>` while using `basename(rel, '.md')` for `<title>`) and muted `<div class="doc-meta">` via `formatMeta(note.created, note.updated)`. Never leak raw frontmatter fields (`id`, `schema`, `dump`, custom fields).
- **Math (KaTeX) and kept escapes (Builder Check #2 and #6):**
  - Port `texSpan` + `keptEscape` inline tokenizer and `prevMathChar` (`NEUTRAL = Set(['escape', 'keptEscape', 'inlineMath'])`) from shared `math-scan.ts`. Kept escapes `\$`, `\(`, `\)`, `\[`, `\]` render as their unescaped character; `\(…\)` and `\[…\]` TeX spans render verbatim inside `<span class="tex-source">`.
  - `scanInlineMath` and `scanBlockMath` preserve Hushmark's price rule (`$5 and $10` stays text).
  - Single-line `$$x$$` alone in its paragraph replaces `<p>` with `<div class="math-block">…</div>` inside `renderer.paragraph` (`tokens.length === 1 && tokens[0].type === 'inlineMath' && tokens[0].delim === '$$'`), never nesting `<div>` inside `<p>`.
  - Invalid LaTeX (`.katex-error` or thrown error, e.g. `\frac{1}`) falls back to escaped source text in `<span class="math-inline math-error">` or `<div class="math-block math-error">`.
- **Callouts (`> [!NOTE]` etc.):**
  - Custom `callout` block tokenizer using `parseCalloutMarker` + `calloutKind` (recursive for nested callouts, with `childTokens: ['titleTokens', 'tokens']`).
  - Renders `<div class="callout" data-callout="…"><span class="callout-icon"><svg …/></span><div class="callout-body"><div class="callout-title">…</div>…</div></div>`.
  - Empty titles render real German default text (`Hinweis`, `Tipp`, `Wichtig`, `Warnung`, `Vorsicht`, or custom type) in the DOM instead of CSS `::before`, keeping PDF text selectable.
- **Highlight (`==text==`) and strike (`~~text~~` only) (Builder Check #6):**
  - Inline highlight tokenizer matching `/^(==)(?!\s)([^=]*[^=\s])(==)/` renders `<mark>…</mark>`.
  - Shared `tokenizeTilde` ensures `~x~` stays literal and only `~~x~~` becomes `<del>…</del>`.
- **Syntax-highlighted code blocks:** Uses shared `lowlight` (case-insensitive language tag) to serialize HAST children into escaped `<span class="hljs-…">` spans; unknown/missing languages render plain escaped code.
- **Task lists and ordered lists (Builder Check #6):**
  - Override `renderer.checkbox() { return '' }` and render custom inline SVG checkboxes in `renderer.listitem` from `token.task` / `token.checked` (`<li class="task-item" data-checked="true|false">`). Put `list-style: none` on `li.task-item` (not `ul.task-list`) so mixed lists keep bullets on plain items. Works identically for tight and loose lists.
  - Ordered lists preserve `start` (including `start="0"`).
- **Tables (GFM):** Native `marked` tables with `border-collapse: collapse`, `thead { display: table-header-group; }`, and `tr { break-inside: avoid; }`.
- **Footnotes (Builder Check #4):**
  - Two-pass over lexed tokens using `scanFootnoteRef`, `scanFootnoteDefs`, and `numberFootnotes(refIds, defIds)`.
  - Port `atTopLevel` + `itemFootnoteText` and skip `^ {0,3}\[\^` / `afterTextLexers` in `tokenizer.def` so `- [^1]: Note` inside list items stays visible item text instead of being eaten as a link definition.
  - Refs render `<sup class="footnote-ref"><a href="#fn-1">1</a></sup>` (or `<sup class="footnote-ref footnote-missing">1</sup>` when undefined); normal definitions render `<div class="footnote-group"><div class="footnote-def" id="fn-1" data-n="1"><span class="footnote-num">1</span><div class="footnote-body">…</div></div></div>`; complex multi-paragraph definitions render as `<pre class="raw-block"><code>…</code></pre>`.
- **Raw HTML and XSS defense-in-depth (Builder Check #1):**
  - `scanHtmlBlock` and `scanHtmlInline` render escaped inside `<pre class="raw-block"><code>…</code></pre>` and `<span class="raw-inline">…</span>`.
  - Override `renderer.html({ text, block })` as a catch-all so any `type: 'html'` token (`<?xml …?>`, `<!DOCTYPE html>`, `<![CDATA[…]]>`, malformed tags) is HTML-escaped and never emitted raw.
- **Manager call (link reference definitions):** Register `[1]: https://…` in `lexer.tokens.links` so `[text][1]` resolves to clickable links, and omit the raw definition lines from exported reader output.
- **Manager call (links, schemes, and `.md` cross-links, Builder Check #6):**
  - Upgrade bare `www.` autolinks (`raw === text && /^www\./i.test(text) && href === 'http://' + text`) to `https://`.
  - Allow only `https:`, `http:`, `mailto:`, and `#fragment` as `<a href="…">` (`target="_blank" rel="noopener noreferrer"` on external/mailto links; `#fragment` stays same-page).
  - Render relative `.md` cross-note links as `<span class="note-link">Linktext</span>` so exported files never hold broken `file://` links.
  - Render disallowed schemes (`javascript:`, `vbscript:`, `data:`, `file:`, `vault:`) as plain escaped text with no `<a>`.
- **Manager call (always-light paper print styling and CSP):**
  - Embed hardcoded light-mode design tokens from `src/renderer/src/styles.css` so exports always render as crisp white paper (`#ffffff` background, `#1f2328` text, `#3b6fe0` accent, `#fff3a3` highlight, light code/callout palettes) regardless of Dark Mode.
  - Screen container (`max-width: 760px; margin: 0 auto; padding: 48px 36px 80px;`) and `@media print` (`@page { size: A4; margin: 20mm 18mm; }`, `print-color-adjust: exact`, `break-after: avoid` on headings, `break-inside: avoid` on `.callout, .math-block, blockquote, img, tr, .footnote-def`, `pre { white-space: pre-wrap; word-break: break-word; }`).
  - Separate `<meta http-equiv="Content-Security-Policy">` tags:
    - PDF: `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;`
    - Standalone HTML: `default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:;`

### 4. Vault read-only snapshot, image embedding, KaTeX packaging, and PDF security

- **Read-only vault snapshot (`src/main/vault.ts`):**
  - `readNoteSnapshot(rel)` reads frontmatter, metadata, and body with symlink checks (`lstatSync` on every path segment) and hidden-path rejection, without mutating `this.known` (preserving external-change conflict detection and leaving source `.md` files untouched).
- **Hardened image resolver (`Vault.resolveImageAsset(noteRel, src)`, Builder Check #6):**
  - Reject schemes (`/^[a-z][a-z0-9+.-]*:/i`), `//`, leading `/` or `\`, and hidden dot-segments.
  - Strip `?query` and `#hash` before extension checking.
  - Decode each `/` segment with `decodeURIComponent` (falling back to the raw segment on invalid `%` sequences).
  - Resolve relative to `dirname(noteRel)`, verify vault containment via `vault.abs`, verify `realpathSync(abs)` stays inside `realpathSync(vault.root) + sep` (blocks symlinks escaping the vault), enforce MIME allowlist (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, `.bmp`) and 25 MB size cap, and base64-inline as `data:<mime>;base64,…`.
  - Missing, escaping, oversized, or disallowed images render a subtle `<span class="img-missing">[Bild nicht gefunden]</span>` without failing export. Remote `https:` images stay `<img src="https://…">` in standalone HTML and render `<span class="img-missing">` in PDF export so Chromium never draws broken remote-image boxes.
- **KaTeX CSS and WOFF2 fonts (`src/main/katex-assets.ts` and `electron-builder.yml`):**
  - `electron-builder.yml` copies `node_modules/katex/dist/katex.min.css` to `resources/katex/katex.min.css` and `node_modules/katex/dist/fonts/*.woff2` to `resources/katex/fonts/*.woff2` via `extraResources`.
  - `loadKatexCss(katexDir?)` resolves packaged resources vs. `node_modules/katex/dist`, strips `.woff` and `.ttf` fallbacks, inlines all 20 `.woff2` files as `data:font/woff2;base64,…`, and caches the result in memory. Only included in exported HTML when `hasMath === true`.
- **Hardened PDF export (`src/main/export-pdf.ts`, Builder Check #5):**
  - Write HTML to `realpathSync(mkdtempSync(join(tmpdir(), 'hushmark-export-')))/note.html` (avoiding Chromium's 2 MB URL limit on `data:` URLs).
  - Reuse non-persistent partition `'hushmark-pdf-export'` (`cache: false`), guard `webRequest.onBeforeRequest` to allow ONLY `data:` and the exact `fileURLToPath(details.url)` matching `tmpHtml` (case-insensitive on Windows), and clear `onBeforeRequest(null)` in `finally`.
  - Hidden `BrowserWindow` (`show: false`, `skipTaskbar: true`, `javascript: false`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webgl: false`, `plugins: false`, `spellcheck: false`), `setWindowOpenHandler` deny, `will-navigate` deny, 15 s load timeout, small 50 ms settle for base64 WOFF2 font decode, `printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } })`, and always destroy window + delete temp dir in `finally`.

### 5. Unsaved flush and rename-race safety (`src/renderer/src/tabs.ts` and `src/main/main.ts`, Builder Check #3)

- `Tabs.flushTab(pathOrTab)` queries `tab.view.querySelectorAll('.math-source')` (dispatches `MATH_FLUSH`), calls `flushEditorDOM(tab.editor)` when active, commits any pending unblurred title rename (`commitTitle(tab)` if `titleInput.value.trim() !== tab.savedTitle`), awaits `this.save(tab)` (no disk write when `!tab.dirty`), and returns the post-flush `tab.path`.
- In `paletteContext().app.exportNote(format)`, resolve the live `tabs.active` (non-template) or `explorer.activeNote?.path` when invoked rather than capturing pre-blur `ctx.activeNote`.

## Non-goals

- Folder or multi-note batch export.
- Exporting `.templates/*.md` files.
- Dark-mode PDF/HTML themes or custom user CSS stylesheets.
- Fetching remote images into PDFs over the network.
- Adding export buttons to `#ribbon`.

## Verification

- Unit tests: `tests/katex-assets.test.ts`, `tests/export-html.test.ts`, plus updates to `tests/vault.test.ts`, `tests/commands.test.ts`, `tests/palette.test.ts`, and `tests/explorer-active.test.ts`.
- All existing round-trip, editor, syntax, and theme tests remain green.
- `scripts/e2e.mjs` section `9h. Export (HTML & PDF)` verifies unsaved `UNSAVED-FLUSH` HTML export (KaTeX fonts, embedded PNG, callout default title, highlight, code highlighting, escaped `<script>`), Explorer right-click PDF export (`%PDF-` header, `%%EOF`, `KaTeX` font inside PDF binary, untouched `.md` content and `mtimeMs`), Save dialog cancel handling, and `focusTaken === 0`.
