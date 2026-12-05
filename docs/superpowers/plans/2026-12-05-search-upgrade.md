# Ranked multi-term full-text and title search: implementation plan

Spec: `docs/superpowers/specs/2026-12-05-search-upgrade-design.md` · Branch: `feature/search-upgrade`

## Steps

1. **Create `src/shared/search-match.ts` (TDD with `tests/search-match.test.ts`).**
   - Implement `fold(s)` and `foldWithMap(text)` with exact `[origStart, origEnd)` mapping for `ß` / `ẞ` expansion and precomposed/decomposed diacritics.
   - Implement `tokenizeQuery(query)` returning deduplicated folded terms and folded phrase.
   - Implement `scoreSearchCandidate(candidate, parsed)` and `compareSearchScores(...)` covering tiers 0 to 4, word-boundary detection, tightest multi-term span proximity (<= 120 chars), and German `Intl.Collator('de', { numeric: true, sensitivity: 'base' })` tie-breaking.
   - Implement `extractSnippet(body, parsed)` anchoring on the tightest body cluster, stripping Markdown markers and unwrapping links/images, and trimming to a ~140-character word-snapped window with `…` (or `''` when no term matches in body).
   - Implement XSS-safe `highlightMatchesHtml(text, query, escapeHtml)` mapping folded match spans back through `foldWithMap`, merging overlapping/adjacent spans, and escaping every text slice.
   - Add unit tests in `tests/search-match.test.ts`.

2. **Share `fold` with `src/renderer/src/command-match.ts`.**
   - Import and re-export `fold` from `../../shared/search-match` in `src/renderer/src/command-match.ts`.
   - Verify `tests/command-match.test.ts` passes unchanged.

3. **Upgrade `Vault.search()` in `src/main/vault.ts` and `src/main/frontmatter.ts`.**
   - Add `extractTitleAndBodyFast(text, fallbackTitle)` in `src/main/frontmatter.ts` to split frontmatter and body without full YAML parsing for plain titles, falling back to `parseDocument()` when quotes, escapes, comments, or block scalars are present.
   - Update `Vault.search()` to tokenize once, match and rank candidates using `search-match.ts`, take the top 50 hits, and lazily extract snippets only for those 50 hits.
   - Keep `SearchHit` and MCP `search_notes` compatibility intact.
   - Add unit tests in `tests/vault.test.ts`.

4. **Upgrade renderer search and styles (`src/renderer/src/search.ts`, `src/renderer/src/styles.css`).**
   - Update `matchNotes()` in `src/renderer/src/search.ts` to use `search-match.ts` while preserving `matchNotes(notes, '', limit)` order for `link-picker.ts`.
   - Render `<mark>` highlights in title, folder path, and snippet using `highlightMatchesHtml` in `openSearch()`.
   - Add `.search-hit mark` in `src/renderer/src/styles.css` using CSS tokens (`--highlight`, `--text`).
   - Add unit tests in `tests/link-picker.test.ts` and verify `tests/theme.test.ts` passes.

5. **Add E2E checks and update documentation.**
   - Add section `9l. Suche (Multi-Term & Ranking)` in `scripts/e2e.mjs` verifying multi-term full-text search, accent/`ß` folding, ranking order, and `<mark>` highlights in the search overlay (without running `e2e.mjs` during parallel worker execution).
   - Update `SPEC.md` and `README.md` (plain English, no em dashes).

6. **Verify and commit.**
   - Run `npm run typecheck`, `npm run build`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit all changes on `feature/search-upgrade`.
