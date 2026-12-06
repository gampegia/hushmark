# Hushmark Logi Actions SDK plugin (Stage 2)

This C# (.NET 10) plugin exposes Hushmark actions directly to Logi Options+ and the Logitech Actions Ring without relying on global keyboard shortcuts.

## Exposed actions

| Parameter | Behavior |
|---|---|
| `capture` | Open Quick Capture (preserves active draft or defaults to `Allgemein`) |
| `capture:Allgemein` | Open Quick Capture preselected to `Allgemein` |
| `capture:<path>` | Open Quick Capture preselected to each recently used dump list from `%APPDATA%\Hushmark\config.json` |
| `open-today` | Open or create today's note (`Inbox/DD.MM.YYYY.md`) |
| `focus-mode` | Bring Hushmark to the front and toggle Focus mode |
| `where-was-i` | Bring Hushmark to the front and resume the active or most recent note |
| `inbox-triage` | Open or create `Inbox/Allgemein.md` in the editor |

## How dispatch works

1. `HushmarkBridge` computes the same named pipe name as Electron (`\\.\pipe\hushmark-<sha1(userData.toLowerCase()).slice(0, 16)>` using `%APPDATA%\Hushmark`).
2. It connects to the running Hushmark instance, sends `{"type":"action","action":"<spec>"}\n`, and waits for the single-line JSON acknowledgement (`{"ok":true}\n`).
3. If Hushmark is not running yet, it launches `Hushmark.exe --action <spec>` (checking `HUSHMARK_EXE`, then `%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe`).

## Build

Requires the .NET 10 SDK and Logi Plugin Service installed (`C:\Program Files\Logi\LogiPluginService\PluginApi.dll`, or pass `-p:LogiPluginApiPath=...`):

```powershell
dotnet build integrations\logi-actions\HushmarkPlugin.csproj -c Release
```

## Stage 3 haptics

Stage 3 haptic feedback (`PluginEvents`, `eventMapping.yaml`, and `HasHapticMapping`) requires live MX Master 4 hardware verification and is documented in [docs/mx-master-4.md](../../docs/mx-master-4.md).
