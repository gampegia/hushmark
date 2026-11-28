# Markdown rendering – design

Status: approved 2026-11-29 · Branch: `feature/markdown-rendering` · Backlog: F3

## Intent

The user mostly pastes Markdown that an AI (ChatGPT, Claude) generated, including LaTeX formulas,
because they do not know the syntax by heart. Hushmark should show that content properly and,
above all, never damage it on save. Not every element needs a toolbar button.

## Current state (probe on main, 2026-11-28)

- Works and round-trips: headings 1–6, bold/italic/strike, inline code, fenced code (no colors),
  quotes, lists, task lists, links, images, rules, tables, highlight `==x==`.
- **Damaged on save** (breaks the round-trip guarantee):
  1. HTML blocks (`<details><summary>…`) and inline HTML (`<kbd>…</kbd>`): tags are dropped.
  2. Footnotes: `text[^1]` + `[^1]: note` becomes `text[^1](note)`; the definition is lost.
  3. Subscript `H~2~O` becomes strikethrough `H~~2~~O`.
  4. `[[Note]]` and callout markers `> [!NOTE]` get backslash-escaped (`\[\[Note\]\]`, `\[!NOTE\]`).
- Shown as plain text but preserved: math `$…$`/`$$…$$`, `^sup^`, `:emoji:`, mermaid code.
- Harmless normalisation (accepted, unchanged by this feature): setext → ATX, `_x_` → `*x*`,
  `* item` → `- item`, `***`/`___` → `---`, indented code → fenced, backslash break → two spaces,
  `<url>` → bare URL, reference links → inline links, table padding.

## Goals

1. **No damage:** the four damaged cases above survive load + save byte-for-byte (apart from the
   accepted normalisations listed above).
   - HTML blocks and inline HTML are kept as raw HTML. In the editor they are shown as a muted,
     monospace "raw" block / inline chip that can be edited as text; they are not rendered as HTML.
   - Single tildes (`~x~`) are no longer parsed as strikethrough; they stay literal text. `~~x~~`
     stays strikethrough.
   - `[[Note]]` and `> [!NOTE]` are written back without added backslashes.
2. **Math (approach A, chosen by the user):** `$…$` becomes an inline formula element and `$$…$$`
   (on its own lines) a block formula element, both rendered with KaTeX.
   - Clicking a formula shows its LaTeX source for editing in place; leaving shows the rendering.
   - Invalid LaTeX is shown in an error style with the source still visible; nothing is lost.
   - On save each formula is written back exactly as `$source$` / `$$\nsource\n$$` in the form
     it was loaded (tests pin this).
   - Built on the official TipTap math extension where it fits; Markdown parse/serialise added
     where it is missing.
   - No toolbar button required; typing `$…$` should create a formula (input rule) if cheap.
3. **Paste (decided with the user: mostly Ctrl+C on a selected AI answer, also the copy button):**
   - **Selected, rendered answer (clipboard has `text/html`):** formulas rendered with KaTeX are
     turned back into formula elements using their TeX source (KaTeX keeps it in
     `<annotation encoding="application/x-tex">`; MathML `<math>` with such an annotation counts
     too). Inline formulas become inline math, display formulas block math. KaTeX's visual HTML
     around them is dropped. Headings, lists, tables, code blocks (with language if the HTML
     carries it) and emphasis come through as normal content, as the editor already does for HTML.
   - **Copy button (clipboard has Markdown in `text/plain`, possibly also `text/html`):** the
     Markdown is inserted as rendered content; before that `\( … \)` becomes `$…$` and `\[ … \]`
     becomes `$$…$$`.
   - Which flavour wins when both are present is decided by the builder (prefer the source that
     preserves formulas); plain text that is not Markdown stays plain.
   - Works for ChatGPT and Claude in a browser and in their desktop apps (all render with KaTeX);
     e2e pastes one HTML sample and one Markdown sample.
4. **Code colors:** fenced code blocks with a language get syntax highlighting (lowlight /
   highlight.js common languages). The language tag and the code text round-trip unchanged.
5. **Callouts:** `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]` (GitHub/Obsidian
   syntax, optional title after the marker) are shown as a colored box with an icon and the title;
   the content stays editable. Unknown types are shown as a neutral box. Round-trip exact.
6. **Footnotes:** a reference `[^id]` is shown as a small superscript number; each definition
   `[^id]: text` is shown where it is in the file (AI answers put them at the end anyway) as a muted,
   smaller block with its number; the text stays editable. Round-trip exact.

## Non-goals

- Rendering HTML as HTML (security and round-trip risk).
- Mermaid diagrams, emoji shortcodes, rendered sub-/superscript, definition lists (backlog).
- Toolbar buttons for the new elements.
- Changing the accepted normalisations listed above.
- WYSIWYG formula editor (palette, visual math input).

## Anti-goals

- Any file loses or changes content the user did not touch.
- Typing becomes noticeably slower (KaTeX and highlighting must not re-render the whole document
  on every keystroke).
- Pasting plain text turns it into something unexpected (e.g. a price `$5 and $10` becoming a formula).

## Constraints

- TipTap 3 with `@tiptap/markdown`; follow the existing pattern of custom parse/render in
  `src/renderer/src/editor/extensions.ts` (as done for links). Round-trip tests for every element.
- KaTeX CSS/fonts must work offline in the packaged app (no CDN).
- Colors only via design tokens (callouts, raw HTML, errors, code theme). UI copy German.
- Electron security: no `innerHTML` of user HTML; KaTeX output only (with `trust: false`).
- Quality gates and design-skill pass per CLAUDE.md; e2e covers paste of an AI-style answer with
  `\( \)` math and a formula edit.

## Approaches

| | How | Verdict |
|---|---|---|
| **A: formula as its own element (chosen)** | Inline/block math nodes rendered by KaTeX; click to edit source | Robust, proven (official extension), behaves like an image |
| B: live preview over plain text | Text stays `$x$`, a widget covers it unless the cursor is inside | Byte-exact by nature, but cursor/selection/copy edge cases are many |

The other parts have one sensible way each: `code-block-lowlight` for colors; small custom
extensions with exact Markdown parse/render for callouts, footnotes, raw HTML, tildes and `[[`;
a paste transform for `\( \)` / `\[ \]`.

## Decided details (my calls, please check)

- Raw HTML is shown as an editable muted code-like element, never rendered.
- An HTML element that spans several blocks (e.g. `<details><summary>…</summary>` … blank lines,
  Markdown … `</details>`) is kept as ONE raw block from the opening to the matching closing tag;
  the Markdown inside it is not rendered (no broken-looking tag fragments).
- Footnote definitions are rendered in place, not moved to the end of the note.
- All `@tiptap/*` packages are upgraded together to the version the math and lowlight extensions
  need (3.35 at the time of writing).
- `$` math needs a closing `$` on the same line and no space right inside the delimiters
  (`$x$` yes, `$ 5 and $` no), to avoid turning prices into formulas.
- Callout and footnote rendering is read-friendly but stays editable in place.
- Highlighting uses a small set of common languages to keep the bundle small.

## Left to the builder

- Exact node/mark design and Markdown tokenizer details; whether the official math extension is
  used as is or wrapped.
- KaTeX options (e.g. `throwOnError: false`), font bundling.
- Highlight theme mapping to tokens; language list.
- How pasted Markdown is detected (heuristics) and inserted.
