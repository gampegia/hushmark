// Vault snapshot builder, deterministic fingerprint, integrity verification, and safe restore.
// Pure Electron-free module using Node 22 built-ins.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { decryptBackup, encryptBackup, isEncryptedBackup } from './crypto'
import { readZip, validateZipPath, writeZip, type ZipEntry } from './zip'

export const MANIFEST_PATH = 'manifest.json'
export const SNAPSHOT_NAME_RE = /^hushmark-(\d{4}-\d{2}-\d{2}-\d{6})\.(zip|hmbackup)$/

export interface BackupManifestFile {
  path: string
  size: number
  sha256: string
}

export interface BackupManifest {
  schema: 1
  createdAt: string
  vaultName: string
  includeHistory: boolean
  fileCount: number
  totalBytes: number
  files: BackupManifestFile[]
}

export interface WalkedFile {
  relPath: string
  absPath: string
  size: number
  mtimeMs: number
}

export interface CreateSnapshotOptions {
  includeHistory?: boolean
  encrypt?: boolean
  passphrase?: string
  now?: Date
}

export interface CreatedSnapshot {
  name: string
  buffer: Buffer
  manifest: BackupManifest
  encrypted: boolean
  fingerprint: string
}

export interface VerifiedSnapshot {
  manifest: BackupManifest
  entries: ZipEntry[]
  encrypted: boolean
}

export interface RestoreOptions {
  passphrase?: string
  vaultRoot?: string
}

export interface RestoredSnapshot {
  destinationFolder: string
  fileCount: number
  totalBytes: number
  manifest: BackupManifest
}

function canonicalizePath(targetPath: string): string {
  const abs = resolve(targetPath)
  const missingSegments: string[] = []
  let current = abs
  while (!existsSync(current)) {
    const parent = dirname(current)
    if (parent === current) break
    missingSegments.unshift(basename(current))
    current = parent
  }
  let base = current
  if (existsSync(current)) {
    try {
      base = realpathSync(current)
    } catch {
      base = current
    }
  }
  return missingSegments.length > 0 ? join(base, ...missingSegments) : base
}

/** Case-insensitive path containment check with symlink/junction canonicalization. */
export function isInsideOrSamePath(candidate: string, base: string): boolean {
  const norm = (p: string): string => {
    const canonical = canonicalizePath(p).replace(/[\\/]+$/, '')
    return process.platform === 'win32' ? canonical.toLowerCase() : canonical
  }
  const c = norm(candidate)
  const b = norm(base)
  if (c === b) return true
  const prefix = b + sep
  return c.startsWith(prefix)
}

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function shouldIncludeFile(relPath: string, includeHistory: boolean): boolean {
  const lower = relPath.toLowerCase()
  if (lower.endsWith('.tmp')) return false
  if (lower === '.notes/semantic-index.json' || lower === '.notes/config.json') return false

  if (relPath.startsWith('.notes/')) {
    return includeHistory && relPath.startsWith('.notes/history/')
  }
  if (relPath.startsWith('.templates/')) {
    return true
  }
  const segments = relPath.split('/')
  // Exclude other hidden dotfiles/dotdirs (e.g. .git, .obsidian)
  if (segments.some((s) => s.startsWith('.'))) {
    return false
  }
  // Include any file inside an _assets folder
  if (segments.slice(0, -1).includes('_assets')) {
    return true
  }
  return lower.endsWith('.md')
}

/**
 * Walks the vault according to backup include/exclude rules.
 * Skips symlinks and returns files sorted deterministically by forward-slash relative path.
 */
export function walkVaultForBackup(vaultRoot: string, includeHistory = false): WalkedFile[] {
  const root = resolve(vaultRoot)
  if (!existsSync(root)) return []

  const results: WalkedFile[] = []

  const visit = (absDir: string, relPrefix: string): void => {
    let dirents
    try {
      dirents = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const d of dirents) {
      const absPath = join(absDir, d.name)
      let st
      try {
        st = lstatSync(absPath)
      } catch {
        continue
      }
      // Never follow symlinks
      if (st.isSymbolicLink()) continue

      const relPath = relPrefix ? `${relPrefix}/${d.name}` : d.name

      if (st.isDirectory()) {
        if (d.name.startsWith('.')) {
          if (relPrefix === '' && d.name === '.templates') {
            visit(absPath, relPath)
          } else if (relPrefix === '' && d.name === '.notes' && includeHistory) {
            visit(absPath, relPath)
          } else if (relPrefix === '.notes' && d.name === 'history' && includeHistory) {
            visit(absPath, relPath)
          }
          continue
        }
        visit(absPath, relPath)
      } else if (st.isFile()) {
        if (shouldIncludeFile(relPath, includeHistory)) {
          results.push({
            relPath,
            absPath,
            size: st.size,
            mtimeMs: st.mtimeMs
          })
        }
      }
    }
  }

  visit(root, '')
  results.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0))
  return results
}

/** Computes a deterministic fingerprint of the vault for dirty-check skips. */
export function computeVaultFingerprint(vaultRoot: string, includeHistory = false): string {
  const files = walkVaultForBackup(vaultRoot, includeHistory)
  const hash = createHash('sha256')
  hash.update(`v1|history:${includeHistory ? '1' : '0'}\n`)
  for (const f of files) {
    hash.update(`${f.relPath}\0${f.size}\0${Math.trunc(f.mtimeMs)}\n`)
  }
  return hash.digest('hex')
}

export function formatSnapshotFilename(date: Date, encrypted: boolean): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join('-') + '-' + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('')
  return `hushmark-${stamp}.${encrypted ? 'hmbackup' : 'zip'}`
}

export function parseSnapshotDate(name: string): string | null {
  const m = SNAPSHOT_NAME_RE.exec(name)
  if (!m) return null
  const [y, mo, d, hms] = m[1].split('-')
  const hh = hms.slice(0, 2)
  const mm = hms.slice(2, 4)
  const ss = hms.slice(4, 6)
  return `${y}-${mo}-${d}T${hh}:${mm}:${ss}`
}

/** Creates a complete vault snapshot (.zip or encrypted .hmbackup) in memory. */
export function createSnapshot(vaultRoot: string, opts: CreateSnapshotOptions = {}): CreatedSnapshot {
  const includeHistory = opts.includeHistory === true
  const encrypt = opts.encrypt === true
  const now = opts.now ?? new Date()

  if (encrypt && (!opts.passphrase || opts.passphrase.length === 0)) {
    throw new Error('Für verschlüsselte Backups ist eine Passphrase erforderlich.')
  }

  const walked = walkVaultForBackup(vaultRoot, includeHistory)
  const fingerprintHash = createHash('sha256')
  fingerprintHash.update(`v1|history:${includeHistory ? '1' : '0'}\n`)

  const manifestFiles: BackupManifestFile[] = []
  const zipEntries: ZipEntry[] = []
  let totalBytes = 0

  for (const f of walked) {
    fingerprintHash.update(`${f.relPath}\0${f.size}\0${Math.trunc(f.mtimeMs)}\n`)
    const data = readFileSync(f.absPath)
    const digest = sha256Hex(data)
    manifestFiles.push({
      path: f.relPath,
      size: data.length,
      sha256: digest
    })
    zipEntries.push({
      path: f.relPath,
      data,
      mtime: new Date(f.mtimeMs)
    })
    totalBytes += data.length
  }

  const manifest: BackupManifest = {
    schema: 1,
    createdAt: now.toISOString(),
    vaultName: basename(resolve(vaultRoot)),
    includeHistory,
    fileCount: manifestFiles.length,
    totalBytes,
    files: manifestFiles
  }

  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8')
  const allEntries: ZipEntry[] = [{ path: MANIFEST_PATH, data: manifestBuf, mtime: now }, ...zipEntries]

  const zipBuf = writeZip(allEntries)
  const buffer = encrypt ? encryptBackup(zipBuf, opts.passphrase!) : zipBuf
  const name = formatSnapshotFilename(now, encrypt)

  return {
    name,
    buffer,
    manifest,
    encrypted: encrypt,
    fingerprint: fingerprintHash.digest('hex')
  }
}

/** Verifies a snapshot buffer (.zip or .hmbackup) and validates every file against manifest.json SHA-256. */
export function verifySnapshotBuffer(data: Buffer, passphrase?: string): VerifiedSnapshot {
  const encrypted = isEncryptedBackup(data)
  let zipBuf = data
  if (encrypted) {
    if (!passphrase) {
      throw new Error('Dieses Backup ist verschlüsselt. Bitte Passphrase eingeben.')
    }
    zipBuf = decryptBackup(data, passphrase)
  }

  const entries = readZip(zipBuf)
  const byPath = new Map<string, ZipEntry>()
  for (const e of entries) {
    byPath.set(e.path, e)
  }

  const manifestEntry = byPath.get(MANIFEST_PATH)
  if (!manifestEntry) {
    throw new Error('Ungültiges Backup: manifest.json fehlt.')
  }

  let manifest: BackupManifest
  try {
    manifest = JSON.parse(manifestEntry.data.toString('utf8')) as BackupManifest
  } catch {
    throw new Error('Ungültiges Backup: manifest.json ist beschädigt.')
  }

  if (!manifest || manifest.schema !== 1 || !Array.isArray(manifest.files)) {
    throw new Error('Ungültiges Backup: nicht unterstütztes Manifest-Format.')
  }
  if (manifest.fileCount !== manifest.files.length) {
    throw new Error('Ungültiges Backup: Dateianzahl im Manifest stimmt nicht überein.')
  }

  const expectedPaths = new Set<string>([MANIFEST_PATH])
  let computedTotalBytes = 0
  const fileEntries: ZipEntry[] = []

  for (const mf of manifest.files) {
    if (!mf || typeof mf.path !== 'string' || typeof mf.sha256 !== 'string' || typeof mf.size !== 'number') {
      throw new Error('Ungültiges Backup: ungültiger Dateieintrag im Manifest.')
    }
    const cleanPath = validateZipPath(mf.path)
    if (cleanPath === MANIFEST_PATH) {
      throw new Error('Ungültiges Backup: manifest.json darf nicht in der Dateiliste stehen.')
    }
    if (expectedPaths.has(cleanPath)) {
      throw new Error(`Ungültiges Backup: doppelter Eintrag im Manifest (${cleanPath}).`)
    }
    const entry = byPath.get(cleanPath)
    if (!entry) {
      throw new Error(`Ungültiges Backup: Datei fehlt im Archiv (${cleanPath}).`)
    }
    if (entry.data.length !== mf.size) {
      throw new Error(`Ungültiges Backup: Dateigrösse stimmt nicht überein (${cleanPath}).`)
    }
    const actualHash = sha256Hex(entry.data)
    if (actualHash !== mf.sha256) {
      throw new Error(`Integritätsprüfung fehlgeschlagen: SHA-256 stimmt nicht überein (${cleanPath}).`)
    }
    expectedPaths.add(cleanPath)
    computedTotalBytes += entry.data.length
    fileEntries.push(entry)
  }

  if (computedTotalBytes !== manifest.totalBytes) {
    throw new Error('Ungültiges Backup: Gesamtgrösse im Manifest stimmt nicht überein.')
  }
  if (byPath.size !== expectedPaths.size) {
    throw new Error('Ungültiges Backup: unerwartete Dateien im Archiv gefunden.')
  }

  return { manifest, entries: fileEntries, encrypted }
}

/**
 * Safe Restore: extracts a verified snapshot ONLY into a new or empty destination folder.
 * Never overwrites an existing non-empty folder or the active vault.
 */
export function restoreSnapshotToFolder(
  data: Buffer,
  destinationFolder: string,
  opts: RestoreOptions = {}
): RestoredSnapshot {
  if (!destinationFolder || !destinationFolder.trim()) {
    throw new Error('Bitte einen Zielordner für die Wiederherstellung wählen.')
  }

  const destRoot = resolve(destinationFolder.trim())

  if (opts.vaultRoot && isInsideOrSamePath(destRoot, opts.vaultRoot)) {
    throw new Error('Wiederherstellung in den aktiven Notizordner ist nicht erlaubt. Bitte einen neuen leeren Ordner wählen.')
  }

  if (existsSync(destRoot)) {
    const st = lstatSync(destRoot)
    if (!st.isDirectory()) {
      throw new Error('Der gewählte Zielpfad ist kein Ordner.')
    }
    const existing = readdirSync(destRoot)
    if (existing.length > 0) {
      throw new Error('Der Zielordner ist nicht leer. Bitte einen leeren oder neuen Ordner wählen.')
    }
  }

  // Verify the entire snapshot before creating or writing any file
  const verified = verifySnapshotBuffer(data, opts.passphrase)

  mkdirSync(destRoot, { recursive: true })

  for (const entry of verified.entries) {
    const targetPath = resolve(destRoot, entry.path)
    if (!isInsideOrSamePath(targetPath, destRoot) || targetPath === destRoot) {
      throw new Error(`Sicherheitsfehler beim Entpacken: ungültiger Pfad "${entry.path}".`)
    }
    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, entry.data)
  }

  return {
    destinationFolder: destRoot,
    fileCount: verified.manifest.fileCount,
    totalBytes: verified.manifest.totalBytes,
    manifest: verified.manifest
  }
}
