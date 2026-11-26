# Hushmark backlog

Owned by the manager session. Other sessions update only the status of the item they work on.
Status: `idea` → `brainstorming` → `spec` → `plan` → `building` → `review` → `done`.

## Now

| # | Item | Status | Branch | Spec / plan |
|---|---|---|---|---|
| F2 | Quick capture / dump lists: capture window on `Ctrl+Alt+N`, lists marked by `dump:` frontmatter, checked entries move to "Erledigt" | spec | `feature/quick-capture` | [spec](superpowers/specs/2026-11-28-quick-capture-design.md) |

## Next (requested by the user)

| # | Item | Notes |
|---|---|---|
| F3 | Render most standard Markdown | Not every element needs a toolbar button. Candidates: footnotes, code syntax highlighting, math, sub/superscript, callouts; check what is missing today. |

## Done

| # | Item | PR |
|---|---|---|
| F1 | Note links | [#2](https://github.com/gampegia/hushmark/pull/2) |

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

- Backlinks ("what links here")
- Dark mode (colors are already CSS variables)
- Export to PDF/HTML
- Dictation in quick capture
- Semantic search ("what did I think about budget?")
- Local AI tidy-up of dump lists
