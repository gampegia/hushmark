# Folder export (PDF and HTML) - implementation plan

Spec: `docs/superpowers/specs/2026-12-01-folder-export-design.md` · Branch: `feature/folder-export`

Each task follows TDD: write failing unit tests first, implement the minimal clean change, and verify with Vitest and `npm run typecheck`.

## Task 1: Shared API types and preload bridge

**Files:**
- `src/shared/api.ts`
- `src/preload/index.ts`

**Implementation:**
- Add `FolderExportResult`:
  - `{ ok: true; canceled: true }`
  - `{ ok: true; canceled: false; targetPath: string; noteCount: number }`
  - `{ ok: false; error: string }`
- Add `exportFolder(folderPath: string, format: ExportFormat): Promise<FolderExportResult>` to `NotesApi` and wire `invoke('exportFolder')` in `src/preload/index.ts`.

## Task 2: Vault folder verification and read-only folder snapshot

**Files:**
- `src/main/vault.ts`
- `tests/vault.test.ts`

**Tests first (`tests/vault.test.ts`):**
- `readFolderSnapshot()` returns notes in deterministic German-collated book order (direct notes before subfolders), omits empty subfolders, excludes `.templates`, `.notes`, `_assets`, hidden dotfiles, and symlinks, supports vault root (`''`), returns full-vault `allNotePaths`, and never mutates `known` (`changedOutside()` stays accurate).
- `verifiedFolderPath()` rejects hidden/dot segments, `_assets`, non-existent paths, note files passed as folders, symlinks, and paths escaping `vault.root`.

**Implementation:**
- Add `FolderSnapshot` interface, `verifiedFolderPath(rel)`, and `readFolderSnapshot(folderRel)` to `src/main/vault.ts`.

## Task 3: Single-note HTML and PDF renderer extensions

**Files:**
- `src/main/export-html.ts`
- `src/main/export-pdf.ts`
- `tests/export-html.test.ts`

**Tests first (`tests/export-html.test.ts`):**
- `footnotePrefix` prefixes `#fn-<prefix><n>` and `id="fn-<prefix><n>"` while leaving default output (`''`) unchanged.
- `resolveNoteLink` renders `<a href="…">` without `target="_blank"` for safe relative/fragment return values, falls back to `<span class="note-link">` when returning `null`, and rejects unsafe schemes (`javascript:`, `data:`, `file:`, `//`).

**Implementation:**
- Extend `ExportHtmlOptions` with `footnotePrefix?: string` and `resolveNoteLink?: (href: string) => string | null`.
- Export a reusable helper `renderNoteFragment(note, options)` (or similar) plus `BASE_CSS` and `escapeHtml` so `export-folder.ts` shares the exact same Markdown, math, callout, code, and footnote pipeline without duplicating logic.
- Extend `exportHtmlToPdf(html, opts?)` in `src/main/export-pdf.ts` with `{ timeoutMs?: number; displayHeaderFooter?: boolean; generateDocumentOutline?: boolean }`, setting `headerTemplate: '<span></span>'` and a subtle German/numeric page-number `footerTemplate` when `displayHeaderFooter` is true.

## Task 4: Folder export pipeline (`src/main/export-folder.ts`)

**Files:**
- `src/main/export-folder.ts` (new)
- `tests/export-folder.test.ts` (new)

**Tests first (`tests/export-folder.test.ts`):**
- `planFolderHtmlPaths`: preserves nested structure, sanitizes Windows reserved names (`CON.md` -> `CON_.html`), resolves case-insensitive collisions (`Note (2).html`), picks `_index.html` when a root note claims `index.html` (including `INDEX.md`).
- HTML folder export: creates `<folderName>-export` (and `(2)` on collision), writes root TOC + all notes, rewrites intra-folder `.md` links (relative, vault-root, bare unambiguous, preserving `#fragment`) without `target="_blank"`, keeps outside-folder and ambiguous vault-wide bare links as `<span class="note-link">`, embeds local images as base64, loads KaTeX CSS at most once and omits it on math-free notes, verifies write targets stay inside `exportRootDir`.
- Merged PDF HTML builder: cover header, clickable TOC (`#note-0`, `#note-1`, ...), `break-before: page` per note, fallback title + `.doc-folder` breadcrumb, unique footnote prefixes (`#fn-n0-1`, `#fn-n1-1`), intra-folder links rewritten to `#note-i`, single KaTeX CSS embed when any note has math, enforces `MAX_MERGED_PDF_NOTES` (250) and `MAX_MERGED_PDF_HTML_BYTES` (128 MB) with clear German errors.

**Implementation:**
- Implement `planFolderHtmlPaths`, `exportFolderToHtmlTree`, and `buildMergedFolderPdfHtml` in `src/main/export-folder.ts`.

## Task 5: Main-process IPC, vault-target guard, and `TEST_MODE` hook

**Files:**
- `src/main/index.ts`

**Implementation:**
- Add `testOpenDialogHook` (`hushmark-test-open-dialog` under `if (TEST_MODE)`).
- Add `isInsideOrSamePath(targetPath, vaultRoot)` helper using `realpathSync` (or `realpathSync(dirname(targetPath))` when the file does not exist yet), case-insensitive on `win32`.
- Register `ipcMain.handle('exportFolder', ...)` sharing the `exporting` mutex, checking `snapshot.notes.length === 0` before opening any OS dialog, rejecting targets inside or equal to `vault.root`, remembering `lastExportDir`, and writing atomically.

## Task 6: Renderer flush safety, Explorer menus, Command Palette, and wiring

**Files:**
- `src/renderer/src/tabs.ts`
- `src/renderer/src/explorer.ts`
- `src/renderer/src/commands.ts`
- `src/renderer/src/main.ts`
- `tests/tabs-flush.test.ts` (new)
- `tests/explorer-active.test.ts`
- `tests/commands.test.ts`
- `tests/palette.test.ts`

**Tests first:**
- `tests/tabs-flush.test.ts`: 3-pass `flushFolder` flushes `.math-source`, active DOM, pending unblurred title rename (including link rewrite/reload), and saves dirty tabs inside the folder while skipping tabs outside the folder and templates; `folderPath === ''` flushes all non-template tabs.
- `tests/explorer-active.test.ts`: non-root and root folder context menus show `'Als PDF exportieren …'` and `'Als HTML exportieren …'` and invoke `onExportFolder(path, format)`.
- `tests/commands.test.ts`: `COMMANDS` length grows `50 -> 52`; `folder.exportPdf` and `folder.exportHtml` sit after `note.exportPdf` / `note.exportHtml`, offer `pick()` with `'Gesamter Notizordner'` plus folders, and single-note commands still rank first for `'pdf'` and `'HTML exportieren'`.
- `tests/palette.test.ts`: add `folders` and `exportFolder` to `fakeCtx`.

**Implementation:**
- Implement `Tabs.flushFolder`, `Explorer.onExportFolder` + `folderMenu` entries, `commands.ts` folder export commands, and `main.ts` wiring + German toasts.

## Task 7: E2E coverage, documentation, and full quality gates

**Files:**
- `scripts/e2e.mjs`
- `SPEC.md`
- `README.md`

**Implementation:**
- Add section `9j. Ordner-Export (HTML & PDF)` in `scripts/e2e.mjs` after `9i. Focus mode typewriter scrolling` and before `8. Löschen mit Bestätigung`.
- Update `SPEC.md` and `README.md`.
- Run all quality gates sequentially (`npm run typecheck`, `npm run build`, Vitest excluding `tests/mcp-notes-write.test.ts`, Vitest `tests/mcp-notes-write.test.ts`, and `node scripts/e2e.mjs` solo).
