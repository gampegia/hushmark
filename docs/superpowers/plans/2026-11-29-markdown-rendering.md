# Markdown rendering (F3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hushmark shows AI-generated Markdown properly (formulas, code colors, callouts, footnotes) and never damages it on save (raw HTML, footnotes, single tildes, `[[…]]`, callout markers).

**Architecture:** Every new Markdown element is a small TipTap extension with its own `markdownTokenizer` / `parseMarkdown` / `renderMarkdown`, registered in `createExtensions()` in `src/renderer/src/editor/extensions.ts` (same pattern as `PlainUrlLink`). The text scanning (where does an HTML block end, is `$5` a formula, is this paste Markdown) lives in pure modules under `src/renderer/src/editor/syntax/` and `src/renderer/src/editor/paste/` that import nothing from TipTap and are tested directly. Rendering that costs time (KaTeX, highlighting, footnote numbers) runs per node or debounced, never over the whole document per keystroke.

**Tech Stack:** TipTap 3.35 (`@tiptap/core`, `@tiptap/markdown` on marked), `@tiptap/extension-mathematics` + KaTeX, `@tiptap/extension-code-block-lowlight` + lowlight 3 + highlight.js 11, vitest with happy-dom, Playwright e2e in `scripts/e2e.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-29-markdown-rendering-design.md`

## Global Constraints

- Round-trip is sacred: every case below must survive `roundTrip()` byte-for-byte (after `.trim()`, as the existing suite compares), apart from the accepted normalisations in the spec ("setext → ATX, `_x_` → `*x*`, `* item` → `- item`, `***`/`___` → `---`, indented code → fenced, backslash break → two spaces, `<url>` → bare URL, reference links → inline links, table padding"). Every existing case in `tests/editor-roundtrip.test.ts` stays green in every task.
- All `@tiptap/*` packages on the same version, `^3.35.0`. `katex` must satisfy the math extension's peer range `^0.16.4 || ^0.17.0 || ^0.18.0` (latest katex is 0.19.1, which is outside it): use `katex@^0.18`. `lowlight@^3.3.0`, `highlight.js@^11`. All go into `devDependencies` like the existing TipTap packages (the renderer is bundled).
- KaTeX options everywhere: `throwOnError: false`, `trust: false`. KaTeX CSS and fonts are imported from `node_modules/katex` and bundled by vite, never loaded from a CDN. The CSP in `src/renderer/index.html` stays unchanged (`font-src` falls back to `'self'`).
- No `innerHTML` of user HTML. Pasted HTML is only parsed with `DOMParser` into a detached document; raw HTML in notes is shown as text, never rendered. The only HTML inserted into the live DOM is KaTeX output and `icon()` SVG strings from `src/renderer/src/icons.ts`.
- Colors only via design tokens at the top of `src/renderer/src/styles.css` (new tokens for callouts, raw HTML, math errors, code theme go there).
- UI text German. Repo docs English, plain, no em dashes, sentence-case headings. New code comments may be English.
- Inline math needs a closing `$` on the same line and no whitespace right inside the delimiters (`$x$` yes, `$ 5 and $` no). `$5 and $10` stays text.
- Typing must not get slower: no whole-document KaTeX or highlight re-render per keystroke. Each task states how it avoids it.
- e2e runs in background test mode: it never takes OS focus (`focusTaken(app) === 0` checks stay). New e2e steps use `win.evaluate` / Playwright on the page, never OS-level input or real clipboard.
- Non-goals stay out: no rendered HTML, no mermaid, no emoji, no rendered sub-/superscript, no definition lists, no toolbar buttons, no formula palette.
- Quality gates before the branch is done: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review Focus

1. **Math-looking text in code:** `` `$x$` `` and fenced code containing `$$` must stay code, never become math. Test in Task 6 (`mathInCode`).
2. **A `<details>` without its closing tag** (half-written note) must not swallow the rest of the file into one raw block. Expected: the raw block ends at the next blank line, like CommonMark. Test in Task 2 (`unclosedDetails`).
3. **Paste into a code block** must insert the clipboard text verbatim, no Markdown or math conversion. Test in Task 8 (`paste into code block stays plain`).
4. **A formula edited to empty** must not leave an invisible node that saves as `$$`. Expected: committing an empty source deletes the node. Test in Task 7 (`empty source deletes the formula`).
5. **A footnote reference without a definition** (and the reverse) must round-trip and render without crashing. Test in Task 3 (`orphan footnotes`) and Task 11 (`missing definition is marked`).

---

## File structure

| Path | Responsibility |
|---|---|
| `src/renderer/src/editor/syntax/html-scan.ts` | Pure: where a raw HTML block / inline HTML run starts and ends |
| `src/renderer/src/editor/syntax/footnote-scan.ts` | Pure: footnote reference and definition-run scanning |
| `src/renderer/src/editor/syntax/math-scan.ts` | Pure: inline `$…$` / `$$…$$` and block `$$` scanning, price heuristic |
| `src/renderer/src/editor/syntax/callout-scan.ts` | Pure: `> [!TYPE]± title` marker parsing |
| `src/renderer/src/editor/syntax/escape.ts` | Pure: text escaping for serialisation without breaking `[[…]]` and `~` |
| `src/renderer/src/editor/paste/paste-transform.ts` | Pure: `\( \)` → `$`, Markdown detection, paste source choice, KaTeX HTML → math placeholders |
| `src/renderer/src/editor/nodes/raw-html.ts` | `rawBlock` node, `rawHtmlInline` mark |
| `src/renderer/src/editor/nodes/footnotes.ts` | `footnoteRef`, `footnoteGroup`, `footnoteDef` nodes, numbering plugin |
| `src/renderer/src/editor/nodes/markdown-safety.ts` | Strike only on `~~`, escaping override |
| `src/renderer/src/editor/nodes/math.ts` | Extended `InlineMath` / `BlockMath` with Markdown and input rule |
| `src/renderer/src/editor/nodes/math-view.ts` | KaTeX node view with click-to-edit |
| `src/renderer/src/editor/nodes/callout.ts` | `callout` + `calloutTitle` nodes and node view |
| `src/renderer/src/editor/nodes/code-highlight.ts` | Lowlight code block with the language list |
| `src/renderer/src/editor/nodes/ai-paste.ts` | Paste extension wiring the transforms |
| `src/renderer/src/editor/extensions.ts` | Registers all of the above |
| `src/renderer/src/main.ts` | Imports `katex/dist/katex.min.css` |
| `src/renderer/src/styles.css` | Tokens and styles for the new elements |
| `src/renderer/src/icons.ts` | Five callout icons |
| `tests/fixtures/paste/*` | Paste samples |
| `scripts/e2e.mjs` | Paste and formula-edit steps |

Tests: new cases go into the `CASES` object of `tests/editor-roundtrip.test.ts` (so the stability test covers them too); scanner tests in `tests/syntax-*.test.ts`; view behaviour in `tests/editor-*.test.ts` with `// @vitest-environment happy-dom`.

Helper used by view and paste tests (add to `tests/helpers/round-trip.ts` in Task 6):

```ts
/** Editor mounted on a detached element so node views and plugins run. Caller destroys it. */
export function mountEditor(md: string): Editor
```

---

### Task 1: Upgrade TipTap and add the new packages

**Files:**
- Modify: `package.json`, `package-lock.json`

**Interfaces:**
- Produces: installed `@tiptap/*@^3.35.0`, `@tiptap/extension-mathematics`, `@tiptap/extension-code-block-lowlight`, `katex@^0.18`, `lowlight@^3.3.0`, `highlight.js@^11`. No code changes.

- [ ] **Step 1: Record the baseline**

Run: `npm test` and `npm run typecheck`
Expected: both green on 3.33 (if not, stop and report; this task must not start on a red suite).

- [ ] **Step 2: Upgrade and install**

Run: `npm install -D @tiptap/core@^3.35.0 @tiptap/extension-highlight@^3.35.0 @tiptap/extension-image@^3.35.0 @tiptap/extension-list@^3.35.0 @tiptap/extension-placeholder@^3.35.0 @tiptap/extension-table@^3.35.0 @tiptap/markdown@^3.35.0 @tiptap/pm@^3.35.0 @tiptap/starter-kit@^3.35.0 @tiptap/extension-mathematics@^3.35.0 @tiptap/extension-code-block-lowlight@^3.35.0 katex@^0.18 lowlight@^3.3.0 highlight.js@^11`
Expected: no peer-dependency warnings. `npm ls @tiptap/core` shows a single 3.35.x.

- [ ] **Step 3: Verify the API facts later tasks rely on**

Check in `node_modules` and note any difference in the commit message body:
- `@tiptap/markdown`: `MarkdownManager.escapeMarkdownSyntax(text)` still exists and `editor.markdown` is the manager (Task 4 overrides it).
- `@tiptap/core`: `MarkdownTokenizer` is still `{ name, level?, start?, tokenize }`.
- `@tiptap/extension-mathematics`: exports `InlineMath` and `BlockMath`, attribute name `latex`, and what Markdown syntax (if any) they already register (Task 6 replaces it).
- `@tiptap/extension-code-block-lowlight`: inherits `renderMarkdown` / `parseMarkdown` from `CodeBlock`.

- [ ] **Step 4: Run the gates**

Run: `npm test` then `npm run typecheck` then `npm run build`
Expected: all green, round-trip suite unchanged. If a round-trip case changes, fix it here (that is the gate of this task) before committing.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: upgrade TipTap to 3.35, add math, lowlight and KaTeX packages"
```

---

### Task 2: Raw HTML survives (blocks, multi-block `<details>`, inline)

**Files:**
- Create: `src/renderer/src/editor/syntax/html-scan.ts`, `src/renderer/src/editor/nodes/raw-html.ts`
- Modify: `src/renderer/src/editor/extensions.ts`, `src/renderer/src/styles.css`
- Test: `tests/syntax-html.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Produces:
  - `scanHtmlBlock(src: string): string | null` returns the raw text of an HTML block at the start of `src` (no trailing newline), or `null`.
  - `scanHtmlInline(src: string): string | null` returns the raw text of an inline HTML run at the start of `src`, or `null`.
  - Node `rawBlock` (block, `content: 'text*'`, `code: true`, `marks: ''`, attr `kind: 'html' | 'markdown'`, default `'html'`). Task 3 reuses it with `kind: 'markdown'`.
  - Mark `rawHtmlInline` (`code: true`, `inclusive: false`, `excludes: '_'`).
  - `export const RawBlock`, `export const RawHtmlInline` from `nodes/raw-html.ts`.

Rules for `scanHtmlBlock`: the line must start (up to 3 spaces) with `<tag`, `</tag`, or `<!--`. Comment: until `-->`. A tag that has a matching closing tag later in `src`: up to and including the line with the matching close, counting nested same-name tags. Otherwise: until the next blank line (CommonMark rule 7 behaviour). `scanHtmlInline`: a comment, a single void or self-closing tag (`<br>`, `<br/>`, `<img …>`), or `<tag …>…</tag>` closed on the same line (same-name nesting counted). Anything else: `null`.

- [ ] **Step 1: Write the failing scanner tests**

```ts
// tests/syntax-html.test.ts
it('details spans blank lines and Markdown up to its closing tag', () => {
  const src = '<details>\n<summary>Mehr</summary>\n\nVersteckter **Text**\n\n- Punkt\n\n</details>\n\nNachher'
  expect(scanHtmlBlock(src)).toBe('<details>\n<summary>Mehr</summary>\n\nVersteckter **Text**\n\n- Punkt\n\n</details>')
})
it('nested same-name tags close at the outer tag', () => {
  expect(scanHtmlBlock('<div>\n<div>a</div>\n\nb\n</div>\nx')).toBe('<div>\n<div>a</div>\n\nb\n</div>')
})
it('unclosed details ends at the blank line', () => {
  expect(scanHtmlBlock('<details>\n<summary>S</summary>\n\nRest')).toBe('<details>\n<summary>S</summary>')
})
it('comment block', () => expect(scanHtmlBlock('<!-- Notiz\nzwei -->\n\nx')).toBe('<!-- Notiz\nzwei -->'))
it('not HTML', () => expect(scanHtmlBlock('a <b>c</b>')).toBeNull())
it('inline kbd', () => expect(scanHtmlInline('<kbd>Ctrl</kbd>+S')).toBe('<kbd>Ctrl</kbd>'))
it('inline br', () => expect(scanHtmlInline('<br>weiter')).toBe('<br>'))
it('inline unclosed tag is not HTML', () => expect(scanHtmlInline('<kbd>Ctrl')).toBeNull())
it('a less-than sign is not HTML', () => expect(scanHtmlInline('< 5')).toBeNull())
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/syntax-html.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `scanHtmlBlock` and `scanHtmlInline` in `syntax/html-scan.ts`**

Plain string scanning with a tag-name regex `/^[A-Za-z][\w-]*/`; void list: `area base br col embed hr img input link meta source track wbr`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/syntax-html.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the failing round-trip cases** to `CASES` in `tests/editor-roundtrip.test.ts`

```ts
htmlDetails: 'Vorher\n\n<details>\n<summary>Mehr</summary>\n\nVersteckter **Text**\n\n- Punkt\n\n</details>\n\nNachher',
htmlComment: '<!-- Notiz -->\n\nText',
inlineHtml: 'Drück <kbd>Ctrl</kbd>+<kbd>S</kbd> zum Speichern.',
inlineBr: 'Zeile<br>weiter',
unclosedDetails: '<details>\n<summary>S</summary>\n\nRest bleibt **Markdown**.',
```

Run: `npx vitest run tests/editor-roundtrip.test.ts`
Expected: the five new cases FAIL (tags dropped).

- [ ] **Step 6: Implement `RawBlock` and `RawHtmlInline` in `nodes/raw-html.ts`, register both in `createExtensions()` before `Markdown`**

- `RawBlock`: `markdownTokenizer: { name: 'rawBlock', level: 'block', start: (src) => src.search(/^ {0,3}</m), tokenize }` using `scanHtmlBlock`; token `{ type: 'rawBlock', raw, text }` where `raw` includes the consumed trailing newline. `parseMarkdown` creates the node with one text child (`token.text`). `renderMarkdown` returns the node's text unchanged. `renderHTML`: `['pre', { class: 'raw-block', 'data-kind': kind, spellcheck: 'false' }, ['code', 0]]`. Enter inserts a newline (like a code block); Mod-Enter / triple Enter at end exits (reuse the `exitCode` command).
- `RawHtmlInline`: `markdownTokenizer: { name: 'rawHtmlInline', level: 'inline', start: (src) => src.indexOf('<'), tokenize }` using `scanHtmlInline`. `parseMarkdown` applies the mark to `token.text`. `renderMarkdown` returns the children unescaped (`code: true` puts it in `codeTypes`, so the manager does not escape). `renderHTML`: `['span', { class: 'raw-inline', spellcheck: 'false' }, 0]`.
- Add tokens `--raw-bg` and `--raw-text` (muted, mono) and `.tiptap pre.raw-block`, `.tiptap .raw-inline` rules (font `var(--font-mono)`, smaller size, muted color). Final look is decided in the Task 9 design pass.

Performance: no plugin, no node view; plain `renderHTML`.

- [ ] **Step 7: Run all tests**

Run: `npm test`
Expected: PASS, including the stability test.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/syntax/html-scan.ts src/renderer/src/editor/nodes/raw-html.ts src/renderer/src/editor/extensions.ts src/renderer/src/styles.css tests/syntax-html.test.ts tests/editor-roundtrip.test.ts
git commit -m "fix: keep raw HTML blocks and inline HTML on save"
```

---

### Task 3: Footnotes stay in place

**Files:**
- Create: `src/renderer/src/editor/syntax/footnote-scan.ts`, `src/renderer/src/editor/nodes/footnotes.ts`
- Modify: `src/renderer/src/editor/extensions.ts`
- Test: `tests/syntax-footnote.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Consumes: `RawBlock` with `kind: 'markdown'` (Task 2).
- Produces:
  - `scanFootnoteRef(src: string): { raw: string; id: string } | null` for `[^id]` at the start of `src`; `id` matches `/^[^\]\s^]+$/`; not followed by `:` (that is a definition).
  - `scanFootnoteDefs(src: string): { raw: string; defs: { id: string; text: string }[]; complex: boolean } | null`: a run of consecutive definition lines `[^id]: text` at the start of `src`, each with lazy continuation lines, ending at a blank line. `complex: true` when the next block after the blank line is indented 4 spaces (a multi-paragraph definition).
  - Nodes: `footnoteRef` (inline atom, attr `id`), `footnoteGroup` (block, `content: 'footnoteDef+'`), `footnoteDef` (block, `content: 'inline*'`, attr `id`). Exported as `FootnoteRef`, `FootnoteGroup`, `FootnoteDef`.

- [ ] **Step 1: Write the failing scanner tests**

```ts
it('ref', () => expect(scanFootnoteRef('[^1] und')).toEqual({ raw: '[^1]', id: '1' }))
it('definition is not a ref', () => expect(scanFootnoteRef('[^1]: x')).toBeNull())
it('tight run of definitions', () => {
  expect(scanFootnoteDefs('[^1]: Erste.\n[^note]: Zweite\nweiter\n\nText')).toEqual({
    raw: '[^1]: Erste.\n[^note]: Zweite\nweiter\n', complex: false,
    defs: [{ id: '1', text: 'Erste.' }, { id: 'note', text: 'Zweite\nweiter' }]
  })
})
it('indented continuation paragraph is complex', () => {
  expect(scanFootnoteDefs('[^1]: Eins.\n\n    Zwei.\n')?.complex).toBe(true)
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/syntax-footnote.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement both scanners in `syntax/footnote-scan.ts`**

For `complex: true`, `raw` covers the whole definition run including all following blank-line + 4-space-indented blocks.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/syntax-footnote.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the failing round-trip cases**

```ts
footnotes: 'Text mit Fussnote[^1] und noch einer[^note].\n\n[^1]: Erste Notiz.\n[^note]: Zweite *Notiz*.',
footnoteLoose: 'A[^a] B[^b]\n\n[^a]: Eins.\n\n[^b]: Zwei.',
footnoteMidFile: 'Absatz[^x].\n\n[^x]: Mitten im Text.\n\nWeiter unten.',
footnoteMultiPara: 'A[^m]\n\n[^m]: Erster Absatz.\n\n    Zweiter Absatz.',
orphanFootnotes: 'Ohne Definition[^fehlt].\n\n[^unbenutzt]: Ohne Verweis.',
```

Run: `npx vitest run tests/editor-roundtrip.test.ts`
Expected: new cases FAIL (`[^1](note)` form).

- [ ] **Step 6: Implement the nodes in `nodes/footnotes.ts`, register them in `createExtensions()`**

- `FootnoteRef`: inline tokenizer (`start: (src) => src.indexOf('[^')`), renders `[^id]`. `renderHTML`: `['sup', { class: 'footnote-ref', 'data-id': id }]` (number comes in Task 11). Its tokenizer must win over the link tokenizer (custom marked extensions run before built-ins; verify with the test).
- `FootnoteGroup`: block tokenizer using `scanFootnoteDefs`. `complex: false` → `footnoteGroup` with one `footnoteDef` per def, inline content via `helpers.parseInline(text)`. `complex: true` → a `rawBlock` with `kind: 'markdown'` holding `raw` without the final newline (decided: multi-paragraph definitions are kept verbatim, not rendered). `renderMarkdown` of the group joins defs with `'\n'` so tight runs stay tight; each def renders `[^id]: ` + children.
- `FootnoteDef.renderHTML`: `['div', { class: 'footnote-def', 'data-id': id }, 0]`.

Performance: no plugin in this task.

- [ ] **Step 7: Run all tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/syntax/footnote-scan.ts src/renderer/src/editor/nodes/footnotes.ts src/renderer/src/editor/extensions.ts tests/syntax-footnote.test.ts tests/editor-roundtrip.test.ts
git commit -m "fix: keep footnote references and definitions in place on save"
```

---

### Task 4: Single tildes stay text, no escaping of `[[…]]`

**Files:**
- Create: `src/renderer/src/editor/syntax/escape.ts`, `src/renderer/src/editor/nodes/markdown-safety.ts`
- Modify: `src/renderer/src/editor/extensions.ts`
- Test: `tests/syntax-escape.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Produces:
  - `escapeMarkdownText(text: string): string`: same as the manager's default (`/([\\`*_[\]~])/g` → `\$1`) except: brackets of a `[[…]]` pair (`/\[\[[^[\]\n]+\]\]/`) are not escaped, and a `~` is escaped only when it touches another `~`.
  - `markdownSafety(): AnyExtension` (strike only on `~~`, installs `escapeMarkdownText`).

- [ ] **Step 1: Write the failing escape tests**

```ts
it('note link brackets stay', () => expect(escapeMarkdownText('Siehe [[Projekt Alpha]].')).toBe('Siehe [[Projekt Alpha]].'))
it('single tilde stays', () => expect(escapeMarkdownText('H~2~O ~5')).toBe('H~2~O ~5'))
it('double tilde is escaped', () => expect(escapeMarkdownText('a~~b')).toBe('a\\~\\~b'))
it('lone bracket is still escaped', () => expect(escapeMarkdownText('[x]')).toBe('\\[x\\]'))
it('stars still escaped', () => expect(escapeMarkdownText('a*b')).toBe('a\\*b'))
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/syntax-escape.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `escapeMarkdownText` in `syntax/escape.ts`**

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/syntax-escape.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the failing round-trip cases**

```ts
singleTilde: 'H~2~O und ~ungefähr~ 5, aber ~~durch~~ bleibt.',
wikiLink: 'Siehe [[Projekt Alpha]] und [[Ordner/Notiz|Alias]].',
```

Run: `npx vitest run tests/editor-roundtrip.test.ts`
Expected: both FAIL (`H~~2~~O`, `\[\[Projekt Alpha\]\]`).

- [ ] **Step 6: Implement `markdownSafety()` in `nodes/markdown-safety.ts`, register in `createExtensions()`**

- Strike: replace StarterKit's strike (`StarterKit.configure({ strike: false })`) with `Strike.extend({ markdownTokenizer })` whose inline tokenizer matches only `~~text~~` (no `~` run of length 1 or 3+ inside the delimiters) and emits `del` tokens, so the GFM single-tilde `del` never wins. If marked still parses `~x~` through its built-in `del` rule, additionally pass `Markdown.configure({ markedOptions })` or override the `del` inline tokenizer to return `undefined` for single tildes; the test decides.
- Escaping: in the extension's `onCreate`, set `editor.markdown.escapeMarkdownSyntax = escapeMarkdownText` (verified in Task 1 Step 3). The `[[`-link trigger in `noteLinks` is unaffected.

Note for the commit body: a source `\~` is normalised to `~` on save (single tildes no longer need escaping).

- [ ] **Step 7: Run all tests**

Run: `npm test`
Expected: PASS (existing `inline` case with `~~durch~~` still green).

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/syntax/escape.ts src/renderer/src/editor/nodes/markdown-safety.ts src/renderer/src/editor/extensions.ts tests/syntax-escape.test.ts tests/editor-roundtrip.test.ts
git commit -m "fix: single tildes stay text and [[links]] are not escaped on save"
```

---

### Task 5: Callouts round-trip

**Files:**
- Create: `src/renderer/src/editor/syntax/callout-scan.ts`, `src/renderer/src/editor/nodes/callout.ts`
- Modify: `src/renderer/src/editor/extensions.ts`
- Test: `tests/syntax-callout.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Produces:
  - `parseCalloutMarker(line: string): { type: string; fold: '' | '+' | '-'; title: string } | null` for the first line of a blockquote after `> ` (`[!TYPE]` with `TYPE` = `/[A-Za-z][\w-]*/`, case kept as written).
  - `CALLOUT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const` and `calloutKind(type: string): (typeof CALLOUT_TYPES)[number] | 'other'` (case-insensitive).
  - Nodes `callout` (block, `content: 'calloutTitle block*'`, attrs `type: string`, `fold: string`) and `calloutTitle` (`content: 'inline*'`). Exported `Callout`, `CalloutTitle`.

- [ ] **Step 1: Write the failing marker tests**

```ts
it('plain', () => expect(parseCalloutMarker('[!NOTE]')).toEqual({ type: 'NOTE', fold: '', title: '' }))
it('title', () => expect(parseCalloutMarker('[!WARNING] Achtung')).toEqual({ type: 'WARNING', fold: '', title: 'Achtung' }))
it('fold and lowercase', () => expect(parseCalloutMarker('[!tip]- Eingeklappt')).toEqual({ type: 'tip', fold: '-', title: 'Eingeklappt' }))
it('not a callout', () => expect(parseCalloutMarker('[!] x')).toBeNull())
it('kind', () => { expect(calloutKind('Warning')).toBe('warning'); expect(calloutKind('FOO')).toBe('other') })
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/syntax-callout.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `parseCalloutMarker` and `calloutKind`**

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/syntax-callout.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the failing round-trip cases**

```ts
calloutNote: '> [!NOTE]\n> Wichtig zu wissen.',
calloutTitle: '> [!WARNING] Achtung\n> Nicht löschen.\n>\n> Zweiter Absatz.',
calloutFold: '> [!tip]- Eingeklappt\n> Inhalt',
calloutUnknown: '> [!FOO]\n> Unbekannt',
calloutEmpty: '> [!IMPORTANT]',
calloutList: '> [!CAUTION]\n> - eins\n> - zwei',
```

Run: `npx vitest run tests/editor-roundtrip.test.ts`
Expected: FAIL (`\[!NOTE\]`).

- [ ] **Step 6: Implement `Callout` and `CalloutTitle`, register in `createExtensions()`**

- Block tokenizer `callout` (`start: (src) => src.search(/^ {0,3}> ?\[!/m)`): take the blockquote lines (`>`-prefixed, lazy continuation as in CommonMark), check the first with `parseCalloutMarker`, strip one `> ` / `>` per line, parse the rest with `helpers.blockTokens` / `parseChildren`. A blockquote whose first line is not a marker is left to the normal blockquote.
- `renderMarkdown`: first line `> [!${type}]${fold}` + (title ? ' ' + title : ''); body rendered with `h.renderChildren` and each line prefixed `> `, empty lines `>` (as the existing blockquote renderer does; reuse its prefixing).
- `renderHTML` for now: `['div', { class: 'callout', 'data-callout': calloutKind(type) }, 0]`, `calloutTitle` → `['div', { class: 'callout-title' }, 0]`. Node view and styling come in Task 10.

- [ ] **Step 7: Run all tests**

Run: `npm test`
Expected: PASS (`quote` case still a plain blockquote).

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/syntax/callout-scan.ts src/renderer/src/editor/nodes/callout.ts src/renderer/src/editor/extensions.ts tests/syntax-callout.test.ts tests/editor-roundtrip.test.ts
git commit -m "fix: keep callout markers on save"
```

---

### Task 6: Math in Markdown (parse, save, price heuristic)

**Files:**
- Create: `src/renderer/src/editor/syntax/math-scan.ts`, `src/renderer/src/editor/nodes/math.ts`
- Modify: `src/renderer/src/editor/extensions.ts`, `tests/helpers/round-trip.ts`
- Test: `tests/syntax-math.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Produces:
  - `scanInlineMath(src: string, prev: string): { raw: string; latex: string; delim: '$' | '$$' } | null`. `prev` is the character before `src` (`''` at start). Rules: not after `\` or `$`; `$$…$$` on one line → `delim: '$$'`; `$…$`: first char after `$` not whitespace, closing `$` on the same line, not preceded by whitespace or `\`, not followed by a digit.
  - `scanBlockMath(src: string): { raw: string; latex: string; form: 'lines' | 'single' } | null`. `lines`: a line that is exactly `$$`, content lines, a line exactly `$$` (latex = content verbatim, no trim). `single`: a whole line `$$latex$$`.
  - `INLINE_MATH_INPUT: RegExp`: input rule regex ending in `$`, same rules as `scanInlineMath`.
  - Nodes `inlineMath` (attrs `latex`, `delim`) and `blockMath` (attrs `latex`, `form`), built from the official `InlineMath` / `BlockMath`. Exported `MathInline`, `MathBlock`.
  - `parseHTML` of the nodes (used by paste in Task 8): `span[data-type="inline-math"][data-latex]` and `div[data-type="block-math"][data-latex]`.
  - `mountEditor(md: string): Editor` in `tests/helpers/round-trip.ts`.

- [ ] **Step 1: Write the failing scanner tests**

```ts
it('inline', () => expect(scanInlineMath('$E = mc^2$ gilt', ' ')).toEqual({ raw: '$E = mc^2$', latex: 'E = mc^2', delim: '$' }))
it('prices stay text', () => { expect(scanInlineMath('$5 and $10', ' ')).toBeNull(); expect(scanInlineMath('$10', ' ')).toBeNull() })
it('space inside delimiters', () => expect(scanInlineMath('$ x $', '')).toBeNull())
it('escaped dollar', () => expect(scanInlineMath('$x$', '\\')).toBeNull())
it('closing followed by digit', () => expect(scanInlineMath('$a$5', '')).toBeNull())
it('no line break inside', () => expect(scanInlineMath('$a\nb$', '')).toBeNull())
it('double inline', () => expect(scanInlineMath('$$x^2$$ und', ' ')?.delim).toBe('$$'))
it('block lines', () => expect(scanBlockMath('$$\n\\int_0^1 x\\,dx\n$$\nweiter')).toEqual({ raw: '$$\n\\int_0^1 x\\,dx\n$$\n', latex: '\\int_0^1 x\\,dx', form: 'lines' }))
it('block single', () => expect(scanBlockMath('$$x^2$$\n')?.form).toBe('single'))
it('unclosed block is not math', () => expect(scanBlockMath('$$\nx\n\ntext')).toBeNull())
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/syntax-math.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `scanInlineMath`, `scanBlockMath`, `INLINE_MATH_INPUT` in `syntax/math-scan.ts`**

An unclosed `$$` block (no closing `$$` before a blank line or end) returns `null`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/syntax-math.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the failing round-trip cases**

```ts
mathInline: 'Die Formel $E = mc^2$ gilt.',
mathBlock: 'Davor\n\n$$\n\\int_0^1 x^2\\,dx\n$$\n\nDanach',
mathBlockMultiLine: '$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$',
mathBlockSingle: '$$x^2 + y^2 = z^2$$',
mathInlineDouble: 'Inline $$a+b$$ hier.',
mathInvalid: 'Kaputt $\\frac{1}{$ bleibt.',
prices: 'Kostet $5 and $10 im Laden.',
escapedDollar: 'Nur \\$5 heute.',
mathInCode: 'Code `$x$` und\n\n```tex\n$$\nx\n$$\n```',
mathInList: '- Punkt $a^2$\n- $$b$$',
```

Run: `npx vitest run tests/editor-roundtrip.test.ts`
Expected: the math cases FAIL or pass for the wrong reason; add an assertion test that checks node types:

```ts
it('formulas become math nodes, prices stay text', () => {
  const editor = new Editor({ extensions: createExtensions() })
  editor.commands.setContent('A $x$ B $5 and $10\n\n$$\ny\n$$', { contentType: 'markdown' })
  const types: string[] = []
  editor.state.doc.descendants((n) => { types.push(n.type.name) })
  expect(types.filter((t) => t === 'inlineMath')).toHaveLength(1)
  expect(types.filter((t) => t === 'blockMath')).toHaveLength(1)
  editor.destroy()
})
```

Expected: FAIL.

- [ ] **Step 6: Implement `MathInline` and `MathBlock` in `nodes/math.ts`, register in `createExtensions()`**

- `InlineMath.extend({...})` / `BlockMath.extend({...})` from `@tiptap/extension-mathematics` (not the `Mathematics` bundle), with extra attrs (`delim` default `'$'`, `form` default `'lines'`), our tokenizers (inline `start: (src) => src.indexOf('$')`, pass `prev` from the lexer context or check it inside `tokenize` from `tokens`/src offset; block `start: (src) => src.search(/^\$\$/m)`), `parseMarkdown`, and `renderMarkdown`: inline → `${delim}${latex}${delim}`, block `lines` → `$$\n${latex}\n$$`, `single` → `$$${latex}$$`.
- Replace the official input rules with one input rule on `INLINE_MATH_INPUT` creating `inlineMath` (`delim: '$'`). No block input rule (spec: "if cheap"; block formulas come from paste or typing `$$` lines in source).
- Disable any Markdown handling the official nodes bring (Task 1 Step 3 notes which).
- KaTeX rendering is the official node view for now; Task 7 replaces it.
- Add `mountEditor` to `tests/helpers/round-trip.ts`: `new Editor({ element: document.createElement('div'), extensions: createExtensions() })` then `setContent(md, { contentType: 'markdown' })`.

- [ ] **Step 7: Run all tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/syntax/math-scan.ts src/renderer/src/editor/nodes/math.ts src/renderer/src/editor/extensions.ts tests/helpers/round-trip.ts tests/syntax-math.test.ts tests/editor-roundtrip.test.ts
git commit -m "feat: parse and save $ and $$ formulas as math nodes"
```

---

### Task 7: Formula view (KaTeX, click to edit, errors, offline fonts)

**Files:**
- Create: `src/renderer/src/editor/nodes/math-view.ts`
- Modify: `src/renderer/src/editor/nodes/math.ts`, `src/renderer/src/main.ts`, `src/renderer/src/styles.css`
- Test: `tests/editor-math-view.test.ts`

**Interfaces:**
- Consumes: `MathInline`, `MathBlock`, `mountEditor` (Task 6).
- Produces: `createMathView(display: boolean): NodeViewRenderer` used by both nodes via `addNodeView`. DOM contract (CSS and e2e rely on it):
  - wrapper `span.math-inline` / `div.math-block`, `data-latex` attribute kept current;
  - rendered KaTeX in `.math-render`; invalid LaTeX adds class `math-error` to the wrapper and shows the source text in `.math-render` with `title` = KaTeX message;
  - while editing: class `math-editing` on the wrapper and an `input.math-source` (inline) or `textarea.math-source` (block).

Behaviour: `selectNode()` (click or arrow-key selection) opens the source editor with the current latex, focused. Enter (inline) or Ctrl+Enter (block) or blur commits: `tr.setNodeMarkup(getPos(), undefined, { ...attrs, latex })`, one undo step; committing an empty or whitespace-only source deletes the node. Escape cancels and puts the cursor after the node. `stopEvent` returns true for events inside `.math-source`; `ignoreMutation` true for the whole view. `update(node)` re-renders KaTeX only when `node.attrs.latex` changed.

KaTeX call: `katex.render(latex, el, { displayMode: display, throwOnError: false, trust: false })`; detect errors by `el.querySelector('.katex-error')`.

- [ ] **Step 1: Write the failing view tests**

```ts
// @vitest-environment happy-dom
it('renders KaTeX', () => {
  const ed = mountEditor('A $x^2$ B')
  expect(ed.view.dom.querySelector('.math-inline .math-render .katex')).not.toBeNull()
  ed.destroy()
})
it('invalid LaTeX shows the source in error style', () => {
  const ed = mountEditor('A $\\frac{1}{$ B')
  const el = ed.view.dom.querySelector('.math-inline')!
  expect(el.classList.contains('math-error')).toBe(true)
  expect(el.textContent).toContain('\\frac{1}{')
  ed.destroy()
})
it('editing the source changes the saved Markdown', () => {
  const ed = mountEditor('A $x$ B')
  ed.commands.setNodeSelection(2)
  const input = ed.view.dom.querySelector<HTMLInputElement>('input.math-source')!
  input.value = 'y^2'
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(ed.getMarkdown()).toBe('A $y^2$ B')
  ed.destroy()
})
it('block keeps its form after an edit', () => { /* '$$\nx\n$$' → edit via textarea + Ctrl+Enter → '$$\nz\n$$' */ })
it('empty source deletes the formula', () => { /* commit '' → getMarkdown() === 'A  B' */ })
it('Escape keeps the old source', () => { /* type, Escape → 'A $x$ B' */ })
it('typing in a paragraph does not re-render formulas', () => {
  const spy = vi.spyOn(katex, 'render')
  const ed = mountEditor('A $x$ B $y$\n\n$$\nz\n$$\n\nText')
  spy.mockClear()
  ed.commands.insertContentAt(ed.state.doc.content.size - 1, 'abc')
  expect(spy).not.toHaveBeenCalled()
  ed.destroy()
})
```

Write the three commented tests fully in the same style (exact expected strings as given).

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/editor-math-view.test.ts`
Expected: FAIL (no `.math-render`).

- [ ] **Step 3: Implement `createMathView` in `nodes/math-view.ts` and wire it with `addNodeView` in `nodes/math.ts`**

Performance: one node view per formula, KaTeX runs only on create and on a latex change of that node.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/editor-math-view.test.ts`
Expected: PASS.

- [ ] **Step 5: Bundle KaTeX CSS and fonts**

Add `import 'katex/dist/katex.min.css'` to `src/renderer/src/main.ts` (after `./styles.css` so KaTeX sizing is not overridden). Add tokens `--math-error` (text) and `--math-edit-bg`, styles for `.math-inline`, `.math-block`, `.math-error`, `.math-editing`, `.math-source` (mono font, no layout jump between view and edit where possible), selected-node outline with `--accent`.

Run: `npm run build` then check `out/renderer/assets` contains `KaTeX_Main-Regular*.woff2` and the built CSS has no `http` font URL: `node -e "const fs=require('fs');const d='out/renderer/assets';const f=fs.readdirSync(d);if(!f.some(x=>/^KaTeX_Main-Regular.*\.woff2$/.test(x)))process.exit(1);for(const c of f.filter(x=>x.endsWith('.css')))if(/url\(\s*['\"]?https?:/.test(fs.readFileSync(d+'/'+c,'utf8')))process.exit(2)"`
Expected: exit code 0.

- [ ] **Step 6: Design pass**

Run `impeccable` (formula look, error state, edit field), then `emil-design-eng` (switch between rendered and source, selection and focus states, no jarring jump), then `unslop-ui --surface` on the editor with formulas. Apply the results in `styles.css` only via tokens.

- [ ] **Step 7: Run all tests and typecheck**

Run: `npm test` then `npm run typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/nodes/math-view.ts src/renderer/src/editor/nodes/math.ts src/renderer/src/main.ts src/renderer/src/styles.css tests/editor-math-view.test.ts
git commit -m "feat: render formulas with KaTeX and edit their source in place"
```

---

### Task 8: Paste AI answers

**Files:**
- Create: `src/renderer/src/editor/paste/paste-transform.ts`, `src/renderer/src/editor/nodes/ai-paste.ts`, `tests/fixtures/paste/chatgpt-selection.html`, `tests/fixtures/paste/claude-selection.html`, `tests/fixtures/paste/chatgpt-copy.md`, `tests/fixtures/paste/claude-copy.md`, `tests/fixtures/paste/plain-prices.txt`
- Modify: `src/renderer/src/editor/extensions.ts`
- Test: `tests/paste-transform.test.ts`, `tests/editor-paste.test.ts`

**Interfaces:**
- Consumes: `parseHTML` selectors of the math nodes (Task 6): `span[data-type="inline-math"][data-latex]`, `div[data-type="block-math"][data-latex]`.
- Produces:
  - `normalizeMathDelimiters(md: string): string`: `\(x\)` → `$x$`; `\[ … \]` → `$$\n…\n$$` when the `\[` and `\]` stand on their own lines, else `$$…$$`; trims one space inside `\( x \)` so the result passes the `$` rule. Never inside fenced code or inline code.
  - `looksLikeMarkdown(text: string): boolean`: true when any line is a heading `^#{1,6} `, list item `^\s*([-*+]|\d+[.)]) `, fence `^```  `, quote `^> `, table separator `^\|?\s*:?-{3,}`, or the text contains `**x**`, `[x](y)`, `\(`/`\[` math, or a `$$` line. Prices and plain sentences: false.
  - `type PasteSource = 'html' | 'markdown' | 'default'`; `choosePasteSource(c: { html: string; text: string }): PasteSource`: `'html'` when the HTML contains a TeX annotation (`application/x-tex`); else `'markdown'` when `looksLikeMarkdown(text)`; else `'default'`.
  - `mathFromHtml(html: string): string`: parse with `DOMParser` (detached), for every `annotation[encoding="application/x-tex"]` replace its outermost container (`.katex-display`, else `.katex`, else `math`) with `<div data-type="block-math" data-latex>` when the container is `.katex-display` or `math[display="block"]`, else `<span data-type="inline-math" data-latex>`, set via `setAttribute`; return `body.innerHTML` of the detached document.
  - `aiPaste(): AnyExtension` with a ProseMirror plugin: `transformPastedHTML` → `mathFromHtml`; `handlePaste` → `'markdown'` inserts `normalizeMathDelimiters(text)` with `editor.commands.insertContent(…, { contentType: 'markdown' })` and returns true; otherwise false. Inside a code block (`$from.parent.type.spec.code`): return false and skip transforms, so the text is pasted verbatim.

Fixtures: hand-built samples in the shape ChatGPT and Claude put on the clipboard (KaTeX spans with `katex-mathml` + `annotation`, `katex-display` for display math, a `<pre><code class="language-python">` block, a heading, a list, a table). The `.md` fixtures use `\( \)` and `\[ \]` on own lines, a fenced code block with `$` inside, and a price.

- [ ] **Step 1: Write the fixtures and the failing transform tests**

```ts
it('inline and display delimiters', () => {
  expect(normalizeMathDelimiters('Es gilt \\( a^2 \\) und\n\\[\nb\n\\]')).toBe('Es gilt $a^2$ und\n$$\nb\n$$')
})
it('code stays untouched', () => {
  const md = '```\n\\(x\\)\n```\n`\\[y\\]`'
  expect(normalizeMathDelimiters(md)).toBe(md)
})
it('markdown detection', () => {
  expect(looksLikeMarkdown(read('chatgpt-copy.md'))).toBe(true)
  expect(looksLikeMarkdown(read('plain-prices.txt'))).toBe(false)
  expect(looksLikeMarkdown('Kostet $5 and $10.')).toBe(false)
})
it('source choice', () => {
  expect(choosePasteSource({ html: read('chatgpt-selection.html'), text: 'garbled' })).toBe('html')
  expect(choosePasteSource({ html: '<p>x</p>', text: read('claude-copy.md') })).toBe('markdown')
  expect(choosePasteSource({ html: '', text: read('plain-prices.txt') })).toBe('default')
})
it('KaTeX HTML becomes math placeholders with the TeX source', () => {
  const out = mathFromHtml(read('chatgpt-selection.html'))
  expect(out).toContain('data-type="inline-math" data-latex="E = mc^2"')
  expect(out).toContain('data-type="block-math"')
  expect(out).not.toContain('katex-html')
})
it('bare MathML with a TeX annotation counts too', () => {
  const html = '<p>A <math display="block"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math></p>'
  expect(mathFromHtml(html)).toContain('data-type="block-math" data-latex="x"')
})
```

(`read(name)` reads `tests/fixtures/paste/<name>` as UTF-8. Use the TeX strings the fixtures contain.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/paste-transform.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the four functions in `paste/paste-transform.ts`**

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/paste-transform.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing editor paste tests** (`tests/editor-paste.test.ts`, happy-dom)

Paste by calling the plugin props directly: `ed.view.someProp('handlePaste', (f) => f(ed.view, fakeEvent({ 'text/html': html, 'text/plain': text }), Slice.empty))`, and for the HTML path `ed.view.pasteHTML(html)` (ProseMirror runs `transformPastedHTML`).

```ts
it('HTML selection with KaTeX becomes math nodes', () => {
  const ed = mountEditor('')
  ed.view.pasteHTML(read('chatgpt-selection.html'))
  const md = ed.getMarkdown()
  expect(md).toContain('$E = mc^2$')
  expect(md).toMatch(/\$\$\n[\s\S]+\n\$\$/)
  expect(md).toContain('```python')
  ed.destroy()
})
it('Markdown with \\( \\) is inserted rendered with $ math', () => { /* claude-copy.md → getMarkdown contains '$a^2$' and '# ' heading, no '\\(' */ })
it('plain text with prices stays plain', () => { /* 'Kostet $5 and $10.' → getMarkdown() === 'Kostet $5 and $10.' and no inlineMath node */ })
it('paste into code block stays plain', () => { /* '```\n\n```' with cursor inside, paste claude-copy.md text → code block text equals the raw fixture text */ })
```

Write the commented tests fully with the exact expectations given.

- [ ] **Step 6: Run to verify they fail**

Run: `npx vitest run tests/editor-paste.test.ts`
Expected: FAIL.

- [ ] **Step 7: Implement `aiPaste()` in `nodes/ai-paste.ts`, register in `createExtensions()`**

The image paste in `note-editor.ts` (`editorProps.handlePaste`) runs first and only claims image files, so it stays as is.

Performance: runs only on paste.

- [ ] **Step 8: Run all tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/renderer/src/editor/paste src/renderer/src/editor/nodes/ai-paste.ts src/renderer/src/editor/extensions.ts tests/fixtures/paste tests/paste-transform.test.ts tests/editor-paste.test.ts
git commit -m "feat: paste AI answers with formulas (KaTeX HTML and Markdown with \\( \\))"
```

---

### Task 9: Code colors

**Files:**
- Create: `src/renderer/src/editor/nodes/code-highlight.ts`
- Modify: `src/renderer/src/editor/extensions.ts`, `src/renderer/src/styles.css`
- Test: `tests/editor-code-highlight.test.ts`, `tests/editor-roundtrip.test.ts`

**Interfaces:**
- Produces: `LANGUAGES: Record<string, LanguageFn>` and `createCodeBlock(): AnyExtension` (CodeBlockLowlight configured with `lowlight = createLowlight(LANGUAGES)`, `defaultLanguage: null`), `export const lowlight` (for the spy test). StarterKit gets `codeBlock: false`.
- Language list (highlight.js names, aliases come from the grammars): `bash`, `c`, `cpp`, `csharp`, `css`, `diff`, `go`, `java`, `javascript`, `json`, `markdown`, `php`, `powershell`, `python`, `rust`, `sql`, `typescript`, `xml` (covers html), `yaml`.

- [ ] **Step 1: Write the failing tests**

Round-trip cases:

```ts
codeLangs: '```python\ndef f(x):\n    return x * 2\n```\n\n```ts\nconst a: number = 1\n```',
codeUnknownLang: '```mermaid\ngraph TD; A-->B\n```',
codeNoLang: '```\nplain\n```',
```

View tests (happy-dom):

```ts
it('known language gets token classes', () => {
  const ed = mountEditor('```js\nconst a = 1\n```')
  expect(ed.view.dom.querySelector('pre code .hljs-keyword')?.textContent).toBe('const')
  ed.destroy()
})
it('typing in a paragraph does not re-highlight', () => {
  const spy = vi.spyOn(lowlight, 'highlight')
  const ed = mountEditor('```js\nconst a = 1\n```\n\nText')
  spy.mockClear()
  ed.commands.insertContentAt(ed.state.doc.content.size - 1, 'abc')
  expect(spy).not.toHaveBeenCalled()
  ed.destroy()
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/editor-code-highlight.test.ts tests/editor-roundtrip.test.ts`
Expected: view tests FAIL; round-trip cases may already pass (keep them as the guard).

- [ ] **Step 3: Implement `createCodeBlock()` and register it**

If the spy test fails because the official plugin re-highlights on every doc change, wrap: only rebuild decorations when the transaction's changed ranges touch a code block (map the old decorations otherwise).

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/editor-code-highlight.test.ts tests/editor-roundtrip.test.ts`
Expected: PASS.

- [ ] **Step 5: Code theme from tokens**

Add tokens `--code-keyword`, `--code-string`, `--code-number`, `--code-comment`, `--code-function`, `--code-type`, `--code-attr`, `--code-meta` and map `.hljs-*` classes (keyword, built_in, literal, string, regexp, number, comment, title, title.function_, type, class, attr, attribute, meta, tag, name, deletion, addition) to them inside `.tiptap pre`.

- [ ] **Step 6: Design pass**

`impeccable` (calm, low-contrast palette that fits the existing `--code-bg`), `emil-design-eng` (nothing animated), `unslop-ui --surface` on a note with code. Values via tokens only.

- [ ] **Step 7: Run all tests and typecheck**

Run: `npm test` then `npm run typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/editor/nodes/code-highlight.ts src/renderer/src/editor/extensions.ts src/renderer/src/styles.css tests/editor-code-highlight.test.ts tests/editor-roundtrip.test.ts
git commit -m "feat: syntax colors for fenced code blocks"
```

---

### Task 10: Callout boxes and raw HTML look

**Files:**
- Modify: `src/renderer/src/editor/nodes/callout.ts`, `src/renderer/src/icons.ts`, `src/renderer/src/styles.css`
- Test: `tests/editor-callout.test.ts`

**Interfaces:**
- Consumes: `Callout`, `CalloutTitle`, `calloutKind`, `CALLOUT_TYPES` (Task 5); `icon(name)` from `icons.ts`.
- Produces: callout node view DOM: `div.callout[data-callout=<kind>]` > `span.callout-icon[contenteditable=false]` (SVG from `icon()`) + `div.callout-body` (contentDOM, first child `div.callout-title`). Empty title shows a default German label via `data-default-title` and CSS `::before` (not saved): note "Hinweis", tip "Tipp", important "Wichtig", warning "Warnung", caution "Vorsicht", other → the type as written. New icon names: `info`, `lightbulb`, `messageAlert`, `alertTriangle`, `octagonAlert` (Lucide paths), `other` uses `info`.

- [ ] **Step 1: Write the failing tests**

```ts
it('known type gets its box and icon', () => {
  const ed = mountEditor('> [!WARNING] Achtung\n> Text')
  const box = ed.view.dom.querySelector('.callout[data-callout="warning"]')!
  expect(box.querySelector('.callout-icon svg')).not.toBeNull()
  expect(box.querySelector('.callout-title')?.textContent).toBe('Achtung')
  ed.destroy()
})
it('unknown type is neutral', () => { /* '> [!FOO]\n> x' → data-callout="other", data-default-title="FOO" */ })
it('empty title shows the German default without saving it', () => { /* '> [!TIP]\n> x' → data-default-title="Tipp", getMarkdown() === '> [!TIP]\n> x' */ })
it('Enter in the title moves into the body', () => { /* cursor at end of title, press Enter (ed.commands.keyboardShortcut('Enter')), type 'neu' → '> [!NOTE] T\n> neu\n>\n> x' */ })
it('editing body text round-trips', () => { /* insert 'mehr ' at start of body → '> [!NOTE]\n> mehr Text' */ })
```

Write the commented tests fully. For Enter in the title: the decided behaviour is that Enter at the end of the title puts the cursor into a new first body paragraph.

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/editor-callout.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the callout node view, the Enter shortcut in `calloutTitle`, and the icons**

Performance: node view `update()` only touches `data-callout` / `data-default-title`; no plugin, nothing per keystroke outside the callout.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/editor-callout.test.ts`
Expected: PASS.

- [ ] **Step 5: Styles and design pass**

Tokens per kind: `--callout-note`, `--callout-tip`, `--callout-important`, `--callout-warning`, `--callout-caution`, `--callout-other` (accent color) plus matching `-bg` soft tones. Run `impeccable` (box, icon size, title weight, spacing next to quotes and code), `emil-design-eng` (caret and selection inside the box, hover), `unslop-ui --surface` on a note with all five callouts, an unknown one, raw HTML blocks and inline HTML chips (finalise the Task 2 raw look here).

- [ ] **Step 6: Run all tests and typecheck**

Run: `npm test` then `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/renderer/src/editor/nodes/callout.ts src/renderer/src/icons.ts src/renderer/src/styles.css tests/editor-callout.test.ts
git commit -m "feat: show callouts as colored boxes with icon and title"
```

---

### Task 11: Footnote numbers and look

**Files:**
- Create: `src/renderer/src/editor/syntax/footnote-numbers.ts`
- Modify: `src/renderer/src/editor/nodes/footnotes.ts`, `src/renderer/src/styles.css`
- Test: `tests/syntax-footnote.test.ts`, `tests/editor-footnotes.test.ts`

**Interfaces:**
- Consumes: `FootnoteRef`, `FootnoteDef` (Task 3).
- Produces:
  - `numberFootnotes(refIds: string[], defIds: string[]): Map<string, number>`: numbers by first reference order starting at 1; definitions without a reference continue the count in definition order.
  - Plugin `footnoteNumbers` in `nodes/footnotes.ts`: node decorations with `data-n` on each `footnoteRef` and `footnoteDef`, plus class `footnote-missing` on a ref without definition. CSS shows the number with `::after { content: attr(data-n) }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('numbers by first reference', () => {
  expect([...numberFootnotes(['b', 'a', 'b'], ['a', 'b', 'c'])]).toEqual([['b', 1], ['a', 2], ['c', 3]])
})
```

```ts
// tests/editor-footnotes.test.ts (happy-dom)
it('refs and defs show their number', () => {
  const ed = mountEditor('X[^note] Y[^1]\n\n[^1]: Eins.\n[^note]: Zwei.')
  expect([...ed.view.dom.querySelectorAll('.footnote-ref')].map((e) => e.getAttribute('data-n'))).toEqual(['1', '2'])
  expect(ed.view.dom.querySelector('.footnote-def[data-id="note"]')?.getAttribute('data-n')).toBe('1')
  ed.destroy()
})
it('missing definition is marked', () => { /* 'A[^x]' → .footnote-ref has class footnote-missing */ })
it('definition text stays editable and round-trips', () => { /* insert ' mehr' at end of def → '[^1]: Eins. mehr' in getMarkdown() */ })
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/syntax-footnote.test.ts tests/editor-footnotes.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `numberFootnotes` and the plugin**

Performance: same pattern as `linkStyleKey` in `extensions.ts`: full scan on load and on non-typing changes; while typing, map the decorations and rescan after `RESCAN_DELAY` (250 ms). Export `RESCAN_DELAY` and `TYPING_WINDOW` from `extensions.ts` or move them to a small shared module; do not duplicate the values.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run tests/syntax-footnote.test.ts tests/editor-footnotes.test.ts`
Expected: PASS.

- [ ] **Step 5: Styles and design pass**

Ref: small superscript number in `--accent`, `footnote-missing` in `--text-faint`. Def: muted, smaller text with its number in front, `footnoteGroup` with a thin top border. `impeccable`, `emil-design-eng`, `unslop-ui --surface` on a note with footnotes.

- [ ] **Step 6: Run all tests and typecheck**

Run: `npm test` then `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/renderer/src/editor/syntax/footnote-numbers.ts src/renderer/src/editor/nodes/footnotes.ts src/renderer/src/styles.css tests/syntax-footnote.test.ts tests/editor-footnotes.test.ts
git commit -m "feat: number footnotes and show definitions in place"
```

---

### Task 12: e2e, docs, backlog, quality gates

**Files:**
- Modify: `scripts/e2e.mjs`, `README.md`, `SPEC.md`, `docs/BACKLOG.md`

**Interfaces:**
- Consumes: math view DOM contract (Task 7), paste behaviour (Task 8), fixtures in `tests/fixtures/paste/`.

- [ ] **Step 1: Add the e2e steps** to `scripts/e2e.mjs` as a new numbered section before "Löschen mit Bestätigung", in the existing `check(...)` style with German messages:

1. Create a note "Formeln" (same way earlier sections create notes), click into the editor via `win.click` on `.note-view.active .tiptap` (page-level, no OS focus).
2. Paste the HTML sample: read `tests/fixtures/paste/chatgpt-selection.html` in Node, dispatch in the page `new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })` on `.note-view.active .tiptap` with a `DataTransfer` holding `text/html` and a garbled `text/plain`. Check `.math-inline .katex` and `.math-block .katex` exist.
3. Paste the Markdown sample `tests/fixtures/paste/claude-copy.md` the same way with only `text/plain`. Check a heading and `.math-inline` exist.
4. Edit a formula: click the first `.math-inline`, fill `input.math-source` with `a+b`, press Enter (`win.keyboard.press`, page-level). Wait for autosave (`sleep(900)`, as the dump step does).
5. Read the saved file and check: it contains `$a+b$`, a `$$` line, a fenced block with the fixture's language, contains no `\(` and no `katex`.
6. Screenshot `9-formeln.png`.

Keep the `focusTaken(app) === 0` checks passing; do not add any `BrowserWindow.focus()` or `show()`.

- [ ] **Step 2: Run the e2e**

Run: `npm run build && node scripts/e2e.mjs`
Expected: last line `ALLE TESTS OK`.

- [ ] **Step 3: Update the docs** (plain English, no em dashes, sentence-case headings)

- `README.md` Usage: one short paragraph or list on formulas (`$…$`, `$$`, click to edit), pasting AI answers, code colors, callouts, footnotes, raw HTML shown as text. Project layout: rows for `src/renderer/src/editor/syntax/`, `src/renderer/src/editor/paste/`, `src/renderer/src/editor/nodes/`.
- `SPEC.md` §2 File format: what is kept verbatim (raw HTML blocks incl. `<details>` up to its closing tag, footnotes in place, `~x~` literal, `[[…]]` unescaped, callout markers, formulas in their loaded form, code language tags), the `$` price rule, and that multi-paragraph footnote definitions are kept as raw text. §4 Interface: formula editing, callout boxes, footnote numbers, paste rules (HTML with TeX annotation wins, else Markdown if it looks like Markdown, else plain).
- `docs/BACKLOG.md`: F3 status `spec` → `review`. Nothing else in the backlog.

- [ ] **Step 4: Run all quality gates**

Run: `npm test` then `npm run typecheck` then `npm run build && node scripts/e2e.mjs`
Expected: all green, `ALLE TESTS OK`.

- [ ] **Step 5: Commit**

```bash
git add scripts/e2e.mjs README.md SPEC.md docs/BACKLOG.md
git commit -m "docs: describe Markdown rendering (F3); e2e for paste and formula edit"
```
