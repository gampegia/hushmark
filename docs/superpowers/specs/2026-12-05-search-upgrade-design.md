# Ranked multi-term full-text and title search: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/search-upgrade`

## Intent

Hushmark's search (`Ctrl+P` title search, `Ctrl+Shift+F` full-text search, `[[` / `Ctrl+K` link picker, and MCP `search_notes`) previously matched only a single contiguous lowercase substring in `Vault.search()` and an unranked `.toLowerCase()` path filter in `matchNotes()`. Typing `ubersicht` missed `Übersicht`, typing `strasse` missed `Straße`, multi-word full-text queries failed unless words were adjacent, results came back in raw filesystem order, and snippets were raw slices without match highlighting.

This upgrade introduces a pure, zero-dependency search matcher shared across the main process, renderer, command palette, and MCP server, providing accent- and `ß`-insensitive multi-term matching, deterministic 5-tier relevance ranking, proximity-anchored plain-text snippets, and XSS-safe `<mark>` highlighting.

## Goals

1. **Shared pure matcher (`src/shared/search-match.ts`).**
   - Manager call: place all normalization, tokenization, multi-term matching, 5-tier ranking, snippet extraction, and match highlighting in a single zero-dependency module `src/shared/search-match.ts` with no Electron or DOM imports.
   - `fold(s)` normalizes via `s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss')`.
   - `foldWithMap(text)` returns `{ folded, map }` tracking `[origStart, origEnd)` per UTF-16 code unit in `folded`, accurately handling `ß` / `ẞ` to `ss` expansion as well as precomposed and decomposed combining diacritics.
   - `src/renderer/src/command-match.ts` reuses and re-exports `fold` from `../../shared/search-match` so all search surfaces share identical German text folding.
2. **Multi-term matching without dynamic regexes.**
   - Manager call: `tokenizeQuery(query)` folds the query, splits on whitespace, deduplicates terms while preserving order, and retains the folded whitespace-normalized phrase.
   - Every term must match in at least one of `foldedTitle`, `foldedFileName`, `foldedFolder`, or `foldedBody` using linear `indexOf` checks (zero dynamic `RegExp` construction, avoiding ReDoS and escaping edge cases).
3. **Deterministic 5-tier relevance ranking.**
   - Manager call: rank matching notes across five tiers with a German locale tie-breaker (`Intl.Collator('de', { numeric: true, sensitivity: 'base' })` on title, then path):
     - Tier 0: exact title or file stem match.
     - Tier 1: title or file stem prefix match.
     - Tier 2: all terms match in title or file stem (contiguous phrase > word-boundary alignment > earlier match position).
     - Tier 3: title/folder + body match (or title + folder match when body is empty), preferring more terms in title/folder, contiguous phrase, and earlier position.
     - Tier 4: body-only match, preferring contiguous phrase > tightest multi-term span proximity within 120 characters > word-start alignment > earlier position.
4. **Smart plain-text snippets and lazy extraction.**
   - Manager call: extract snippets only for the top 50 sorted hits, keeping `SearchHit` (`{ path, title, snippet }`) and the MCP `search_notes` schema 100% compatible.
   - Title- or folder-only hits return an empty snippet `''`.
   - Body hits anchor on the tightest body match cluster (contiguous phrase if present, else tightest multi-term span), strip Markdown markers and unwrap links/images to plain text, and trim to a ~140-character word-snapped window with `…` indicators.
5. **Fast frontmatter/body split in `Vault.search()`.**
   - Manager call: avoid full YAML AST `parseNote()` on every file during search. Split frontmatter and body with a fast scanner, read plain unquoted `title:` values directly, and fall back to `parseDocument()` only when `title:` uses YAML quotes, escapes, block scalars, or inline comments.
6. **XSS-safe match highlighting in search UI.**
   - Manager call: `highlightMatchesHtml(text, query, escapeHtml)` maps folded match intervals back to original offsets via `foldWithMap`, merges overlapping or adjacent spans, and passes every text slice through `escapeHtml` before wrapping matches in `<mark>`.
   - Highlight matches in title, folder path, and snippet inside `openSearch()` (`src/renderer/src/search.ts`).
   - Style `.search-hit mark` in `src/renderer/src/styles.css` strictly with existing design tokens (`background: var(--highlight); color: var(--text); border-radius: 3px; padding: 0 1px;`), with zero hardcoded colors.
7. **Full backward compatibility.**
   - Manager call: keep `Ctrl+P` empty query (`Zuletzt geöffnet` + `Favoriten`), `Ctrl+Shift+F` empty prompt (`Suchbegriff eingeben …`), `matchNotes(notes, '', limit)` behavior for `link-picker.ts`, and MCP `search_notes` inputs/outputs unchanged.

## Non-goals

- Persistent search index on disk or background indexing daemon (vault files remain the sole source of truth).
- Boolean operators (`OR`, `NOT`, quoted phrase syntax) or regex search syntax.
- Fuzzy edit-distance matching for typos.
- Changes to the `SearchHit` IPC type or MCP `search_notes` tool schema.

## Architecture

- **`src/shared/search-match.ts`**:
  - `fold`, `foldWithMap`, `tokenizeQuery`.
  - `SearchCandidate`, `SearchScore`, `scoreSearchCandidate`, `compareSearchScores`.
  - `extractSnippet`, `highlightMatchesHtml`.
- **`src/main/frontmatter.ts`**:
  - `extractTitleAndBodyFast(text, fallbackTitle)`: fast frontmatter/body split that parses YAML only when `title:` requires YAML unescaping or quoting.
- **`src/main/vault.ts`**:
  - `Vault.search(query)`: tokenizes once, scans notes with `extractTitleAndBodyFast`, scores and ranks with `scoreSearchCandidate` / `compareSearchScores`, slices top 50, and lazily calls `extractSnippet` only for those top 50 hits.
- **`src/renderer/src/command-match.ts`**:
  - Imports and re-exports `fold` from `../../shared/search-match`.
- **`src/renderer/src/search.ts`**:
  - `matchNotes(notes, query, limit)`: returns `notes.slice(0, limit)` on empty query; otherwise ranks notes with `scoreSearchCandidate` and `compareSearchScores`.
  - `openSearch()`: passes the raw trimmed query to `matchNotes`, `api.search`, and `highlightMatchesHtml` to render `<mark>` highlights in title, folder path, and snippet.
- **`src/renderer/src/styles.css`**:
  - Adds `.search-hit mark` using `--highlight` and `--text`.

## Docs to update

- `SPEC.md`: update the Search section to describe multi-term matching, accent/`ß` folding, 5-tier ranking, plain-text snippets, and `<mark>` highlighting.
- `README.md`: mention upgraded search in Usage and list `src/shared/search-match.ts` in the project layout table.
