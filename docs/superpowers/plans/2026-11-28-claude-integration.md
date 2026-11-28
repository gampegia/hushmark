# L5 Claude integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code skill with the vault conventions plus a local stdio MCP server (search, read, list, dump list append, create note) that writes notes exactly like the Hushmark app does.

**Architecture:** Tool logic lives in `src/mcp/notes.ts` as plain functions over the existing Electron-free `Vault`. `src/mcp/tools.ts` registers them on an MCP SDK v2 `McpServer`; `src/mcp/server.ts` serves it over stdio. A separate Vite build bundles everything into one file `out/mcp/hushmark-mcp.mjs` that runs under Node or under `Hushmark.exe` with `ELECTRON_RUN_AS_NODE=1`.

**Tech Stack:** TypeScript, Node 22, `@modelcontextprotocol/server` 2.4.x, `@modelcontextprotocol/client` 2.4.x (tests and smoke script), `zod` 4 (`zod/v4`), Vite 8, vitest 5, playwright-core (e2e).

**Spec:** `docs/superpowers/specs/2026-11-28-claude-integration-design.md`

## Global Constraints

- Do not touch renderer files or `src/main/index.ts`.
- Every write goes through `Vault` methods (`atomicWrite`, history snapshot). No `fs.writeFile` on notes in `src/mcp/`.
- An append changes only the inserted entry line(s) and the `updated:` value. Every other byte stays (line endings, BOM, frontmatter order, quotes, comments, unknown fields).
- Never write into `.notes`, `.templates`, `_assets`, or outside the vault. Never create the vault root. Never write the app config.
- stdout of the server is the protocol channel: log only with `console.error`.
- No network, no API key, no open port.
- MCP SDK v2 imports: `McpServer` from `@modelcontextprotocol/server`, `serveStdio` from `@modelcontextprotocol/server/stdio`, `* as z from 'zod/v4'`. Docs: https://ts.sdk.modelcontextprotocol.io/v2/ (tools: `/v2/servers/tools.html`, stdio: `/v2/serving/stdio.html`, testing: `/v2/testing.html`). Fall back to `@modelcontextprotocol/sdk` 1.x only if v2 cannot be bundled or run under Electron's Node; report it as a ruling.
- SDK packages and `zod` are devDependencies (bundled), not runtime `dependencies`.
- Tool names: `list_folder`, `search_notes`, `read_note`, `list_dump_lists`, `append_to_dump_list`, `create_note`. Server name `hushmark`.
- Server error messages: short English sentences. Repo docs English, no em dashes, sentence-case headings. Commit messages English, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Gates: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review Focus

1. Backslash paths from Claude (`Work\Todo.md`) and mixed case (`work/todo.md`) on Windows: accepted, resolved to the existing file, hidden-folder rule still applies (`.NOTES\x.md`, `_Assets/x.md` rejected). Tests in Task 3.
2. A dump list whose last open entry has nested continuation lines, or an `## Erledigt` inside a code fence: the append follows `appendEntry` exactly (it is reused, not reimplemented). Covered by the byte round-trip test in Task 4 with a nested item fixture.
3. The vault folder in the config does not exist (moved, OneDrive offline): every tool returns `isError` with the "start Hushmark once or pass --vault" message, and nothing is created on disk. Tests in Tasks 2 and 5.
4. Multi-line `text` from Claude for an append (`"a\nb"`): becomes one entry `- [ ] a b`; whitespace-only text is an error and the file is untouched. Test in Task 4.
5. A title with forbidden characters or a reserved name for `create_note` (`a/b:c?`, `CON`), and a title that collides with an existing file: same file name rules as the app (`sanitizeName`, `uniqueName`), frontmatter `title` keeps the original title. Test in Task 4.

---

### Task 1: Vault additions (`init` option, `createNoteWithContent`)

**Files:**
- Modify: `src/main/vault.ts` (constructor, new public method next to `createNote`)
- Test: `tests/vault-mcp.test.ts`

**Interfaces:**
- Produces: `new Vault(root: string, trashFn: (abs: string) => Promise<void>, opts?: { init?: boolean })`; `opts.init` defaults to `true` (current behaviour). With `init: false` the constructor does not touch the disk.
- Produces: `Vault.createNoteWithContent(folderRel: string, title: string, body: string): { path: string; id: string }`. Creates the folder (`mkdirSync` recursive, like `createNote`), file name `uniqueName(dir, sanitizeName(title || 'Unbenannt'), '.md')`, frontmatter `{ id, title, created, updated, schema: 1 }`, body via `serializeNote`, records the content in `known`.

- [ ] **Step 1: Write the failing tests**

```ts
it('init: false writes nothing', () => {
  const root = join(tmp, 'v')            // does not exist
  new Vault(root, async () => {}, { init: false })
  expect(existsSync(root)).toBe(false)
})
it('default constructor still creates Inbox and .templates', () => {
  const v = new Vault(join(tmp, 'v2'), async () => {})
  expect(existsSync(join(v.root, 'Inbox'))).toBe(true)
  expect(existsSync(join(v.root, '.templates', 'Meeting.md'))).toBe(true)
})
it('createNoteWithContent writes frontmatter, title and body', () => {
  const r = vault.createNoteWithContent('Work/Alpha', 'Plan: Q1?', 'Hello **x**\n')
  expect(r.path).toBe('Work/Alpha/Plan Q1.md')
  const text = readFileSync(vault.abs(r.path), 'utf8')
  const n = vault.readNote(r.path)
  expect(n.id).toBe(r.id); expect(n.title).toBe('Plan: Q1?'); expect(n.body).toBe('Hello **x**\n')
  expect(text).toMatch(/^---\nid: \S+\ntitle: .+\ncreated: .+\nupdated: .+\nschema: 1\n---\n\nHello \*\*x\*\*\n$/)
})
it('createNoteWithContent picks a free name on collision', () => {
  vault.createNoteWithContent('', 'Todo', '')
  expect(vault.createNoteWithContent('', 'todo', '').path).toBe('todo (2).md')
})
```

- [ ] **Step 2: Run `npx vitest run tests/vault-mcp.test.ts`**, expected FAIL (unknown option / method).
- [ ] **Step 3: Implement both in `src/main/vault.ts`**, reusing `writeNewNote`.
- [ ] **Step 4: Run `npx vitest run tests/vault-mcp.test.ts tests/vault.test.ts`**, expected PASS.
- [ ] **Step 5: Commit** `feat(vault): init option and createNoteWithContent for the MCP server`.

### Task 2: Vault path resolution and provider

**Files:**
- Create: `src/mcp/vault-path.ts`
- Test: `tests/mcp-vault-path.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PathEnv {
    argv: string[]                       // process.argv.slice(2)
    env: Record<string, string | undefined>
    exists(path: string): boolean        // directory exists
    readFile(path: string): string | null // null if missing or unreadable
  }
  export const NO_VAULT = 'No Hushmark notes folder found. Start Hushmark once, or pass --vault <folder>.'
  export function resolveVaultPath(e: PathEnv): { path: string } | { error: string }
  export class VaultProvider {
    constructor(e: PathEnv)
    get(): Vault        // throws ToolError(message) when unresolved; caches one Vault per resolved path (case-insensitive)
  }
  export const nodePathEnv: () => PathEnv   // real argv/env/fs
  ```
- Consumes: `ToolError` from `src/mcp/notes.ts` (Task 3). Define `ToolError` in a tiny `src/mcp/errors.ts` in this task (`export class ToolError extends Error {}`) and re-export it from `notes.ts` later.

Precedence (first hit): `--vault <p>` or `--vault=<p>`; `HUSHMARK_VAULT`; `vaultPath` in `<APPDATA>/Hushmark/config.json`; `vaultPath` in `<APPDATA>/Notizen/config.json` only when the Hushmark config file is missing (same as `ConfigStore`). Broken JSON or a non-string `vaultPath` counts as no hit for that file. A hit whose folder does not exist gives `{ error: 'The notes folder <p> does not exist. Start Hushmark once, or pass --vault <folder>.' }`. `VaultProvider.get()` resolves on every call (config can change) and constructs `new Vault(p, trash, { init: false })` where `trash` rejects with `ToolError('Deleting is not supported.')`.

- [ ] **Step 1: Write failing tests** with a fake `PathEnv`: argument beats env beats config beats legacy; `--vault=` form; legacy ignored when the Hushmark config exists but has broken JSON (falls to error, not to legacy); missing folder error text; no APPDATA and nothing else gives `NO_VAULT`; `VaultProvider.get()` returns the same instance for the same path and a new one after the config changes; `get()` on a missing folder throws `ToolError` and creates nothing (real temp dir, `existsSync` false afterwards).
- [ ] **Step 2: Run `npx vitest run tests/mcp-vault-path.test.ts`**, expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it again**, expected PASS.
- [ ] **Step 5: Commit** `feat(mcp): resolve the notes folder like the app`.

### Task 3: Read tools logic and path rules

**Files:**
- Create: `src/mcp/notes.ts`
- Test: `tests/mcp-notes-read.test.ts`

**Interfaces:**
- Consumes: `Vault` (`listTree`, `search`, `readNote`, `readDumpInfo`, `notePaths`, `abs`), `DumpIndex`, `buildChooser` from `src/main/dump-lists.ts`, `GLOBAL_LABEL` from `src/shared/dump.ts`, `ToolError` from `src/mcp/errors.ts`.
- Produces:
  ```ts
  export { ToolError } from './errors'
  /** Vault-relative, '/'-separated, no leading/trailing '/'. Throws ToolError for hidden segments ('.'-prefixed or '_assets', case-insensitive), '..' escapes, absolute paths. */
  export function cleanRel(input: string): string
  export function notePath(vault: Vault, input: string): string     // cleanRel + must end in .md (case-insensitive) + existing file; returns the path with the on-disk casing of the matched file
  export interface FolderListing { path: string; folders: string[]; notes: { path: string; title: string }[] }
  export function listFolder(vault: Vault, folder: string): FolderListing   // direct children, tree order; title = file name without .md
  export interface SearchResult { hits: { path: string; title: string; snippet: string }[] }
  export function searchNotes(vault: Vault, query: string, limit?: number): SearchResult  // limit default 20, clamp 1..50; empty query → ToolError
  export interface NoteView { path: string; id: string; title: string; created: string; updated: string; dump?: 'global' | 'project'; body: string }
  export function readNote(vault: Vault, path: string): NoteView
  export const GLOBAL_LIST = 'Allgemein'
  export interface DumpListView { key: string; label: string; path: string | null; title: string; kind: 'global' | 'project' }
  export function listDumpLists(vault: Vault): { lists: DumpListView[] }
  ```
- `listDumpLists`: `new DumpIndex(vault)`, `rescan()`, labels from `buildChooser(index.lists(), [])`. First item always `{ key: 'Allgemein', label: 'Allgemein', kind: 'global', path: <global path or null>, title: <its title or 'Allgemein'> }`; project items have `key = path`.
- On-disk casing for `notePath`: resolve each segment case-insensitively against `readdirSync` of its parent so `work/todo.md` returns `Work/Todo.md`; not found → `ToolError('Note not found: <input>')`.

- [ ] **Step 1: Write failing tests** on a temp vault (`Work/Todo.md`, `Work/Alpha/Plan.md`, `Inbox/Allgemein.md` with `dump: global`, `Projekt/Dump.md` with `dump: true`, `.templates/x.md`, `Work/_assets/a.png`):
  - `cleanRel('Work\\Todo.md') === 'Work/Todo.md'`; `cleanRel('/Work/Todo.md/') === 'Work/Todo.md'` (leading and trailing slashes are stripped: paths are always vault-relative); throws for `'../x.md'`, `'a/../../x.md'`, `'C:/x.md'`, `'C:\\x.md'`, `'.notes/history/a.md'`, `'.NOTES/x.md'`, `'Work/_Assets/a.md'`, `'Work/.hidden/x.md'`.
  - `notePath(v, 'work/todo.md') === 'Work/Todo.md'`; `'Work/Todo.txt'` and `'Work/Missing.md'` throw `ToolError`.
  - `listFolder(v, '')` folders `['Inbox', 'Projekt', 'Work']` (no `.templates`); `listFolder(v, 'Work')` notes `[{ path: 'Work/Todo.md', title: 'Todo' }]`, folders `['Work/Alpha']`; missing folder throws.
  - `searchNotes(v, 'plan')` hits title match first; `limit: 1` returns one hit; `''` throws; `limit: 500` clamps to 50.
  - `readNote` returns body without frontmatter, `dump: 'global'` for Allgemein, no `dump` key for Todo.
  - `listDumpLists` first item Allgemein with path `Inbox/Allgemein.md`, then `{ key: 'Projekt/Dump.md', label: 'Projekt', kind: 'project' }`; without the global note the first item has `path: null`.
- [ ] **Step 2: Run `npx vitest run tests/mcp-notes-read.test.ts`**, expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run again**, expected PASS.
- [ ] **Step 5: Commit** `feat(mcp): read tools logic with vault path rules`.

### Task 4: Write tools logic (append, create) with byte round trip

**Files:**
- Modify: `src/mcp/notes.ts`
- Test: `tests/mcp-notes-write.test.ts`

**Interfaces:**
- Consumes: `Vault.appendDumpEntry`, `Vault.createGlobalDumpList`, `Vault.readDumpInfo`, `Vault.createNoteWithContent` (Task 1), `entryText` from `src/shared/dump.ts`, `notePath`, `cleanRel`, `GLOBAL_LIST`, `DumpIndex` (Task 3).
- Produces:
  ```ts
  export function appendToDumpList(vault: Vault, list: string, text: string): { path: string; entry: string }
  export function createNote(vault: Vault, folder: string, title: string, body?: string): { path: string; id: string }
  ```
- `appendToDumpList`: `entryText(text)` empty → `ToolError('The entry is empty.')` before any disk access. `list.trim()` equal to `''` or `allgemein` (case-insensitive) → global list via `DumpIndex.global()`, else `vault.createGlobalDumpList()`. Otherwise `notePath(vault, list)`, then `readDumpInfo` null → `ToolError('<path> is not a dump list. Use list_dump_lists.')`. Then `vault.appendDumpEntry(path, t)`. `entry` = `'- [ ] ' + t`.
- `createNote`: `title.trim()` empty → `ToolError('The title is empty.')`; `cleanRel(folder)`; folder path that exists as a file → `ToolError`; then `vault.createNoteWithContent(folder, title.trim(), body ?? '')`.

- [ ] **Step 1: Write the byte round-trip test**

```ts
it('append changes only the entry line and the updated value', () => {
  const before =
    '\uFEFF---\r\nid: 01ABC\r\ntitle: "Dump"\r\n# keep me\r\nupdated: "2026-01-01T00:00:00+01:00" # c\r\ndump: true\r\nfoo: [1, 2]\r\n---\r\n\r\n' +
    '- [ ] eins\r\n- [ ] zwei\r\n  - unter\r\n\r\n## Erledigt\r\n\r\n- [x] alt\r\nEnde ohne Umbruch'
  writeFileSync(abs('Projekt/Dump.md'), before)
  const r = appendToDumpList(vault, 'Projekt/Dump.md', 'drei')
  const after = readFileSync(abs('Projekt/Dump.md'), 'utf8')
  const updated = /updated: "([^"]+)"/.exec(after)![1]
  expect(after).toBe(
    before
      .replace('"2026-01-01T00:00:00+01:00"', `"${updated}"`)
      .replace('  - unter\r\n', '  - unter\r\n- [ ] drei\r\n')
  )
  expect(r).toEqual({ path: 'Projekt/Dump.md', entry: '- [ ] drei' })
})
```

  (`appendEntry` inserts right after the last non-blank line before `## Erledigt`, here the nested `  - unter`, with no blank line because it is a list continuation.) Add a second fixture with LF endings, no `## Erledigt`, no trailing newline after the last entry, and a non-list paragraph last, to cover the end-of-file case; build its expected string by hand the same way.

- [ ] **Step 2: Write the other failing tests**:
  - history: after an append, `.notes/history/01ABC/` contains one `.md` file equal to `before`.
  - `'a\n  b'` appends `- [ ] a b`; `'  \n '` throws `ToolError` and the file bytes are unchanged.
  - `list: 'Allgemein'` with no global list creates `Inbox/Allgemein.md` with `dump: global` and the entry; a second call reuses it; `list: 'allgemein'` and `''` work too.
  - appending to `Work/Todo.md` (no `dump`) throws and leaves bytes unchanged; `.notes/x.md` and `../x.md` throw.
  - `createNote(v, 'Neu/Tief', 'a/b:c?', 'Text')` → path `Neu/Tief/a b c.md`, `readNote(...).title === 'a/b:c?'`; `'CON'` → `CON_.md`; second `'Todo'` in `Work` → `Work/Todo (2).md`; `'  '` throws; folder `'.templates'` throws and nothing is written there.
  - nothing created when the folder argument is `'Work/Todo.md'` (an existing file).
- [ ] **Step 3: Run `npx vitest run tests/mcp-notes-write.test.ts`**, expected FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run again**, expected PASS. Then `npm test`, expected PASS.
- [ ] **Step 6: Commit** `feat(mcp): append to dump lists and create notes`.

### Task 5: MCP server (SDK v2) with protocol test

**Files:**
- Modify: `package.json` (devDependencies: `@modelcontextprotocol/server`, `@modelcontextprotocol/client`, `zod`; via `npm install -D`)
- Create: `src/mcp/tools.ts`, `src/mcp/server.ts`
- Test: `tests/mcp-server.test.ts`

**Interfaces:**
- Consumes: everything exported by `src/mcp/notes.ts`, `VaultProvider`/`nodePathEnv` (Task 2).
- Produces: `export function createHushmarkServer(getVault: () => Vault, version: string): McpServer` in `tools.ts`. `server.ts` is the bundle entry: `serveStdio(() => createHushmarkServer(() => provider.get(), __APP_VERSION__))`, closes on SIGINT/SIGTERM, prints one stderr line at start (`hushmark-mcp <version> ready`). Declare `declare const __APP_VERSION__: string` in `server.ts`.

Tool registration (each with `title`, a one- or two-sentence Claude-facing `description`, `inputSchema` as a zod object, `outputSchema`, `annotations`):

| Tool | inputSchema | annotations |
|---|---|---|
| `list_folder` | `{ path: z.string().default('') }` | `readOnlyHint: true` |
| `search_notes` | `{ query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }` | `readOnlyHint: true` |
| `read_note` | `{ path: z.string() }` | `readOnlyHint: true` |
| `list_dump_lists` | none | `readOnlyHint: true` |
| `append_to_dump_list` | `{ list: z.string(), text: z.string() }` | `readOnlyHint: false, destructiveHint: false, idempotentHint: false` |
| `create_note` | `{ folder: z.string().default(''), title: z.string(), body: z.string().default('') }` | `readOnlyHint: false, destructiveHint: false, idempotentHint: false` |

Results: `{ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result }`. Errors: `ToolError`, `VaultError` and `ENOENT` → `{ content: [{ type: 'text', text: err.message }], isError: true }`; anything else → same with `'Unexpected error: ' + message`, plus `console.error(err)`. The `append_to_dump_list` description says: one entry per call, the entry is added as an open checkbox `- [ ] text`, use `list_dump_lists` for the keys, `Allgemein` is the general list.

- [ ] **Step 1: Install** `npm install -D @modelcontextprotocol/server@^2.4.0 @modelcontextprotocol/client@^2.4.0 zod@^4`. Read the installed typings (`node_modules/@modelcontextprotocol/server/dist/index.d.mts`) for `registerTool` and the testing docs for the in-process client. Expected: v2 API as in Global Constraints.
- [ ] **Step 2: Write failing protocol tests** in `tests/mcp-server.test.ts` with an in-process client (`InMemoryTransport.createLinkedPair()` or the SDK's in-process handler, whichever v2.4 supports; record which in the report):
  - `listTools()` returns exactly the six names; `read_note` has `readOnlyHint: true`; `append_to_dump_list` has `readOnlyHint: false` and `destructiveHint: false`.
  - `callTool('search_notes', { query: 'todo' })` → `structuredContent.hits[0].path === 'Work/Todo.md'`.
  - `callTool('append_to_dump_list', { list: 'Allgemein', text: 'Zahnarzt anrufen' })` → file contains `- [ ] Zahnarzt anrufen`.
  - `callTool('read_note', { path: '.notes/x.md' })` → `isError: true`, text mentions the path rule.
  - with a `getVault` that throws `ToolError(NO_VAULT)`, every tool call returns `isError: true` with `NO_VAULT`.
- [ ] **Step 3: Run `npx vitest run tests/mcp-server.test.ts`**, expected FAIL.
- [ ] **Step 4: Implement `tools.ts` and `server.ts`.**
- [ ] **Step 5: Run again**, expected PASS; `npm run typecheck`, expected PASS.
- [ ] **Step 6: Commit** `feat(mcp): stdio MCP server with six tools`.

### Task 6: Bundle, packaging and smoke script

**Files:**
- Create: `vite.mcp.config.ts`, `scripts/mcp-smoke.mjs`
- Modify: `package.json` (`"build": "electron-vite build && vite build -c vite.mcp.config.ts"`), `electron-builder.yml` (`files` gets `'!out/mcp/**'`; `extraResources` gets `{ from: out/mcp/hushmark-mcp.mjs, to: mcp/hushmark-mcp.mjs }`), `tsconfig.json` (include `vite.mcp.config.ts`)

**Interfaces:**
- Produces: `out/mcp/hushmark-mcp.mjs`, one ESM file, every npm package inlined, Node built-ins external, `__APP_VERSION__` defined from `package.json` `version`. Must run with no `node_modules` next to it.
- Produces: `scripts/mcp-smoke.mjs` exporting `async function runSmoke({ command, args, env, vault }): Promise<{ tools: string[] }>` (uses `StdioClientTransport` from `@modelcontextprotocol/client/stdio`, lists tools, calls `list_dump_lists`, closes). Run directly (`node scripts/mcp-smoke.mjs`) it creates a temp vault with one dump list and checks two launchers: `node out/mcp/hushmark-mcp.mjs --vault <tmp>` and `node_modules/electron/dist/electron.exe out/mcp/hushmark-mcp.mjs --vault <tmp>` with `ELECTRON_RUN_AS_NODE=1`. Prints `OK  ` / `FAIL` lines like `e2e.mjs`, exits 1 on failure.

Vite config shape: `build.ssr: 'src/mcp/server.ts'`, `build.outDir: 'out/mcp'`, `build.emptyOutDir: true`, `build.target: 'node22'`, output `entryFileNames: 'hushmark-mcp.mjs'`, `format: 'es'`, `ssr.noExternal: true`, `ssr.target: 'node'`. If a bundled CommonJS dependency calls `require`, add a banner with `createRequire(import.meta.url)`.

- [ ] **Step 1: Write the config and `scripts/mcp-smoke.mjs`.**
- [ ] **Step 2: Run `npm run build`**, expected: `out/mcp/hushmark-mcp.mjs` exists; `out/main`, `out/preload`, `out/renderer` still exist.
- [ ] **Step 3: Copy the bundle alone to a temp folder and run it under Node** (`node <tmp>/hushmark-mcp.mjs --vault <vault>` via the smoke helper), expected: tools listed. This proves no `node_modules` dependency.
- [ ] **Step 4: Run `node scripts/mcp-smoke.mjs`**, expected: `OK` for both launchers (Node and Electron run-as-node), six tools each.
- [ ] **Step 5: Run `npm test` and `npm run typecheck`**, expected PASS.
- [ ] **Step 6: Commit** `build(mcp): bundle the server into one file and ship it with the installer`.

### Task 7: e2e step with the running app

**Files:**
- Modify: `scripts/e2e.mjs` (one new step after step 9 "Schnell erfassen", before step 8 "Löschen")

**Interfaces:**
- Consumes: `runSmoke`-style client code from `scripts/mcp-smoke.mjs` (import it, or export a second helper `callTool({ command, args, env }, name, args)` from there), the e2e helpers `check`, `waitForFile`, `findMd`.

Step content (`// ---------- 10. Claude-Server (MCP) ----------`): with the app running on the test vault and a dump list open in a clean tab (reuse the list from step 9 or open it the same way step 9 does), launch `node_modules/electron/dist/electron.exe out/mcp/hushmark-mcp.mjs --vault <vault>` with `ELECTRON_RUN_AS_NODE=1` through the client, call `append_to_dump_list` with `text: 'Von Claude'`. Checks: `MCP: six tools`, `MCP: entry in file` (`waitForFile`), `MCP: open tab shows the entry` (editor text contains `Von Claude` within 5 s, polling, no fixed sleep), `MCP: no conflict toast`. Also run the Node launcher through `runSmoke` once (`MCP: runs under Node`).

- [ ] **Step 1: Add the step.**
- [ ] **Step 2: Run `npm run build && node scripts/e2e.mjs`**, expected: all lines `OK`, exit 0. If only single-instance or window startup fails (another session may run e2e), wait a few minutes and rerun.
- [ ] **Step 3: Commit** `test(e2e): Claude MCP server appends to an open dump list`.

### Task 8: Skill, user guide and docs

**Files:**
- Create: `integrations/claude/skills/hushmark/SKILL.md`, `docs/claude-integration.md`
- Modify: `README.md` (short "Claude" section under Usage, project layout rows for `src/mcp/` and `integrations/claude/`, build note), `SPEC.md` (short section "Claude integration" in section 4 or 7, matching the spec's tool table and caveats), `docs/BACKLOG.md` (move L5 into "Now" with status `review`, branch `feature/claude-integration`, spec and plan links)

SKILL.md content is fixed by the spec's "Stage 1: the skill" list. Frontmatter: `name: hushmark`, `description:` one sentence naming Hushmark notes, the notes folder, dump lists, `Allgemein`, quick capture. Include a full new-note example with frontmatter and a dump list example with `## Erledigt`. Values must match the code: `schema: 1`, local ISO time with offset (`2026-11-06T14:32:00+01:00`), forbidden characters `< > : " / \ | ? *`, collision `Name (2).md`, empty title `Unbenannt.md`.

User guide content: install the skill (copy `integrations\claude\skills\hushmark` to `%USERPROFILE%\.claude\skills\hushmark`); register in Claude Code (`claude mcp add --scope user hushmark -- node "<repo>\out\mcp\hushmark-mcp.mjs"`, and the installed-app form with `-e ELECTRON_RUN_AS_NODE=1` and `"%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe" "%LOCALAPPDATA%\Programs\Hushmark\resources\mcp\hushmark-mcp.mjs"`); register in Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`, a full `mcpServers.hushmark` JSON block with `command`, `args`, `env`, then restart Claude Desktop); `--vault`; what each tool does; what it cannot do (no delete, rename, move, edit); the open-tab caveat (unsaved edits win, Claude's version in history, toast); test it with "Welche Dump-Listen habe ich?". Mark the installed-app path as not verified with a real installer if Task 6/7 did not build one.

- [ ] **Step 1: Write the files.** Before writing the Claude Code command, check `claude mcp add --help` output for the exact flag order (`--scope`, `-e`, `--`).
- [ ] **Step 2: Check docs rules**: `grep -n "—" README.md SPEC.md docs/claude-integration.md integrations/claude/skills/hushmark/SKILL.md` finds nothing.
- [ ] **Step 3: Run `npm test`**, expected PASS (no code change).
- [ ] **Step 4: Commit** `docs: Claude skill, user guide, README, SPEC and backlog for L5`.
