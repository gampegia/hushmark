# Web clipper implementation plan

Spec: `docs/superpowers/specs/2026-12-05-web-clipper-design.md`
Branch: `feature/web-clipper`

## Steps

1. **Native Messaging framing (`src/clipper/framing.ts`)**
   - Write `tests/clipper-framing.test.ts` first: UInt32LE 4-byte framing, split/chunked reads, multiple frames in one chunk, 4 MB input cap, 1 MB output cap, invalid JSON error handling, zero stdout pollution.
   - Implement `src/clipper/framing.ts`.

2. **Markdown link formatting and URL validation (`src/clipper/format.ts`)**
   - Write `tests/clipper-format.test.ts` first: `[Title](url)` and `[Title](url) · note`, escaping `[`/`]` in titles, escaping `(`/`)`/spaces in URLs, rejecting `javascript:`, `data:`, `file:`, `chrome:`, and empty/invalid URLs, plus `noteLink` formatting and note body rendering.
   - Implement `src/clipper/format.ts`.

3. **Local Claude CLI summarizer (`src/clipper/summarize.ts`)**
   - Write `tests/clipper-summarize.test.ts` first: `claude -p` stdin prompt delivery, `cwd: os.tmpdir()`, 45 s timeout handling, missing binary hint, empty page content guard, empty stdout guard, truncation of oversized page text.
   - Implement `src/clipper/summarize.ts`.

4. **Clipper handler and stdio host (`src/clipper/handler.ts`, `src/clipper/host.ts`)**
   - Write `tests/clipper-handler.test.ts` first: `ping`, `list_lists` (`Allgemein` first, project lists after), `clip` to `Allgemein` (creating `Inbox/Allgemein.md` if missing) and project dump lists, `clip` with `summarize: true` creating a note and linking via `noteHref`, fallback when summarizer fails, invalid URL and missing list errors, no path leak on `ENOENT`/unexpected errors.
   - Implement `src/clipper/handler.ts` and `src/clipper/host.ts`.

5. **Build and packaging (`vite.clipper.config.ts`, `package.json`, `tsconfig.json`, `electron-builder.yml`)**
   - Add `vite.clipper.config.ts` bundling `src/clipper/host.ts` to `out/clipper/hushmark-clipper-host.mjs`.
   - Wire `vite build -c vite.clipper.config.ts` into `package.json` `build`, add `vite.clipper.config.ts` to `tsconfig.json`, and add `out/clipper/hushmark-clipper-host.mjs` to `electron-builder.yml` `extraResources` (and `!out/clipper/**` to `files`).

6. **Chrome/Edge MV3 extension and Windows installer (`integrations/chrome-clipper/`)**
   - Write `manifest.json`, `popup.html`, `popup.css`, `popup.js`, `background.js`, `install-windows.ps1`, and `native-host/hushmark-clipper-host.mjs`.
   - Write `tests/clipper-popup.test.ts` (happy-dom): chooser rendering, `Tab`/`Shift+Tab`/`ArrowUp`/`ArrowDown` navigation, `Enter` handoff to `background.js`, Claude summary toggle, `Esc` close, invalid URL guard.

7. **Documentation and verification**
   - Write `docs/web-clipper.md` and update `SPEC.md` and `README.md` (plain English, zero em dashes).
   - Run `npm run typecheck`, `npm run build`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit cleanly on `feature/web-clipper`.
