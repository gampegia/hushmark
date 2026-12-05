# Web clipper: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/web-clipper`

## Intent

Users often find articles, references, and links in Chrome or Edge that belong in a Hushmark dump list or as a summarized note. A Manifest V3 browser extension paired with a bundled Node native messaging host lets them capture the active tab in two keystrokes (`Tab` / `ArrowUp` / `ArrowDown` to pick a list, `Enter` to save) or via context menu, with an offline retry queue when the native host is unavailable and an optional local Claude summary (`claude -p`, subscription, zero API keys).

## Goals

1. **Framed stdio Native Messaging host (`src/clipper/framing.ts`, `src/clipper/host.ts`, `vite.clipper.config.ts`).**
   - Manager call: implement Chrome Native Messaging 4-byte `UInt32LE` length-prefixed UTF-8 JSON framing with strict size bounds (4 MB max incoming, 1 MB max outgoing) and zero `console.log` calls to stdout.
   - Bundle `src/clipper/host.ts` with Vite SSR mode (`vite.clipper.config.ts`) into `out/clipper/hushmark-clipper-host.mjs` as part of `npm run build` and ship it in `electron-builder.yml` `extraResources` (`clipper/hushmark-clipper-host.mjs`).
2. **Safe Markdown link formatting and URL validation (`src/clipper/format.ts`).**
   - Manager call: allow only `http:` and `https:` URLs (rejecting `javascript:`, `data:`, `file:`, `chrome:`, and malformed URLs), percent-encode spaces and parentheses `(`, `)` in destinations, escape `[` and `]` in titles, and format dump entries as `[Title](url)` or `[Title](url) · note`.
   - When paired with a created summary note, format the dump entry as `[Title](noteHref) · [Quelle](url)` (with ` · note` when a user note is provided) so clicking the primary link opens the summary note in Hushmark while the source link stays one click away.
3. **Optional local Claude summary (`src/clipper/summarize.ts`).**
   - Manager call: invoke local `claude -p` passing the prompt over `stdin`, with `cwd: os.tmpdir()` so Claude CLI never picks up vault or repo files as project context, `windowsHide: true`, a 45 s timeout, and an injectable runner for deterministic unit tests.
   - Manager call: if summarization fails (missing `claude` binary, timeout, empty page text, or CLI error) during a clip, fall back to saving the plain link entry in the target dump list and return a non-fatal `warning` so a clip is never lost.
4. **Electron-free request handler (`src/clipper/handler.ts`).**
   - Manager call: support `ping`, `list_lists`, and `clip` actions reusing `VaultProvider`, `DumpIndex`, `buildChooser`, `appendToDumpList`, `createNote`, and `noteHref`. Echo optional request `id` fields and sanitize `ENOENT`/unexpected errors so absolute filesystem paths never leak to the extension.
5. **MV3 Chrome/Edge extension and Windows installer (`integrations/chrome-clipper/`).**
   - Manager call: keep extension permissions minimal (`activeTab`, `scripting`, `nativeMessaging`, `contextMenus`, `storage`), style the popup exclusively via light and dark CSS custom properties matching Hushmark's design tokens, and match Quick Capture keyboard navigation (`Tab`/`Shift+Tab`/`ArrowUp`/`ArrowDown` to switch lists, `Enter` to hand off to `background.js`, `Esc` to close).
   - Hand off submissions immediately to `background.js`, which persists clips into a `chrome.storage.local` retry queue before sending to the native host (`ch.glm.hushmark.clipper`) and retries on startup or popup open.
   - Provide `install-windows.ps1` to register the native messaging host per user under `HKCU:\Software\Google\Chrome\NativeMessagingHosts` and `HKCU:\Software\Microsoft\Edge\NativeMessagingHosts` with zero admin rights, plus `integrations/chrome-clipper/native-host/hushmark-clipper-host.mjs` as the repo/host entry shim.

## Non-goals

- Shipping the extension in the Chrome Web Store (users load `integrations/chrome-clipper` unpacked and pass their extension ID to `install-windows.ps1`).
- Fetching remote web pages from Node or using paid cloud APIs for summaries.
- Deleting, editing, or overwriting existing notes from the extension.

## Architecture

- `src/clipper/framing.ts`: `MAX_INPUT_BYTES` (4 MB), `MAX_OUTPUT_BYTES` (1 MB), `encodeFrame`, `FrameParser`, `serveNativeStdio`.
- `src/clipper/format.ts`: `validateHttpUrl`, `escapeMarkdownLinkTitle`, `encodeMarkdownLinkUrl`, `formatClipEntry`, `formatClipNoteBody`.
- `src/clipper/summarize.ts`: `SUMMARIZE_TIMEOUT_MS` (45,000 ms), `summarizePage`, injectable `ClaudeRunner`, `PATH` lookup.
- `src/clipper/handler.ts`: `createClipperHandler` handling `ping`, `list_lists`, and `clip` over `VaultProvider` + `DumpIndex` + `appendToDumpList` + `createNote` + `noteHref`.
- `src/clipper/host.ts`: stdio Native Messaging entry bundled to `out/clipper/hushmark-clipper-host.mjs`.
- `vite.clipper.config.ts`, `package.json`, `tsconfig.json`, `electron-builder.yml`: build and packaging wiring.
- `integrations/chrome-clipper/`: MV3 manifest, German popup UI (`popup.html`, `popup.css`, `popup.js`), service worker (`background.js`), Windows per-user HKCU installer (`install-windows.ps1`), and native host shim (`native-host/hushmark-clipper-host.mjs`).

## Docs to update

- `docs/web-clipper.md`: setup, Windows registry registration, usage, Claude summary setup, and offline queue behavior.
- `SPEC.md`: add Web clipper specification under Integrations / Tools.
- `README.md`: mention the Web Clipper and list the new folders and build output in Project layout.
