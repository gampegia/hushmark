// Calm 640px opt-in Backup setup modal and Safe Restore dialog.
import type {
  BackupListResult,
  BackupRestoreRequest,
  BackupRestoreResult,
  BackupRunResult,
  BackupSaveConfigRequest,
  BackupSchedule,
  BackupSnapshotInfo,
  BackupState,
  BackupTargetType,
  BackupTestResult
} from '../../shared/api'
import { api, el, errorText, escapeHtml } from './ui'

export interface BackupModalApi {
  backupGetState(): Promise<BackupState>
  backupSaveConfig(req: BackupSaveConfigRequest): Promise<BackupState>
  backupPickFolder(): Promise<string | null>
  backupPickRestoreFolder(): Promise<string | null>
  backupTestConnection(draft?: BackupSaveConfigRequest): Promise<BackupTestResult>
  backupRunNow(): Promise<BackupRunResult>
  backupListSnapshots(): Promise<BackupListResult>
  backupRestore(req: BackupRestoreRequest): Promise<BackupRestoreResult>
}

export interface BackupModalOptions {
  client?: BackupModalApi
  onBeforeBackup?: () => Promise<void>
  onStateChanged?: (state: BackupState) => void
}

export function formatBackupBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

export function formatBackupDate(iso: string | null): string {
  if (!iso) return 'Noch keine Sicherung'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('de-CH', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function getFocusable(root: HTMLElement): HTMLElement[] {
  const nodes = root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )
  return [...nodes].filter((n) => !n.hidden && n.offsetParent !== null || n === document.activeElement)
}

function trapTab(e: KeyboardEvent, box: HTMLElement): void {
  const focusables = getFocusable(box)
  if (focusables.length === 0) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (e.shiftKey) {
    if (document.activeElement === first || !box.contains(document.activeElement)) {
      e.preventDefault()
      last.focus()
    }
  } else {
    if (document.activeElement === last || !box.contains(document.activeElement)) {
      e.preventDefault()
      first.focus()
    }
  }
}

function statusSummary(state: BackupState): { kind: string; label: string } {
  if (state.status === 'offline') {
    return { kind: 'offline', label: state.lastBackupAt ? `Offline · Letzte: ${formatBackupDate(state.lastBackupAt)}` : 'Ziel offline' }
  }
  if (state.status === 'error') {
    return { kind: 'error', label: state.lastError ? `Fehler: ${state.lastError}` : 'Fehler bei letzter Sicherung' }
  }
  if (state.status === 'ok' && state.lastBackupAt) {
    const meta = state.lastFileCount !== null ? ` (${state.lastFileCount} Dateien)` : ''
    return { kind: 'ok', label: `Letzte Sicherung: ${formatBackupDate(state.lastBackupAt)}${meta}` }
  }
  return { kind: 'idle', label: 'Noch keine Sicherung' }
}

/** Opens the calm 640px Backup configuration modal. */
export async function openBackupModal(opts: BackupModalOptions = {}): Promise<void> {
  const client: BackupModalApi = opts.client ?? api
  const initialState = await client.backupGetState()
  let state = initialState

  return new Promise((resolve) => {
    const prevFocus = document.activeElement
    const overlay = el('div', 'overlay')
    const box = el('div', 'dialog backup-modal')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')

    const header = el('div', 'backup-header')
    const heading = el('h3', '', 'Backup')
    heading.id = 'backup-modal-title'
    box.setAttribute('aria-labelledby', heading.id)

    const statusLine = el('div', 'backup-status')
    const statusDot = el('span', 'backup-dot')
    const statusText = el('span', 'backup-status-text')
    statusLine.append(statusDot, statusText)
    header.append(heading, statusLine)

    const body = el('div', 'backup-body')

    // Toggle: Automatische Sicherung
    const enableLabel = el('label', 'backup-check backup-toggle')
    const enableInput = el('input')
    enableInput.type = 'checkbox'
    enableInput.id = 'backup-enabled'
    enableInput.checked = state.config.enabled
    enableLabel.append(enableInput, el('span', '', 'Automatische Sicherung'))
    body.append(enableLabel)

    // Target selector
    const targetGroup = el('div', 'backup-field')
    targetGroup.append(el('span', 'backup-label', 'Zieltyp'))
    const seg = el('div', 'backup-seg')
    const btnFolder = el('button', 'backup-seg-btn', 'Ordner / NAS / Google Drive')
    btnFolder.type = 'button'
    btnFolder.dataset.target = 'folder'
    const btnWebdav = el('button', 'backup-seg-btn', 'Synology WebDAV (HTTPS)')
    btnWebdav.type = 'button'
    btnWebdav.dataset.target = 'webdav'
    seg.append(btnFolder, btnWebdav)
    targetGroup.append(seg)
    body.append(targetGroup)

    // Folder panel
    const folderPanel = el('div', 'backup-section')
    const folderLabel = el('label', 'backup-label', 'Zielordner oder Netzwerkpfad (UNC)')
    folderLabel.htmlFor = 'backup-folder'
    const folderRow = el('div', 'backup-input-row')
    const folderInput = el('input', 'backup-input')
    folderInput.type = 'text'
    folderInput.id = 'backup-folder'
    folderInput.value = state.config.folderPath
    folderInput.placeholder = 'z. B. G:\\Meine Ablage\\Hushmark Backups oder \\\\NAS\\Backups'
    const pickFolderBtn = el('button', 'btn backup-pick-folder', 'Ordner wählen …')
    pickFolderBtn.type = 'button'
    folderRow.append(folderInput, pickFolderBtn)
    folderPanel.append(folderLabel, folderRow)

    if (state.detectedRoots.length > 0) {
      const chipsWrap = el('div', 'backup-chips')
      for (const root of state.detectedRoots) {
        const chip = el('button', 'backup-chip', escapeHtml(root.label))
        chip.type = 'button'
        chip.title = root.path
        chip.onclick = () => {
          folderInput.value = root.path
          folderInput.focus()
        }
        chipsWrap.append(chip)
      }
      folderPanel.append(chipsWrap)
    }
    body.append(folderPanel)

    // WebDAV panel
    const webdavPanel = el('div', 'backup-section')
    const urlLabel = el('label', 'backup-label', 'WebDAV-URL (HTTPS)')
    urlLabel.htmlFor = 'backup-webdav-url'
    const urlInput = el('input', 'backup-input')
    urlInput.type = 'url'
    urlInput.id = 'backup-webdav-url'
    urlInput.value = state.config.webdavUrl
    urlInput.placeholder = 'https://nas.local:5006/Hushmark'

    const credRow = el('div', 'backup-grid-2')
    const userField = el('div', 'backup-field')
    const userLabel = el('label', 'backup-label', 'Benutzername')
    userLabel.htmlFor = 'backup-webdav-user'
    const userInput = el('input', 'backup-input')
    userInput.type = 'text'
    userInput.id = 'backup-webdav-user'
    userInput.value = state.config.webdavUsername
    userField.append(userLabel, userInput)

    const passField = el('div', 'backup-field')
    const passLabel = el('label', 'backup-label', 'Passwort')
    passLabel.htmlFor = 'backup-webdav-pass'
    const passInput = el('input', 'backup-input')
    passInput.type = 'password'
    passInput.id = 'backup-webdav-pass'
    passInput.placeholder = state.config.hasWebdavPassword ? 'Gespeichert (leer lassen zum Behalten)' : 'Passwort eingeben'
    passField.append(passLabel, passInput)

    credRow.append(userField, passField)
    webdavPanel.append(urlLabel, urlInput, credRow)
    body.append(webdavPanel)

    // Schedule & retention
    const schedRow = el('div', 'backup-grid-2')
    const schedField = el('div', 'backup-field')
    const schedLabel = el('label', 'backup-label', 'Zeitplan')
    schedLabel.htmlFor = 'backup-schedule'
    const schedSelect = el('select', 'backup-select')
    schedSelect.id = 'backup-schedule'
    for (const [val, label] of [
      ['manual', 'Manuell'],
      ['on-quit', 'Beim Beenden'],
      ['daily', 'Täglich']
    ] as const) {
      const opt = el('option', '', label)
      opt.value = val
      if (state.config.schedule === val) opt.selected = true
      schedSelect.append(opt)
    }
    schedField.append(schedLabel, schedSelect)

    const retField = el('div', 'backup-field')
    const retLabel = el('label', 'backup-label', 'Aufbewahrung (Sicherungen)')
    retLabel.htmlFor = 'backup-retention'
    const retInput = el('input', 'backup-input')
    retInput.type = 'number'
    retInput.id = 'backup-retention'
    retInput.min = '1'
    retInput.max = '365'
    retInput.value = String(state.config.retention)
    retField.append(retLabel, retInput)

    schedRow.append(schedField, retField)
    body.append(schedRow)

    // Encryption + passphrase
    const encCheckLabel = el('label', 'backup-check')
    const encInput = el('input')
    encInput.type = 'checkbox'
    encInput.id = 'backup-encrypt'
    encInput.checked = state.config.encrypt
    encCheckLabel.append(encInput, el('span', '', 'Backup verschlüsseln (AES-256-GCM)'))
    body.append(encCheckLabel)

    const phraseField = el('div', 'backup-field backup-passphrase-wrap')
    const phraseLabel = el('label', 'backup-label', 'Passphrase')
    phraseLabel.htmlFor = 'backup-passphrase'
    const phraseInput = el('input', 'backup-input')
    phraseInput.type = 'password'
    phraseInput.id = 'backup-passphrase'
    phraseInput.placeholder = state.config.hasPassphrase ? 'Gespeichert (leer lassen zum Behalten)' : 'Passphrase für Wiederherstellung'
    phraseField.append(phraseLabel, phraseInput)
    body.append(phraseField)

    // Include history
    const histLabel = el('label', 'backup-check')
    const histInput = el('input')
    histInput.type = 'checkbox'
    histInput.id = 'backup-history'
    histInput.checked = state.config.includeHistory
    histLabel.append(histInput, el('span', '', 'Verlauf einschließen (.notes/history)'))
    body.append(histLabel)

    // Feedback line
    const feedback = el('div', 'backup-feedback')
    feedback.hidden = true
    body.append(feedback)

    // Footer buttons
    const footer = el('div', 'backup-footer')
    const leftBtns = el('div', 'backup-footer-group')
    const testBtn = el('button', 'btn backup-test', 'Verbindung testen')
    testBtn.type = 'button'
    const restoreBtn = el('button', 'btn backup-open-restore', 'Wiederherstellen …')
    restoreBtn.type = 'button'
    leftBtns.append(testBtn, restoreBtn)

    const rightBtns = el('div', 'backup-footer-group')
    const closeBtn = el('button', 'btn backup-close', 'Schliessen')
    closeBtn.type = 'button'
    const runBtn = el('button', 'btn-primary backup-run', 'Jetzt sichern')
    runBtn.type = 'button'
    rightBtns.append(closeBtn, runBtn)

    footer.append(leftBtns, rightBtns)
    box.append(header, body, footer)
    overlay.append(box)
    document.body.append(overlay)

    let targetType: BackupTargetType = state.config.targetType
    let busy = false
    let closed = false

    const setFeedback = (text: string | null, kind: 'info' | 'ok' | 'error' = 'info'): void => {
      if (!text) {
        feedback.hidden = true
        feedback.textContent = ''
        feedback.className = 'backup-feedback'
        return
      }
      feedback.hidden = false
      feedback.textContent = text
      feedback.className = `backup-feedback backup-feedback-${kind}`
    }

    const syncStatus = (): void => {
      const s = statusSummary(state)
      statusDot.className = `backup-dot backup-dot-${s.kind}`
      statusText.textContent = s.label
    }

    const syncVisibility = (): void => {
      btnFolder.classList.toggle('active', targetType === 'folder')
      btnWebdav.classList.toggle('active', targetType === 'webdav')
      btnFolder.setAttribute('aria-pressed', String(targetType === 'folder'))
      btnWebdav.setAttribute('aria-pressed', String(targetType === 'webdav'))
      folderPanel.hidden = targetType !== 'folder'
      webdavPanel.hidden = targetType !== 'webdav'
      phraseField.hidden = !encInput.checked
    }

    const collectDraft = (): BackupSaveConfigRequest => {
      const parsedRet = Number.parseInt(retInput.value, 10)
      const draft: BackupSaveConfigRequest = {
        enabled: enableInput.checked,
        targetType,
        folderPath: folderInput.value.trim(),
        webdavUrl: urlInput.value.trim(),
        webdavUsername: userInput.value.trim(),
        schedule: (schedSelect.value as BackupSchedule) || 'manual',
        retention: Number.isFinite(parsedRet) ? Math.max(1, Math.min(365, parsedRet)) : 14,
        encrypt: encInput.checked,
        includeHistory: histInput.checked
      }
      if (passInput.value !== '') draft.webdavPassword = passInput.value
      if (phraseInput.value !== '') draft.passphrase = phraseInput.value
      return draft
    }

    const setBusy = (on: boolean): void => {
      busy = on
      testBtn.disabled = on
      restoreBtn.disabled = on
      runBtn.disabled = on
      pickFolderBtn.disabled = on
    }

    const saveCurrent = async (): Promise<boolean> => {
      try {
        state = await client.backupSaveConfig(collectDraft())
        passInput.value = ''
        phraseInput.value = ''
        passInput.placeholder = state.config.hasWebdavPassword
          ? 'Gespeichert (leer lassen zum Behalten)'
          : 'Passwort eingeben'
        phraseInput.placeholder = state.config.hasPassphrase
          ? 'Gespeichert (leer lassen zum Behalten)'
          : 'Passphrase für Wiederherstellung'
        syncStatus()
        opts.onStateChanged?.(state)
        return true
      } catch (err) {
        setFeedback(errorText(err), 'error')
        return false
      }
    }

    const close = (): void => {
      if (closed) return
      closed = true
      overlay.remove()
      document.removeEventListener('keydown', onKey, true)
      if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus()
      resolve()
    }

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (!busy) close()
      } else if (e.key === 'Tab') {
        trapTab(e, box)
      }
    }

    btnFolder.onclick = () => {
      targetType = 'folder'
      syncVisibility()
    }
    btnWebdav.onclick = () => {
      targetType = 'webdav'
      syncVisibility()
    }
    encInput.onchange = () => syncVisibility()

    pickFolderBtn.onclick = async () => {
      const picked = await client.backupPickFolder()
      if (picked) folderInput.value = picked
    }

    testBtn.onclick = async () => {
      setBusy(true)
      setFeedback('Verbindung wird geprüft …', 'info')
      try {
        const res = await client.backupTestConnection(collectDraft())
        if (res.ok) setFeedback(res.message, 'ok')
        else setFeedback(res.error, 'error')
      } catch (err) {
        setFeedback(errorText(err), 'error')
      } finally {
        setBusy(false)
      }
    }

    runBtn.onclick = async () => {
      setBusy(true)
      setFeedback('Sicherung läuft …', 'info')
      try {
        const saved = await saveCurrent()
        if (!saved) return
        if (opts.onBeforeBackup) await opts.onBeforeBackup()
        const res = await client.backupRunNow()
        state = await client.backupGetState()
        syncStatus()
        opts.onStateChanged?.(state)
        if (res.ok) {
          if (res.skipped) {
            setFeedback('Keine Änderungen seit der letzten Sicherung.', 'ok')
          } else {
            const files = res.fileCount ?? 0
            const size = formatBackupBytes(res.totalBytes ?? 0)
            setFeedback(`Sicherung erstellt (${files} Dateien, ${size}).`, 'ok')
          }
        } else {
          setFeedback(res.error, 'error')
        }
      } catch (err) {
        setFeedback(errorText(err), 'error')
      } finally {
        setBusy(false)
      }
    }

    restoreBtn.onclick = async () => {
      if (busy) return
      const saved = await saveCurrent()
      if (!saved) return
      close()
      await openRestoreModal({ client, onStateChanged: opts.onStateChanged })
    }

    closeBtn.onclick = async () => {
      if (busy) return
      const saved = await saveCurrent()
      if (saved) close()
    }

    overlay.onmousedown = (e) => {
      if (e.target === overlay && !busy) close()
    }

    document.addEventListener('keydown', onKey, true)
    syncStatus()
    syncVisibility()
    enableInput.focus()
  })
}

/** Opens the Safe Restore modal to inspect snapshots and restore into a fresh empty folder. */
export async function openRestoreModal(opts: BackupModalOptions = {}): Promise<BackupRestoreResult | null> {
  const client: BackupModalApi = opts.client ?? api

  return new Promise((resolve) => {
    const prevFocus = document.activeElement
    const overlay = el('div', 'overlay')
    const box = el('div', 'dialog backup-modal backup-restore-modal')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')

    const heading = el('h3', '', 'Backup wiederherstellen')
    heading.id = 'backup-restore-title'
    box.setAttribute('aria-labelledby', heading.id)

    const note = el(
      'p',
      'backup-restore-note',
      'Wiederherstellung schreibt immer in einen neuen, leeren Ordner. Der aktive Notizordner wird nie überschrieben.'
    )

    const listWrap = el('div', 'backup-snapshot-list')
    listWrap.textContent = 'Sicherungen werden geladen …'

    const phraseField = el('div', 'backup-field')
    phraseField.hidden = true
    const phraseLabel = el('label', 'backup-label', 'Passphrase (optional, falls bereits gespeichert)')
    phraseLabel.htmlFor = 'restore-passphrase'
    const phraseInput = el('input', 'backup-input')
    phraseInput.type = 'password'
    phraseInput.id = 'restore-passphrase'
    phraseInput.placeholder = 'Passphrase für verschlüsseltes Backup'
    phraseField.append(phraseLabel, phraseInput)

    const destField = el('div', 'backup-field')
    const destLabel = el('label', 'backup-label', 'Zielordner (neu oder leer)')
    destLabel.htmlFor = 'restore-dest'
    const destRow = el('div', 'backup-input-row')
    const destInput = el('input', 'backup-input')
    destInput.type = 'text'
    destInput.id = 'restore-dest'
    destInput.placeholder = 'Leeren Ordner wählen …'
    const pickDestBtn = el('button', 'btn restore-pick-dest', 'Ordner wählen …')
    pickDestBtn.type = 'button'
    destRow.append(destInput, pickDestBtn)
    destField.append(destLabel, destRow)

    const feedback = el('div', 'backup-feedback')
    feedback.hidden = true

    const buttons = el('div', 'dialog-buttons')
    const cancelBtn = el('button', 'btn restore-cancel', 'Abbrechen')
    cancelBtn.type = 'button'
    const confirmBtn = el('button', 'btn-primary restore-confirm', 'Wiederherstellen')
    confirmBtn.type = 'button'
    confirmBtn.disabled = true
    buttons.append(cancelBtn, confirmBtn)

    box.append(heading, note, listWrap, phraseField, destField, feedback, buttons)
    overlay.append(box)
    document.body.append(overlay)

    let snapshots: BackupSnapshotInfo[] = []
    let selectedName: string | null = null
    let busy = false
    let closed = false

    const setFeedback = (text: string | null, kind: 'info' | 'ok' | 'error' = 'info'): void => {
      if (!text) {
        feedback.hidden = true
        feedback.textContent = ''
        feedback.className = 'backup-feedback'
        return
      }
      feedback.hidden = false
      feedback.textContent = text
      feedback.className = `backup-feedback backup-feedback-${kind}`
    }

    const syncSelection = (): void => {
      const selected = snapshots.find((s) => s.name === selectedName) ?? null
      phraseField.hidden = !selected?.encrypted
      confirmBtn.disabled = busy || !selected || !destInput.value.trim()
      for (const row of listWrap.querySelectorAll<HTMLElement>('.backup-snapshot-row')) {
        const isSel = row.dataset.name === selectedName
        row.classList.toggle('selected', isSel)
        row.setAttribute('aria-selected', String(isSel))
      }
    }

    const close = (result: BackupRestoreResult | null): void => {
      if (closed) return
      closed = true
      overlay.remove()
      document.removeEventListener('keydown', onKey, true)
      if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus()
      resolve(result)
    }

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (!busy) close(null)
      } else if (e.key === 'Tab') {
        trapTab(e, box)
      }
    }

    destInput.oninput = () => syncSelection()
    pickDestBtn.onclick = async () => {
      const picked = await client.backupPickRestoreFolder()
      if (picked) {
        destInput.value = picked
        syncSelection()
      }
    }

    confirmBtn.onclick = async () => {
      if (!selectedName || !destInput.value.trim() || busy) return
      busy = true
      confirmBtn.disabled = true
      pickDestBtn.disabled = true
      setFeedback('Backup wird geprüft und wiederhergestellt …', 'info')
      try {
        const res = await client.backupRestore({
          snapshotName: selectedName,
          destinationFolder: destInput.value.trim(),
          passphrase: phraseInput.value || undefined
        })
        if (res.ok) {
          setFeedback(`Wiederhergestellt: ${res.fileCount} Dateien in ${res.destinationFolder}`, 'ok')
          close(res)
        } else {
          setFeedback(res.error, 'error')
        }
      } catch (err) {
        setFeedback(errorText(err), 'error')
      } finally {
        busy = false
        pickDestBtn.disabled = false
        syncSelection()
      }
    }

    cancelBtn.onclick = () => {
      if (!busy) close(null)
    }
    overlay.onmousedown = (e) => {
      if (e.target === overlay && !busy) close(null)
    }
    document.addEventListener('keydown', onKey, true)
    cancelBtn.focus()

    void client.backupListSnapshots().then((res) => {
      if (closed) return
      if (!res.ok) {
        listWrap.textContent = ''
        setFeedback(res.error, 'error')
        return
      }
      snapshots = res.snapshots
      listWrap.textContent = ''
      if (snapshots.length === 0) {
        listWrap.append(el('div', 'backup-empty', 'Keine Sicherungen am konfigurierten Zielort gefunden.'))
        syncSelection()
        return
      }
      selectedName = snapshots[0].name
      for (const snap of snapshots) {
        const row = el('button', 'backup-snapshot-row')
        row.type = 'button'
        row.dataset.name = snap.name
        const meta = `${formatBackupBytes(snap.size)}${snap.encrypted ? ' · Verschlüsselt' : ''}`
        row.innerHTML = `<span class="backup-snap-name">${escapeHtml(snap.name)}</span><span class="backup-snap-meta">${escapeHtml(formatBackupDate(snap.createdAt))} · ${escapeHtml(meta)}</span>`
        row.onclick = () => {
          selectedName = snap.name
          syncSelection()
        }
        listWrap.append(row)
      }
      syncSelection()
    })
  })
}
