# F3 follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the F3 save quirks users are likely to hit (bare brackets, headings and rules in list items, link definitions, autolinks, lazy item lines, ordered list markers, heading paste) without losing a character.

**Architecture:** All fixes live in the Markdown load/save layer: the escaper (`syntax/escape.ts`), the save hooks in `nodes/markdown-safety.ts`, the list tokenizers (`nodes/ordered-list.ts`, list item load), the raw block node (`nodes/raw-html.ts`) and the paste path. Each task adds round-trip tests first.

**Tech Stack:** TypeScript, TipTap 3.35 with `@tiptap/markdown` (marked), Vitest with happy-dom.

**Spec:** `docs/superpowers/specs/2026-11-28-f3-followups-design.md`

## Global Constraints

- Saving must never change Markdown the user did not touch; no character lost over three saves in any layout.
- No existing entry in `CASES` (`tests/editor-roundtrip.test.ts`) may change. `NORMALISED` entries may only move to `CASES` or keep their expected output; new normalisations need a comment and a spec line.
- Do not touch `src/renderer/src/main.ts`, `ribbon.ts`, `explorer.ts`, `commands.ts`, `palette.ts` (another branch works there).
- Repo docs in English, no em dashes; new code comments in English.
- Save-time checks may re-parse a block, never run per keystroke.
- Gates: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review Focus

1. German note text mixing brackets, Gendersternchen and footnotes (`Die Lehrer*innen (siehe [1]) und [Option A][^2]`) must round-trip exactly; pinned in Task 1.
2. Brackets next to marks and inline nodes (`**[a]**(b)`, `[a]` before a link, `]` before a formula) must not form links on reload; pinned in Task 1.
3. Checklists with brackets in the text (`- [ ] Kauf [Milch]`, `- [x] [Option]`) stay tasks with bare brackets; pinned in Task 1.
4. A list item heading followed by more items and nested lists (`- # H\n- b\n  - c`) stays stable; pinned in Task 2.
5. Every new layout passes the three-save "no character lost" count; each task adds its layouts to the ordered list character test or an equivalent loop.

---

### Task 1: Brackets stay bare unless a link could form

**Files:**
- Modify: `src/renderer/src/editor/syntax/escape.ts` (bracket case, `lineMarker`)
- Modify: `src/renderer/src/editor/nodes/markdown-safety.ts` (context for bullet vs ordered item, re-parse safety net)
- Test: `tests/syntax-escape.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Produces: `EscapeContext.inBulletItem?: boolean` (the paragraph is the first child of a bullet `listItem`; checkbox rule applies). Existing `inList` keeps its meaning.

- [ ] **Step 1: Write failing round-trip tests** (add to `CASES`, exact over three saves):
  - `bracketsInText: 'Text [1] und a[i] und [Option] hier'`
  - `bracketsGerman: 'Die Lehrer*innen (siehe [1]) und [Option A] und Schüler*innen'`
  - `bracketsFootnote: 'Siehe [1] und Notiz[^2]\n\n[^2]: Zwei.'`
  - `bracketsHeading: '# Kapitel [1]'`, `bracketsCell: '| a     |\n| ----- |\n| [x] y |'`
  - `bracketsTask: '- [ ] Kauf [Milch]\n- [x] [Option] erledigt'`
  - `bracketSpaceParen: 'a [b] (c)'`, `bracketsTwo: '[a] [b]'`, `bracketImageLike: '![x] bild'`
  - `bracketsOrderedTask: '1. [ ] a'` (and move `olTask`, `olTaskChecked`, `olTaskNested` from `NORMALISED` to `CASES` as exact if they now round-trip; otherwise keep them).
  - Must stay escaped (exact `CASES`): `'\\[a\\](b)'`, `'a\\[b](c)'` or whichever form the new rule writes for text that would link (assert in `NORMALISED` the first-save form and that it re-parses to text), `'\\[a\\]: b'` at line start, `'- \\[ \\] kein Task'`, `'Text \\[^1\\] kein Verweis'`, `'> \\[!NOTE] kein Callout'` (existing).
  - `NORMALISED` `oldBracketEscapes: ['\\[1\\] und a\\[i\\]', '[1] und a[i]']`.
  - Unit tests in `tests/syntax-escape.test.ts` for `escapeMarkdownText`: `'[a]'` → `'[a]'`; `'[a](b)'` → `]` escaped; `'[a]'` with `nextChar: UNKNOWN, hasNext: true` → `]` escaped; `'[^1]'` → `[` escaped; `'[a]: b'` at line start → `[` escaped; same mid-line → bare; `'[ ] a'` with `inBulletItem: true` → `[` escaped, with only `inList: true` → bare.
- [ ] **Step 2: Run** `npx vitest run tests/editor-roundtrip.test.ts tests/syntax-escape.test.ts`; expected FAIL on the new cases.
- [ ] **Step 3: Implement** the rule from spec decision 1 in `escapeMarkdownText`. Keep `[[…]]` and callout keep-sets and `inLink` (always escape). `]` is escaped before `(`, `[` or `UNKNOWN`; `[` before `^`; `[` at a paragraph line start matching `/^\[[^\]\n]*\]:/`; `[` at the first line start of a bullet item's first paragraph matching `/^\[[ xX]\](?:[ \t]|$)/`.
- [ ] **Step 4: Safety net** in `markdown-safety.ts`: for blocks where a bracket was left bare, compare `inlineSignature` of a re-parse of the block with the escaped variant's; if they differ, escape all brackets in that block (pattern of `settleStars`, wrapped in try/catch, save only).
- [ ] **Step 5: Run** the full `npm test`; expected PASS, no `CASES` changed.
- [ ] **Step 6: Commit** `fix: keep brackets bare unless a link could form`.

### Task 2: Headings and rules in list items keep every character

**Files:**
- Modify: `src/renderer/src/editor/nodes/markdown-safety.ts` (`leadingMathItems` save path), list item load (find where marked `list_item` tokens become `listItem`/`taskItem` JSON: `extensions.ts` or a new `nodes/list-item.ts`)
- Test: `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Consumes: `leadingMathItems(node, render, width)` already renders "any other block" after the marker.

- [ ] **Step 1: Failing tests.** `CASES`: `itemFirstHeading: '- # H'`, `itemFirstHeadingText: '- ## H\n  text'`, `itemFirstHeadingThenItems: '- # H\n- b\n  - c'`, `olFirstHeading: '1. # H'` (replaces `NORMALISED.olHeadingFirst` if exact), `itemRuleAfterPara: '- a\n\n  ---'`, `olRuleAfterPara: '1. a\n\n   ---'`, `nestedRuleAfterPara: '- a\n  - b\n\n    ---'`. `NORMALISED`: `itemSetext: ['- a\n  ---', '- ## a']`, `itemSetextEq: ['- a\n  ===', '- # a']`, `itemOnlyRule: ['- ---', '---']` (CommonMark thematic break, comment it).
- [ ] **Step 2: Run** the round-trip file; expected FAIL.
- [ ] **Step 3: Load:** a list item whose first child token is a heading loads as an empty paragraph plus the heading (the shape `leadingMathItems` already saves verbatim). Check how ProseMirror coerces it today (the `#` is dropped because `listItem` content is `paragraph block*`) and insert the empty paragraph before the JSON is built.
- [ ] **Step 4: Save:** inside list items, a `horizontalRule` right after a `paragraph` is written with a blank line before it (the stock item writes children tight).
- [ ] **Step 5: Add** all new layouts to the three-save character-count test (`ordered lists never lose a character…`, or a sibling test for bullets). Run `npm test`; expected PASS.
- [ ] **Step 6: Commit** `fix: keep headings and rules inside list items`.

### Task 3: Link reference definitions are kept verbatim

**Files:**
- Modify: `src/renderer/src/editor/nodes/raw-html.ts` (or a sibling node in `nodes/`) and `extensions.ts` registration
- Test: `tests/editor-roundtrip.test.ts`

- [ ] **Step 1: Failing tests.** `CASES`: `linkDefUnused: '[r]: https://x.ch'`, `linkDefs: 'a\n\n[1]: https://x.ch "T"\n[2]: https://y.ch'`, `linkDefInItem: '- a\n\n  [r]: https://x.ch'` (or `NORMALISED` with the item normalisation, no character lost). `NORMALISED`: `linkDefUsed: ['Quelle [1]\n\n[1]: https://x.ch', 'Quelle [1](https://x.ch)\n\n[1]: https://x.ch']`, stable on the second save.
- [ ] **Step 2: Run**; expected FAIL.
- [ ] **Step 3: Implement:** marked's `def` tokens (today dropped) become a raw block holding the definition's `raw` text, shown like a raw HTML block, saved byte for byte. Consecutive definition lines stay one block with their newlines. Used references keep resolving on load.
- [ ] **Step 4: Run** `npm test`; expected PASS.
- [ ] **Step 5: Commit** `fix: keep link reference definitions verbatim`.

### Task 4: Autolinked e-mails and `www.` addresses save as typed

**Files:**
- Modify: `src/renderer/src/editor/nodes/markdown-safety.ts` (`isBareLink`, `delims`) and the link render in `extensions.ts`
- Test: `tests/editor-roundtrip.test.ts`

- [ ] **Step 1: Failing tests.** `CASES`: `bareEmail: 'Mail: hans@example.com bitte'`, `bareWww: 'Siehe www.example.com hier'`, `emailLink: '[Hans](mailto:hans@example.com)'` (stays a link). `NORMALISED`: `angleEmail: ['Mail an <hans@example.com>', 'Mail an hans@example.com']`.
- [ ] **Step 2: Run**; expected FAIL.
- [ ] **Step 3: Implement:** one helper `bareLinkText(text, href): boolean` true for `href === text` (http/https), `href === 'mailto:' + text`, `href === 'http://' + text` with text starting `www.`; used by the link renderer and by `isBareLink`/`delims`.
- [ ] **Step 4: Run** `npm test`; expected PASS.
- [ ] **Step 5: Commit** `fix: keep bare e-mail and www addresses as typed`.

### Task 5: Item lines after a lazy-continuation blocker stay in the item; footnote table growth

**Files:**
- Modify: list item save path in `src/renderer/src/editor/nodes/markdown-safety.ts`; footnote save path in `nodes/footnotes.ts` if the growth comes from there
- Test: `tests/editor-roundtrip.test.ts`

- [ ] **Step 1: Failing tests.** Three saves stable and no character lost: `- #tag\n  weiter`, `- #tag  \n  b`, `1. #tag\n   b`, `- ```x\n  b` (if it reads as text), and `- item\n  [^1]: x\n  | a |\n  | - |\n  | 1 |` (assert save 2 === save 3, characters kept). Prefer exact `CASES`; where the first save normalises, `NORMALISED` with stable second save.
- [ ] **Step 2: Run**; expected FAIL.
- [ ] **Step 3: Implement** spec decision 5: in a list item paragraph, once a written line would stop marked's lazy continuation (marked's rule: starts with `#`, a fence, a thematic break, or has 4+ leading spaces), the following lines get the item content indent (marker width). Lines before stay as now. Then find and fix the source of the extra blank line per save in the footnote-plus-table layout (`superpowers:systematic-debugging`).
- [ ] **Step 4: Run** `npm test`; expected PASS, no `CASES` changed.
- [ ] **Step 5: Commit** `fix: keep item lines in the item and stop footnote table growth`.

### Task 6: Ordered list start `0` and `)` delimiter; heading paste joins lines

**Files:**
- Modify: `src/renderer/src/editor/nodes/ordered-list.ts`; heading guard in `extensions.ts` or `markdown-safety.ts`; paste path in `src/renderer/src/editor/paste/` or `nodes/ai-paste.ts`
- Test: `tests/editor-roundtrip.test.ts`, `tests/editor-paste.test.ts`

**Interfaces:**
- Produces: `orderedList` attr `delimiter: '.' | ')'` (default `'.'`, not rendered to HTML attrs other than `data-delimiter`).

- [ ] **Step 1: Failing tests.** `CASES`: `olZero: '0. a\n1. b'`, `olParen: '1) a\n2) b'`, `olParenNested: '1) a\n   1) b'`, `olParenMath: '1) a\n   $$\n   x\n   $$'`. Paste test: pasting `'Tq\nw'` as text into a heading gives heading text `'Tq w'` and saves `# Tq w`. Unit: a heading JSON with text `'a\nb'` serialises as `# a b`.
- [ ] **Step 2: Run**; expected FAIL.
- [ ] **Step 3: Implement:** keep `start` 0 (today `0` falls back to 1); store and write the delimiter for numeric lists on both the marked and stock paths; letters and roman unchanged. Heading: paste into a heading replaces line breaks with spaces; the heading serializer replaces any `\n` in its text with a space as a guard.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`; expected PASS.
- [ ] **Step 5: Commit** `fix: keep ordered list start 0 and ) delimiter, one-line heading paste`.

### Task 7: Docs

**Files:**
- Modify: `docs/BACKLOG.md` (F3 follow-ups section only), `SPEC.md` ("Markdown kept as written")

- [ ] **Step 1:** Remove fixed bullets from "Follow-ups from F3", keep the rest with the spec's reasons where useful.
- [ ] **Step 2:** SPEC: brackets stay bare unless a link could form; link definitions kept verbatim; bare e-mail and `www.` addresses kept; ordered `0.` and `)` kept; headings in list items kept.
- [ ] **Step 3: Commit** `docs: F3 follow-ups in spec and backlog`.
