# Semantic search: implementation plan

Spec: `docs/superpowers/specs/2026-12-05-semantic-search-design.md` · Branch: `feature/semantic-search`

## Steps

1. **Create pure shared semantic engine `src/shared/semantic-search.ts` (TDD with `tests/semantic-search.test.ts`).**
   - Write failing tests first in `tests/semantic-search.test.ts` covering DE/EN `fold()` + `ae/oe/ue` normalization, DE/EN stemming, query stopword filtering with all-stopword fallback, DE/EN synonym expansion (`1.0` vs `0.45`), Markdown-aware `chunkMarkdownPassages` (frontmatter ignored, heading breadcrumbs, ~40 to 500 char splitting/merging, cleaned snippets), BM25 (`k1=1.2, b=0.75`) + TF-IDF cosine + phrase/proximity + title/heading/folder boost ranking, `0..100` normalized scores, best passage selection, `matchedTerms`, and XSS-safe `highlightSemanticMatchesHtml`.
   - Implement `src/shared/semantic-search.ts` cleanly and verify `tests/semantic-search.test.ts` passes.

2. **Add `Vault.statNote(rel)` and main-process `src/main/semantic-index.ts` (TDD with `tests/semantic-index.test.ts`).**
   - Write failing tests first in `tests/semantic-index.test.ts` covering lazy init (`update()` before first `search()` is a no-op), `.notes/semantic-index.json` persistence via `atomicWrite`, `mtimeMs`/`size` diffing (unchanged notes are not re-read on warm reload), silent rebuild on missing or corrupt cache JSON, zero `.md` writes, `flushSync()`, and incremental updates across create, save, setTitle, move, renameFolder, trash, and external file changes.
   - Add `statNote(rel)` to `src/main/vault.ts`, confirm `src/main/watcher.ts` ignores `.notes/` writes, and implement `src/main/semantic-index.ts`.
   - Verify `tests/semantic-index.test.ts` passes.

3. **Wire IPC and main-process lifecycle (`src/shared/api.ts`, `src/preload/index.ts`, `src/main/index.ts`).**
   - Add `SemanticSearchHit` and `semanticSearch(query)` to `src/shared/api.ts` and `src/preload/index.ts`.
   - Instantiate `semanticIndex` in `src/main/index.ts`, register `semanticSearch` IPC handler, hook `update(...)` into `saveNote`, `saveNoteSync`, `setTitle`, `createNote`, `createDumpList`, `quickNote`, `renameFolder`, `move`, `trash`, and `watchVault`, and call `flushSync()` on `will-quit` and before vault switch.

4. **Update renderer search UI, commands, and CSS (`src/renderer/src/search.ts`, `src/renderer/src/commands.ts`, `src/renderer/src/main.ts`, `src/renderer/src/styles.css`).**
   - Write failing tests first in `tests/search-semantic-ui.test.ts` and update `tests/commands.test.ts` for `nav.semanticSearch`.
   - Update `src/renderer/src/search.ts` with `SearchMode = 'title' | 'text' | 'semantic'`, `Semantisch` chip, `Tab` cycling (`title -> text -> semantic -> title`), `'Frage oder Thema eingeben …'` placeholder, and rendering title + path + `.hit-score` + optional `.hit-heading` + `.hit-snippet.semantic` with XSS-safe `<mark>` highlights.
   - Add `nav.semanticSearch` (`'Semantische Suche …'`, group `'Navigation'`) in `src/renderer/src/commands.ts` and update `src/renderer/src/main.ts`.
   - Add token-only styles in `src/renderer/src/styles.css` and verify `tests/search-semantic-ui.test.ts`, `tests/search-quick.test.ts`, `tests/commands.test.ts`, and `tests/theme.test.ts` pass.

5. **Add E2E step and update documentation.**
   - Append E2E verification section `9l. Semantische Suche` in `scripts/e2e.mjs` (without running `e2e.mjs` directly).
   - Update `SPEC.md` and `README.md` in plain English with zero em dashes.

6. **Final verification and commit.**
   - Run `npm run typecheck`, `npm run build`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit all changes cleanly on `feature/semantic-search`.
