# Claude integration

Let Claude work with your Hushmark notes: find notes, read them, add thoughts to dump lists, create notes. It uses your Claude subscription. No API key, no network, no open port.

Two parts:

1. A **skill** for Claude Code that teaches the vault conventions.
2. A **local MCP server** that Claude Desktop and Claude Code start as a child process.

## 1. Install the skill (Claude Code)

Copy the folder `integrations\claude\skills\hushmark` from the repo to `%USERPROFILE%\.claude\skills\hushmark`:

```powershell
Copy-Item -Recurse integrations\claude\skills\hushmark "$env:USERPROFILE\.claude\skills\hushmark"
```

The skill is used when Claude edits note files directly. If the MCP server is registered, Claude prefers its tools.

## 2. The MCP server

`npm run build` creates `out\mcp\hushmark-mcp.mjs`. The installer ships the same file as `resources\mcp\hushmark-mcp.mjs`.

Two ways to launch it:

- **With Node installed:** `node "<repo>\out\mcp\hushmark-mcp.mjs"`.
- **Installed app, no Node needed:** `Hushmark.exe` with the environment variable `ELECTRON_RUN_AS_NODE=1` and the script from `resources\mcp\`. This does not open the app window. Not yet tested with the installer: it was only checked with the development Electron binary. If it fails, use the Node form.

### Register in Claude Code

With Node (replace `<repo>`):

```powershell
claude mcp add --scope user hushmark -- node "<repo>\out\mcp\hushmark-mcp.mjs"
```

With the installed app:

```powershell
claude mcp add --scope user hushmark -e ELECTRON_RUN_AS_NODE=1 -- "$env:LOCALAPPDATA\Programs\Hushmark\Hushmark.exe" "$env:LOCALAPPDATA\Programs\Hushmark\resources\mcp\hushmark-mcp.mjs"
```

Put `-e` after the name and before `--`.

### Register in Claude Desktop

1. Open `%APPDATA%\Claude\claude_desktop_config.json`.
2. Add this block under `mcpServers` (create `mcpServers` if it is missing). Write each `\` as `\\` in JSON, and use your own user name:

```json
{
  "mcpServers": {
    "hushmark": {
      "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\Hushmark\\Hushmark.exe",
      "args": ["C:\\Users\\<you>\\AppData\\Local\\Programs\\Hushmark\\resources\\mcp\\hushmark-mcp.mjs"],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

With Node instead: `"command": "node"`, `"args": ["<repo>\\out\\mcp\\hushmark-mcp.mjs"]`, and `"env": {}`.

3. Restart Claude Desktop completely (quit it from the tray, then start it again).

### Which notes folder

The first hit wins:

1. `--vault <path>` in the arguments.
2. Environment variable `HUSHMARK_VAULT`.
3. `vaultPath` in `%APPDATA%\Hushmark\config.json`.
4. `vaultPath` in `%APPDATA%\Notizen\config.json` (old app).

Normally nothing is needed: the server reads the folder you chose in Hushmark. Add `--vault` only to point at another folder, for example `"args": ["<script>", "--vault", "D:\\Notes"]`. The server never creates the folder and never changes the app settings.

## What Claude can do

| Tool | What it does |
|---|---|
| `list_folder` | Lists the folders and notes directly inside a folder (default: the notes folder root). |
| `search_notes` | Finds notes by title and full text, title matches first. |
| `read_note` | Returns a note's title, dates, dump kind and Markdown body. |
| `list_dump_lists` | Lists dump lists, `Allgemein` first. |
| `append_to_dump_list` | Adds one `- [ ] <text>` entry to a dump list. Creates `Inbox/Allgemein.md` if no general list exists. |
| `create_note` | Creates a new note in a folder (created if missing). |

Writes are atomic and a history snapshot is taken first, like in the app. An append changes only the new entry line and the `updated:` value.

## What Claude cannot do

- Delete, rename, move or edit existing notes. Only append to dump lists and create new notes.
- Append to an ordinary note. Only dump lists accept entries.
- Touch `.notes`, `.templates`, `_assets` or anything outside the notes folder.

## Open tab caveat

If Hushmark is running, it shows Claude's change like an edit from another program. A clean open tab reloads and shows the new entry. If the same note is open with unsaved edits, your version wins when it saves. Claude's version stays in the note's history and Hushmark shows a toast. Nothing is lost.

## Test it

Ask Claude: "Welche Dump-Listen habe ich?". It should call `list_dump_lists` and name `Allgemein` and your project lists. Then try: "Setz 'Zahnarzt anrufen' auf meine Allgemein-Liste." and check the list in Hushmark.
