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
| L1 | Focus mode (`Ctrl+Shift+D`, paragraph dimming, `UiState` persistence) | [#15](https://github.com/gampegia/hushmark/pull/15) |
| F3+ | F3 follow-ups (tasks 4 to 7): bare links, list continuation, `0.` / `)`, heading paste, lone `&nbsp;` | [#17](https://github.com/gampegia/hushmark/pull/17) |
| F1/L2+ | F1 & L2 follow-ups: tab tooltip, O(N) link scanner + indented code, rename save gate, reload conflict toast + history snapshot | [#18](https://github.com/gampegia/hushmark/pull/18) |
| DM | Dark mode (`System` / `Hell` / `Dunkel`, WCAG AA tokens, Quick Capture sync) | [#19](https://github.com/gampegia/hushmark/pull/19) |
| BL | Backlinks ("Rückverweise": collapsible footer, incremental index, palette picker) | [#21](https://github.com/gampegia/hushmark/pull/21) |
| EX | Export single note to HTML and PDF (palette + explorer menu) | [#23](https://github.com/gampegia/hushmark/pull/23) |
| L1+ | Focus mode typewriter scrolling (`app.focusTypewriter`, `UiState.focusTypewriter`) | [#25](https://github.com/gampegia/hushmark/pull/25) |
| EX+ | Folder export to HTML tree and merged A4 PDF (explorer + palette picker) | [#27](https://github.com/gampegia/hushmark/pull/27) |
| SR | Ranked multi-term full-text and title search (accent/ss folding, proximity snippets, `<mark>` highlighting) | [#29](https://github.com/gampegia/hushmark/pull/29) |
| TB | Edit tables (GFM-safe cell schema, header guards, right-click menu, palette commands) | [#30](https://github.com/gampegia/hushmark/pull/30) |
| PL | Folder export and typewriter scroll polish (6 review follow-ups) | [#31](https://github.com/gampegia/hushmark/pull/31) |
| EM | Emoji shortcodes (`:smile:`, round-trip-safe inline atom node + HTML/PDF export, zero deps) | [#32](https://github.com/gampegia/hushmark/pull/32) |
| DQ | Quick Capture dictation (16 kHz mono WAV, local whisper CLI, scoped media permission) | [#34](https://github.com/gampegia/hushmark/pull/34) |
| SS | Semantic search (offline DE/EN stemming, synonym clusters, BM25 + cosine, `.notes/semantic-index.json`) | [#35](https://github.com/gampegia/hushmark/pull/35) |
| MM | Mermaid diagrams (offline Mermaid 12.4.1 NodeView, SVG sanitizer, async Chromium HTML/PDF export) | [#36](https://github.com/gampegia/hushmark/pull/36) |

## Later (agreed ideas)

| # | Item | Notes |
|---|---|---|

## Follow-ups from F1 (not blocking)

- Links from other editors in reference style or `<…>` form are normalised on save (pre-existing; fits F3).
- e2e window takes focus; stray OS keystrokes can make it flaky (`showInactive()` in test mode).

## Follow-ups from L1 to L5 (not blocking)

- Focus mode: user check: try `Ctrl+Shift+D` and typewriter scrolling in `npm run dev` at full and split-screen widths.
- Slash commands: an empty heading or quote left empty saves as nothing (stock toolbar behaviour); `Pfad: /` + Enter without a space runs the focused command (menu is visibly open). Popup look not checked by a person.
- Favorites: quick list with a favorites section is unit-tested only.
- User check: register the MCP server in Claude Desktop / Claude Code (see `docs/claude-integration.md`) and try one append. Not yet tested with the installer build (`npm run dist`).

## Follow-ups from F3 (not blocking)

Spec and rulings: `docs/superpowers/specs/2026-11-28-f3-followups-design.md`.
Fixed across F3 follow-ups: bare brackets, headings and rules in list items, link definitions kept (including before images), bare e-mail and `www.` addresses, item continuation lines after lazy-continuation blockers, footnote-plus-table growth, ordered list `0.` and `)`, one-line heading paste, and lone `&nbsp;` between two lists.

Left on purpose (no character lost):

- User check: copy a real ChatGPT and Claude answer (formula + code block) with Ctrl+C and with the copy button, paste, save. Test fixtures were built from memory.
- Ordered lists: `a)` saves as `a.`, loose lists become tight; `1. > q` saves as `1. \> q`; a list with a checkbox item uses the stock path.
- An empty first item of a nested list saves as `- &nbsp;`.
- Enter at the end of a heading inside a list item adds an empty paragraph to the item; `- [ ] # H` saves as `- [ ] \# H`.
- `- [ ] a\n  ---` saves as `- [ ] a\n\n  ---` (the editor shows a rule; strict CommonMark reads a setext heading); `- # H\n  [r]: x` gains a blank line.
- With a kept `[r]: u`, typed `[[r]]` saves as `[\[r]]`; labels of definitions inside task items are escaped doc-wide.
- A paragraph `\> [!r] x` loads as a lone `\` plus a callout (meaning changes, pre-existing).
- Footnotes: a table after a definition line inside a list item becomes text; duplicate definition ids are not flagged.
- Escaper: `` x*`c`* `` and `a <!-- b` are over-escaped; a bare e-mail is autolinked on load.
- Callouts: body lexed without the marker line (`> [!NOTE]\n>     x` becomes fenced code); deleting a title with a two-space separator leaves trailing spaces.
- Paste: a one-word paragraph sharing a `div` with one code block can be read as the code header; bare `<pre>` without `<code>` gains a blank last line.
- Raw HTML: a non-block tag line under a task item ends the item; block start detection is quadratic on unclosed tags.
- A refused (invalid) formula source is lost on a shortcut close (the original formula stays).

## Ideas (not yet agreed)

- Markdown rendering left out of F3: definition lists (high round-trip/false-positive risk on leading `: `), rendered sub-/superscript (`~x~` conflicts with `SPEC.md` and existing round-trip tests)
- Local AI tidy-up of dump lists
- L6 Web clipper (Chrome extension): save the current page or a text selection into a dump list as `- [ ] [Title](url) · note`, using the same chooser as quick capture. Optional Claude summary note in `Clips/` via the local `claude -p` (subscription, no API key), linked from the entry. Talks to the tray app via Chrome native messaging and queues clips while Hushmark is not running.
- L7 Logitech MX Master 4: stage 1, no code (assign `Ctrl+Alt+N` etc. per app in Logi Options+). Stage 2, a Logi Actions SDK plugin exposing Hushmark actions for the Actions Ring (capture, capture into a specific list, open today, focus mode, "where was I?", inbox triage). Stage 3, haptic pulse as confirmation (capture saved / error) and for a focus-session timer; check first whether plugins may trigger haptics.

## Follow-ups from Wave 1 (not blocking)

- Dictation: user check with a real microphone and local `whisper-cli` / `whisper` model in Quick Capture (`Ctrl+M`).
- Mermaid: user check with the packaged installer (`npm run dist`) verifying `extraResources/mermaid/mermaid.min.js` export.
