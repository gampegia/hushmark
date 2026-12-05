# Local AI tidy-up of dump lists implementation plan

Spec: `docs/superpowers/specs/2026-12-05-ai-dump-tidy-design.md`
Branch: `feature/ai-dump-tidy`

## Steps

1. **Pure dump body split and join helpers (`src/shared/dump.ts`)**
   - Add `splitDumpBody` and `joinDumpBody` reusing fence-aware heading detection (`findHeading`).
   - Add unit tests in `tests/dump-tidy.test.ts` covering missing `## Erledigt`, fenced `## Erledigt`, multiple headings, CRLF/LF, empty open section, and byte-for-byte `done` preservation.

2. **Claude CLI runner (`src/main/dump-tidy.ts`)**
   - Implement `buildTidyPrompt`, `cleanTidyOutput`, `resolveClaudeBin`, `defaultTidyRunner`, and `tidyOpenDump` with `execFile` (`windowsHide: true`, no `shell: true`, 45 s timeout, 2 MB buffer, `AbortSignal`, `HUSHMARK_CLAUDE_BIN`, injectable `TidyRunner`, `stdin` delivery).
   - Add unit tests in `tests/dump-tidy.test.ts` for prompt/stdin formatting, outer fence stripping without corrupting inner code blocks, empty/`## Erledigt` rejection, `ENOENT`, timeout, abort, stderr errors, and `HUSHMARK_CLAUDE_BIN`.

3. **Vault prepare/apply and IPC wiring (`src/main/vault.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/main/index.ts`)**
   - Add `prepareDumpTidy` and `applyDumpTidy` on `Vault` with SHA-256 `baseHash` verification, unconditional `this.snapshot`, `splitFrontmatter` + `setUpdatedLine`, `atomicWrite`, and `this.known` update.
   - Add unit tests in `tests/dump-tidy.test.ts` for `prepareDumpTidy`, `applyDumpTidy` happy path, `baseHash` mismatch rejection, non-dump rejection, unconditional snapshot creation, frontmatter/CRLF/BOM preservation, and `changedOutside` returning `false`.
   - Expose `isDumpList`, `previewTidyDump`, `cancelTidyDump`, and `applyTidyDump` through `NotesApi`, preload, and `src/main/index.ts` (including `TEST_MODE` hook `hushmark-test-tidy-runner` and abort cleanup on quit/vault switch).

4. **Renderer UI, commands, explorer, and styles (`src/renderer/src/tidy-modal.ts`, `commands.ts`, `explorer.ts`, `icons.ts`, `main.ts`, `styles.css`)**
   - Implement `computeLineDiff`, `showTidyProgress`, and `openTidyPreviewModal` in `src/renderer/src/tidy-modal.ts`.
   - Add `dump.tidy` to `commands.ts`, dump list context menu entry to `explorer.ts`, `sparkles` icon to `icons.ts`, orchestration in `main.ts`, and token-only styles in `styles.css`.
   - Write `tests/tidy-modal.test.ts` and update `tests/commands.test.ts` (plus `tests/theme.test.ts` if new diff tokens are added).

5. **E2E step and documentation (`scripts/e2e.mjs`, `SPEC.md`, `README.md`)**
   - Add E2E verification in `scripts/e2e.mjs` (never run `node scripts/e2e.mjs` directly).
   - Update `SPEC.md` and `README.md` in plain English with zero em dashes.
   - Run `npm run typecheck`, `npm run build`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts` once at the end.
   - Commit cleanly on `feature/ai-dump-tidy`.
