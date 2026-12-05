# Emoji shortcodes: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/emoji-shortcodes`

## Intent

Markdown notes frequently use shortcodes like `:smile:`, `:white_check_mark:`, `:warning:`, or `:rocket:` for status markers and quick visual cues. Rendering recognized shortcodes as inline emoji in the editor and in exported HTML/PDF makes notes easier to scan while keeping the underlying `.md` files 100% unchanged (`:smile:` stays `:smile:` on disk, never converted to raw Unicode).

## Goals

1. **Zero-dependency curated shortcode table (`src/shared/emoji-shortcodes.ts`).**
   - Manager call: ship a static, zero-dependency `Record<string, string>` of ~160 common GitHub/Slack/Markdown emoji shortcodes (faces, hands/reactions, hearts, check and status symbols, arrows, productivity/tech objects, weather/nature/food).
   - Export `EMOJI_SHORTCODES`, `EMOJI_SHORTCODE_RE` (`^:([a-z0-9_+-]+):`), `lookupEmoji(shortcode)` (using `Object.prototype.hasOwnProperty.call` so prototype keys never match), `scanEmojiShortcode(src, prevChar, prevIsEmoji?)`, and `findEmojiShortcodeStart(src)`.
2. **Strict matching boundaries.**
   - Manager call: only exact recognized `:shortcode:` hits in `EMOJI_SHORTCODES` are tokenized. Unknown `:foo:`, times (`12:30:00`), URLs (`https://example.com`), namespaces (`std::vector`, `std::x:`), footnote definitions (`[^1]:`), and link reference definitions (`[r]:`) stay literal plain text.
   - A shortcode must not be preceded by `[A-Za-z0-9_:]` (except another consecutive `emojiShortcode` token, so `:smile::rocket:` works) and must not be followed by `[A-Za-z0-9_]`.
   - `findEmojiShortcodeStart(src)` only returns indices where `scanEmojiShortcode` succeeds, so non-shortcode colons (such as in `https://...` or `Time: 12:30`) never interrupt `marked`'s text or autolink scanning.
3. **Round-trip safe inline atom node (`src/renderer/src/editor/nodes/emoji-shortcode.ts`).**
   - Manager call: implement `EmojiShortcode` as a TipTap inline atom node (`group: 'inline'`, `inline: true`, `atom: true`, `selectable: true`, matching `FootnoteRef` caret UX) with a single `shortcode` attribute.
   - `renderHTML` emits `<span class="emoji-shortcode" data-emoji-shortcode="${shortcode}" title=":${shortcode}:" role="img" aria-label="${shortcode}">${char}</span>`.
   - `parseHTML` parses `span[data-emoji-shortcode]` back into `emojiShortcode` (only when recognized by `lookupEmoji`), preserving copy/paste inside the editor.
   - `renderText` returns the Unicode emoji character (or `:${shortcode}:` fallback).
   - `renderMarkdown` always outputs `:${node.attrs.shortcode}:`, guaranteeing that saving never turns `:smile:` into raw Unicode.
   - Manager call: include an `InputRule` so typing a recognized `:shortcode:` converts it immediately into the rendered emoji atom (with Backspace deleting it and one `Ctrl+Z` reverting it to literal `:shortcode:`), while never triggering inside code blocks, raw blocks, inline code marks, or URLs.
4. **Mark preservation on save (`src/renderer/src/editor/nodes/markdown-safety.ts`).**
   - Manager call: add `emojiShortcode` to `NODE_EDGES` (`[':', ':']`), `dollarUnits`, and `MARKED_ATOMS` so shortcodes inside bold, italic, highlight, strikethrough, or links (`**Hello :smile: world**`, `[:rocket: Launch](https://example.com)`) round-trip byte for byte without splitting surrounding marks.
5. **Export pipeline (`src/main/export-html.ts`).**
   - Manager call: register an `emojiShortcode` inline extension in `export-html.ts` using the same shared scanner and lookup table, rendering `<span class="emoji-shortcode" title=":${shortcode}:" role="img" aria-label="${shortcode}">${char}</span>`.
   - Runs synchronously with zero JS and zero network, skipping code blocks, inline code, math, raw HTML, and URLs, and passing the strict export CSP.
6. **Subtle styling (`src/renderer/src/styles.css` and `BASE_CSS`).**
   - Manager call: `.emoji-shortcode` keeps `font-style: normal` so emoji stay upright inside italic text; selected atoms in the editor use `outline: 1px solid var(--accent); outline-offset: 1px; border-radius: 3px;` (design tokens only, matching `.footnote-ref.ProseMirror-selectednode`).

## Non-goals

- Emoji autocomplete picker popup (can be added later as a separate item).
- Full Unicode CLDR dataset or external npm emoji packages.
- Converting raw Unicode emoji pasted by the user into `:shortcode:` syntax.
- Skin-tone modifier chaining or custom vault emoji images.

## Architecture

- `src/shared/emoji-shortcodes.ts`: curated map, `EMOJI_SHORTCODE_RE`, `lookupEmoji`, `scanEmojiShortcode`, `findEmojiShortcodeStart`.
- `src/renderer/src/editor/nodes/emoji-shortcode.ts`: TipTap `EmojiShortcode` inline atom node with `markdownTokenizer`, `parseMarkdown`, `renderMarkdown`, `parseHTML`, `renderHTML`, `renderText`, and `addInputRules`.
- `src/renderer/src/editor/extensions.ts`: register `EmojiShortcode` in `createExtensions`.
- `src/renderer/src/editor/nodes/markdown-safety.ts`: register `emojiShortcode` in `NODE_EDGES`, `dollarUnits`, and `MARKED_ATOMS`.
- `src/main/export-html.ts`: add `emojiShortcode` inline extension and `.doc-body .emoji-shortcode` rule in `BASE_CSS`.
- `src/renderer/src/styles.css`: add `.tiptap .emoji-shortcode` and `.tiptap .emoji-shortcode.ProseMirror-selectednode`.

## Docs to update

- `SPEC.md`: document emoji shortcode rendering and round-trip preservation under File format and Markdown rendering.
- `README.md`: mention emoji shortcodes under Markdown rendering and list `src/shared/emoji-shortcodes.ts` in the project layout table.
