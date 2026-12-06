# Manager playbook

How the manager session runs Hushmark work. A new manager session reads this file, `CLAUDE.md`
and `docs/BACKLOG.md`, then continues. Nothing else from older sessions is needed.

## Start of a session

1. Read `CLAUDE.md`, this file and `docs/BACKLOG.md`.
2. Run `git status` and `git worktree list` in `C:\Users\glm87\Documents\GITHUB\hushmark`. Main must be clean.
3. Check open PRs: `GH_HOST=github.com gh pr list -R gampegia/hushmark`.
4. Ask the user what comes next, or propose the top item of "Next" or "Later". Offer the F3 follow-ups when nothing else is waiting.

## The user

- Writes German. Answer in German, short, action first, numbered steps, one concrete next action at the end ("i-have-adhd" style from the user's global CLAUDE.md). Repo docs stay English.
- End every message with what is needed from the user, or "Du musst nichts tun, das ist nur zur Info."
- Wants visible progress: one short status line after each finished task.
- Pro plan (not Max): check the 5-hour and weekly limits (`get_usage`) before running sessions in parallel. Pick models by job.
- Copies most formulas and code from ChatGPT/Claude answers (Ctrl+C on a selection, sometimes the copy button). Writes German notes with Gendersternchen (`Lehrer*innen`).
- Standing approval: "Review die PRs mit reviewern und code review etc und wenn ok / ausgebessert mergen. Danach weiter." So: after the code review is clean or fixed, merge the PR without asking, then continue with the next step.
- Since 2026-11-28 the user delegates design decisions: decide yourself, mark them as "manager call" in the spec, use worker sessions and subagents, start follow-up sessions without asking.
- Still ask before: design approval (spec), choice of execution method if unclear, anything destructive, killing the user's processes, publishing outside the repo.

## Process per backlog item

1. `superpowers:brainstorming` with the user. Spec in `docs/superpowers/specs/`, approved by the user ("Freigegeben").
2. Builder check on the spec (subagent), then `superpowers:writing-plans` (delegate the plan writing to an opus subagent). Plan in `docs/superpowers/plans/`.
3. Worktree under `C:/Users/glm87/Documents/GITHUB/.hushmark-worktrees/<slug>` on branch `feature/<slug>`.
4. `superpowers:subagent-driven-development` (the user picked "Subagent-driven" for F1 to F3):
   - Workspace: `bash <skill>/scripts/sdd-workspace PLAN` gives `.superpowers/sdd/<plan>/` (gitignored). It holds the ledger `progress.md`, `global-constraints.md`, `implementer-rules.md`, `reviewer-rules.md`, `rereview-rules.md`, briefs, reports and review packages. Copy the rule files from the previous plan's structure if useful.
   - Preflight conflict scan before Task 1; rulings into the ledger.
   - Per task: `task-brief PLAN N`, implementer (opus for judgement work, sonnet for docs/e2e/small fixes), `review-package PLAN BASE HEAD`, task reviewer (opus for parser/serializer work, sonnet for small or CSS diffs), fix loop by resuming the same implementer with a `task-N-findings-rR.md` file, scoped re-review.
   - Ledger lines: `Task N: dispatched / DONE… / review → … / fix round R/5 … / complete …`, `Ruling: <what> - <why> - <cost>`, `Task N: minor (deferred…)`, `note for FINAL REVIEW`.
   - UI work: one design pass (impeccable, emil-design-eng, unslop-ui --surface) after the feature tasks, before the docs task.
   - Final whole-branch review on opus with the ledger's deferred items to triage, one fix wave, one scoped re-review.
   - Back up the ledger to the scratchpad, collect all `Ruling:` lines for the user, delete the workspace.
5. Run the gates yourself: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs` (e2e runs in background test mode via `HUSHMARK_TEST_DIR`; windows open off-screen with `showInactive()` and never take focus).
6. Push, open the PR (`GH_HOST=github.com gh pr create -R gampegia/hushmark`), run `/code-review high <PR url>`, fix findings with one subagent, gates again, merge, delete branch and worktree.
7. Move the item to "Done" in `docs/BACKLOG.md`, list follow-ups there.

## Lessons from F1 to F3

- The round-trip guarantee catches most real bugs. Every reviewer probes 3 saves per layout and checks "no character lost". Accepted normalisations go into `NORMALISED` in `tests/editor-roundtrip.test.ts`.
- Reviews found real problems in almost every task; plan for 1 to 2 fix rounds per task.
- Fix waves can add regressions (F3: nested emphasis). Always re-review a fix wave.
- Flaky tests come from leaked autosave timers: tear tabs down in `afterEach` (see `tests/tabs-links.test.ts`, `tests/tabs-dump.test.ts`). Wait for files with `waitForFile` in e2e, never fixed sleeps.
- `gh` needs `GH_HOST=github.com` (the machine is also logged in to github.zhaw.ch).
- A worktree folder can stay locked after `git worktree remove` while a dev server or the session cwd uses it; ask the user to delete it later.

## Open items

- State on 2026-12-06: F1 to F3, all F3 follow-ups (PR #10, PR #17), F1 & L2 follow-ups (PR #18), `fix/e2e-flakes` (PR #14), L1 to L5 (PR #15), Dark mode (PR #19), Backlinks (PR #21), Export to PDF/HTML (PR #23), focus mode typewriter scrolling (PR #25), folder export (PR #27), ranked multi-term search (PR #29), edit tables (PR #30), export/typewriter polish (PR #31), emoji shortcodes (PR #32), Quick Capture dictation (PR #34), local semantic search (PR #35), offline Mermaid diagrams (PR #36), L6 Web clipper (PR #38), L7 Logitech MX Master 4 (PR #39), local AI dump tidy-up (PR #40), README showcase redesign (PR #42), startup FOUC fix (PR #43), sidebar settings button & modal (PR #44), and opt-in Backup & Safe Restore (PR #45) merged.
- Remaining backlog items: none currently queued (all agreed items are merged; only non-blocking user/hardware follow-ups remain in `docs/BACKLOG.md`).
- Automatic session hygiene (standing user directive, 2026-12-01): keep finished idle subagents cleaned up (`manage_subagents`), and when the manager session's context grows long or gets compacted, automatically write a fresh handover file under `.superpowers/`, spawn a new Manager conversation via the `conversations` skill (`ConversationService/CreateConversation` with `projectId`), and archive the old session (`ConversationService/UpdateConversation` with `archived: true`).
- Usage rules: sonnet for UI/CSS/docs/e2e tasks and their reviews, opus only for parser/serializer work and final reviews, one fix round per task. Review worker PRs with a fresh subagent (diff only), not in the manager context. Hand the manager over to a fresh session at >= 50 % context.

- User check after F3: copy a real ChatGPT and a real Claude answer (formula plus code block) with Ctrl+C and with the copy button, paste into Hushmark, save, reopen. The paste fixtures were built from memory.
- Old worktree folders to delete by hand when nothing uses them: everything under `C:/Users/glm87/Documents/GITHUB/.hushmark-worktrees/` except folders listed by `git worktree list`.
- F3 follow-ups are listed in `docs/BACKLOG.md`.
