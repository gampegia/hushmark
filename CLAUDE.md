# Hushmark – working rules for Claude sessions

Hushmark is a calm Markdown notes editor for Windows (Electron + TypeScript + TipTap 3).
Read `README.md` (overview, commands) and `SPEC.md` (behavior) before changing anything.

## Roles

- **Manager session:** follows `docs/MANAGER.md`, owns `docs/BACKLOG.md`, talks to the user, decides order, writes specs,
  dispatches work (subagents or separate sessions), reviews and opens PRs.
- **Worker sessions / subagents:** work on exactly one backlog item on its own branch.
  Update only that item's status in `docs/BACKLOG.md`. Do not start other items.

## Workflow (Superpowers)

1. `superpowers:brainstorming` → spec in `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`,
   approved by the user before any code.
2. `superpowers:writing-plans` → plan in `docs/superpowers/plans/`.
3. `superpowers:using-git-worktrees` + `superpowers:subagent-driven-development`
   (TDD via `superpowers:test-driven-development`).
4. UI changes: design with `impeccable` (layout, hierarchy, typography, color, UX copy) and
   `emil-design-eng` (interaction details, transitions, hover/press states). Finish with an
   `unslop-ui` pass on the touched screens (add `--surface` for visual polish).
   `unslop` is for a full polish/redesign pass of a screen that looks generic.
   `design-taste-frontend` only for websites/landing pages, not for the app UI.
5. `superpowers:requesting-code-review`, then `superpowers:verification-before-completion`.
6. `superpowers:finishing-a-development-branch` → push and open a PR.
Bugs: `superpowers:systematic-debugging` first.

## Git

- Never commit to `main`. One branch per item: `feature/<slug>`, `fix/<slug>`, `chore/<slug>`.
- Every change lands via a pull request on github.com (`gampegia/hushmark`, private).
  The machine is also logged in to github.zhaw.ch: use `GH_HOST=github.com` with `gh`.
- Commit messages in English.

## Quality gates (all must pass before a PR)

```bash
npm test
npm run typecheck
npm run build && node scripts/e2e.mjs
```

- The Markdown round-trip guarantee is sacred: saving must never change Markdown or frontmatter
  the user did not touch. Add round-trip tests for every editor change.
- New behavior gets unit tests; user-visible flows get a step in `scripts/e2e.mjs`.

## Conventions

- Repo docs (README, SPEC, specs, plans, backlog) in English, plain and concrete
  (no filler, no em dashes, sentence-case headings).
- UI text is German for now; existing code comments are German, new comments may be English.
- Colors only via the design tokens at the top of `src/renderer/src/styles.css`.
- Subagents: default model for implementation and review; a smaller model is fine for pure
  search/read tasks.
