# Local AI tidy-up of dump lists: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/ai-dump-tidy`

## Intent

Dump lists accumulate quick thoughts and dictated notes over days. Users want a calm, one-step way to organize and clean up open items without manually sorting them, while keeping frontmatter and the `## Erledigt` section completely untouched. Running the user's local `claude` CLI keeps everything local with zero API keys stored in Hushmark and zero silent overwrites.

## Goals

1. **Fence-safe dump body splitting (`src/shared/dump.ts`).**
   - Manager call: add `splitDumpBody(body)` and `joinDumpBody(originalBody, tidiedOpen)` to `src/shared/dump.ts`, splitting at the last `## Erledigt` heading outside code fences so `done` is preserved byte-for-byte and `open + done === body`.
2. **Local Claude CLI runner (`src/main/dump-tidy.ts`).**
   - Manager call: invoke the local `claude` CLI via `execFile` with no `shell: true`, `windowsHide: true`, 45 s timeout, `AbortSignal`, 2 MB `maxBuffer`, and `['-p', '--no-session-persistence', '--tools', '', '--output-format', 'text']`.
   - Manager call: pass prompt and `open` markdown via `stdin` (never via CLI args), allow binary override via `HUSHMARK_CLAUDE_BIN` and an injectable `TidyRunner` for tests.
   - Strip an accidental outer markdown code fence (only when the opening fence closes at the final line), reject outputs that wipe non-empty open items or introduce a `## Erledigt` section with items, and return clear German error messages for `ENOENT`, timeout, `maxBuffer`, abort, and non-zero exit/stderr.
3. **Two-phase IPC and guarded vault write (`src/shared/api.ts`, `src/preload/index.ts`, `src/main/vault.ts`, `src/main/index.ts`).**
   - Manager call: use a two-phase `previewTidyDump(rel)` / `cancelTidyDump()` / `applyTidyDump({ path, tidiedOpen, baseHash })` flow over IPC, plus `isDumpList(rel)` for the explorer context menu.
   - `previewTidyDump(rel)` verifies the path is a visible, non-symlink `.md` dump list, computes a SHA-256 `baseHash` of the full file text, skips spawning `claude` when `open.trim() === ''`, and returns `{ ok, empty?, changed?, canceled?, beforeOpen?, afterOpen?, baseHash?, title?, error? }`.
   - `cancelTidyDump()` aborts any in-flight `AbortController` for the active tidy subprocess.
   - `applyTidyDump({ path, tidiedOpen, baseHash })` verifies `baseHash` against the current file on disk, writes an unconditional version history snapshot (`this.snapshot(id, current, rel)`), reconstructs `newBody` with `joinDumpBody`, updates only `updated:` via `splitFrontmatter` + `setUpdatedLine` so frontmatter bytes survive untouched, writes atomically, updates `this.known`, and refreshes search/backlink indexes.
4. **Renderer UI, commands, and explorer (`src/renderer/src/tidy-modal.ts`, `commands.ts`, `explorer.ts`, `tabs.ts`, `main.ts`, `styles.css`).**
   - Manager call: add command `dump.tidy` (`'Dump-Liste aufräumen …'`, group `'Notiz'`), available only when the active note tab is a dump list (`ctx.activeNote !== null && ctx.tab?.dump != null`).
   - Manager call: add `'Dump-Liste aufräumen …'` to the explorer note context menu only when `isDumpList(node)` returns `true`.
   - Before previewing, flush any open tab (`tabs.flushTab(path)`) so pending math inputs, DOM edits, title renames, and autosave settle on disk.
   - Show a calm cancelable progress dialog (`Esc` or `Abbrechen` triggers `cancelTidyDump`), then open the preview/diff modal (`max-width: 640px`, CSS tokens only, zero hardcoded colors, displaying `"Frontmatter und „Erledigt“ bleiben unverändert."`).
   - On `Übernehmen`, apply the tidied open section and cleanly reload the open tab (`tabs.reloadIfOpen`) with zero external-change conflict toast.

## Non-goals

- Cloud API calls, API key configuration UI, or modifying ordinary non-dump notes.
- Allowing Claude to modify frontmatter fields or items under `## Erledigt`.
- Auto-applying AI edits without a preview/diff confirmation step.

## Architecture

- `src/shared/dump.ts`: `splitDumpBody`, `joinDumpBody`.
- `src/main/dump-tidy.ts`: `tidyOpenDump`, `buildTidyPrompt`, `cleanTidyOutput`, `resolveClaudeBin`, `defaultTidyRunner`, `TIDY_TIMEOUT_MS`, `TIDY_MAX_BUFFER`, `CLAUDE_ARGS`.
- `src/main/vault.ts`: `prepareDumpTidy`, `applyDumpTidy`.
- `src/shared/api.ts`, `src/preload/index.ts`, `src/main/index.ts`: `isDumpList`, `previewTidyDump`, `cancelTidyDump`, `applyTidyDump`, plus `TEST_MODE` hook `hushmark-test-tidy-runner`.
- `src/renderer/src/tidy-modal.ts`: `computeLineDiff`, `showTidyProgress`, `openTidyPreviewModal`.
- `src/renderer/src/commands.ts`, `explorer.ts`, `icons.ts`, `main.ts`, `styles.css`: `dump.tidy` command, explorer menu integration, tab flush/reload orchestration, token-only modal and diff styles.

## Docs to update

- `SPEC.md`: document `dump.tidy`, explorer context menu integration, local `claude` CLI execution, preview/diff confirmation, and frontmatter/`## Erledigt` preservation.
- `README.md`: document dump list tidying in Usage and add `src/main/dump-tidy.ts` and `src/renderer/src/tidy-modal.ts` to Project layout.
