# Semantic search: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/semantic-search`

## Intent

Hushmark's title search (`Ctrl+P`) and full-text search (`Ctrl+Shift+F`) require every whitespace-separated term to appear literally in a note. Conversational questions or topic queries such as "what did I think about budget?" or "Kosten im Büro" miss notes that talk about `Ausgaben`, `Finanzen`, `Geschäft`, or `Büros` without repeating the exact words.

Semantic search adds a 100% local, offline, zero-dependency meaning-and-concept search mode (`Semantisch`) inside the existing search overlay and command palette. It ranks notes using passage-level and document-level BM25 (`k1=1.2, b=0.75`), TF-IDF cosine similarity, phrase/proximity bonuses, title/heading/folder boosts, German/English stemming, umlaut/digraph normalization (`ae/oe/ue`), stopword filtering, and curated DE/EN concept clusters, backed by a rebuildable incremental JSON cache under `.notes/semantic-index.json`.

## Goals

1. **Zero external dependencies and 100% offline execution.**
   - Manager call: implement tokenization, DE/EN rule-based stemming, DE/EN stopword filtering, curated DE/EN synonym/concept clusters, Markdown passage chunking, inverted indexing, BM25 + TF-IDF cosine + proximity/boost scoring, and XSS-safe highlighting purely in `src/shared/semantic-search.ts` with no new npm dependencies and no network calls.
2. **Bilingual DE+EN normalization, stemming, and concept expansion.**
   - Manager call: reuse `fold()` from `src/shared/search-match.ts`, normalize `ae/oe/ue` digraphs (preserving `qu`/`eu` letter sequences such as `quelle` and `steuern`), apply a lightweight DE/EN rule-based stemmer, and filter DE/EN stopwords on queries (falling back to all query terms when a query consists solely of stopwords).
   - Expand query stems using curated bidirectional DE/EN concept clusters (finance/budget/kosten/geld, meeting/termin/besprechung, task/aufgabe/todo, idea/idee/gedanke, project/plan, work/office, bug/fix, shopping, travel, health, and related knowledge-work concepts). Original query stems keep weight `1.0`; expanded synonym stems receive weight `0.45`. Match long compound stems (`>= 5` chars) in the index vocabulary at reduced compound weight so German compounds such as `Budgetplanung` and `Reisekosten` remain discoverable.
3. **Markdown-aware passage chunking (`chunkMarkdownPassages`).**
   - Manager call: strip leading YAML frontmatter, split note bodies into ~40 to 500 character plain-text passages carrying the nearest heading breadcrumb (e.g. `Quartal 4 › Cloud-Kosten`), and clean Markdown syntax (links, images, callout headers, list markers, code fences, inline formatting, tables) for readable snippets. Adjacent short blocks under the same heading merge up to 500 characters; standalone short sections are retained so brief notes are never dropped.
4. **Serializable cache and combined ranking.**
   - Manager call: define `SemanticIndexData` (`version: 1`) for persistence, derive an in-memory inverted index (`df`, `idf`, `postings`, `vocabulary`, document norms), and score candidates via BM25 (`k1=1.2, b=0.75`) + TF-IDF cosine similarity + contiguous phrase/proximity bonus + title/heading/folder boosts, normalized to a `0..100` integer `score` with German `Intl.Collator` tie-breaking. Select the highest-scoring passage per note for `heading` and `snippet`, and return `matchedTerms` covering both matched direct stems and matched synonym concepts.
   - Provide `highlightSemanticMatchesHtml(text, matchedTerms, escapeHtml)` reusing `foldWithMap` from `src/shared/search-match.ts` so every non-matched and matched slice passes through `escapeHtml` before `<mark>` wrapping.
5. **Lazy, incremental main-process index (`src/main/semantic-index.ts`).**
   - Manager call: mirror `BacklinkIndex` lifecycle. Never read files or write `.notes/semantic-index.json` on construction; lazily load `.notes/semantic-index.json` on first `search()` call, silently discard corrupt or incompatible cache JSON, diff vault files via `Vault.statNote(rel)` (`mtimeMs` and `size`) to avoid re-reading unchanged notes, and update incrementally on `saveNote`, `saveNoteSync`, `setTitle`, `createNote`, `createDumpList`, `quickNote`, `renameFolder`, `move`, `trash`, and `watchVault`. Flush pending cache writes synchronously via `flushSync()` on `will-quit` and before vault switching. Never modify `.md` note files.
   - Verify `src/main/watcher.ts` ignores dot-prefixed paths (`.notes/`).
6. **IPC, command palette, and search modal integration.**
   - Manager call: expose `SemanticSearchHit` and `semanticSearch(query)` across `src/shared/api.ts`, `src/preload/index.ts`, and `src/main/index.ts`.
   - Extend `src/renderer/src/search.ts` to `SearchMode = 'title' | 'text' | 'semantic'` with a third `Semantisch` chip (`Tab` cycles `title -> text -> semantic -> title`), placeholder `'Frage oder Thema eingeben …'`, and hit rendering showing title, folder path, `.hit-score` percentage, optional `.hit-heading` breadcrumb, and `.hit-snippet.semantic` with `<mark>` highlights.
   - Register `nav.semanticSearch` (`'Semantische Suche …'`, group `'Navigation'`) in `src/renderer/src/commands.ts`.
   - Style new elements in `src/renderer/src/styles.css` strictly with existing design tokens so `tests/theme.test.ts` remains green.

## Non-goals

- Embedding models, ONNX runtimes, Python sidecars, or remote LLM/embedding APIs.
- Automatic semantic rewriting of note files or storing embeddings in frontmatter.
- Replacing `Ctrl+P` title search, `Ctrl+Shift+F` exact full-text search, or MCP `search_notes`.

## Architecture

- `src/shared/semantic-search.ts`: pure tokenization, DE/EN stemmer, DE/EN stopwords, curated concept clusters, `chunkMarkdownPassages`, `SemanticIndexData`, derived inverted index builder, `searchSemanticIndex`, and `highlightSemanticMatchesHtml`.
- `src/main/vault.ts`: `statNote(rel)` returning `{ mtimeMs, size } | null` via `verifiedNotePath(rel)` without touching `known`.
- `src/main/semantic-index.ts`: `SemanticIndex` managing lazy load, `mtimeMs`/`size` incremental diff, `update()`, `search()`, debounced `atomicWrite` to `.notes/semantic-index.json`, and `flushSync()`.
- `src/main/index.ts`: instantiates `semanticIndex`, wires `semanticSearch` IPC, hooks all vault mutations + watcher + `will-quit` `flushSync()`.
- `src/shared/api.ts` & `src/preload/index.ts`: `SemanticSearchHit` and `semanticSearch(query)` bridge.
- `src/renderer/src/search.ts`, `src/renderer/src/commands.ts`, `src/renderer/src/main.ts`, `src/renderer/src/styles.css`: `Semantisch` mode chip, `Tab` cycling, palette command, hit rendering, and token-only CSS.

## Docs to update

- `SPEC.md`: add semantic search behavior to the Search section and mention `.notes/semantic-index.json` in folder layout.
- `README.md`: document `Semantisch` search mode and palette command in Usage, and list `src/shared/semantic-search.ts` and `src/main/semantic-index.ts` in the project layout table.
