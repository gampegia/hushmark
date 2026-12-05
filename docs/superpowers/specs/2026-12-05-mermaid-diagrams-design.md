# Mermaid diagrams: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/mermaid-diagrams`

## Intent

Technical notes often include diagrams written in ```mermaid fenced code blocks (flowcharts, sequence diagrams, Gantt charts, class and state diagrams). Rendering those blocks visually inside the editor while keeping plain ```mermaid Markdown on disk, and pre-rendering them to static inline SVG during HTML and PDF export, lets notes read cleanly without sacrificing offline safety or the round-trip guarantee.

## Goals

1. **Offline bundled Mermaid dependency (`package.json`).**
   - Manager call: add `mermaid` as a production dependency, bundled offline in the renderer by `electron-vite` and shipped to `resources/mermaid/mermaid.min.js` via `extraResources` in `electron-builder.yml` (mirroring KaTeX in `src/main/katex-assets.ts`) so dev, build, and the packaged installer never access the network.
2. **Round-trip preserving editor NodeView (`src/renderer/src/editor/nodes/mermaid.ts`, `src/renderer/src/editor/extensions.ts`).**
   - Manager call: attach a custom `NodeView` to `codeBlock` that activates only when `(language ?? '').toLowerCase() === 'mermaid'` (and returns `undefined` for all other languages so standard `<pre><code>` highlighting and DOM remain untouched).
   - Never alter `codeBlock` `parseMarkdown`, `renderMarkdown`, or `node.attrs.language` casing: `CASES.codeUnknownLang` (`tests/editor-roundtrip.test.ts`), `` ```Mermaid ``, and every character of diagram source round-trip byte for byte.
   - Configure Mermaid with `securityLevel: 'strict'`, `startOnLoad: false`, `htmlLabels: false`, and `suppressErrorRendering: true`, serialized through an async queue so concurrent renders and theme updates never race on global Mermaid config.
   - Manager call: follow the calm click-to-edit pattern of `nodes/math.ts`. Notes open in preview mode (`<div class="mermaid-preview">` showing the sanitized inline SVG); clicking the preview (or pressing Enter/Space on it, or typing a new ```` ```mermaid ```` block) reveals the real ProseMirror `contentDOM` (`<pre class="mermaid-source"><code>`) so native undo/redo, verbatim paste, keyboard shortcuts, and autosave work directly on the document. Leaving the block (moving selection elsewhere, blurring the editor, or pressing `Escape` to select the block node) returns to preview.
   - Invalid or empty Mermaid source keeps the code block visible with a quiet German hint `Diagramm-Syntaxfehler` (`<div class="mermaid-hint">`) and loses zero characters.
   - Manager call: observe `document.documentElement`'s `data-theme` attribute (`light` vs `dark`) via `MutationObserver` and re-render mounted diagrams with Mermaid's `'default'` (light) or `'dark'` theme on switch. Style all editor containers exclusively via existing CSS tokens in `src/renderer/src/styles.css`.
3. **Static offline HTML and PDF export (`src/main/export-mermaid.ts`, `src/main/export-html.ts`, `src/main/export-folder.ts`, `src/main/index.ts`).**
   - Manager call: Option B (async Chromium SVG pre-render in the main process). Exported HTML and PDF files stay 100% static, offline, and free of JavaScript (`default-src 'none'`).
   - Provide pure `collectMermaidBlocks(markdown)` (and `collectMermaidBlocksFromNotes(notes)` for folders) using the exact `Marked` lexer configuration of `export-html.ts`, ignoring empty/blank blocks and deduplicating identical sources in document order. When zero non-empty Mermaid blocks exist, export performs zero extra work and spawns no `BrowserWindow`.
   - When non-empty blocks exist, `renderMermaidSvgs(sources)` launches a locked-down hidden `BrowserWindow` (`show: false`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, no preload, ephemeral `hushmark-mermaid-export` session blocking all network requests and all `file:` URLs except the temp runner HTML and the local `mermaid.min.js` script, timeout guard, and deterministic cleanup in `finally`). Renders in light paper theme (`theme: 'default'`, `securityLevel: 'strict'`, `startOnLoad: false`, `htmlLabels: false`, `suppressErrorRendering: true`) and returns `Map<source, svg>`.
   - Pass optional `mermaidSvgs?: ReadonlyMap<string, string>` into `ExportHtmlOptions` and `FolderExportOptions`. When a sanitized SVG is present for a diagram's source, emit `<figure class="mermaid-diagram">svg</figure>`; otherwise fall back to `<pre><code class="language-mermaid">...</code></pre>`.
   - Sanitize every rendered SVG in `src/shared/mermaid.ts` (`sanitizeMermaidSvg`) before DOM insertion or export output, stripping `<script>`, active/embedded elements, `on*` event attributes, unsafe URI schemes (`javascript:`, `vbscript:`, `data:`), and external CSS `url(...)` / `@import`.

## Non-goals

- Adding a dedicated toolbar button, slash command, or diagram template picker (standard ```` ```mermaid ```` fences and code-block toggles remain the entry point).
- Exporting raw Mermaid JavaScript into `.html` files.
- Live keystroke-by-keystroke SVG re-rendering while editing inside the code block.

## Architecture

- `src/shared/mermaid.ts`: pure `isMermaidLanguage` helper and `sanitizeMermaidSvg` XSS defense-in-depth sanitizer (shared by renderer and main process).
- `src/renderer/src/editor/nodes/mermaid.ts`: `withMermaidNodeView`, Mermaid NodeView lifecycle, `mermaidEditPlugin`, `MutationObserver` theme sync, and lazy-loaded offline Mermaid render queue.
- `src/renderer/src/editor/extensions.ts`: wrap `createCodeBlock()` with `withMermaidNodeView` and optional `renderMermaid` hook for deterministic unit tests.
- `src/renderer/src/styles.css`: token-only styling for `.mermaid-block`, `.mermaid-preview`, `.mermaid-source`, and `.mermaid-hint`.
- `src/main/export-mermaid.ts`: `resolveMermaidScriptPath`, `collectMermaidBlocks`, `collectMermaidBlocksFromNotes`, and locked-down `renderMermaidSvgs`.
- `src/main/export-html.ts`: export `lexExportMarkdown` for shared fence rules, support `mermaidSvgs` in `renderNoteBody`/`exportNoteToHtml`, and add `.doc-body .mermaid-diagram` light/print rules to `BASE_CSS`.
- `src/main/export-folder.ts`, `src/main/index.ts`: pre-render Mermaid SVGs once per single-note or folder export after dialog confirmation and pass `mermaidSvgs` down.
- `electron-builder.yml`: include `node_modules/mermaid/dist/mermaid.min.js` under `extraResources`.

## Docs to update

- `SPEC.md`: document Mermaid rendering, click-to-edit behavior, `Diagramm-Syntaxfehler` fallback, and static SVG export under Markdown rendering and Export.
- `README.md`: mention Mermaid diagrams under Markdown rendering and list `src/shared/mermaid.ts` and `src/main/export-mermaid.ts` in Project layout.
