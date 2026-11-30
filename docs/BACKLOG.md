# Hushmark backlog

Owned by the manager session. Other sessions update only the status of the item they work on.
Status: `idea` → `brainstorming` → `spec` → `plan` → `building` → `review` → `done`.

## Now

| # | Item | Status | Branch | Spec / plan |
|---|---|---|---|---|

## Next (requested by the user)

| # | Item | Notes |
|---|---|---|

## Done

| # | Item | PR |
|---|---|---|
| F1 | Note links | [#2](https://github.com/gampegia/hushmark/pull/2) |
| F2 | Quick capture / dump lists | [#3](https://github.com/gampegia/hushmark/pull/3) |
| F3 | Markdown rendering: formulas, AI paste, code colors, callouts, footnotes, no damage on save | [#4](https://github.com/gampegia/hushmark/pull/4) |
| L3 | Command palette (`Ctrl+Shift+P`) | [#6](https://github.com/gampegia/hushmark/pull/6) |
| L5 | Claude integration: Claude Code skill, local MCP server, user guide | [#8](https://github.com/gampegia/hushmark/pull/8) |
| F3+ | F3 follow-ups: bare brackets, headings in items, link definitions | [#10](https://github.com/gampegia/hushmark/pull/10) |
| L2 | Recently opened / favorites | [#11](https://github.com/gampegia/hushmark/pull/11) |
| L4 | Slash commands (`/`) | [#12](https://github.com/gampegia/hushmark/pull/12) |

## Later (agreed ideas)

| # | Item | Notes |
|---|---|---|
| L1 | Focus mode (next) | Hide sidebar/tabs, dim everything except the current paragraph. Design a practical version. |

## Follow-ups from F1 (not blocking)

- Links from other editors in reference style or `<…>` form are normalised on save (pre-existing; fits F3).
- Link scanner edge cases: indented code blocks, nested links, unbalanced `[` performance.
- A tab opened during a slow rename is not held by the save gate.
- No "changed outside" toast when typing during an external-change reload.
- e2e window takes focus; stray OS keystrokes can make it flaky (`showInactive()` in test mode).

## Follow-ups from L2 to L5 (not blocking)

- e2e flakes (fix before more e2e steps pile up): "Palette: Fett wirkt auf die Auswahl und wird gespeichert" fails in most runs on main since 2026-11-30 (lost keystrokes); "Palette: favorit fokussiert …" and the L2 favorites section timed out once. Keystroke timing; wait for state instead of typing blind.
- Slash commands: an empty heading or quote left empty saves as nothing (stock toolbar behaviour); `Pfad: /` + Enter without a space runs the focused command (menu is visibly open). Popup look not checked by a person.
- Favorites: the tab tooltip keeps the old path after a save-time rename (pre-existing in tabs.ts); quick list with a favorites section unit-tested only.
- User check: register the MCP server in Claude Desktop / Claude Code (see `docs/claude-integration.md`) and try one append. Not yet tested with the installer build (`npm run dist`).

## Follow-ups from F3 (not blocking)

Spec and rulings: `docs/superpowers/specs/2026-11-28-f3-followups-design.md`.
Fixed there: bare brackets, headings and rules in list items, link definitions kept.
Known round-trip bugs (characters lost):

- A lone `&nbsp;` paragraph between two lists is lost on save (empty paragraph writes nothing); the two lists merge. Pre-existing.
- A link definition directly followed by a line starting with an image (`[r]: u` / `![x](a.png)`) gains a blank line on save (no character lost, but the file changes).

Planned there but not built (weekly budget), plan tasks 4 to 6 in `docs/superpowers/plans/2026-11-28-f3-followups.md`:

- Bare e-mail and `www.` addresses are rewritten on save (`[hans@example.com](mailto:…)`, `[www.x.ch](http://www.x.ch)`).
- Item text after a line starting with `#` leaves the item on the second save (`- #tag\n  weiter` → `- #tag\n\nweiter`); `- item\n  [^1]: x` plus a table gains a blank line on every save.
- Ordered lists: `1)` saves as `1.`, `0.` as `1.`.
- Code pasted into a heading stores a newline (`# Tq\nw`, malformed on reload). Multi-line setext headings are now joined with a space on save; the paste side is still open.

Left on purpose (no character lost):

- User check: copy a real ChatGPT and Claude answer (formula + code block) with Ctrl+C and with the copy button, paste, save. Test fixtures were built from memory.
- Ordered lists: `a)` saves as `a.`, loose lists become tight; `1. > q` saves as `1. \> q`; a list with a checkbox item uses the stock path.
- An empty first item of a nested list saves as `- &nbsp;`.
- Enter at the end of a heading inside a list item adds an empty paragraph to the item; `- [ ] # H` saves as `- [ ] \# H`.
- `- [ ] a\n  ---` saves as `- [ ] a\n\n  ---` (the editor shows a rule; strict CommonMark reads a setext heading); `- # H\n  [r]: x` gains a blank line.
- With a kept `[r]: u`, typed `[[r]]` saves as `[\[r]]`; labels of definitions inside task items are escaped doc-wide.
- A paragraph `\> [!r] x` loads as a lone `\` plus a callout (meaning changes, pre-existing).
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
