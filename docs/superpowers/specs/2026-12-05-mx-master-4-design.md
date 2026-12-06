# Logitech MX Master 4 integration: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/mx-master-4`

## Intent

Let MX Master 4 owners drive Hushmark from Logi Options+ and the Actions Ring without brittle keystroke hacks. Stage 1 works out of the box with standard Logi Options+ mappings. Stage 2 adds a named-pipe action bridge, CLI `--action` flag, and a C# .NET 10 Logi Actions SDK plugin scaffold so any button or Actions Ring slot can trigger six Hushmark workflows directly, even when Hushmark is hidden in the tray or not yet running. Stage 3 haptics stay documented as a hardware-verification step.

## Goals

1. **Stage 1 Logi Options+ setup guide (`docs/mx-master-4.md`).**
   - Manager call: provide a ready-to-use setup guide covering the global `Ctrl+Alt+N` Quick Capture mapping and app-specific `Hushmark.exe` mappings for Mouse 4/5 (`Alt+Left` / `Alt+Right` tab history), thumb wheel (`Ctrl+Tab` / `Ctrl+Shift+Tab` tab cycling or horizontal scroll), gesture button (`Ctrl+Shift+P` command palette / `Ctrl+Shift+D` focus mode), and Actions Ring slots.
   - Manager call: document Stage 3 haptic feedback (`PluginEvents`, `eventMapping.yaml`, and `HasHapticMapping` in `LoupedeckPackage.yaml`) as a hardware-verification step rather than shipping unverified haptic event mappings without an MX Master 4 attached.

2. **Named-pipe action bridge and CLI `--action` (`src/main/single-instance.ts`).**
   - Manager call: extract single-instance management out of `src/main/index.ts` into `src/main/single-instance.ts`, keeping the existing SHA-1 pipe name derived from lowercased `userData` (`\\.\pipe\hushmark-<16-hex>`).
   - Keep backwards compatibility with plain `'show'` (with or without newline) and add newline-delimited JSON action messages `{"type":"action","action":"<spec>"}\n`.
   - Reply with a single-line JSON acknowledgement `{"ok":true}\n` or `{"ok":false,"error":"..."}\n`.
   - Enforce a `4096`-byte line cap per incoming message so oversized or malformed payloads fail cleanly without unbounded buffering.
   - Export `parseActionArg(argv)` supporting both `--action <name>` and `--action=<name>`, ignoring empty values and stopping at `--`.

3. **Cold-start handling and renderer action channel (`src/main/index.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `src/renderer/src/main.ts`).**
   - Manager call: on cold-start with `--action <spec>`, suppress showing the main window when `--hidden` is present or when `isCaptureAction(spec)` is true (`capture` or `capture:<list>`).
   - Defer renderer `app-action` IPC onto `did-finish-load` in `src/main/index.ts` and queue incoming `onAppAction` events in `src/renderer/src/main.ts` until `start()` finishes restoring tabs and UI state, preventing cold-start race conditions.
   - Expose `AppActionEvent` and `NotesApi.onAppAction(cb)` in `src/shared/api.ts` and `src/preload/index.ts`.

4. **Six dispatched actions (`src/main/action-dispatcher.ts`, `src/main/vault.ts`, `src/main/capture-service.ts`, `src/main/capture-window.ts`).**
   - Manager call: keep `action-dispatcher.ts` free of Electron imports using injected `ActionDeps`, handling all six actions:
     - `capture`: opens Quick Capture using the normal draft/default selection.
     - `capture:<list>`: extends `CaptureWindow.open(listQuery?)` and `CaptureService.state(listQuery?)` to match `<list>` case-insensitively against chooser keys (including `Allgemein` for `GLOBAL_KEY`), labels, folder/path prefixes, and substrings, preserving any draft text while overriding the selected list when matched.
     - `open-today`: calls `Vault.findOrCreateToday(now?)` which finds an existing note whose title or filename stem matches `DD.MM.YYYY` (or `YYYY-MM-DD`) or creates one in `Inbox/` from the `Tagesnotiz` template (falling back to `createNoteWithContent` if the template was removed), updates indices, shows the main window, and opens the note.
     - `focus-mode`: shows the main window and toggles focus mode in the renderer.
     - `where-was-i`: shows the main window and resumes work in the active tab (focusing its editor), or if no tab is open, opens the most recent existing note from `NoteMemory`, falling back to the Quick Open (`Zuletzt geöffnet`) picker if neither exists.
     - `inbox-triage`: opens the global dump list (`dumpIndex.global()?.path`) or creates `Inbox/Allgemein.md` via `vault.createGlobalDumpList()`, updates indices, shows the main window, and opens it in the editor.

5. **C# .NET 10 Logi Actions SDK plugin scaffold (`integrations/logi-actions/`).**
   - Manager call: target `net10.0` in `HushmarkPlugin.csproj`, referencing `PluginApi.dll` from Logi Plugin Service (`C:\Program Files\Logi\LogiPluginService\PluginApi.dll`, overridable via `LogiPluginApiPath`), with `HasNoApplication => true` and `UsesApplicationApiOnly => true` in `HushmarkPlugin.cs` so Actions Ring triggers work from any application.
   - `HushmarkBridge.cs` computes the same SHA-1 pipe name from `%APPDATA%\Hushmark` (lowercased, UTF-8 SHA-1 first 16 hex chars), sends `{"type":"action","action":"..."}\n` via `NamedPipeClientStream` and reads the single-line JSON ack, falling back to launching `Hushmark.exe --action ...` (checking `HUSHMARK_EXE` and `%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe`) when no instance is listening.
   - `src/Actions/HushmarkCommands.cs` registers a `PluginDynamicCommand` exposing `capture`, `open-today`, `focus-mode`, `where-was-i`, `inbox-triage`, and parameterized `capture:<list>` commands under the `Hushmark` group.

## Non-goals

- Shipping compiled `.lplug4` plugin binaries or an installer bundle step for Logi Options+ in this branch.
- Adding Stage 3 haptic waveform triggers (`PluginEvents` / `eventMapping.yaml`) without live MX Master 4 hardware verification.
- Supporting macOS/Linux named-pipe paths (Hushmark targets Windows).

## Docs to update

- `docs/mx-master-4.md`: new guide covering Stage 1, Stage 2, and Stage 3 hardware verification.
- `SPEC.md`: document `--action`, the extended single-instance named pipe protocol, and the Logi Actions SDK scaffold.
- `README.md`: document `--action` / MX Master 4 integration and list new modules in Project layout.
