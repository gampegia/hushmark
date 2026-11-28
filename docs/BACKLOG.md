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
