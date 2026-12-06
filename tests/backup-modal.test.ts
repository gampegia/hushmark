// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BackupSaveConfigRequest, BackupState } from '../src/shared/api'
import { openBackupModal, openRestoreModal, type BackupModalApi } from '../src/renderer/src/backup-modal'

function makeState(over: Partial<BackupState> = {}): BackupState {
  return {
    config: {
      enabled: false,
      targetType: 'folder',
      folderPath: '',
      webdavUrl: '',
      webdavUsername: '',
      hasWebdavPassword: false,
      schedule: 'manual',
      retention: 14,
      encrypt: false,
      hasPassphrase: false,
      includeHistory: false
    },
    status: 'idle',
    lastBackupAt: null,
    lastError: null,
    lastFileCount: null,
    lastBytes: null,
    running: false,
    detectedRoots: [{ label: 'Google Drive', path: 'G:\\Meine Ablage\\Hushmark Backups' }],
    secretsAvailable: true,
    ...over
  }
}

function makeClient(initial: BackupState = makeState()): BackupModalApi & {
  saved: BackupSaveConfigRequest[]
} {
  let state = initial
  const saved: BackupSaveConfigRequest[] = []
  return {
    saved,
    backupGetState: vi.fn(async () => state),
    backupSaveConfig: vi.fn(async (req) => {
      saved.push(req)
      state = {
        ...state,
        config: {
          ...state.config,
          enabled: req.enabled,
          targetType: req.targetType,
          folderPath: req.folderPath,
          webdavUrl: req.webdavUrl,
          webdavUsername: req.webdavUsername,
          hasWebdavPassword: state.config.hasWebdavPassword || !!req.webdavPassword,
          schedule: req.schedule,
          retention: req.retention,
          encrypt: req.encrypt,
          hasPassphrase: state.config.hasPassphrase || !!req.passphrase,
          includeHistory: req.includeHistory
        }
      }
      return state
    }),
    backupPickFolder: vi.fn(async () => 'D:\\Backups\\Hushmark'),
    backupPickRestoreFolder: vi.fn(async () => 'D:\\Restore\\Empty'),
    backupTestConnection: vi.fn(async () => ({ ok: true as const, message: 'Ordner erreichbar und beschreibbar.' })),
    backupRunNow: vi.fn(async () => {
      state = { ...state, status: 'ok', lastBackupAt: '2026-12-06T12:30:00Z', lastFileCount: 5, lastBytes: 4096 }
      return { ok: true as const, name: 'hushmark-2026-12-06-123000.zip', fileCount: 5, totalBytes: 4096 }
    }),
    backupListSnapshots: vi.fn(async () => ({
      ok: true as const,
      snapshots: [
        { name: 'hushmark-2026-12-06-123000.zip', size: 4096, createdAt: '2026-12-06T12:30:00', encrypted: false }
      ]
    })),
    backupRestore: vi.fn(async (req) => ({
      ok: true as const,
      destinationFolder: req.destinationFolder,
      fileCount: 5,
      totalBytes: 4096
    }))
  }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('backup modal', () => {
  it('opens settings modal, applies detected chip, tests connection, runs backup, and closes on Esc', async () => {
    const client = makeClient()
    const flushed = vi.fn(async () => {})
    const modalPromise = openBackupModal({ client, onBeforeBackup: flushed })

    await vi.waitFor(() => expect(document.querySelector('.dialog.backup-modal')).not.toBeNull())

    // Detected sync root chip fills folder path
    const chip = document.querySelector<HTMLButtonElement>('.backup-chip')!
    expect(chip.textContent).toBe('Google Drive')
    chip.click()
    const folderInput = document.querySelector<HTMLInputElement>('#backup-folder')!
    expect(folderInput.value).toBe('G:\\Meine Ablage\\Hushmark Backups')

    // Target switch toggles Folder vs WebDAV panels
    const webdavBtn = document.querySelector<HTMLButtonElement>('[data-target="webdav"]')!
    const folderBtn = document.querySelector<HTMLButtonElement>('[data-target="folder"]')!
    webdavBtn.click()
    expect(document.querySelector<HTMLInputElement>('#backup-webdav-url')!.closest<HTMLElement>('.backup-section')!.hidden).toBe(false)
    folderBtn.click()
    expect(folderInput.closest<HTMLElement>('.backup-section')!.hidden).toBe(false)

    // Test connection shows feedback
    document.querySelector<HTMLButtonElement>('.backup-test')!.click()
    await vi.waitFor(() => {
      expect(document.querySelector('.backup-feedback')?.textContent).toContain('Ordner erreichbar')
    })

    // Run backup flushes tabs, saves config, runs backup
    document.querySelector<HTMLInputElement>('#backup-enabled')!.checked = true
    document.querySelector<HTMLButtonElement>('.backup-run')!.click()
    await vi.waitFor(() => {
      expect(document.querySelector('.backup-feedback')?.textContent).toContain('Sicherung erstellt (5 Dateien')
    })
    expect(flushed).toHaveBeenCalledTimes(1)
    expect(client.saved).toHaveLength(1)
    expect(client.saved[0].enabled).toBe(true)

    // Esc closes the modal
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await modalPromise
    expect(document.querySelector('.dialog.backup-modal')).toBeNull()
  })

  it('lists snapshots and runs safe restore in restore modal', async () => {
    const client = makeClient()
    const restorePromise = openRestoreModal({ client })

    await vi.waitFor(() => expect(document.querySelectorAll('.backup-snapshot-row')).toHaveLength(1))

    document.querySelector<HTMLButtonElement>('.restore-pick-dest')!.click()
    await vi.waitFor(() => {
      expect(document.querySelector<HTMLInputElement>('#restore-dest')!.value).toBe('D:\\Restore\\Empty')
    })

    const confirmBtn = document.querySelector<HTMLButtonElement>('.restore-confirm')!
    expect(confirmBtn.disabled).toBe(false)
    confirmBtn.click()

    const result = await restorePromise
    expect(result).toEqual({
      ok: true,
      destinationFolder: 'D:\\Restore\\Empty',
      fileCount: 5,
      totalBytes: 4096
    })
    expect(document.querySelector('.backup-restore-modal')).toBeNull()
  })
})
