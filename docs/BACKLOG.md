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

## Later (agreed ideas)

| # | Item | Notes |
|---|---|---|
| L1 | Focus mode | Hide sidebar/tabs, dim everything except the current paragraph. Design a practical version. |
| L2 | Recently opened / favorites | Quick way back to what you were working on. |
| L4 | Slash commands (`/`) | Insert heading, table, link, checklist … while typing. |

## Follow-ups from F1 (not blocking)

- Links from other editors in reference style or `<…>` form are normalised on save (pre-existing; fits F3).
- Link scanner edge cases: indented code blocks, nested links, unbalanced `[` performance.
- A tab opened during a slow rename is not held by the save gate.
- No "changed outside" toast when typing during an external-change reload.
- e2e window takes focus; stray OS keystrokes can make it flaky (`showInactive()` in test mode).

## Follow-ups from L3 and L5 (not blocking)

- e2e step "Palette: Fett wirkt auf die Auswahl und wird gespeichert" is flaky (failed 2 of 4 runs on 2026-11-28, passes on rerun).
- User check: register the MCP server in Claude Desktop / Claude Code (see `docs/claude-integration.md`) and try one append. Not yet tested with the installer build (`npm run dist`).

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
