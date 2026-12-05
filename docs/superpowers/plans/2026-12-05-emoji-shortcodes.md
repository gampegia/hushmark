# Emoji shortcodes implementation plan

Spec: `docs/superpowers/specs/2026-12-05-emoji-shortcodes-design.md`
Branch: `feature/emoji-shortcodes`

## Steps

1. **Create shared shortcode module (`src/shared/emoji-shortcodes.ts`)**
   - Define `EMOJI_SHORTCODES` with ~160 common GitHub/Slack/Markdown shortcodes (all lowercase `[a-z0-9_+-]+` keys).
   - Export `EMOJI_SHORTCODE_RE = /^:([a-z0-9_+-]+):/`.
   - Export `lookupEmoji(shortcode: string): string | undefined` using `Object.prototype.hasOwnProperty.call`.
   - Export `scanEmojiShortcode(src: string, prevChar?: string, prevIsEmoji?: boolean)` and `findEmojiShortcodeStart(src: string)` enforcing word/colon boundary rules.

2. **Create TipTap inline atom node (`src/renderer/src/editor/nodes/emoji-shortcode.ts`)**
   - Implement `EmojiShortcode` (`group: 'inline'`, `inline: true`, `atom: true`, `selectable: true`).
   - Implement `addAttributes`, `parseHTML`, `renderHTML`, `renderText`, `markdownTokenizer`, `parseMarkdown`, `renderMarkdown`, and `addInputRules` (guarded against code blocks, raw blocks, code marks, and URLs).
   - Register `EmojiShortcode` in `src/renderer/src/editor/extensions.ts`.
   - Update `src/renderer/src/editor/nodes/markdown-safety.ts` (`NODE_EDGES`, `dollarUnits`, `MARKED_ATOMS`, `markedAtoms`) so marked emoji shortcodes (bold, italic, links, highlight, strike) round-trip cleanly.
   - Add `.tiptap .emoji-shortcode` styling in `src/renderer/src/styles.css`.

3. **Integrate with HTML/PDF export (`src/main/export-html.ts`)**
   - Add `emojiShortcode` inline extension using `findEmojiShortcodeStart` and `scanEmojiShortcode`.
   - Render `<span class="emoji-shortcode" title=":${shortcode}:" role="img" aria-label="${shortcode}">${emoji}</span>`.
   - Add `.doc-body .emoji-shortcode` to `BASE_CSS`.

4. **Tests**
   - Add `tests/editor-emoji.test.ts` covering:
     - Lookup safety (known shortcodes, unknown shortcodes, prototype keys like `toString`/`constructor`).
     - Editor rendering of recognized shortcodes as `.emoji-shortcode` atoms with `data-emoji-shortcode`, `title`, and Unicode emoji content, serializing back to `:shortcode:`.
     - Consecutive shortcodes (`:smile::rocket:`), marked shortcodes (`**:smile:**`, `[:rocket: Launch](https://example.com)`), headings, lists, callouts, footnotes, tables.
     - Literal preservation for unknown `:nope:`, times `12:30:00`, `12:100:00`, URLs `https://example.com` and `https://example.com/:smile:/test`, `std::vector`, `std::smile:`, `foo:smile:`, inline code `` `:smile:` ``, fenced code blocks, inline/block math, raw HTML.
     - Live typing InputRule (converts `:smile:` in paragraph, does not convert in code block, inline code, or URL; preserves bold mark; undo reverts).
     - `parseHTML` round-trip for editor copy/paste.
     - HTML export (`exportNoteToHtml`) rendering and skipping code/math/URLs/raw HTML/unknown shortcodes.
   - Append emoji shortcode round-trip cases to `CASES` in `tests/editor-roundtrip.test.ts` without modifying any existing cases.

5. **Documentation**
   - Update `SPEC.md` and `README.md` (plain English, zero em dashes).

6. **Verification**
   - Run `npm run typecheck`.
   - Run `npm run build`.
   - Run `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit cleanly on `feature/emoji-shortcodes`.
