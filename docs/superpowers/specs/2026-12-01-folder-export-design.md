# Folder export (PDF and HTML) - design

Status: approved 2026-12-01 (every design decision below is a manager call, settled after builder check) · Branch: `feature/folder-export`

## Intent

Single-note export handles one `.md` file at a time, but users frequently need to share an entire project folder or the whole notes folder with someone outside Hushmark. Folder export produces either a self-contained HTML directory tree with a table of contents and working cross-note links, or a single merged A4 PDF with a cover, clickable table of contents, PDF outline, and page numbers, without ever modifying or touching any source `.md` file.

## Goals and design decisions

### 1. Output formats and structure

- **Manager call (HTML folder export: directory tree with link rewriting):**
  - Open an OS directory picker (`dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })`) defaulting to `lastExportDir || app.getPath('documents')`.
  - Create a fresh dedicated subfolder inside the chosen parent directory using `uniqueName(parentDir, `${sanitizeName(folderBaseName, 'Notizen')}-export`, '')` so exporting into `Documents` or `Desktop` never overwrites existing files or scatters loose HTML files.
  - Mirror the folder structure relative to the exported folder, with one standalone `.html` file per note and a root table of contents file `index.html` (falling back to `_index.html` if a root note claims `index.html` case-insensitively on Windows).
  - Pure `planFolderHtmlPaths(noteRels, folderRel)` sanitizes every path segment with `sanitizeName` (handling Windows reserved names such as `CON`), appends `.html`, resolves per-directory case-insensitive collisions (`Name (2).html`), selects `index.html` vs. `_index.html`, and returns the exact relative HTML path map.
  - Verify every write target is strictly inside `realpathSync(exportRootDir) + sep` before writing via `atomicWrite`.
  - Keep base64-inlined local images (`Vault.resolveImageAsset`) so every `.html` file remains self-contained and portable. Load `loadKatexCss()` at most once per folder export and omit KaTeX CSS on math-free notes.
  - Build `vaultIndex = createNoteIndex(snapshot.allNotePaths)` across the full vault first so ambiguous bare links (for example `Dup.md` existing both inside and outside the exported folder) stay `<span class="note-link">` and are never falsely resolved.
  - Rewrite intra-folder `.md` links via `resolveLink` + `noteHref(fromHtmlRel, targetHtmlRel, target.fragment)` to relative `.html` hrefs without `target="_blank"`. Links pointing outside the exported folder or to missing/ambiguous notes remain `<span class="note-link">`. Do not add synthetic heading `id`s that would alter single-note HTML output.
- **Manager call (PDF folder export: single merged PDF):**
  - Open an OS save dialog (`dialog.showSaveDialog`) defaulting to `join(lastExportDir || app.getPath('documents'), `${sanitizeName(folderBaseName, 'Notizen')}.pdf`)`.
  - Render one combined HTML document with a cover header (folder title, note count, export date), a clickable table of contents linking to `#note-0`, `#note-1`, ..., and one `<section id="note-i" class="folder-note">` per note with `break-before: page`.
  - Each note section renders a fallback title (`note.title.trim() || basename(note.path, '.md') || 'Unbenannt'`) plus a muted `.doc-folder` breadcrumb when the note lives in a subfolder.
  - Prevent footnote ID collisions across notes by passing a unique `footnotePrefix` (`'n0-'`, `'n1-'`, ...) per note, producing `#fn-n0-1`, `#fn-n1-1`, etc.
  - Rewrite intra-folder `.md` links to `#note-i` internal anchors (without `target="_blank"`); outside-folder and broken links stay `<span class="note-link">`.
  - Embed `loadKatexCss()` at most once if any note in the folder contains math.
  - Print via `exportHtmlToPdf(html, { timeoutMs: 45_000, displayHeaderFooter: true, generateDocumentOutline: true })`. When `displayHeaderFooter` is enabled, pass `headerTemplate: '<span></span>'` and a subtle `footerTemplate` showing `<span class="pageNumber"></span> / <span class="totalPages"></span>` so Chromium never prints temp `file://` URLs.
  - Enforce memory and size caps (`MAX_MERGED_PDF_NOTES = 250`, `MAX_MERGED_PDF_HTML_BYTES = 128 * 1024 * 1024`) with a clear German error recommending HTML folder export when exceeded.

### 2. Folder traversal, filtering, and sort order

- **Manager call (read-only snapshot and filtering):**
  - Add `Vault.verifiedFolderPath(rel)` (segment-by-segment `lstatSync` rejecting hidden dotfiles, `_assets`, `.templates`, `.notes`, symlinks, and `isInsideRealRoot` escapes) and `Vault.readFolderSnapshot(folderRel)`.
  - Support the vault root (`''`) as well as any visible subfolder.
  - Exclude `.templates`, `.notes`, `_assets`, hidden dotfiles, and symlinks everywhere during traversal.
  - Read notes via `readNoteSnapshot` so `this.known` is never mutated and source files are never touched.
  - Omit empty subfolders from the snapshot and TOC.
  - If the folder contains zero notes, return `{ ok: false, error: 'Dieser Ordner enthält keine Notizen' }` before opening any OS dialog.
- **Manager call (deterministic natural book order):**
  - Sort direct notes and subfolders with `Intl.Collator('de', { numeric: true, sensitivity: 'base' })`.
  - Order direct notes before subfolders (`[...notes, ...folders]`) so cover/overview notes appear before subchapters in both the merged PDF and the HTML table of contents.

### 3. Entry points, flush safety, and security guards

- **Manager call (Explorer context menus and command palette):**
  - Keep `'Dump-Liste hier anlegen'` right after `'Neuer Unterordner'` in `Explorer.folderMenu(node)`.
  - Add `'Als PDF exportieren …'` and `'Als HTML exportieren …'` (icon `'download'`) to `folderMenu(node)` for both non-root folders (between `'Im Explorer zeigen'` and `'Löschen'`) and the vault root empty-area menu.
  - Add `folder.exportPdf` (`'Ordner als PDF exportieren …'`) and `folder.exportHtml` (`'Ordner als HTML exportieren …'`) to `src/renderer/src/commands.ts` (group `'Notiz'`, icon `'download'`, `pick`-based listing `'Gesamter Notizordner'` plus all folders). Place them after `note.exportPdf` and `note.exportHtml` so single-note commands continue to rank first for `'pdf'` and `'HTML exportieren'`.
- **Manager call (3-pass folder flush safety):**
  - Add `Tabs.flushFolder(folderPath: string): Promise<void>` in `src/renderer/src/tabs.ts`.
  - Pass 1: flush open `.math-source` fields (`MATH_FLUSH`) and active `flushEditorDOM` for every open tab inside `folderPath` (or all non-template tabs when `folderPath === ''`).
  - Pass 2: commit pending unblurred title renames (`commitTitle`) for matching tabs.
  - Pass 3: `await Promise.all(matching.map((t) => this.save(t)))` so any `applyLinkUpdate` or `reloadTab` triggered by Pass 2 finishes cleanly before the main process reads the folder snapshot.
- **Manager call (target path guard, mutex, and feedback):**
  - Reuse the main-process `exporting` mutex so single-note and folder exports never overlap.
  - Reject any export target (HTML parent directory or PDF file path) inside or equal to `realpathSync(vault.root)` (case-insensitive on Windows) with `'Bitte wähle einen Zielordner ausserhalb des Notizordners.'`.
  - Cancel is silent (`{ ok: true, canceled: true }`). Success shows a German toast with note count (`'Ordner als PDF exportiert (N Notizen)'` / `'Ordner als HTML exportiert (N Notizen)'`, singular `'1 Notiz'`). Errors show `'Export fehlgeschlagen: …'`.
  - Expose `hushmark-test-open-dialog` under `if (TEST_MODE)` in `src/main/index.ts`, mirroring `hushmark-test-save-dialog`.

## Non-goals

- Exporting `.templates/` or hidden `.notes/` files.
- ZIP archive packaging.
- Dark-mode export themes or custom CSS stylesheets.
- Adding folder export buttons to `#ribbon`.

## Verification

- Unit tests: `tests/export-folder.test.ts` plus updates to `tests/vault.test.ts`, `tests/tabs-flush.test.ts`, `tests/explorer-active.test.ts`, `tests/commands.test.ts`, and `tests/palette.test.ts`.
- All existing single-note export, round-trip, editor, syntax, and theme tests stay green.
- `scripts/e2e.mjs` section `9j. Ordner-Export (HTML & PDF)` verifies HTML folder export (directory tree, `index.html`, rewritten intra-folder link, outside-folder link as `.note-link`, unsaved flush, untouched `.md` files), merged PDF folder export (`%PDF-`, `%%EOF`, multiple pages, untouched `.md` files), empty-folder error without dialog, vault-target rejection, cancel silence, and `focusTaken === 0`.
