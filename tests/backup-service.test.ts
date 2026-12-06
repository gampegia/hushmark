import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { detectBackupRoots } from '../src/main/backup/detect'
import { BackupService } from '../src/main/backup/service'
import { createSnapshot, restoreSnapshotToFolder, verifySnapshotBuffer } from '../src/main/backup/snapshot'
import { validateWebDavUrl, type SecretStore } from '../src/main/backup/targets'
import { readZip, writeZip } from '../src/main/backup/zip'
import type { PersistedBackupConfig } from '../src/main/config'

const tempDirs: string[] = []
function makeTempDir(prefix = 'hm-backup-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeMemorySecrets(): SecretStore {
  return {
    isAvailable: () => true,
    encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) => {
      if (!cipher.startsWith('enc:')) throw new Error('bad cipher')
      return Buffer.from(cipher.slice(4), 'base64').toString('utf8')
    }
  }
}

function seedVault(vaultDir: string): void {
  mkdirSync(join(vaultDir, 'Arbeit', '_assets'), { recursive: true })
  mkdirSync(join(vaultDir, '.templates'), { recursive: true })
  mkdirSync(join(vaultDir, '.notes', 'history', '01ABC'), { recursive: true })

  writeFileSync(join(vaultDir, 'Willkommen.md'), '# Willkommen\n\nHallo Welt.\n', 'utf8')
  writeFileSync(join(vaultDir, 'Arbeit', 'Projekt.md'), '# Projekt\n\n![Bild](_assets/pic.png)\n', 'utf8')
  writeFileSync(join(vaultDir, 'Arbeit', '_assets', 'pic.png'), Buffer.from([1, 2, 3, 4]))
  writeFileSync(join(vaultDir, '.templates', 'Meeting.md'), '# {{title}}\n', 'utf8')
  writeFileSync(join(vaultDir, '.notes', 'history', '01ABC', '2026-01-01.md'), '# Alt\n', 'utf8')
  // Excluded files
  writeFileSync(join(vaultDir, '.notes', 'semantic-index.json'), '{"v":1}', 'utf8')
  writeFileSync(join(vaultDir, '.notes', 'config.json'), '{}', 'utf8')
  writeFileSync(join(vaultDir, 'scratch.tmp'), 'temp', 'utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('backup service & snapshot', () => {
  it('backs up vault to folder, excludes caches/tmp, verifies, and safely restores', async () => {
    const vault = makeTempDir('hm-vault-')
    const target = makeTempDir('hm-target-')
    seedVault(vault)

    let persisted: PersistedBackupConfig | undefined
    let nowMs = Date.parse('2026-12-06T12:00:00Z')
    let flushed = 0

    const service = new BackupService({
      getVaultRoot: () => vault,
      loadConfig: () => persisted,
      saveConfig: (c) => {
        persisted = c
      },
      secrets: makeMemorySecrets(),
      onBeforeBackup: async () => {
        flushed++
      },
      now: () => new Date(nowMs)
    })

    service.saveConfig({
      enabled: true,
      targetType: 'folder',
      folderPath: target,
      webdavUrl: '',
      webdavUsername: '',
      schedule: 'daily',
      retention: 2,
      encrypt: false,
      includeHistory: false
    })

    const testRes = await service.testConnection()
    expect(testRes.ok).toBe(true)

    const run1 = await service.runBackupNow()
    expect(run1.ok).toBe(true)
    if (run1.ok) {
      expect(run1.fileCount).toBe(4) // Willkommen.md, Arbeit/Projekt.md, _assets/pic.png, .templates/Meeting.md
      expect(run1.name).toMatch(/^hushmark-.*\.zip$/)
    }
    expect(flushed).toBe(1)

    // Scheduled run skips when vault is unchanged (dirty-check)
    const skipped = await service.runBackupNow({ scheduled: true })
    expect(skipped).toEqual({ ok: true, skipped: true })

    // Verify latest snapshot
    const verified = await service.verifyLatest()
    expect(verified.ok).toBe(true)
    if (verified.ok) {
      expect(verified.fileCount).toBe(4)
      expect(verified.encrypted).toBe(false)
    }

    // Safe restore refuses non-empty folder and refuses active vault
    const nonEmpty = makeTempDir('hm-nonempty-')
    writeFileSync(join(nonEmpty, 'existing.txt'), 'keep')
    const list = await service.listSnapshots()
    expect(list.ok).toBe(true)
    const snapName = list.ok ? list.snapshots[0].name : ''

    const badNonEmpty = await service.restoreSnapshot({ snapshotName: snapName, destinationFolder: nonEmpty })
    expect(badNonEmpty.ok).toBe(false)
    const badVault = await service.restoreSnapshot({ snapshotName: snapName, destinationFolder: vault })
    expect(badVault.ok).toBe(false)

    // Safe restore into a fresh empty folder succeeds
    const restoreDir = join(makeTempDir('hm-restore-parent-'), 'restored-vault')
    const restored = await service.restoreSnapshot({ snapshotName: snapName, destinationFolder: restoreDir })
    expect(restored.ok).toBe(true)
    expect(readFileSync(join(restoreDir, 'Willkommen.md'), 'utf8')).toContain('Hallo Welt.')
    expect(existsSync(join(restoreDir, '.notes', 'semantic-index.json'))).toBe(false)
    expect(existsSync(join(restoreDir, '.notes', 'history'))).toBe(false)

    // Retention pruning: create 2 more snapshots -> oldest pruned so only 2 remain
    nowMs += 60_000
    await service.runBackupNow({ force: true })
    nowMs += 60_000
    const run3 = await service.runBackupNow({ force: true })
    expect(run3.ok).toBe(true)
    if (run3.ok) expect(run3.pruned).toBe(1)

    const remaining = readdirSync(target).filter((f) => f.endsWith('.zip'))
    expect(remaining).toHaveLength(2)

    service.dispose()
  })

  it('rejects backup target inside or equal to the vault', async () => {
    const vault = makeTempDir('hm-vault-')
    seedVault(vault)
    const inside = join(vault, 'Backups')

    let persisted: PersistedBackupConfig | undefined
    const service = new BackupService({
      getVaultRoot: () => vault,
      loadConfig: () => persisted,
      saveConfig: (c) => {
        persisted = c
      },
      secrets: makeMemorySecrets()
    })

    service.saveConfig({
      enabled: true,
      targetType: 'folder',
      folderPath: inside,
      webdavUrl: '',
      webdavUsername: '',
      schedule: 'manual',
      retention: 14,
      encrypt: false,
      includeHistory: false
    })

    const res = await service.testConnection()
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/Notizordner/i)

    const run = await service.runBackupNow()
    expect(run.ok).toBe(false)
    service.dispose()
  })

  it('supports encrypted .hmbackup snapshots + includeHistory + passphrase restore', async () => {
    const vault = makeTempDir('hm-vault-')
    const target = makeTempDir('hm-target-')
    seedVault(vault)

    let persisted: PersistedBackupConfig | undefined
    const service = new BackupService({
      getVaultRoot: () => vault,
      loadConfig: () => persisted,
      saveConfig: (c) => {
        persisted = c
      },
      secrets: makeMemorySecrets()
    })

    service.saveConfig({
      enabled: true,
      targetType: 'folder',
      folderPath: target,
      webdavUrl: '',
      webdavUsername: '',
      schedule: 'manual',
      retention: 14,
      encrypt: true,
      passphrase: 'geheim-passwort',
      includeHistory: true
    })

    // Secret must never be stored in plaintext
    expect(JSON.stringify(persisted)).not.toContain('geheim-passwort')

    const run = await service.runBackupNow()
    expect(run.ok).toBe(true)
    if (run.ok) {
      expect(run.name).toMatch(/\.hmbackup$/)
      expect(run.fileCount).toBe(5) // includes .notes/history/01ABC/2026-01-01.md
    }

    const list = await service.listSnapshots()
    expect(list.ok).toBe(true)
    const snapName = list.ok ? list.snapshots[0].name : ''

    // Wrong passphrase fails restore
    const restoreBad = join(makeTempDir('hm-restore-bad-'), 'out')
    const badRes = await service.restoreSnapshot({
      snapshotName: snapName,
      destinationFolder: restoreBad,
      passphrase: 'falsch'
    })
    expect(badRes.ok).toBe(false)
    expect(existsSync(restoreBad)).toBe(false)

    // Correct passphrase succeeds and restores history
    const restoreOk = join(makeTempDir('hm-restore-ok-'), 'out')
    const okRes = await service.restoreSnapshot({
      snapshotName: snapName,
      destinationFolder: restoreOk,
      passphrase: 'geheim-passwort'
    })
    expect(okRes.ok).toBe(true)
    expect(existsSync(join(restoreOk, '.notes', 'history', '01ABC', '2026-01-01.md'))).toBe(true)
    service.dispose()
  })

  it('detects tampered snapshot file SHA-256 during verify and restore without leaving files', () => {
    const vault = makeTempDir('hm-vault-')
    seedVault(vault)
    const snap = createSnapshot(vault)
    expect(verifySnapshotBuffer(snap.buffer).manifest.fileCount).toBe(4)

    // Re-zip with valid ZIP CRC32, but mutate Willkommen.md bytes (same length, different SHA-256)
    const entries = readZip(snap.buffer).map((e) => {
      if (e.path === 'Willkommen.md') {
        const tampered = Buffer.from(e.data)
        tampered[0] = tampered[0] === 0x23 ? 0x21 : 0x23
        return { ...e, data: tampered }
      }
      return e
    })
    const tamperedZip = writeZip(entries)

    expect(() => verifySnapshotBuffer(tamperedZip)).toThrow(/SHA-256/i)
    const dest = join(makeTempDir('hm-restore-tampered-'), 'out')
    expect(() => restoreSnapshotToFolder(tamperedZip, dest)).toThrow(/SHA-256/i)
    expect(existsSync(dest)).toBe(false)
  })

  it('rejects non-HTTPS, credentialed, or query/hash WebDAV URLs and allows localhost / IPv6 loopback', () => {
    expect(() => validateWebDavUrl('http://nas.example.com:5005/Hushmark')).toThrow(/HTTPS/i)
    expect(() => validateWebDavUrl('https://user:pass@nas.example.com:5006/Hushmark')).toThrow(/Zugangsdaten/i)
    expect(() => validateWebDavUrl('https://nas.example.com:5006/Hushmark?foo=1')).toThrow(/Query/i)
    expect(() => validateWebDavUrl('https://nas.example.com:5006/Hushmark#frag')).toThrow(/Fragmente/i)
    expect(validateWebDavUrl('https://nas.example.com:5006/Hushmark')).toBe('https://nas.example.com:5006/Hushmark/')
    expect(validateWebDavUrl('http://127.0.0.1:8080/Hushmark')).toBe('http://127.0.0.1:8080/Hushmark/')
    expect(validateWebDavUrl('http://[::1]:8080/Hushmark')).toBe('http://[::1]:8080/Hushmark/')
  })

  it('works end-to-end against a local HTTP mock WebDAV server', async () => {
    const vault = makeTempDir('hm-vault-')
    seedVault(vault)

    const files = new Map<string, Buffer>()
    let collectionExists = false
    const expectedAuth = 'Basic ' + Buffer.from('synouser:synopass', 'utf8').toString('base64')

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.headers.authorization !== expectedAuth) {
        res.statusCode = 401
        res.end('Unauthorized')
        return
      }
      const urlPath = decodeURIComponent(req.url ?? '/')
      const method = req.method ?? 'GET'

      if (method === 'MKCOL') {
        collectionExists = true
        res.statusCode = 201
        res.end()
        return
      }
      if (method === 'PROPFIND') {
        if (!collectionExists) {
          res.statusCode = 404
          res.end()
          return
        }
        const items = [...files.entries()]
          .map(
            ([name, buf]) =>
              `<D:response><D:href>/Hushmark/${encodeURIComponent(name)}</D:href><D:propstat><D:prop><D:getcontentlength>${buf.length}</D:getcontentlength></D:prop></D:propstat></D:response>`
          )
          .join('')
        res.statusCode = 207
        res.setHeader('Content-Type', 'application/xml; charset=utf-8')
        res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${items}</D:multistatus>`)
        return
      }
      if (method === 'PUT') {
        const chunks: Buffer[] = []
        req.on('data', (c) => chunks.push(Buffer.from(c)))
        req.on('end', () => {
          const name = urlPath.replace(/^\/Hushmark\//, '')
          files.set(name, Buffer.concat(chunks))
          res.statusCode = 201
          res.end()
        })
        return
      }
      if (method === 'MOVE') {
        const srcName = urlPath.replace(/^\/Hushmark\//, '')
        const destHeader = String(req.headers.destination ?? '')
        const destUrl = new URL(destHeader)
        const destName = decodeURIComponent(destUrl.pathname).replace(/^\/Hushmark\//, '')
        const data = files.get(srcName)
        if (!data) {
          res.statusCode = 404
          res.end()
          return
        }
        files.delete(srcName)
        files.set(destName, data)
        res.statusCode = 201
        res.end()
        return
      }
      if (method === 'GET') {
        const name = urlPath.replace(/^\/Hushmark\//, '')
        const data = files.get(name)
        if (!data) {
          res.statusCode = 404
          res.end()
          return
        }
        res.statusCode = 200
        res.end(data)
        return
      }
      if (method === 'DELETE') {
        const name = urlPath.replace(/^\/Hushmark\//, '')
        files.delete(name)
        res.statusCode = 204
        res.end()
        return
      }
      res.statusCode = 405
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    try {
      let persisted: PersistedBackupConfig | undefined
      const service = new BackupService({
        getVaultRoot: () => vault,
        loadConfig: () => persisted,
        saveConfig: (c) => {
          persisted = c
        },
        secrets: makeMemorySecrets()
      })

      service.saveConfig({
        enabled: true,
        targetType: 'webdav',
        folderPath: '',
        webdavUrl: `http://127.0.0.1:${port}/Hushmark`,
        webdavUsername: 'synouser',
        webdavPassword: 'synopass',
        schedule: 'manual',
        retention: 5,
        encrypt: false,
        includeHistory: false
      })

      // Test connection auto-creates collection via MKCOL
      const tested = await service.testConnection()
      expect(tested).toEqual({ ok: true, message: 'WebDAV-Verbindung erfolgreich.' })

      const ran = await service.runBackupNow()
      expect(ran.ok).toBe(true)
      expect(files.size).toBe(1)

      const verified = await service.verifyLatest()
      expect(verified.ok).toBe(true)

      const list = await service.listSnapshots()
      expect(list.ok).toBe(true)
      const restoreDir = join(makeTempDir('hm-webdav-restore-'), 'out')
      const restored = await service.restoreSnapshot({
        snapshotName: list.ok ? list.snapshots[0].name : '',
        destinationFolder: restoreDir
      })
      expect(restored.ok).toBe(true)
      expect(readFileSync(join(restoreDir, 'Willkommen.md'), 'utf8')).toContain('Hallo Welt.')

      service.dispose()
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('detects existing Windows sync roots as one-click chips', () => {
    const existing = new Set(['G:\\Meine Ablage', 'C:\\Users\\demo\\OneDrive', 'C:\\Users\\demo\\SynologyDrive'])
    const roots = detectBackupRoots({
      env: {
        OneDrive: 'C:\\Users\\demo\\OneDrive',
        USERPROFILE: 'C:\\Users\\demo'
      },
      exists: (p) => existing.has(p)
    })
    expect(roots.map((r) => r.label)).toEqual(['Google Drive', 'OneDrive', 'Synology Drive'])
    expect(roots[0].path).toContain('Hushmark Backups')
  })
})
