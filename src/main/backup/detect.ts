// Detects common Windows cloud sync folders for one-click backup destination chips.
// Pure Electron-free module with injectable filesystem/env for testing.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DetectedBackupRoot } from '../../shared/api'

export interface DetectOptions {
  env?: NodeJS.ProcessEnv
  exists?: (path: string) => boolean
  subfolderName?: string
}

const DEFAULT_SUBFOLDER = 'Hushmark Backups'

/** Detects existing sync roots (Google Drive, OneDrive, Synology Drive) on Windows. */
export function detectBackupRoots(opts: DetectOptions = {}): DetectedBackupRoot[] {
  const env = opts.env ?? process.env
  const exists = opts.exists ?? existsSync
  const sub = opts.subfolderName ?? DEFAULT_SUBFOLDER

  const candidates: Array<{ label: string; root: string | undefined }> = [
    { label: 'Google Drive', root: 'G:\\Meine Ablage' },
    { label: 'Google Drive', root: 'G:\\My Drive' },
    { label: 'OneDrive', root: env.OneDrive },
    { label: 'OneDrive (Geschäftlich)', root: env.OneDriveCommercial },
    {
      label: 'Synology Drive',
      root: env.USERPROFILE ? join(env.USERPROFILE, 'SynologyDrive') : undefined
    }
  ]

  const out: DetectedBackupRoot[] = []
  const seenRoots = new Set<string>()
  const seenLabels = new Set<string>()

  for (const c of candidates) {
    if (!c.root || !c.root.trim()) continue
    const key = c.root.trim().toLowerCase()
    if (seenRoots.has(key) || seenLabels.has(c.label)) continue
    try {
      if (exists(c.root)) {
        seenRoots.add(key)
        seenLabels.add(c.label)
        out.push({
          label: c.label,
          path: join(c.root, sub)
        })
      }
    } catch {
      // Ignore inaccessible drives/roots
    }
  }

  return out
}
