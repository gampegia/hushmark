# Hushmark backlog

Owned by the manager session. Other sessions update only the status of the item they work on.
Status: `idea` → `brainstorming` → `spec` → `plan` → `building` → `review` → `done`.

## Now

| # | Item | Status | Branch | Spec / plan |
|---|---|---|---|---|
| F3 | Render most standard Markdown: no damage on save (HTML, footnotes, ~x~, [[…]], callouts), KaTeX formulas, paste of AI answers (HTML with KaTeX, Markdown with \( \)), code colors, callouts, footnotes | review | `feature/markdown-rendering` | [spec](superpowers/specs/2026-11-29-markdown-rendering-design.md) |

## Next (requested by the user)

| # | Item | Notes |
|---|---|---|

## Done

| # | Item | PR |
|---|---|---|
| F1 | Note links | [#2](https://github.com/gampegia/hushmark/pull/2) |
| F2 | Quick capture / dump lists | [#3](https://github.com/gampegia/hushmark/pull/3) |

## Later (agreed ideas)

| # | Item | Notes |
|---|---|---|
| L1 | Focus mode | Hide sidebar/tabs, dim everything except the current paragraph. Design a practical version. |
| L2 | Recently opened / favorites | Quick way back to what you were working on. |
| L3 | Command palette (`Ctrl+Shift+P`) | Search and run every action from the keyboard. `Ctrl+K` stays the link picker (F1). |
| L4 | Slash commands (`/`) | Insert heading, table, link, checklist … while typing. |
| L5 | Claude integration (subscription, no API key) | Stage 1: a Claude Code skill that knows the vault conventions (Claude Code already reads/edits plain `.md`). Stage 2: a local MCP server shipped with Hushmark (search, read, append to dump lists, tidy up) for Claude Desktop and Claude Code. claude.ai web/mobile would need a public remote MCP server, so not planned. |

## Follow-ups from F1 (not blocking)

- Links from other editors in reference style or `<…>` form are normalised on save (pre-existing; fits F3).
- Link scanner edge cases: indented code blocks, nested links, unbalanced `[` performance.
- A tab opened during a slow rename is not held by the save gate.
- No "changed outside" toast when typing during an external-change reload.
- e2e window takes focus; stray OS keystrokes can make it flaky (`showInactive()` in test mode).

## Follow-ups from F3 (not blocking)

No character is lost in any of these; most are stock TipTap list behaviour.

- User check: copy a real ChatGPT and Claude answer (formula + code block) with Ctrl+C and with the copy button, paste, save. Test fixtures were built from memory.
- List items: `- # H` saves as `- H` (the `#` is lost); `- ---` and `- a\n  ---` lose the rule; `1. a\n\n   ---` becomes a setext heading on the second save; a link definition inside an item is dropped.
- Ordered lists: `1)` and `a)` save as `1.` / `a.`, `0.` as `1.`, loose lists become tight; `1. > q` saves as `1. \> q`; a list with a checkbox or block-first item uses the stock path.
- Code pasted into a heading stores a newline (`# Tq\nw`, malformed on reload).
- Brackets in text (`[1]`, `a[i]`, `[Option]`) gain `\[ \]` on the first save. Escape only where a link could form.
- Footnotes: a table after a definition line inside a list item becomes text; `- item\n  [^1]: x\n  weiter` gains a blank line; duplicate definition ids are not flagged.
- Escaper: `` x*`c`* `` and `a <!-- b` are over-escaped; a bare e-mail is autolinked on load; `- #hashtag` plus a hard break ends the item.
- Callouts: body lexed without the marker line (`> [!NOTE]\n>     x` becomes fenced code); deleting a title with a two-space separator leaves trailing spaces.
- Paste: a one-word paragraph sharing a `div` with one code block can be read as the code header; bare `<pre>` without `<code>` gains a blank last line.
- Raw HTML: a non-block tag line under a task item ends the item; block start detection is quadratic on unclosed tags.
- A refused (invalid) formula source is lost on a shortcut close (the original formula stays).

## Ideas (not yet agreed)

- Markdown rendering left out of F3: mermaid diagrams, emoji shortcodes, rendered sub-/superscript, definition lists

- Backlinks ("what links here")
- Dark mode (colors are already CSS variables)
- Export to PDF/HTML
- Dictation in quick capture
- Semantic search ("what did I think about budget?")
- Local AI tidy-up of dump lists
- L6 Web clipper (Chrome extension): save the current page or a text selection into a dump list as `- [ ] [Title](url) · note`, using the same chooser as quick capture. Optional Claude summary note in `Clips/` via the local `claude -p` (subscription, no API key), linked from the entry. Talks to the tray app via Chrome native messaging and queues clips while Hushmark is not running.
- L7 Logitech MX Master 4: stage 1, no code (assign `Ctrl+Alt+N` etc. per app in Logi Options+). Stage 2, a Logi Actions SDK plugin exposing Hushmark actions for the Actions Ring (capture, capture into a specific list, open today, focus mode, "where was I?", inbox triage). Stage 3, haptic pulse as confirmation (capture saved / error) and for a focus-session timer; check first whether plugins may trigger haptics.
