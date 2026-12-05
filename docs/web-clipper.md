# Web clipper

Clip links, page selections, and optional local Claude summaries from Chrome or Edge directly into Hushmark dump lists. No cloud service, no open network port, and no API key required.

## How it works

1. The browser extension (`integrations/chrome-clipper`) uses Manifest V3 with minimal permissions (`activeTab`, `scripting`, `nativeMessaging`, `contextMenus`, `storage`).
2. Clicking the toolbar icon (or pressing `Alt+Shift+H`) opens the popup with the current page title, URL, optional note input, Claude summary toggle, and your Hushmark dump lists.
3. The MV3 service worker (`background.js`) talks to the local Native Messaging host (`out/clipper/hushmark-clipper-host.mjs`, shipped as `resources/clipper/hushmark-clipper-host.mjs`) over framed stdio (`ch.glm.hushmark.clipper`).
4. If the host is unavailable, clips stay in a `chrome.storage.local` retry queue and flush automatically on browser startup or the next popup open.

## Setup (Windows)

1. Build the host bundle (or install Hushmark):

   ```powershell
   npm run build
   ```

2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `integrations\chrome-clipper`.
3. Copy the 32-character extension ID shown on the extension card.
4. Register the per-user Native Messaging host (no admin rights needed):

   ```powershell
   .\integrations\chrome-clipper\install-windows.ps1 -ExtensionId "<32-char-id>"
   ```

   Pass `-Browser chrome` or `-Browser edge` to register only one browser (default: `both`). The script writes `%LOCALAPPDATA%\Hushmark\clipper\hushmark-clipper-host.cmd` and `ch.glm.hushmark.clipper.json`, and registers the key under `HKCU:\Software\Google\Chrome\NativeMessagingHosts` and `HKCU:\Software\Microsoft\Edge\NativeMessagingHosts`.

## Usage

- **Toolbar popup (`Alt+Shift+H`):** edit the title or note, toggle **Mit Claude zusammenfassen**, pick a dump list with `Tab` / `Shift+Tab` / `ArrowUp` / `ArrowDown`, and press `Enter` to save (`Esc` closes without saving).
- **Context menu:** right-click a page, link, or selected text and choose **Seite in Hushmark merken**, **Link in Hushmark merken**, or **Auswahl in Hushmark merken**.
- **Entry format:** plain clips append `- [ ] [Title](url)` (or `- [ ] [Title](url) · note`) to the chosen dump list, escaping brackets in titles and parentheses/spaces in URLs. Only `http:` and `https:` URLs are accepted.
- **Optional Claude summary:** when enabled, the host passes the page text over `stdin` to local `claude -p` (running in `os.tmpdir()` with a 45 s timeout), creates a note in the dump list's folder, and appends `- [ ] [Title](note.md) · [Quelle](url)` to the dump list. If `claude` is missing or fails, the plain link is still saved to the dump list with a warning so nothing is lost.

## Which notes folder

The native host uses the same resolution order as the MCP server: `--vault <path>`, `HUSHMARK_VAULT`, `vaultPath` in `%APPDATA%\Hushmark\config.json`, or `vaultPath` in `%APPDATA%\Notizen\config.json`.
