# Hushmark backlog

Owned by the manager session. Other sessions update only the status of the item they work on.
Status: `idea` → `brainstorming` → `spec` → `plan` → `building` → `review` → `done`.

## Now

| # | Item | Status | Branch | Spec / plan |
|---|---|---|---|---|
| F1 | Note links: link picker (tree + search + web URL), `[[` trigger, click opens, Ctrl+click new tab, back/forward, links survive rename/move | spec | `feature/note-links` | [spec](superpowers/specs/2026-11-26-note-links-design.md) |

## Next (requested by the user)

| # | Item | Notes |
|---|---|---|
| F2 | Quick capture / dump lists | Global shortcut opens a small text field even when the window is hidden; `Enter` saves one bullet and closes it; Hushmark does not come to the front. Choose the target list (global default or per project, stored in the project folder) with Tab / arrow keys. Entries can be checked off. Replaces or complements today's `Ctrl+Alt+N`. |
| F3 | Render most standard Markdown | Not every element needs a toolbar button. Candidates: footnotes, code syntax highlighting, math, sub/superscript, callouts; check what is missing today. |

## Later (agreed ideas)

| # | Item | Notes |
|---|---|---|
| L1 | Focus mode | Hide sidebar/tabs, dim everything except the current paragraph. Design a practical version. |
| L2 | Recently opened / favorites | Quick way back to what you were working on. |
| L3 | Command palette (`Ctrl+Shift+P`) | Search and run every action from the keyboard. `Ctrl+K` stays the link picker (F1). |
| L4 | Slash commands (`/`) | Insert heading, table, link, checklist … while typing. |
| L5 | Claude integration (subscription, no API key) | Stage 1: a Claude Code skill that knows the vault conventions (Claude Code already reads/edits plain `.md`). Stage 2: a local MCP server shipped with Hushmark (search, read, append to dump lists, tidy up) for Claude Desktop and Claude Code. claude.ai web/mobile would need a public remote MCP server, so not planned. |

## Ideas (not yet agreed)

- Backlinks ("what links here")
- Dark mode (colors are already CSS variables)
- Export to PDF/HTML
- Dictation in quick capture
- Semantic search ("what did I think about budget?")
- Local AI tidy-up of dump lists
