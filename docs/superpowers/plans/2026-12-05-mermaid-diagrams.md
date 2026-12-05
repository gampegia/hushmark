# Mermaid diagrams implementation plan

Spec: `docs/superpowers/specs/2026-12-05-mermaid-diagrams-design.md`
Branch: `feature/mermaid-diagrams`

## Steps

1. **Install dependency and configure packaging**
   - `mermaid` installed in the worktree (`package.json`, `package-lock.json`).
   - Add `node_modules/mermaid/dist/mermaid.min.js` -> `mermaid/mermaid.min.js` under `extraResources` in `electron-builder.yml`.

2. **Create shared Mermaid helpers (`src/shared/mermaid.ts`)**
   - Implement `isMermaidLanguage(language: unknown): boolean`.
   - Implement `sanitizeMermaidSvg(raw: string): string | null` stripping `<script>`, embedded/active tags, `on*` event attributes, unsafe URIs, and external style URLs while keeping valid `<svg>` and local `url(#...)` references.

3. **Create editor Mermaid NodeView (`src/renderer/src/editor/nodes/mermaid.ts`, `extensions.ts`, `styles.css`)**
   - Implement `withMermaidNodeView(codeBlockExt, renderMermaid?)` returning `undefined` for non-mermaid languages and creating the `.mermaid-block` NodeView for `(language ?? '').toLowerCase() === 'mermaid'`.
   - Implement `mermaidEditPlugin` and keyboard shortcuts (`Escape` exits edit mode to `NodeSelection`, `Enter` on `NodeSelection` enters edit mode).
   - Lazy-load `mermaid` with `startOnLoad: false`, `securityLevel: 'strict'`, `htmlLabels: false`, `suppressErrorRendering: true`, serialized render queue, and `MutationObserver` on `data-theme`.
   - Wire into `src/renderer/src/editor/extensions.ts` (keeping `ExtensionOptions.renderMermaid` optional for unit tests).
   - Add CSS rules in `src/renderer/src/styles.css` using only existing `:root` / `:root[data-theme='dark']` tokens.

4. **Implement export SVG pre-render pipeline (`src/main/export-mermaid.ts`, `export-html.ts`, `export-folder.ts`, `index.ts`)**
   - Export `lexExportMarkdown` from `src/main/export-html.ts` and support `options.mermaidSvgs` in `renderNoteBody` (`<figure class="mermaid-diagram">` on sanitized SVG hit, `<pre><code class="language-mermaid">` fallback). Add `.doc-body .mermaid-diagram` and print `break-inside: avoid` CSS to `BASE_CSS`.
   - Implement `collectMermaidBlocks`, `collectMermaidBlocksFromNotes`, `resolveMermaidScriptPath`, and locked-down hidden `BrowserWindow` `renderMermaidSvgs` in `src/main/export-mermaid.ts`.
   - Forward `mermaidSvgs` in `src/main/export-folder.ts` and pre-render in `src/main/index.ts` for single-note and folder HTML/PDF exports when non-empty Mermaid blocks exist.

5. **Tests and E2E**
   - Create `tests/editor-mermaid.test.ts` covering `collectMermaidBlocks` (nested blocks, fences inside raw HTML/math skipped, empty blocks skipped, case-insensitive tag, deduplication), `sanitizeMermaidSvg` (no scripts/handlers/unsafe URIs), editor click-to-edit / leave-to-preview / undo / empty & invalid hint `Diagramm-Syntaxfehler` / theme switch / `` ```Mermaid `` casing preservation, `exportNoteToHtml` and `exportFolderToHtmlTree` / `buildMergedFolderPdfHtml` with `mermaidSvgs` vs fallback, and `renderMermaidSvgs` locked-down `BrowserWindow` + zero-block skip + timeout cleanup.
   - Append Mermaid round-trip cases (`` ```mermaid ``, `` ```Mermaid ``, empty, invalid, inside callout/list) to `tests/editor-roundtrip.test.ts` without modifying existing `CASES`.
   - Add section `9n. Mermaid-Diagramme` in `scripts/e2e.mjs` (never run `node scripts/e2e.mjs` in worker).

6. **Documentation and verification**
   - Update `SPEC.md` and `README.md` (plain English, zero em dashes).
   - Measure bundle size impact after `npm run build`.
   - Run `npm run typecheck`, `npm run build`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit cleanly on `feature/mermaid-diagrams`.
