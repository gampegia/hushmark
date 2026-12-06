# Logitech MX Master 4 integration guide

Hushmark integrates with the Logitech MX Master 4 in three stages:

1. **Stage 1 (ready today):** Logi Options+ global and app-specific button, thumb wheel, gesture, and Actions Ring bindings.
2. **Stage 2 (named-pipe action bridge and Actions SDK plugin):** direct CLI `--action` dispatch over Hushmark's single-instance named pipe plus the C# .NET 10 Logi Actions SDK plugin scaffold in [integrations/logi-actions/](../integrations/logi-actions/README.md).
3. **Stage 3 (hardware verification):** tactile haptic feedback via `PluginEvents` and `eventMapping.yaml` (documented below for verification on physical MX Master 4 hardware).

---

## Stage 1: Logi Options+ setup (no code required)

### 1. Global shortcut (works from any app)

Hushmark runs in the Windows system tray and registers `Ctrl+Alt+N` globally for Quick Capture.

1. Open **Logi Options+** and select your **MX Master 4**.
2. Choose **All Applications** (or your preferred global profile).
3. Bind a convenient button (for example the **Actions Ring** center/slot or the **top DPI/mode button** if reassigned) to **Keyboard shortcut -> `Ctrl+Alt+N`**.
4. Make sure Hushmark's tray autostart ("Mit Windows starten") is enabled so `Ctrl+Alt+N` opens Quick Capture even when the main window is closed.

### 2. App-specific profile for Hushmark

1. In Logi Options+, click **Add application** in the top-right profile bar.
2. Select `Hushmark.exe` (default install path: `%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe`).
3. Apply the recommended mappings below:

| Control | Recommended binding | Hushmark behavior |
|---|---|---|
| Back button (Mouse 4) | Default **Back** (native Mouse 4) or `Alt+Left` | Step back in the active tab's link history |
| Forward button (Mouse 5) | Default **Forward** (native Mouse 5) or `Alt+Right` | Step forward in the active tab's link history |
| Thumb wheel | **Horizontal scroll** (default) or `Ctrl+Tab` / `Ctrl+Shift+Tab` | Scroll wide tables/code blocks, or cycle open tabs |
| Gesture button (thumb rest) | Press: `Ctrl+Shift+P` | Open the Command Palette |
| Gesture button (hold + left/right) | `Ctrl+Shift+Tab` / `Ctrl+Tab` | Switch to previous / next tab |
| Gesture button (hold + up/down) | `Ctrl+Shift+D` / `Ctrl+P` | Toggle Focus mode / Quick Open |
| Actions Ring slots | `Ctrl+Alt+N`, `Ctrl+Shift+D`, `Ctrl+P`, `Ctrl+Shift+F`, `Ctrl+N`, `Ctrl+Shift+P` | Quick Capture, Focus mode, Quick Open, Search, New note, Palette |

Note: Hushmark already handles native Mouse 4 and Mouse 5 clicks (`e.button === 3` and `e.button === 4`) inside the main window, so keeping Logi Options+ on default Back/Forward works without remapping.

---

## Stage 2: CLI `--action` bridge and Logi Actions SDK plugin

Global shortcuts only trigger when the app is active or has a dedicated hotkey. To trigger workflows directly from the **Actions Ring** or external launchers, Hushmark exposes `--action` over its single-instance Windows named pipe.

### Supported actions

| Action | Behavior |
|---|---|
| `capture` | Open Quick Capture (preserves active draft or defaults to `Allgemein`) |
| `capture:<list>` | Open Quick Capture with the matching dump list preselected (for example `capture:Work` or `capture:Allgemein`), preserving any draft text |
| `open-today` | Open today's note (`DD.MM.YYYY` or `YYYY-MM-DD`), or create `Inbox/DD.MM.YYYY.md` from the `Tagesnotiz` template |
| `focus-mode` | Bring Hushmark to the front and toggle Focus mode |
| `where-was-i` | Bring Hushmark to the front and focus the active editor, or open the most recent existing note (falling back to Quick Open) |
| `inbox-triage` | Open the global dump list, or create `Inbox/Allgemein.md` if missing |

### CLI and named-pipe protocol

```powershell
# Launch or trigger a running instance via CLI
"%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe" --action open-today
"%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe" --action capture:Work
```

When Hushmark is already running:

- Pipe name: `\\.\pipe\hushmark-<sha1(userData.toLowerCase()).slice(0, 16)>` (`userData` defaults to `%APPDATA%\Hushmark`).
- Request line (UTF-8, max 4096 bytes): `{"type":"action","action":"<spec>"}\n` (or legacy `'show'`).
- Response line: `{"ok":true}\n` or `{"ok":false,"error":"..."}\n`.

On cold start, `--action capture` and `--action capture:<list>` suppress the main window and open only Quick Capture. Non-capture actions show the main window and defer renderer IPC onto `did-finish-load`.

### C# .NET 10 Logi Actions SDK plugin scaffold

The plugin project lives in [integrations/logi-actions/](../integrations/logi-actions/README.md). It builds against `.NET 10` and `LogiPluginApi` (`6.*`) from NuGet (or `-p:LogiPluginApiPath=...` for offline builds):

```powershell
dotnet build integrations\logi-actions\HushmarkPlugin.csproj -c Release
logiplugintool pack integrations\logi-actions\bin\Release\ $env:TEMP\Hushmark.lplug4
logiplugintool verify $env:TEMP\Hushmark.lplug4
```

Install the verified `.lplug4` package with `logiplugintool install $env:TEMP\Hushmark.lplug4`, or point `%LOCALAPPDATA%\Logi\LogiPluginService\Plugins\HushmarkPlugin.link` at `integrations\logi-actions\bin\Release\` for local development.

`HushmarkBridge.cs` writes directly to Hushmark's named pipe and falls back to starting `Hushmark.exe --action <spec>` if Hushmark is not yet running.

---

## Stage 3: Haptic feedback (hardware-verification step)

Stage 3 adds tactile confirmation pulses on the MX Master 4 when an action completes or fails (for example `captureSaved`, `captureError`, or a focus-session timer). **Do not ship haptic mappings without testing on a physical MX Master 4**, because waveform strength and Logi Options+ schema support vary by firmware and Logi Plugin Service version.

### Implementation checklist for hardware verification

1. **Declare haptic capability in `LoupedeckPackage.yaml`:**
   Add `HasHapticMapping: true` (verify exact key name against the installed Logi Actions SDK documentation for your Logi Options+ release) in `integrations/logi-actions/src/package/metadata/LoupedeckPackage.yaml`.
2. **Add an `events/eventMapping.yaml` file in the plugin package:**
   Map semantic Hushmark events to MX Master 4 haptic waveforms:
   - `captureSaved` -> `completed` (or `sharp_collision` for a subtle confirmation click)
   - `captureError` -> `angry_alert`
   - `focusTimerTick` -> `damp_collision`
3. **Raise events from C# after pipe acknowledgement:**
   In `HushmarkCommands.cs`, once `HushmarkBridge.Dispatch(...)` returns `true` or `false`, call `this.Plugin?.PluginEvents.RaiseEvent(ok ? "captureSaved" : "captureError")` (and add `<None>` copy rules in `HushmarkPlugin.csproj` for `events/eventMapping.yaml`).
4. **Verify on real MX Master 4 hardware:**
   Install the built plugin into `%LOCALAPPDATA%\Logi\LogiPluginService\Plugins\Hushmark\`, restart Logi Plugin Service, bind Actions Ring slots to Hushmark commands, and verify:
   - Cold-start and warm-pipe actions trigger the expected pulse once per action.
   - Error acks (`{"ok":false,...}`) trigger the alert pulse rather than the success pulse.
   - No double pulses or stuck haptics occur when rapid-firing Quick Capture.
