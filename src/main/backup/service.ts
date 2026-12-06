// BackupService: coordinates config, SecretStore, dirty-check scheduler, retention pruning,
// calm offline handling, verification, and safe restore. Pure Electron-free module.
import type {
  BackupListResult,
  BackupRestoreRequest,
  BackupRestoreResult,
  BackupRunResult,
  BackupSaveConfigRequest,
  BackupState,
  BackupStatusKind,
  BackupTestResult,
  BackupVerifyResult,
  DetectedBackupRoot
} from '../../shared/api'
import { DEFAULT_BACKUP_CONFIG, normalizeBackupConfig, type PersistedBackupConfig } from '../config'
import { detectBackupRoots } from './detect'
import { computeVaultFingerprint, createSnapshot, restoreSnapshotToFolder, verifySnapshotBuffer } from './snapshot'
import {
  BackupTargetError,
  FolderBackupTarget,
  WebDavBackupTarget,
  type BackupTarget,
  type SecretStore
} from './targets'

export interface BackupServiceOptions {
  getVaultRoot: () => string
  loadConfig: () => PersistedBackupConfig | undefined
  saveConfig: (cfg: PersistedBackupConfig) => void
  secrets: SecretStore
  onBeforeBackup?: () => Promise<void>
  onConfigChanged?: (enabled: boolean) => void
  detectRoots?: () => DetectedBackupRoot[]
  now?: () => Date
  dailyIntervalMs?: number
  dailyCheckPeriodMs?: number
  allowInsecureHttp?: boolean
  fetchImpl?: typeof fetch
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_CHECK_PERIOD_MS = 30 * 60 * 1000

export class BackupService {
  private readonly opts: BackupServiceOptions
  private cfg: PersistedBackupConfig
  private running = false
  private dailyTimer: ReturnType<typeof setInterval> | null = null

  constructor(opts: BackupServiceOptions) {
    this.opts = opts
    this.cfg = normalizeBackupConfig(opts.loadConfig() ?? DEFAULT_BACKUP_CONFIG)
    this.syncScheduler()
  }

  private now(): Date {
    return this.opts.now ? this.opts.now() : new Date()
  }

  private persist(): void {
    this.opts.saveConfig({ ...this.cfg })
  }

  private decryptSecret(enc: string | undefined): string {
    if (!enc) return ''
    if (!this.opts.secrets.isAvailable()) return ''
    try {
      return this.opts.secrets.decrypt(enc)
    } catch {
      return ''
    }
  }

  private encryptSecret(plain: string): string {
    if (!this.opts.secrets.isAvailable()) {
      throw new Error('Sichere Verschlüsselung (Windows DPAPI) ist auf diesem System nicht verfügbar.')
    }
    return this.opts.secrets.encrypt(plain)
  }

  private buildTarget(cfg: PersistedBackupConfig, webdavPasswordOverride?: string): BackupTarget {
    if (cfg.targetType === 'webdav') {
      const password =
        webdavPasswordOverride !== undefined ? webdavPasswordOverride : this.decryptSecret(cfg.webdavPasswordEnc)
      return new WebDavBackupTarget({
        url: cfg.webdavUrl,
        username: cfg.webdavUsername,
        password,
        allowInsecureHttp: this.opts.allowInsecureHttp,
        fetchImpl: this.opts.fetchImpl
      })
    }
    return new FolderBackupTarget({
      targetDir: cfg.folderPath,
      vaultRoot: this.opts.getVaultRoot()
    })
  }

  isEnabled(): boolean {
    return this.cfg.enabled
  }

  getState(): BackupState {
    const status: BackupStatusKind = this.cfg.lastStatus ?? 'idle'
    return {
      config: {
        enabled: this.cfg.enabled,
        targetType: this.cfg.targetType,
        folderPath: this.cfg.folderPath,
        webdavUrl: this.cfg.webdavUrl,
        webdavUsername: this.cfg.webdavUsername,
        hasWebdavPassword: !!this.cfg.webdavPasswordEnc,
        schedule: this.cfg.schedule,
        retention: this.cfg.retention,
        encrypt: this.cfg.encrypt,
        hasPassphrase: !!this.cfg.passphraseEnc,
        includeHistory: this.cfg.includeHistory
      },
      status,
      lastBackupAt: this.cfg.lastBackupAt ?? null,
      lastError: this.cfg.lastError ?? null,
      lastFileCount: this.cfg.lastFileCount ?? null,
      lastBytes: this.cfg.lastBytes ?? null,
      running: this.running,
      detectedRoots: this.opts.detectRoots ? this.opts.detectRoots() : detectBackupRoots(),
      secretsAvailable: this.opts.secrets.isAvailable()
    }
  }

  saveConfig(req: BackupSaveConfigRequest): BackupState {
    const prevEnabled = this.cfg.enabled
    const next = normalizeBackupConfig({
      ...this.cfg,
      enabled: req.enabled,
      targetType: req.targetType,
      folderPath: req.folderPath,
      webdavUrl: req.webdavUrl,
      webdavUsername: req.webdavUsername,
      schedule: req.schedule,
      retention: req.retention,
      encrypt: req.encrypt,
      includeHistory: req.includeHistory
    })

    if (req.webdavPassword !== undefined) {
      if (req.webdavPassword === '') {
        delete next.webdavPasswordEnc
      } else {
        next.webdavPasswordEnc = this.encryptSecret(req.webdavPassword)
      }
    }

    if (req.passphrase !== undefined) {
      if (req.passphrase === '') {
        delete next.passphraseEnc
      } else {
        next.passphraseEnc = this.encryptSecret(req.passphrase)
      }
    }

    // Reset fingerprint if target or history setting changed so next scheduled backup runs
    if (
      next.targetType !== this.cfg.targetType ||
      next.folderPath !== this.cfg.folderPath ||
      next.webdavUrl !== this.cfg.webdavUrl ||
      next.includeHistory !== this.cfg.includeHistory ||
      next.encrypt !== this.cfg.encrypt
    ) {
      delete next.lastFingerprint
    }

    this.cfg = next
    this.persist()
    this.syncScheduler()
    if (prevEnabled !== this.cfg.enabled) {
      this.opts.onConfigChanged?.(this.cfg.enabled)
    }
    return this.getState()
  }

  async testConnection(draft?: BackupSaveConfigRequest): Promise<BackupTestResult> {
    if (draft) {
      const merged = normalizeBackupConfig({
        ...this.cfg,
        targetType: draft.targetType,
        folderPath: draft.folderPath,
        webdavUrl: draft.webdavUrl,
        webdavUsername: draft.webdavUsername
      })
      const pwdOverride = draft.webdavPassword !== undefined && draft.webdavPassword !== '' ? draft.webdavPassword : undefined
      return this.buildTarget(merged, pwdOverride).testConnection()
    }
    return this.buildTarget(this.cfg).testConnection()
  }

  async runBackupNow(options: { scheduled?: boolean; force?: boolean; skipFlush?: boolean } = {}): Promise<BackupRunResult> {
    if (this.running) {
      return { ok: false, error: 'Eine Sicherung läuft bereits.' }
    }
    this.running = true
    try {
      if (this.opts.onBeforeBackup && !options.skipFlush) {
        await this.opts.onBeforeBackup()
      }

      const vaultRoot = this.opts.getVaultRoot()
      const scheduled = options.scheduled === true && !options.force

      if (scheduled) {
        const currentFp = computeVaultFingerprint(vaultRoot, this.cfg.includeHistory)
        if (this.cfg.lastFingerprint && currentFp === this.cfg.lastFingerprint) {
          return { ok: true, skipped: true }
        }
      }

      const passphrase = this.cfg.encrypt ? this.decryptSecret(this.cfg.passphraseEnc) : undefined
      if (this.cfg.encrypt && !passphrase) {
        const msg = 'Verschlüsselung ist aktiv, aber es ist keine Passphrase gespeichert.'
        this.cfg.lastStatus = 'error'
        this.cfg.lastError = msg
        this.persist()
        return { ok: false, error: msg }
      }

      const target = this.buildTarget(this.cfg)
      const snapshot = createSnapshot(vaultRoot, {
        includeHistory: this.cfg.includeHistory,
        encrypt: this.cfg.encrypt,
        passphrase,
        now: this.now()
      })

      await target.putSnapshot(snapshot.name, snapshot.buffer)

      // Update status and fingerprint immediately after snapshot upload succeeds
      this.cfg.lastBackupAt = snapshot.manifest.createdAt
      this.cfg.lastFingerprint = snapshot.fingerprint
      this.cfg.lastStatus = 'ok'
      delete this.cfg.lastError
      this.cfg.lastFileCount = snapshot.manifest.fileCount
      this.cfg.lastBytes = snapshot.buffer.length
      this.persist()

      // Retention pruning runs ONLY after the new snapshot succeeded
      let pruned = 0
      try {
        const list = await target.listSnapshots()
        const excess = list.slice(this.cfg.retention)
        for (const old of excess) {
          if (old.name === snapshot.name) continue
          await target.deleteSnapshot(old.name)
          pruned++
        }
      } catch {
        // Non-fatal: the new snapshot is safely stored
      }

      return {
        ok: true,
        skipped: false,
        name: snapshot.name,
        fileCount: snapshot.manifest.fileCount,
        totalBytes: snapshot.buffer.length,
        pruned
      }
    } catch (err) {
      const offline = err instanceof BackupTargetError && err.offline
      const error = err instanceof Error ? err.message : String(err)
      this.cfg.lastStatus = offline ? 'offline' : 'error'
      this.cfg.lastError = error
      this.persist()
      return { ok: false, offline, error }
    } finally {
      this.running = false
    }
  }

  async listSnapshots(): Promise<BackupListResult> {
    try {
      const snapshots = await this.buildTarget(this.cfg).listSnapshots()
      return { ok: true, snapshots }
    } catch (err) {
      const offline = err instanceof BackupTargetError && err.offline
      return { ok: false, offline, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async verifyLatest(): Promise<BackupVerifyResult> {
    try {
      const target = this.buildTarget(this.cfg)
      const list = await target.listSnapshots()
      if (list.length === 0) {
        return { ok: false, error: 'Keine Backups am Zielort gefunden.' }
      }
      const latest = list[0]
      const data = await target.getSnapshot(latest.name)
      const passphrase = latest.encrypted ? this.decryptSecret(this.cfg.passphraseEnc) : undefined
      const verified = verifySnapshotBuffer(data, passphrase)
      return {
        ok: true,
        name: latest.name,
        fileCount: verified.manifest.fileCount,
        totalBytes: verified.manifest.totalBytes,
        encrypted: verified.encrypted
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async restoreSnapshot(req: BackupRestoreRequest): Promise<BackupRestoreResult> {
    try {
      if (!req.snapshotName) {
        return { ok: false, error: 'Bitte ein Backup zur Wiederherstellung auswählen.' }
      }
      const target = this.buildTarget(this.cfg)
      const data = await target.getSnapshot(req.snapshotName)
      const passphrase = req.passphrase && req.passphrase.length > 0 ? req.passphrase : this.decryptSecret(this.cfg.passphraseEnc)
      const restored = restoreSnapshotToFolder(data, req.destinationFolder, {
        passphrase,
        vaultRoot: this.opts.getVaultRoot()
      })
      return {
        ok: true,
        destinationFolder: restored.destinationFolder,
        fileCount: restored.fileCount,
        totalBytes: restored.totalBytes
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** Runs a quiet scheduled backup if `daily` is due. Never throws. */
  async runDailyIfDue(): Promise<BackupRunResult | null> {
    if (!this.cfg.enabled || this.cfg.schedule !== 'daily' || this.running) return null
    const intervalMs = this.opts.dailyIntervalMs ?? ONE_DAY_MS
    if (this.cfg.lastBackupAt) {
      const last = Date.parse(this.cfg.lastBackupAt)
      if (!Number.isNaN(last) && this.now().getTime() - last < intervalMs) {
        return null
      }
    }
    return this.runBackupNow({ scheduled: true })
  }

  /** Runs a quiet scheduled backup on app quit if `on-quit` is configured. Never throws. */
  async runOnQuitIfNeeded(options: { skipFlush?: boolean } = {}): Promise<BackupRunResult | null> {
    if (!this.cfg.enabled || this.cfg.schedule !== 'on-quit' || this.running) return null
    return this.runBackupNow({ scheduled: true, skipFlush: options.skipFlush })
  }

  private syncScheduler(): void {
    if (this.dailyTimer) {
      clearInterval(this.dailyTimer)
      this.dailyTimer = null
    }
    if (this.cfg.enabled && this.cfg.schedule === 'daily') {
      const period = this.opts.dailyCheckPeriodMs ?? DEFAULT_CHECK_PERIOD_MS
      this.dailyTimer = setInterval(() => {
        void this.runDailyIfDue()
      }, period)
      this.dailyTimer.unref?.()
    }
  }

  dispose(): void {
    if (this.dailyTimer) {
      clearInterval(this.dailyTimer)
      this.dailyTimer = null
    }
  }
}
