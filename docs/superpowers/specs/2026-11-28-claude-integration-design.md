# L5 Claude integration (subscription, no API key): design

Status: spec. Backlog item L5. Branch `feature/claude-integration`.

The user delegated all design decisions to the manager session. Every decision below that the user did not state is marked **manager call**.

## Intent

The user has a Claude Max subscription and wants Claude (Claude Code and Claude Desktop) to work with their Hushmark notes: find notes, read them, drop thoughts into dump lists, write new notes. No API key, no cloud service, no network. Hushmark's data rules (atomic writes, history, frontmatter and unknown content kept) must hold for writes made by Claude exactly as for writes made by the app.

Success: the user registers one local server in Claude Desktop or Claude Code, asks "put 'call the dentist' on my Allgemein list" or "what did I write about the budget?", and the note files look as if Hushmark itself had done it. The app, if running, shows the change like any external edit.

## Goals

1. **Stage 1, skill.** A Claude Code skill in the repo that teaches Claude the vault conventions, so plain file edits by Claude Code follow Hushmark's rules. Plus an install note.
2. **Stage 2, MCP server.** A local stdio MCP server, built with the existing toolchain, that Claude Desktop and Claude Code launch as a child process. Tools: list a folder, search, read, list dump lists, append to a dump list, create a note.
3. **User guide** for registering the server on Windows in Claude Desktop and Claude Code.

## Non-goals

- claude.ai web and mobile (would need a public remote server).
- Delete, rename, move, edit of existing note bodies. Not in this version.
- Templates for created notes, image upload, link rewriting.
- Any change to the renderer or `src/main/index.ts` (the command palette session works there).
- A Desktop Extension package (`.mcpb`), an installer step that registers the server automatically.

## Anti-goals (failure even if it "works")

- A write that changes bytes the tool did not mean to change (frontmatter order, quotes, comments, line endings, unknown fields, the rest of the body).
- A half-written file, or a write without a history snapshot where the app would take one.
- Anything that needs the user to paste an API key or that opens a network port.
- Writing into `.notes`, `.templates` or `_assets`, or outside the vault.
- Writing Hushmark's app config from the server (races with the running app).

## Constraints

- Windows, Node 22 in dev; the installed app ships Electron 45 (Node 22 inside).
- `src/main/vault.ts`, `frontmatter.ts`, `filenames.ts`, `dump-lists.ts`, `atomic.ts`, `src/shared/dump.ts` are Electron-free and tested. The server reuses them; it does not reimplement file rules.
- MCP TypeScript SDK: current stable line is v2 (`@modelcontextprotocol/server` 2.4.0, spec 2026-07-28; the old `@modelcontextprotocol/sdk` 1.x is the previous line). Imports: `McpServer` from `@modelcontextprotocol/server`, `serveStdio` from `@modelcontextprotocol/server/stdio` (takes a factory that returns a configured `McpServer`), zod v4 input schemas via `import * as z from 'zod/v4'`, `server.registerTool(name, { title, description, inputSchema, outputSchema, annotations }, handler)`. stdout is the protocol channel: log only to stderr. Docs: https://ts.sdk.modelcontextprotocol.io/v2/.
- Gates: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## How the app behaves today (relevant facts)

- Quick capture appends with `Vault.appendDumpEntry(rel, text)`: text-level insert via `appendEntry` (after the last open entry, before `## Erledigt`, else at the end, dominant line ending), only the `updated:` line value changes (`setUpdatedLine`), history snapshot first (`snapshotIfNeeded`), atomic write.
- `Vault.snapshotIfNeeded` snapshots when the file changed since this process last read or wrote it, or when the last snapshot of that note in this process is older than 5 minutes. History keeps 20 states in `.notes/history/<id>/`.
- The app's watcher (`src/main/watcher.ts`) ignores dot paths (so the atomic temp file `.<name>.<pid>.<ts>.tmp` is invisible) and sends `external-change` for `.md` files whose content differs from what the app last read or wrote. A clean open tab reloads. A tab with unsaved edits keeps the user's version and shows a toast saying the other version is in history.
- The dump index refreshes from watcher events, so a new `Inbox/Allgemein.md` created by the server shows up in quick capture.
- App config: `%APPDATA%\Hushmark\config.json` (`vaultPath`), legacy `%APPDATA%\Notizen\config.json` read when the new one is missing.

## Approaches

**A. Standalone stdio server that reuses the vault module (picked, manager call).** A new `src/mcp/` entry, bundled into one self-contained file. Each tool calls `Vault` and the shared dump helpers. The running app sees the writes through its watcher, exactly like an edit in another editor.
Trade-off: if the dump list is open in Hushmark with unsaved edits at the same moment, the user's tab wins and Claude's entry lands only in history (the app's existing external-edit rule, with a toast). Quick capture avoids this by routing through the open tab; the server cannot. Rare, visible, nothing is lost.

**B. Server that forwards writes to the running app over its named pipe.** The app would do the append, including the open-tab route, so no conflict case. Trade-off: needs the app running for every write (or a fallback that is approach A anyway), a new IPC protocol in `src/main/index.ts` (the file another session is changing), and more failure modes. Kept as a possible follow-up.

**C. Skill only (stage 1 alone).** Claude Code edits the `.md` files with its own tools, guided by the skill. Trade-off: no Claude Desktop support, no atomic write or history snapshot, and Claude has to hand-roll the append rules. Shipped as stage 1, but not enough on its own.

## Design

### Stage 1: the skill

- File: `integrations/claude/skills/hushmark/SKILL.md` (manager call), English, with `name: hushmark` and a `description` that triggers on Hushmark notes, the notes folder, dump lists, `Allgemein`.
- Content, short and concrete:
  - What a vault is; how to find it (`%APPDATA%\Hushmark\config.json` → `vaultPath`).
  - Prefer the Hushmark MCP tools when they are available; the rest of the skill is for direct file edits.
  - Frontmatter fields: `id` (never change, never reuse), `title`, `created`, `updated` (local ISO time with offset), `schema: 1`, optional `dump: true | global`, `template`. Unknown fields stay. Never add `dump` to an existing note.
  - File name = sanitized title (forbidden characters, trailing dot or space, reserved names, `Name (2).md` on collision, `Unbenannt.md` for empty), and renaming a file breaks links unless links are rewritten, so do not rename.
  - Links: relative Markdown links with `.md`, spaces as `%20` or `<…>` both read; images in `_assets/` next to the note.
  - `.templates`, `.notes` (history, never edit), `_assets`: do not touch.
  - Dump lists: entry format `- [ ] <text>` on one line, insert after the last open entry, before `## Erledigt` if present; done entries live under `## Erledigt` at the end.
  - Edit rule: change only the lines you mean to change; never re-serialize, reformat or "tidy" Markdown or YAML you did not touch; keep the file's line endings; bump `updated:` only by replacing its value.
  - New note template (full frontmatter example).
- Install note in the user guide: copy the folder to `%USERPROFILE%\.claude\skills\hushmark\`.

### Stage 2: the MCP server

**Files (manager call).**
- `src/mcp/server.ts`: entry. Parses `--vault <path>`, starts `serveStdio(() => createHushmarkServer(...))`, handles shutdown. Logs to stderr only.
- `src/mcp/vault-path.ts`: vault path resolution (pure, env and fs injected for tests).
- `src/mcp/notes.ts`: the tool logic as plain functions over a `Vault` (no SDK types), fully unit-tested.
- `src/mcp/tools.ts`: `createHushmarkServer(getVault)` registers the tools on an `McpServer`, maps results to `structuredContent` plus a JSON text block, maps errors to `isError: true`.
- A small public addition to `Vault` in `src/main/vault.ts`: `createNoteWithContent(folderRel, title, body): CreatedNote` reusing the private `writeNewNote` (same fields as `createNote`: `id`, `title`, `created`, `updated`, `schema`).
- A third, optional constructor argument for `Vault`: `{ init?: boolean }`, default `true` (manager call). Today the constructor creates the root, `Inbox/` and `.templates/` with default templates. The server passes `{ init: false }`, so constructing a `Vault` writes nothing; the existence check of the root runs before construction. The app's behaviour without the option stays unchanged (covered by a test). `create_note` and `createGlobalDumpList` still create their target folder when they write, as in the app.
- SDK version (manager call): v2 (`@modelcontextprotocol/server` 2.4.x, checked on npm: 2.4.0 is published). Fall back to `@modelcontextprotocol/sdk` 1.x only if v2 cannot be bundled or run under Electron's Node; record that as a ruling.

**Vault path (manager call).** First hit wins:
1. `--vault <path>` argument.
2. `HUSHMARK_VAULT` environment variable.
3. `vaultPath` from `%APPDATA%\Hushmark\config.json`.
4. `vaultPath` from `%APPDATA%\Notizen\config.json` (legacy, same rule as the app).
Without a hit, or if the folder does not exist, a tool call returns an error that says to start Hushmark once or pass `--vault`. The server never creates a vault folder. Config is re-read on each call (the user can switch folders in the app); the `Vault` instance is cached per resolved path, so history throttling works like in the app. The server reads the config and never writes it.

**Path rules for all tools (manager call).** Paths are vault-relative with `/` (backslashes accepted and converted). Rejected: anything outside the vault (`Vault.abs`), any segment that starts with `.` or equals `_assets`, and for note tools anything that is not an existing `.md` file. Errors are short English sentences.

**Tools.** Names in snake_case. Every tool has `title`, `description`, zod input schema, `outputSchema`, and annotations.

| Tool | Input | Output | Annotations |
|---|---|---|---|
| `list_folder` | `path` (default `""` = vault root) | `folders: string[]`, `notes: {path, title}[]` (direct children, tree order) | read-only |
| `search_notes` | `query` (non-empty), `limit` (1 to 50, default 20) | `hits: {path, title, snippet}[]`: title matches first, then full-text matches (`Vault.search`) | read-only |
| `read_note` | `path` | `path`, `id`, `title`, `created`, `updated`, `dump` (`global`, `project` or absent), `body` (Markdown without frontmatter) | read-only |
| `list_dump_lists` | none | `lists: {key, label, path, title, kind}[]`: `Allgemein` first, then project lists in path order with the same labels as quick capture (`buildChooser` with an empty recent list); when no global list exists, the first item has `path: null` and the description says the first append creates `Inbox/Allgemein.md` | read-only |
| `append_to_dump_list` | `list` (a list `path` from `list_dump_lists`, or `"Allgemein"` for the global list), `text` | `path`, `entry` (the inserted line) | not read-only, not destructive, not idempotent |
| `create_note` | `folder` (`""` = root; created if missing, same as the app), `title` (non-empty after trimming), `body` (Markdown, default `""`) | `path`, `id` | not read-only, not destructive, not idempotent |

Details:
- `append_to_dump_list` uses `entryText` (line breaks become one space, trimmed; empty after that is an error) and `Vault.appendDumpEntry`. The target must be a dump list (`readDumpInfo` not null), else error: the server never appends to an ordinary note. `"Allgemein"` (case-insensitive) or `""` means the global list; if none exists, `Vault.createGlobalDumpList()` creates `Inbox/Allgemein.md` first (manager call: same as quick capture). One entry per call (manager call).
- Result: the file differs from before only by the inserted entry line(s) and the `updated:` value. Line endings, BOM, frontmatter, comments and every other byte stay. A history snapshot is taken under the same rule as the app.
- `create_note` writes through `atomicWrite` with a unique sanitized file name, like the app. The body is written as given (normalised only by `serializeNote`: no leading blank lines, one trailing newline). No template, no `dump` flag (manager call).
- `read_note` returns the body as stored. No size limit in this version (manager call: notes are small).
- Write tools do not touch app config (`capture.recent` stays as is; manager call).

**Build and packaging (manager call).**
- New dev dependencies: `@modelcontextprotocol/server`, `zod`, and `@modelcontextprotocol/client` (tests only). They are bundled into the server file, so they are not in the app's runtime `dependencies` and not in `app.asar`.
- A separate Vite build config produces one self-contained ESM file `out/mcp/hushmark-mcp.mjs` (Node target, all packages inlined, Node built-ins external). `npm run build` runs it after `electron-vite build`. The server version comes from `package.json`.
- `electron-builder.yml`: exclude `out/mcp/**` from `files`, copy it to `resources/mcp/hushmark-mcp.mjs` via `extraResources`.
- Launch options:
  - With Node installed: `node <path>\hushmark-mcp.mjs`.
  - Installed app, no Node needed: `Hushmark.exe` with `ELECTRON_RUN_AS_NODE=1` and the script path from `resources\mcp\` (default install folder `%LOCALAPPDATA%\Programs\Hushmark`). This does not start the app UI and does not touch single instance.

### Concurrency with the running app

- Writes are atomic renames; the app watcher ignores the dot-named temp file and sees one change of the target.
- Clean open tab: reloads and shows the new entry. Tab with unsaved edits: the user's version wins on its next save, Claude's version stays in history, the app shows its existing toast. Accepted for this version (approach A trade-off), documented in the user guide.
- Two writers appending at the same moment (quick capture and Claude) can race on read-modify-write; the window is milliseconds. Accepted, not handled.

### Tests

- `notes.ts`: one test file per tool group, temp vault folders like `tests/vault*.test.ts`.
- Round trip: append to a dump list with CRLF endings, BOM, quoted `updated`, a YAML comment, unknown fields, an `## Erledigt` section and trailing text; assert the result equals the original with only the entry line inserted and the `updated` value replaced (byte comparison of prefix and suffix).
- History: an append writes a snapshot in `.notes/history/<id>/`.
- Path rules: `..`, absolute paths, `.notes/...`, `.templates/...`, `_assets/...`, non-`.md`, missing files, appending to a non-dump note.
- `vault-path.ts`: precedence, legacy config, broken JSON, missing folder.
- Protocol: one in-process test with the SDK client that lists the tools (names, annotations) and calls `search_notes` and `append_to_dump_list` end to end.
- Build smoke test (in the e2e script or a plan step): the bundled `out/mcp/hushmark-mcp.mjs` starts under Node and under Electron with `ELECTRON_RUN_AS_NODE=1`, answers `tools/list` over stdio.
- e2e (`scripts/e2e.mjs`, one short step at the end): with the app running on the test vault and a dump list open in a clean tab, spawn the bundled server against the test vault, call `append_to_dump_list`, and check the tab shows the entry.

### Docs

- `docs/claude-integration.md`: user guide (German UI words where they appear, English text): install the skill, register in Claude Code (`claude mcp add --scope user …`), register in Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`, `mcpServers` entry with `command`, `args`, `env`), both launch options, `--vault`, the open-tab caveat, what the tools can and cannot do.
- `README.md`: short "Claude" section and project layout rows. `SPEC.md`: short section. `docs/BACKLOG.md`: L5 status.

## Left to the builder

- Exact Vite config for the server bundle (SSR/library mode, `ssr.noExternal`), and how the bundle gets the version.
- Whether the protocol test uses `InMemoryTransport.createLinkedPair()` or the SDK's in-process HTTP handler, whichever works with v2.4.
- Exact wording of tool descriptions (they are Claude-facing: say what the tool does, the path format, and the dump list rules in one or two sentences each).
- Snippet and title shapes beyond what `Vault.search` already returns.
