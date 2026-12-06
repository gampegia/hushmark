# Opt-in backup and safe restore (Phase 1 + Phase 2)

Status: approved 2026-12-06 (manager calls below) · Branch: feature/backup

## Goal

Give Hushmark users an optional, quiet, local-first backup system with zero cloud lock-in and zero new npm dependencies. Users can back up their vault to a local folder, USB drive, synced cloud folder (Google Drive for Desktop, Synology Drive, OneDrive), Synology SMB network share (`\\NAS\share\...`), or a Synology WebDAV HTTPS endpoint, with optional AES-256-GCM encryption and verified safe restore.

## Manager calls

- **Manager call: Opt-in by default.** Backup is disabled (`enabled: false`) until the user explicitly turns it on. No tray item (`Jetzt sichern`), no background scheduler, and no network traffic occur when backup is disabled.
- **Manager call: Zero new npm dependencies.** All archive, hashing, encryption, and network logic uses Node 22 built-ins (`node:zlib`, `node:crypto`, `node:fs`, `fetch`).
- **Manager call: Pure Electron-free core.** All backup logic lives under `src/main/backup/` with injected `SecretStore` and no Electron imports, so every unit test runs directly in Vitest without mocking Electron.
- **Manager call: Safe restore only into an empty or new folder.** Restoring a snapshot never overwrites the active vault. Every extracted file is verified against its SHA-256 hash in `manifest.json` before restore succeeds.
- **Manager call: Calm offline behavior.** Scheduled backups (`daily`, `on-quit`) check a deterministic vault fingerprint to skip unchanged vaults. If the target is offline or unreachable during a scheduled run, Hushmark records the `offline` or `error` state quietly without interrupting the user's writing.
- **Manager call: Retention pruning runs only after a new snapshot succeeds.** Default retention is 14 snapshots (clamped 1 to 365). Old snapshots are never deleted if creating or uploading the new snapshot fails.
- **Manager call: Secrets never stored in plaintext.** WebDAV passwords and backup passphrases are encrypted via Electron `safeStorage` (Windows DPAPI) and stored as base64 ciphertext in `config.json`.
- **Manager call: HTTPS-only WebDAV in production.** `WebDavBackupTarget` rejects non-HTTPS URLs, except `http://127.0.0.1` and `http://localhost` for local testing (or when an explicit `allowInsecureHttp` test flag is passed).
- **Manager call: Calm 640px modal UI.** Matches `tidy-modal.ts`, uses only CSS design tokens in `:root` and `:root[data-theme='dark']`, traps `Tab` / `Shift+Tab` focus, closes on `Esc`, and uses German UI copy.

## Architecture

### 1. Pure core (`src/main/backup/`)

- `zip.ts`: UTF-8 ZIP writer and reader using `deflateRawSync`, `inflateRawSync`, and `zlib.crc32`. Enforces strict Zip-Slip protection (rejects `..` path segments, absolute paths, Windows drive letters, backslashes escaping root, NUL bytes) and a maximum uncompressed size guard (default 512 MiB).
- `crypto.ts`: Optional `.hmbackup` encrypted envelope:
  - Header: `HMBK\x01` (5 bytes) + 16-byte random salt + 12-byte random IV.
  - Key derivation: `crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })`.
  - Cipher: AES-256-GCM with the 5-byte magic+version and salt+IV as AAD (or standard envelope with trailing 16-byte authTag), verified on decrypt. Wrong passphrase or tampered bytes fail with a clear error.
- `snapshot.ts`:
  - Vault walker: includes `*.md`, `**/_assets/*`, `.templates/**`, and optionally `.notes/history/**` when `includeHistory` is true. Excludes `.notes/semantic-index.json`, `.notes/config.json`, `*.tmp`, and symlinks.
  - Builds `manifest.json` (`schema: 1`, `createdAt`, `vaultName`, `fileCount`, `totalBytes`, `files: [{ path, size, sha256 }]`).
  - Deterministic vault fingerprint (SHA-256 over sorted relative paths, sizes, and mtimeMs) for dirty-check skips.
  - Produces `.zip` (plain) or `.hmbackup` (encrypted) buffers with filename `hushmark-YYYY-MM-DD-HHmmss.zip` (or `.hmbackup`).
  - `verifySnapshotBuffer` and `restoreSnapshotToFolder`: extracts ZIP (decrypting `.hmbackup` if needed), validates `manifest.json`, verifies every file's SHA-256, and writes only into an empty or non-existent target directory.
- `targets.ts`:
  - `BackupTarget` interface: `testConnection()`, `listSnapshots()`, `putSnapshot(name, data)`, `getSnapshot(name)`, `deleteSnapshot(name)`.
  - `FolderBackupTarget`: handles local folders, USB drives, synced cloud folders, and SMB UNC paths (`\\NAS\share\...`). Rejects `isInsideOrSamePath(target, vaultRoot)`. Performs a real `.hushmark-probe-<rand>` write and unlink probe with a 3-second timeout. Writes snapshots atomically via `<name>.tmp` then rename.
  - `WebDavBackupTarget`: Synology WebDAV over HTTPS using `fetch` with `AbortSignal.timeout`. Supports `PROPFIND` (depth 1, XML response parsing for snapshot names/sizes/dates), `MKCOL` (ensuring target directory exists), `PUT` to `<name>.part` followed by `MOVE` to `<name>` (with `Overwrite: T`), `GET`, and `DELETE`. Uses Basic Auth credentials from `SecretStore`.
- `detect.ts`: Detects existing Windows sync roots (`G:\Meine Ablage`, `G:\My Drive`, `%OneDrive%`, `%OneDriveCommercial%`, `%USERPROFILE%\SynologyDrive`) and returns one-click suggestion chips (`label`, `path`).
- `service.ts`:
  - `BackupService` coordinates config, `SecretStore`, target instantiation, dirty-check scheduler (`manual`, `on-quit`, `daily`), retention pruning, calm offline status (`idle` | `ok` | `offline` | `error`), `testConnection`, `runBackupNow`, `listSnapshots`, `verifyLatest`, and `restoreSnapshot`.

### 2. Config, IPC, Preload, Tray

- `src/main/config.ts`: Opt-in `backup` section in `Config` (defaults: `enabled: false`, `targetType: 'folder'`, `folderPath: ''`, `webdavUrl: ''`, `webdavUsername: ''`, `schedule: 'manual'`, `retention: 14`, `encrypt: false`, `includeHistory: false`, plus encrypted secret blobs and last-run metadata).
- `src/shared/api.ts` & `src/preload/index.ts`: Typed IPC methods `backupGetState`, `backupSaveConfig`, `backupPickFolder`, `backupPickRestoreFolder`, `backupTestConnection`, `backupRunNow`, `backupListSnapshots`, `backupVerifyLatest`, `backupRestore`.
- `src/main/index.ts`:
  - Wires `BackupService` with Electron `safeStorage` `SecretStore`.
  - Flushes open dirty tabs before running a backup.
  - Shows `Jetzt sichern` in the tray menu only when `backup.enabled` is true.
  - Runs non-blocking `on-quit` backup during `before-quit` (after flushing open tabs, bounded by a short timeout so shutdown never hangs).

### 3. Calm Opt-In UI

- Command Palette (`App` group): `Backup einrichten …`, `Jetzt sichern`, `Backup wiederherstellen …`.
- Sidebar footer menu (alongside `Darstellung`): `Backup einrichten …`, plus `Jetzt sichern` (and a quiet status hint) when enabled.
- `src/renderer/src/backup-modal.ts`:
  - 640px calm modal matching `tidy-modal.ts`.
  - Settings view: `Automatische Sicherung` toggle, target selector (`Ordner / NAS / Google Drive` vs `Synology WebDAV (HTTPS)`), folder/UNC input + `Ordner wählen …` + detected sync-root chips, WebDAV URL / username / password fields, schedule (`Manuell`, `Beim Beenden`, `Täglich`), retention count, `Backup verschlüsseln` checkbox + passphrase input, `Verlauf einschließen` checkbox, quiet status dot + `Letzte Sicherung` line, and action buttons (`Verbindung testen`, `Wiederherstellen …`, `Schliessen`, `Jetzt sichern`).
  - Safe Restore flow: lists available snapshots from the configured target, lets the user pick a snapshot, enter passphrase if `.hmbackup`, choose a new/empty destination folder (`Zielordner wählen …`), and run verified restore with clear confirmation.
- `src/renderer/src/styles.css`: Uses only design tokens in `:root` and `:root[data-theme='dark']`.

## Verification

- Unit tests: `tests/backup-zip.test.ts`, `tests/backup-crypto.test.ts`, `tests/backup-service.test.ts` (including a real local HTTP mock WebDAV server), `tests/backup-modal.test.ts`, plus updates to `tests/commands.test.ts` and `tests/theme.test.ts`.
- E2E step in `scripts/e2e.mjs` covering opening the Backup modal, configuring a temp folder target, running a backup, verifying the `.zip` exists, and restoring into a fresh temp folder.
- Docs updated in `SPEC.md` and `README.md`.
