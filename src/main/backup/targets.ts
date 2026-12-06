// Backup targets: FolderBackupTarget (local / USB / cloud sync / SMB UNC) and WebDavBackupTarget (HTTPS).
// Pure Electron-free module using Node 22 built-ins (node:fs/promises, node:crypto, fetch).
import { randomBytes } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { BackupSnapshotInfo, BackupTestResult } from '../../shared/api'
import { isInsideOrSamePath, parseSnapshotDate, SNAPSHOT_NAME_RE } from './snapshot'

export interface SecretStore {
  isAvailable(): boolean
  encrypt(plain: string): string
  decrypt(cipher: string): string
}

export interface BackupTarget {
  testConnection(): Promise<BackupTestResult>
  listSnapshots(): Promise<BackupSnapshotInfo[]>
  putSnapshot(name: string, data: Buffer): Promise<void>
  getSnapshot(name: string): Promise<Buffer>
  deleteSnapshot(name: string): Promise<void>
}

export class BackupTargetError extends Error {
  readonly offline: boolean
  constructor(message: string, offline = false) {
    super(message)
    this.name = 'BackupTargetError'
    this.offline = offline
  }
}

function isOfflineFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  return (
    code === 'ENOENT' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ENODEV' ||
    code === 'ENXIO' ||
    code === 'EIO' ||
    code === 'UNKNOWN'
  )
}

function assertSnapshotName(name: string): void {
  if (!SNAPSHOT_NAME_RE.test(name)) {
    throw new BackupTargetError(`Ungültiger Snapshot-Dateiname: "${name}"`, false)
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new BackupTargetError(`${label} (Zeitüberschreitung nach ${ms / 1000} s)`, true)), ms)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ---------- Folder / SMB UNC Target ----------

export interface FolderTargetOptions {
  targetDir: string
  vaultRoot: string
  probeTimeoutMs?: number
}

export class FolderBackupTarget implements BackupTarget {
  private readonly targetDir: string
  private readonly vaultRoot: string
  private readonly probeTimeoutMs: number

  constructor(opts: FolderTargetOptions) {
    this.targetDir = opts.targetDir.trim()
    this.vaultRoot = opts.vaultRoot
    this.probeTimeoutMs = opts.probeTimeoutMs ?? 3000
  }

  private assertSafePath(): void {
    if (!this.targetDir) {
      throw new BackupTargetError('Bitte einen Backup-Zielordner angeben.', false)
    }
    if (isInsideOrSamePath(this.targetDir, this.vaultRoot)) {
      throw new BackupTargetError(
        'Der Backup-Ordner darf nicht der Notizordner selbst oder ein Unterordner davon sein.',
        false
      )
    }
  }

  async testConnection(): Promise<BackupTestResult> {
    try {
      this.assertSafePath()
    } catch (err) {
      return { ok: false, offline: false, error: err instanceof Error ? err.message : String(err) }
    }

    const probeName = `.hushmark-probe-${randomBytes(6).toString('hex')}`
    const probePath = join(this.targetDir, probeName)

    const probe = async (): Promise<void> => {
      let probeCreated = false
      try {
        await mkdir(this.targetDir, { recursive: true })
        const fh = await open(probePath, 'wx')
        probeCreated = true
        try {
          await fh.writeFile('ok', 'utf8')
          await fh.sync()
        } finally {
          await fh.close()
        }
      } finally {
        if (probeCreated) {
          await unlink(probePath).catch(() => {})
        }
      }
    }

    const probePromise = probe()
    probePromise.catch(() => {})

    try {
      await withTimeout(probePromise, this.probeTimeoutMs, 'Backup-Ordner nicht erreichbar')
      return { ok: true, message: 'Ordner erreichbar und beschreibbar.' }
    } catch (err) {
      // Best-effort cleanup of probe file if it was created before timeout
      await unlink(probePath).catch(() => {})
      if (err instanceof BackupTargetError) {
        return { ok: false, offline: err.offline, error: err.message }
      }
      const offline = isOfflineFsError(err)
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        offline,
        error: offline ? `Zielordner nicht erreichbar: ${msg}` : `Schreibtest fehlgeschlagen: ${msg}`
      }
    }
  }

  async listSnapshots(): Promise<BackupSnapshotInfo[]> {
    this.assertSafePath()
    let entries: string[]
    try {
      entries = await readdir(this.targetDir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return []
      throw new BackupTargetError(
        `Backups konnten nicht gelesen werden: ${err instanceof Error ? err.message : String(err)}`,
        isOfflineFsError(err)
      )
    }

    const snapshots: BackupSnapshotInfo[] = []
    for (const name of entries) {
      if (!SNAPSHOT_NAME_RE.test(name)) continue
      try {
        const st = await stat(join(this.targetDir, name))
        if (!st.isFile()) continue
        const parsedDate = parseSnapshotDate(name)
        snapshots.push({
          name,
          size: st.size,
          createdAt: parsedDate ?? st.mtime.toISOString(),
          encrypted: name.endsWith('.hmbackup')
        })
      } catch {
        // Ignore entries that disappeared during listing
      }
    }

    snapshots.sort((a, b) => (a.name > b.name ? -1 : a.name < b.name ? 1 : 0))
    return snapshots
  }

  async putSnapshot(name: string, data: Buffer): Promise<void> {
    this.assertSafePath()
    assertSnapshotName(name)
    const tmpPath = join(this.targetDir, `${name}.tmp`)
    const finalPath = join(this.targetDir, name)
    try {
      await mkdir(this.targetDir, { recursive: true })
      const fh = await open(tmpPath, 'w')
      try {
        await fh.writeFile(data)
        await fh.sync()
      } finally {
        await fh.close()
      }
      await rename(tmpPath, finalPath)
    } catch (err) {
      await unlink(tmpPath).catch(() => {})
      throw new BackupTargetError(
        `Backup konnte nicht geschrieben werden: ${err instanceof Error ? err.message : String(err)}`,
        isOfflineFsError(err)
      )
    }
  }

  async getSnapshot(name: string): Promise<Buffer> {
    this.assertSafePath()
    assertSnapshotName(name)
    try {
      return await readFile(join(this.targetDir, name))
    } catch (err) {
      throw new BackupTargetError(
        `Backup konnte nicht gelesen werden: ${err instanceof Error ? err.message : String(err)}`,
        isOfflineFsError(err)
      )
    }
  }

  async deleteSnapshot(name: string): Promise<void> {
    this.assertSafePath()
    assertSnapshotName(name)
    try {
      await unlink(join(this.targetDir, name))
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
      throw new BackupTargetError(
        `Altes Backup konnte nicht entfernt werden: ${err instanceof Error ? err.message : String(err)}`,
        isOfflineFsError(err)
      )
    }
  }
}

// ---------- WebDAV HTTPS Target (Synology NAS) ----------

export interface WebDavTargetOptions {
  url: string
  username: string
  password: string
  timeoutMs?: number
  allowInsecureHttp?: boolean
  fetchImpl?: typeof fetch
}

/** Validates a WebDAV endpoint URL. Rejects non-HTTPS except localhost/127.0.0.1 (or explicit test flag). */
export function validateWebDavUrl(rawUrl: string, allowInsecureHttp = false): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new BackupTargetError('Bitte eine WebDAV-URL angeben (z. B. https://nas.local:5006/Hushmark).', false)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new BackupTargetError('Ungültige WebDAV-URL.', false)
  }
  if (parsed.username || parsed.password) {
    throw new BackupTargetError('WebDAV-URL darf keine Zugangsdaten enthalten.', false)
  }
  if (parsed.search || parsed.hash) {
    throw new BackupTargetError('WebDAV-URL darf keine Query-Parameter oder Fragmente enthalten.', false)
  }
  const isLocal =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]'
  if (parsed.protocol !== 'https:') {
    if (parsed.protocol === 'http:' && (isLocal || allowInsecureHttp)) {
      // Allowed for local testing
    } else {
      throw new BackupTargetError('Aus Sicherheitsgründen unterstützt WebDAV nur HTTPS-Verbindungen.', false)
    }
  }
  // Ensure trailing slash for collection URL resolution
  const href = parsed.href
  return href.endsWith('/') ? href : `${href}/`
}

function parseWebDavPropfindXml(xml: string): BackupSnapshotInfo[] {
  const snapshots: BackupSnapshotInfo[] = []
  const seen = new Set<string>()
  const responseRe = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
  let m: RegExpExecArray | null

  while ((m = responseRe.exec(xml))) {
    const block = m[1]
    const hrefMatch = /<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i.exec(block)
    if (!hrefMatch) continue
    const rawHref = hrefMatch[1].trim()
    let decoded: string
    try {
      decoded = decodeURIComponent(rawHref)
    } catch {
      decoded = rawHref
    }
    const clean = decoded.replace(/\/+$/, '')
    const name = clean.slice(clean.lastIndexOf('/') + 1)
    if (!SNAPSHOT_NAME_RE.test(name) || seen.has(name)) continue
    seen.add(name)

    const lenMatch =
      /<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>\s*(\d+)\s*<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i.exec(block)
    const modMatch =
      /<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i.exec(block)

    const size = lenMatch ? Number.parseInt(lenMatch[1], 10) : 0
    const parsedDate = parseSnapshotDate(name)
    let createdAt = parsedDate ?? ''
    if (!createdAt && modMatch) {
      const d = new Date(modMatch[1].trim())
      if (!Number.isNaN(d.getTime())) createdAt = d.toISOString()
    }
    snapshots.push({
      name,
      size: Number.isFinite(size) ? size : 0,
      createdAt,
      encrypted: name.endsWith('.hmbackup')
    })
  }

  snapshots.sort((a, b) => (a.name > b.name ? -1 : a.name < b.name ? 1 : 0))
  return snapshots
}

export class WebDavBackupTarget implements BackupTarget {
  private readonly rawUrl: string
  private readonly username: string
  private readonly password: string
  private readonly timeoutMs: number
  private readonly allowInsecureHttp: boolean
  private readonly fetchImpl: typeof fetch

  constructor(opts: WebDavTargetOptions) {
    this.rawUrl = opts.url
    this.username = opts.username
    this.password = opts.password
    this.timeoutMs = opts.timeoutMs ?? 15_000
    this.allowInsecureHttp = opts.allowInsecureHttp === true
    this.fetchImpl = opts.fetchImpl ?? fetch
  }

  private baseUrl(): string {
    return validateWebDavUrl(this.rawUrl, this.allowInsecureHttp)
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = { ...extra }
    if (this.username || this.password) {
      const token = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64')
      headers.Authorization = `Basic ${token}`
    }
    return headers
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs)
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new BackupTargetError(`WebDAV-Server nicht erreichbar: ${msg}`, true)
    }
  }

  private async ensureCollection(base: string): Promise<void> {
    const res = await this.request(base, {
      method: 'MKCOL',
      headers: this.authHeaders()
    })
    // 201 Created, 405 Method Not Allowed (already exists), 200/204 OK
    if (res.status === 201 || res.status === 405 || res.status === 200 || res.status === 204) return
    if (res.status === 401 || res.status === 403) {
      throw new BackupTargetError('WebDAV-Anmeldung fehlgeschlagen (Benutzername oder Passwort prüfen).', false)
    }
    if (res.status === 409) {
      throw new BackupTargetError('Übergeordneter WebDAV-Ordner existiert nicht.', false)
    }
    throw new BackupTargetError(`WebDAV MKCOL fehlgeschlagen (HTTP ${res.status}).`, res.status >= 500)
  }

  async testConnection(): Promise<BackupTestResult> {
    let base: string
    try {
      base = this.baseUrl()
    } catch (err) {
      return { ok: false, offline: false, error: err instanceof Error ? err.message : String(err) }
    }

    try {
      let res = await this.request(base, {
        method: 'PROPFIND',
        headers: this.authHeaders({ Depth: '0' })
      })
      if (res.status === 404) {
        await this.ensureCollection(base)
        res = await this.request(base, {
          method: 'PROPFIND',
          headers: this.authHeaders({ Depth: '0' })
        })
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, offline: false, error: 'WebDAV-Anmeldung fehlgeschlagen (Benutzername oder Passwort prüfen).' }
      }
      if (res.status === 207 || (res.status >= 200 && res.status < 300)) {
        return { ok: true, message: 'WebDAV-Verbindung erfolgreich.' }
      }
      return { ok: false, offline: res.status >= 500, error: `WebDAV antwortete mit HTTP ${res.status}.` }
    } catch (err) {
      if (err instanceof BackupTargetError) {
        return { ok: false, offline: err.offline, error: err.message }
      }
      return { ok: false, offline: true, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async listSnapshots(): Promise<BackupSnapshotInfo[]> {
    const base = this.baseUrl()
    const res = await this.request(base, {
      method: 'PROPFIND',
      headers: this.authHeaders({
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8'
      }),
      body: '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:getcontentlength/><D:getlastmodified/></D:prop></D:propfind>'
    })
    if (res.status === 404) return []
    if (res.status === 401 || res.status === 403) {
      throw new BackupTargetError('WebDAV-Anmeldung fehlgeschlagen.', false)
    }
    if (res.status !== 207 && !(res.status >= 200 && res.status < 300)) {
      throw new BackupTargetError(`WebDAV PROPFIND fehlgeschlagen (HTTP ${res.status}).`, res.status >= 500)
    }
    const xml = await res.text()
    return parseWebDavPropfindXml(xml)
  }

  async putSnapshot(name: string, data: Buffer): Promise<void> {
    assertSnapshotName(name)
    const base = this.baseUrl()
    await this.ensureCollection(base)

    const partUrl = `${base}${encodeURIComponent(`${name}.part`)}`
    const finalUrl = `${base}${encodeURIComponent(name)}`

    const putRes = await this.request(partUrl, {
      method: 'PUT',
      headers: this.authHeaders({ 'Content-Type': 'application/octet-stream' }),
      body: new Uint8Array(data)
    })
    if (putRes.status === 401 || putRes.status === 403) {
      throw new BackupTargetError('WebDAV-Anmeldung fehlgeschlagen.', false)
    }
    if (!(putRes.status >= 200 && putRes.status < 300)) {
      throw new BackupTargetError(`WebDAV-Upload fehlgeschlagen (HTTP ${putRes.status}).`, putRes.status >= 500)
    }

    const moveRes = await this.request(partUrl, {
      method: 'MOVE',
      headers: this.authHeaders({
        Destination: finalUrl,
        Overwrite: 'T'
      })
    })
    if (!(moveRes.status >= 200 && moveRes.status < 300)) {
      // Best-effort cleanup of .part file
      await this.request(partUrl, { method: 'DELETE', headers: this.authHeaders() }).catch(() => {})
      throw new BackupTargetError(`WebDAV MOVE fehlgeschlagen (HTTP ${moveRes.status}).`, moveRes.status >= 500)
    }
  }

  async getSnapshot(name: string): Promise<Buffer> {
    assertSnapshotName(name)
    const base = this.baseUrl()
    const res = await this.request(`${base}${encodeURIComponent(name)}`, {
      method: 'GET',
      headers: this.authHeaders()
    })
    if (res.status === 401 || res.status === 403) {
      throw new BackupTargetError('WebDAV-Anmeldung fehlgeschlagen.', false)
    }
    if (!(res.status >= 200 && res.status < 300)) {
      throw new BackupTargetError(`WebDAV-Download fehlgeschlagen (HTTP ${res.status}).`, res.status >= 500)
    }
    return Buffer.from(await res.arrayBuffer())
  }

  async deleteSnapshot(name: string): Promise<void> {
    assertSnapshotName(name)
    const base = this.baseUrl()
    const res = await this.request(`${base}${encodeURIComponent(name)}`, {
      method: 'DELETE',
      headers: this.authHeaders()
    })
    if (res.status === 404) return
    if (res.status === 401 || res.status === 403) {
      throw new BackupTargetError('WebDAV-Anmeldung fehlgeschlagen.', false)
    }
    if (!(res.status >= 200 && res.status < 300)) {
      throw new BackupTargetError(`WebDAV DELETE fehlgeschlagen (HTTP ${res.status}).`, res.status >= 500)
    }
  }
}
