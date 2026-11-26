# Hushmark

A calm, simple Markdown notes editor for Windows that helps you stay focused instead of drowning in clutter.

Notes are plain `.md` files in a folder of your choice (default: `Documents\Hushmark`).
No account, no cloud, no lock-in: any other editor can open your notes.

## Principles

- **Quiet by default**: one accent color, no clutter, the text is the center.
- **Your files are the truth**: plain Markdown with a small frontmatter header. Unknown fields and syntax are never dropped.
- **Never lose a word**: autosave after 500 ms, atomic writes, version history, deletes go to the recycle bin.

## Install

1. Run `dist\Hushmark-Setup-<version>.exe` (no admin rights needed).
2. Windows SmartScreen may warn about an unknown publisher (the installer is not signed):
   **More info → Run anyway**.

Upgrading from the old "Notizen" app: Hushmark picks up your existing `Documents\Notizen` folder and settings automatically.
Uninstall "Notizen" afterwards (Settings → Apps); your notes stay where they are.

## Usage

| Shortcut | Action |
|---|---|
| `Ctrl+N` | New note (in the selected folder) |
| `Ctrl+Alt+N` | Quick note into `Inbox`, works anywhere in Windows |
| `Ctrl+P` | Open note by title |
| `Ctrl+Shift+F` | Full-text search |
| `Ctrl+Tab` / `Ctrl+W` | Switch / close tab |
| `Ctrl+1/2/3` | Heading 1–3 |
| `Ctrl+B/I/E` | Bold / italic / code |
| `Ctrl+K` | Insert link (note or web address) |
| `[[` | Link picker while typing |
| `Ctrl+Shift+H` | Highlight (yellow) |
| Click a link | Open (note in same tab, web link in browser) |
| `Ctrl+Click` / middle click | Open note in new tab |
| `Alt+←` / `Alt+→` (mouse buttons 4/5) | Back / forward in this tab |
| `Ctrl+V` | Paste image from clipboard |

Links are standard relative Markdown links (`[Todo](../Work/Todo.md)`). They are updated automatically when notes or folders are renamed or moved. Broken links are shown dashed.

- Closing the window keeps Hushmark running in the system tray. Quit via right-click on the tray icon → Quit.
- Autostart: Hushmark starts hidden in the tray at login so `Ctrl+Alt+N` always works.
  Turn it off via right-click on the tray icon → "Start with Windows".
- Templates: arrow next to "New note" → pick or edit a template.
  Placeholders: `{{date}}` `{{time}}` `{{title}}` `{{cursor}}`.
- Version history (last 20 states, at least 5 min apart): `<notes folder>\.notes\history\<id>\`.

## Development

Requires **Node.js 22.12 or newer**.

```bash
npm ci                                  # install exact versions from package-lock.json
node node_modules/electron/install.js   # once: download the Electron binary
npm run dev                             # run with live reload
npm test                                # unit tests (file system, Markdown round-trip, config)
npm run build && node scripts/e2e.mjs   # UI test against the real app
npm run dist                            # build the installer into dist\
```

## Project layout

| Path | Content |
|---|---|
| `src/main/vault.ts` | All file operations (no Electron, fully tested) |
| `src/main/atomic.ts` | Safe writes (temp → fsync → rename) |
| `src/main/config.ts` | App settings in `%APPDATA%\Hushmark\config.json` |
| `src/main/index.ts` | Window, tray, shortcuts, shutdown handling, IPC |
| `src/shared/links.ts`, `src/shared/link-rewrite.ts` | Link resolving and rewriting, no Electron, fully tested |
| `src/renderer/src/link-picker.ts` | Link picker (`Ctrl+K`, `[[`, link button) |
| `src/renderer/src/tabs.ts` | Tabs + autosave queue |
| `src/renderer/src/editor/extensions.ts` | Editor features (one list, also used by tests) |
| `src/renderer/src/ribbon.ts` | Formatting toolbar: add buttons in `GROUPS` |
| `src/renderer/src/styles.css` | Design tokens at the top in `:root` |

**Rule for changes:** unknown frontmatter fields and Markdown must always survive a save.
Run `npm test` before every editor change: the round-trip test protects existing notes.

See [SPEC.md](SPEC.md) for the full specification and roadmap.

## Tech

Electron + TypeScript, editor built on [TipTap 3](https://tiptap.dev) with `@tiptap/markdown`, bundled with electron-vite.
