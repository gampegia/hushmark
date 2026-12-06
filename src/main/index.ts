// Main-Prozess: Fenster, Tray, globales Kürzel, sicheres Beenden, Dateizugriff (IPC).
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  shell,
  Tray
} from 'electron'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  INBOX_DIR,
  type AppActionEvent,
  type AppSettings,
  type BackupRestoreRequest,
  type BackupSaveConfigRequest,
  type ExportResult,
  type FolderExportResult,
  type NoteRef,
  type SaveRequest,
  type TidyApplyRequest,
  type TidyApplyResult,
  type TidyPreviewResult,
  type UiState
} from '../shared/api'
import { normalizeOpenText } from '../shared/dump'
import { normalizeTheme, windowBackground, type ResolvedTheme } from '../shared/theme'
import { dispatchAction } from './action-dispatcher'
import { atomicWrite } from './atomic'
import { BacklinkIndex } from './backlink-index'
import { BackupService } from './backup/service'
import type { SecretStore } from './backup/targets'
import { CaptureService } from './capture-service'
import { createCaptureWindow, type CaptureWindow } from './capture-window'
import { ConfigStore, uiForNewVault } from './config'
import { transcribeAudio } from './dictation'
import { DumpIndex } from './dump-lists'
import { tidyOpenDump, type TidyRunner } from './dump-tidy'
import { buildMergedFolderPdfHtml, exportFolderToHtmlTree, isInsideOrSamePath } from './export-folder'
import { exportNoteToHtml } from './export-html'
import { collectMermaidBlocks, collectMermaidBlocksFromNotes, renderMermaidSvgs } from './export-mermaid'
import { exportHtmlToPdf } from './export-pdf'
import { sanitizeName } from './filenames'
import { SemanticIndex } from './semantic-index'
import {
  acquireSingleInstance,
  isCaptureAction,
  parseActionArg,
  pipeNameForUserData,
  type PipeAck,
  type SingleInstanceHandle
} from './single-instance'
import { TabAppendBridge } from './tab-append'
import { Vault } from './vault'
import { watchVault } from './watcher'

const CAPTURE_SHORTCUT = 'Control+Alt+N'
// Automated tests (HUSHMARK_TEST_DIR): windows open off-screen and never take OS focus,
// so a test run does not disturb the program the user is typing in.
const TEST_MODE = !!process.env.HUSHMARK_TEST_DIR
const OFFSCREEN_X = -10000
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'])

protocol.registerSchemesAsPrivileged([
  { scheme: 'vault', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let win: BrowserWindow | null = null
let tray: Tray | null = null
let config: ConfigStore
let vault: Vault
let dumpIndex: DumpIndex
let backlinkIndex: BacklinkIndex
let semanticIndex: SemanticIndex | undefined
let backupService: BackupService | null = null
let capture: CaptureWindow | null = null
let singleInstance: SingleInstanceHandle | null = null
let stopWatch: (() => void) | null = null
let quitting = false
let sessionEnding = false
let flushedForQuit = false
let quitFlushInProgress = false
const flushWaiters: Array<() => void> = []
let exporting = false
let lastExportDir: string | null = null
let pendingShowOnReady = false
const pendingAppActions: AppActionEvent[] = []
let activeTidyAbort: AbortController | null = null

type SaveDialogHook = (
  opts: Electron.SaveDialogOptions
) => Promise<Electron.SaveDialogReturnValue> | Electron.SaveDialogReturnValue
type OpenDialogHook = (
  opts: Electron.OpenDialogOptions
) => Promise<Electron.OpenDialogReturnValue> | Electron.OpenDialogReturnValue
let testSaveDialogHook: SaveDialogHook | null = null
let testOpenDialogHook: OpenDialogHook | null = null
let testTidyRunnerHook: TidyRunner | null = null
if (TEST_MODE) {
  ;(app as NodeJS.EventEmitter).on('hushmark-test-save-dialog', (fn: unknown) => {
    testSaveDialogHook = typeof fn === 'function' ? (fn as SaveDialogHook) : null
  })
  ;(app as NodeJS.EventEmitter).on('hushmark-test-open-dialog', (fn: unknown) => {
    testOpenDialogHook = typeof fn === 'function' ? (fn as OpenDialogHook) : null
  })
  ;(app as NodeJS.EventEmitter).on('hushmark-test-tidy-runner', (fn: unknown) => {
    testTidyRunnerHook = typeof fn === 'function' ? (fn as TidyRunner) : null
  })
}

const resource = (name: string) =>
  app.isPackaged ? join(process.resourcesPath, name) : join(__dirname, '../../resources', name)

// ---------- Notizordner ----------

function openVault(path: string): void {
  activeTidyAbort?.abort()
  activeTidyAbort = null
  stopWatch?.()
  semanticIndex?.flushSync()
  vault = new Vault(path, (abs) => shell.trashItem(abs))
  dumpIndex = new DumpIndex(vault)
  dumpIndex.rescan()
  backlinkIndex = new BacklinkIndex(vault)
  semanticIndex = new SemanticIndex(vault)
  stopWatch = watchVault(vault.root, (paths) => {
    try {
      dumpIndex.update(paths)
    } catch (err) {
      console.warn('Dump-Listen nicht aktualisiert:', err)
    }
    try {
      backlinkIndex.update(paths)
    } catch (err) {
      console.warn('Rückverweise nicht aktualisiert:', err)
    }
    try {
      semanticIndex?.update(paths)
    } catch (err) {
      console.warn('Semantischer Index nicht aktualisiert:', err)
    }
    win?.webContents.send('tree-changed')
    for (const p of paths) {
      if (!p.toLowerCase().endsWith('.md')) continue
      try {
        if (vault.changedOutside(p)) win?.webContents.send('external-change', p)
      } catch {
        /* Pfad ungültig – ignorieren */
      }
    }
  })
}

// ---------- Fenster ----------

const resolvedTheme = (): ResolvedTheme => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')
const currentWindowBg = (): string => windowBackground(nativeTheme.shouldUseDarkColors)

function syncTheme(): void {
  const resolved = resolvedTheme()
  const bg = windowBackground(resolved === 'dark')
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(bg)
    win.webContents.send('theme-changed', resolved)
  }
  capture?.setBackgroundColor(bg)
  capture?.setTheme(resolved)
}

function createWindow(hideOnStart = process.argv.includes('--hidden')): void {
  const b = config.data.bounds
  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    minWidth: 720,
    minHeight: 460,
    show: false,
    title: 'Hushmark',
    icon: resource('icon.png'),
    backgroundColor: currentWindowBg(),
    autoHideMenuBar: true,
    skipTaskbar: TEST_MODE,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true
    }
  })
  Menu.setApplicationMenu(null)
  try {
    win.webContents.session.setSpellCheckerLanguages(['de-CH', 'de'])
  } catch {
    /* Sprache nicht verfügbar */
  }

  if (b.maximized && !TEST_MODE) win.maximize()
  pendingShowOnReady = false
  // Autostart (--hidden) or capture action: start hidden in tray, show only on explicit show/non-capture action.
  if (!hideOnStart) {
    pendingShowOnReady = true
    win.once('ready-to-show', () => {
      pendingShowOnReady = false
      if (TEST_MODE) showWindow()
      else win?.show()
    })
  }
  win.webContents.on('did-finish-load', () => {
    while (pendingAppActions.length > 0 && win && !win.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send('app-action', pendingAppActions.shift()!)
    }
  })

  // Links nie im App-Fenster öffnen, sondern im Standard-Browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)) return
    e.preventDefault()
  })

  // Rechtsklick im Text: Kopieren/Einfügen + Rechtschreibvorschläge
  win.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable && !p.selectionText) return
    const items: Electron.MenuItemConstructorOptions[] = p.dictionarySuggestions.map((s) => ({
      label: s,
      click: () => win?.webContents.replaceMisspelling(s)
    }))
    if (p.misspelledWord) {
      items.push({
        label: 'Zum Wörterbuch hinzufügen',
        click: () => win?.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord)
      })
    }
    if (items.length) items.push({ type: 'separator' })
    items.push(
      { label: 'Ausschneiden', role: 'cut', enabled: p.editFlags.canCut },
      { label: 'Kopieren', role: 'copy', enabled: p.editFlags.canCopy },
      { label: 'Einfügen', role: 'paste', enabled: p.editFlags.canPaste },
      { type: 'separator' },
      { label: 'Alles auswählen', role: 'selectAll' }
    )
    Menu.buildFromTemplate(items).popup()
  })

  // F12 = Entwicklertools (nur im Entwicklungsmodus)
  win.webContents.on('before-input-event', (_e, input) => {
    if (!app.isPackaged && input.key === 'F12' && input.type === 'keyDown') win?.webContents.toggleDevTools()
  })

  // Schliessen-X: speichern und in den Tray minimieren
  win.on('close', (e) => {
    saveBounds()
    if (quitting) return
    e.preventDefault()
    win?.webContents.send('flush')
    win?.hide()
    if (!config.data.trayHintShown && tray) {
      tray.displayBalloon({
        title: 'Hushmark läuft weiter',
        content: `Die App ist unten rechts im Infobereich. Schnell erfassen: Ctrl+Alt+N. Beenden über Rechtsklick aufs Symbol.`
      })
      config.data.trayHintShown = true
      config.save()
    }
  })

  // Windows fährt herunter / meldet ab: sofort alles speichern
  win.on('query-session-end', () => {
    quitting = true
    sessionEnding = true
    win?.webContents.send('flush')
  })
  win.on('session-end', () => {
    quitting = true
    sessionEnding = true
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

function saveBounds(): void {
  if (!win || win.isDestroyed()) return
  const maximized = win.isMaximized()
  const n = win.getNormalBounds()
  config.data.bounds = { x: n.x, y: n.y, width: n.width, height: n.height, maximized }
  config.save()
}

function showWindow(): void {
  if (!win) return
  if (TEST_MODE) {
    // Windows moves an off-screen window back at creation, so position it again here.
    win.setPosition(OFFSCREEN_X, win.getBounds().y)
    win.showInactive()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function quickNote(): void {
  const note = vault.createNote(INBOX_DIR)
  backlinkIndex.update([note.path])
  semanticIndex?.update([note.path])
  showWindow()
  win?.webContents.send('open-note', note)
}

// ---------- Autostart mit Windows ----------
// Start beim Anmelden mit "--hidden": App läuft nur im Tray, damit Ctrl+Alt+N sofort funktioniert.
// Nur in der installierten App (sonst würde die Entwicklungs-electron.exe eingetragen).

const AUTOSTART_ARGS = ['--hidden']
const autostartAvailable = () => app.isPackaged && !process.env.HUSHMARK_TEST_DIR

function getAutostart(): boolean | null {
  if (!autostartAvailable()) return null
  return app.getLoginItemSettings({ args: AUTOSTART_ARGS }).openAtLogin
}

function setAutostart(on: boolean): void {
  if (!autostartAvailable()) return
  app.setLoginItemSettings({ openAtLogin: on, args: AUTOSTART_ARGS })
  updateTrayMenu()
}

/** Beim allerersten Start der installierten App: Autostart standardmässig an. */
function initAutostart(): void {
  if (!autostartAvailable() || config.data.autostartInitialized) return
  setAutostart(true)
  config.data.autostartInitialized = true
  config.save()
}

function updateTrayMenu(): void {
  if (!tray) return
  const auto = getAutostart()
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Öffnen', click: showWindow },
      { label: 'Schnell erfassen (Ctrl+Alt+N)', click: () => capture?.open() },
      { label: 'Neue Notiz in Inbox', click: quickNote },
      { type: 'separator' },
      { label: 'Notizordner im Explorer öffnen', click: () => void shell.openPath(vault.root) },
      ...(backupService?.isEnabled()
        ? [{ label: 'Jetzt sichern', click: () => void backupService?.runBackupNow() }]
        : []),
      ...(auto === null
        ? []
        : [{ label: 'Mit Windows starten', type: 'checkbox' as const, checked: auto, click: () => setAutostart(!auto) }]),
      { type: 'separator' },
      { label: 'Beenden', click: () => app.quit() }
    ])
  )
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(resource('icon.png')).resize({ width: 16, height: 16 }))
  tray.setToolTip('Hushmark')
  updateTrayMenu()
  tray.on('click', showWindow)
}

// ---------- IPC (Oberfläche -> Dateisystem) ----------

function registerIpc(): void {
  const h = <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
    ipcMain.handle(name, (_e, ...args) => fn(...(args as A)))

  h('getVault', () => vault.root)
  h('chooseVault', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Notizordner wählen',
      defaultPath: vault.root,
      properties: ['openDirectory', 'createDirectory']
    })
    if (r.canceled || !r.filePaths[0]) return null
    config.data.vaultPath = r.filePaths[0]
    config.data.ui = uiForNewVault(config.data.ui)
    config.save()
    openVault(r.filePaths[0])
    return vault.root
  })
  h('listTree', () => vault.listTree())
  h('readNote', (p: string) => vault.readNote(p))
  h('saveNote', (req: SaveRequest) => {
    const r = vault.saveNote(req)
    backlinkIndex.update([req.path, r.path])
    semanticIndex?.update([req.path, r.path])
    return r
  })
  ipcMain.on('saveNoteSync', (e, req: SaveRequest) => {
    try {
      const r = vault.saveNote(req)
      backlinkIndex.update([req.path, r.path])
      semanticIndex?.update([req.path, r.path])
      e.returnValue = r
    } catch {
      e.returnValue = null
    }
  })
  h('setTitle', (p: string, t: string, prev?: string) => {
    const r = vault.setTitle(p, t, prev)
    backlinkIndex.update([p, r.path, ...r.rewritten])
    semanticIndex?.update([p, r.path, ...r.rewritten])
    return r
  })
  h('createNote', (folder: string, tpl?: string) => {
    const r = vault.createNote(folder, tpl)
    backlinkIndex.update([r.path])
    semanticIndex?.update([r.path])
    return r
  })
  h('createFolder', (parent: string, name: string) => vault.createFolder(parent, name))
  h('createDumpList', (f: string) => {
    if (typeof f !== 'string' || f === '') throw new Error('Kein Ordner angegeben')
    const r = vault.findOrCreateDumpList(f)
    // Do not wait for fs.watch: the capture window must offer the new list at once.
    if (r.created) {
      dumpIndex.update([r.path])
      backlinkIndex.update([r.path])
      semanticIndex?.update([r.path])
    }
    return r
  })
  h('isDumpList', (p: unknown) => (typeof p === 'string' ? vault.isDumpList(p) : false))
  h('previewTidyDump', async (p: unknown): Promise<TidyPreviewResult> => {
    if (typeof p !== 'string' || !p) return { ok: false, error: 'Ungültiger Notizpfad.' }
    activeTidyAbort?.abort()
    const controller = new AbortController()
    activeTidyAbort = controller
    try {
      const target = vault.prepareDumpTidy(p)
      const beforeOpen = normalizeOpenText(target.open)
      if (beforeOpen.trim() === '') {
        return {
          ok: true,
          empty: true,
          changed: false,
          beforeOpen: '',
          afterOpen: '',
          baseHash: target.baseHash,
          title: target.title
        }
      }
      const res = await tidyOpenDump(beforeOpen, {
        signal: controller.signal,
        runner: TEST_MODE && testTidyRunnerHook ? testTidyRunnerHook : undefined
      })
      if (!res.ok) return { ok: false, canceled: res.canceled, error: res.error }
      const afterOpen = res.text
      return {
        ok: true,
        empty: false,
        changed: afterOpen !== beforeOpen,
        beforeOpen,
        afterOpen,
        baseHash: target.baseHash,
        title: target.title
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      if (activeTidyAbort === controller) activeTidyAbort = null
    }
  })
  h('cancelTidyDump', () => {
    activeTidyAbort?.abort()
    activeTidyAbort = null
  })
  h('applyTidyDump', (req: unknown): TidyApplyResult => {
    if (
      !req ||
      typeof req !== 'object' ||
      typeof (req as TidyApplyRequest).path !== 'string' ||
      typeof (req as TidyApplyRequest).tidiedOpen !== 'string' ||
      typeof (req as TidyApplyRequest).baseHash !== 'string'
    ) {
      return { ok: false, error: 'Ungültige Anfrage zum Aufräumen.' }
    }
    try {
      const saved = vault.applyDumpTidy(req as TidyApplyRequest)
      backlinkIndex.update([saved.path])
      semanticIndex?.update([saved.path])
      return { ok: true, ...saved }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  h('openCapture', () => capture?.open())
  h('renameFolder', (p: string, name: string) => {
    const r = vault.renameFolder(p, name)
    backlinkIndex.update([p, r.path, ...r.rewritten])
    semanticIndex?.update([p, r.path, ...r.rewritten])
    return r
  })
  h('move', (p: string, target: string) => {
    const r = vault.move(p, target)
    backlinkIndex.update([p, r.path, ...r.rewritten])
    semanticIndex?.update([p, r.path, ...r.rewritten])
    return r
  })
  h('trash', async (p: string) => {
    await vault.trash(p)
    backlinkIndex.update([p])
    semanticIndex?.update([p])
  })
  h('countNotes', (p: string) => vault.countNotes(p))
  h('saveImage', (p: string, bytes: Uint8Array, name: string) => vault.saveImage(p, bytes, name))
  h('listTemplates', () => vault.listTemplates())
  h('createTemplate', (name: string) => vault.createTemplate(name))
  h('search', (q: string) => vault.search(q))
  h('semanticSearch', (q: unknown) => (typeof q === 'string' && semanticIndex ? semanticIndex.search(q) : []))
  h('backlinks', (p: string) => backlinkIndex.forTarget(p))
  h('exportNote', async (notePath: unknown, format: unknown): Promise<ExportResult> => {
    if (exporting) return { ok: false, error: 'Ein Export läuft bereits' }
    if (typeof notePath !== 'string' || (format !== 'pdf' && format !== 'html')) {
      return { ok: false, error: 'Ungültige Export-Anfrage' }
    }
    exporting = true
    try {
      const note = vault.readNoteSnapshot(notePath)
      const baseName = sanitizeName(note.title || basename(note.path, '.md'))
      const ext = format === 'pdf' ? 'pdf' : 'html'
      const defaultDir = lastExportDir || app.getPath('documents')
      const dialogOpts: Electron.SaveDialogOptions = {
        title: format === 'pdf' ? 'Als PDF exportieren' : 'Als HTML exportieren',
        defaultPath: join(defaultDir, `${baseName}.${ext}`),
        filters:
          format === 'pdf'
            ? [{ name: 'PDF-Dokument', extensions: ['pdf'] }]
            : [{ name: 'HTML-Dokument', extensions: ['html', 'htm'] }]
      }
      const r =
        TEST_MODE && testSaveDialogHook
          ? await testSaveDialogHook(dialogOpts)
          : await dialog.showSaveDialog(win!, dialogOpts)
      if (r.canceled || !r.filePath) return { ok: true, canceled: true }
      lastExportDir = dirname(r.filePath)
      const mermaidSources = collectMermaidBlocks(note.body)
      const mermaidSvgs = mermaidSources.length > 0 ? await renderMermaidSvgs(mermaidSources) : undefined
      const html = exportNoteToHtml(note, {
        forPdf: format === 'pdf',
        resolveImage: (src) => vault.resolveImageAsset(note.path, src),
        mermaidSvgs
      })
      const data = format === 'pdf' ? await exportHtmlToPdf(html) : html
      atomicWrite(r.filePath, data)
      return { ok: true, canceled: false, filePath: r.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      exporting = false
    }
  })
  h('exportFolder', async (folderPath: unknown, format: unknown): Promise<FolderExportResult> => {
    if (exporting) return { ok: false, error: 'Ein Export läuft bereits' }
    if (typeof folderPath !== 'string' || (format !== 'pdf' && format !== 'html')) {
      return { ok: false, error: 'Ungültige Export-Anfrage' }
    }
    exporting = true
    try {
      const snapshot = vault.readFolderSnapshot(folderPath)
      if (snapshot.notes.length === 0) {
        return { ok: false, error: 'Dieser Ordner enthält keine Notizen' }
      }
      const defaultDir = lastExportDir || app.getPath('documents')
      if (format === 'html') {
        const dialogOpts: Electron.OpenDialogOptions = {
          title: 'Zielordner für HTML-Export wählen',
          defaultPath: defaultDir,
          properties: ['openDirectory', 'createDirectory']
        }
        const r =
          TEST_MODE && testOpenDialogHook
            ? await testOpenDialogHook(dialogOpts)
            : await dialog.showOpenDialog(win!, dialogOpts)
        if (r.canceled || !r.filePaths[0]) return { ok: true, canceled: true }
        const parentDir = r.filePaths[0]
        if (isInsideOrSamePath(parentDir, vault.root)) {
          return { ok: false, error: 'Bitte wähle einen Zielordner ausserhalb des Notizordners.' }
        }
        lastExportDir = parentDir
        const mermaidSources = collectMermaidBlocksFromNotes(snapshot.notes)
        const mermaidSvgs = mermaidSources.length > 0 ? await renderMermaidSvgs(mermaidSources) : undefined
        const out = exportFolderToHtmlTree(snapshot, parentDir, {
          resolveImage: (notePath, src) => vault.resolveImageAsset(notePath, src),
          mermaidSvgs
        })
        return { ok: true, canceled: false, targetPath: out.exportRootDir, noteCount: out.noteCount }
      }
      const baseName = sanitizeName(snapshot.folderName, 'Notizen')
      const dialogOpts: Electron.SaveDialogOptions = {
        title: 'Ordner als PDF exportieren',
        defaultPath: join(defaultDir, `${baseName}.pdf`),
        filters: [{ name: 'PDF-Dokument', extensions: ['pdf'] }]
      }
      const r =
        TEST_MODE && testSaveDialogHook
          ? await testSaveDialogHook(dialogOpts)
          : await dialog.showSaveDialog(win!, dialogOpts)
      if (r.canceled || !r.filePath) return { ok: true, canceled: true }
      if (isInsideOrSamePath(r.filePath, vault.root)) {
        return { ok: false, error: 'Bitte wähle einen Zielordner ausserhalb des Notizordners.' }
      }
      lastExportDir = dirname(r.filePath)
      const mermaidSources = collectMermaidBlocksFromNotes(snapshot.notes)
      const mermaidSvgs = mermaidSources.length > 0 ? await renderMermaidSvgs(mermaidSources) : undefined
      const html = buildMergedFolderPdfHtml(snapshot, {
        resolveImage: (notePath, src) => vault.resolveImageAsset(notePath, src),
        mermaidSvgs
      })
      const pdf = await exportHtmlToPdf(html, {
        timeoutMs: 45_000,
        displayHeaderFooter: true,
        generateDocumentOutline: true
      })
      atomicWrite(r.filePath, pdf)
      return { ok: true, canceled: false, targetPath: r.filePath, noteCount: snapshot.notes.length }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      exporting = false
    }
  })
  h('findById', (id: string) => vault.findById(id))
  h('resolveNotes', (refs: NoteRef[]) => vault.resolveNotes(refs))
  h('noteId', (p: string) => vault.noteId(p))
  h('reveal', (p: string) => shell.showItemInFolder(vault.abs(p)))
  h('openExternal', async (url: string) => {
    if (/^(https?|mailto):/i.test(url)) await shell.openExternal(url)
  })
  h('getAutostart', () => getAutostart())
  h('setAutostart', (on: boolean) => setAutostart(on))
  h('loadState', () => config.data.ui)
  h('saveState', (s: UiState) => {
    // Keep setTheme as the sole writer of persisted theme so a debounced saveState never clobbers it.
    config.data.ui = { ...s, theme: config.data.ui.theme }
    config.save()
  })
  h('setTheme', (mode: unknown) => {
    const next = normalizeTheme(mode)
    config.data.ui.theme = next
    config.save()
    nativeTheme.themeSource = next
    syncTheme()
    return next
  })
  h('getSettings', (): AppSettings => ({
    vaultPath: vault.root,
    theme: normalizeTheme(config.data.ui.theme),
    focusDim: config.data.ui.focusDim !== false,
    focusTypewriter: config.data.ui.focusTypewriter === true,
    autostart: getAutostart(),
    dictation: config.data.dictation ? { ...config.data.dictation } : {}
  }))
  h('setDictationConfig', (raw: unknown) => {
    const next = config.setDictation(raw)
    return next ? { ...next } : {}
  })
  const pickDirectory = async (title: string): Promise<string | null> => {
    const opts: Electron.OpenDialogOptions = {
      title,
      properties: ['openDirectory', 'createDirectory']
    }
    const r = TEST_MODE && testOpenDialogHook ? await testOpenDialogHook(opts) : await dialog.showOpenDialog(win!, opts)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  }
  h('backupGetState', () => backupService!.getState())
  h('backupSaveConfig', (req: BackupSaveConfigRequest) => backupService!.saveConfig(req))
  h('backupPickFolder', () => pickDirectory('Backup-Ordner wählen'))
  h('backupPickRestoreFolder', () => pickDirectory('Leeren Zielordner für Wiederherstellung wählen'))
  h('backupTestConnection', (draft?: BackupSaveConfigRequest) => backupService!.testConnection(draft))
  h('backupRunNow', () => backupService!.runBackupNow())
  h('backupListSnapshots', () => backupService!.listSnapshots())
  h('backupVerifyLatest', () => backupService!.verifyLatest())
  h('backupRestore', (req: BackupRestoreRequest) => backupService!.restoreSnapshot(req))
  ipcMain.on('getResolvedTheme', (e) => {
    e.returnValue = resolvedTheme()
  })
  ipcMain.on('dump-append-done', (e, id: unknown, result: unknown) => {
    if (win && !win.isDestroyed() && e.sender === win.webContents) tabAppend.reply(id, result)
  })
  ipcMain.on('flushDone', () => {
    while (flushWaiters.length > 0) flushWaiters.shift()!()
  })
}

const electronSecretStore: SecretStore = {
  isAvailable: () => {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  },
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64'))
}

function flushRenderer(timeoutMs = 1500): Promise<void> {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs)
    flushWaiters.push(finish)
    win!.webContents.send('flush')
  })
}

// ---------- Schnell erfassen ----------

// Offers a captured entry to the main window's open tab first (dump-append / dump-append-done).
// No main window, destroyed or still loading → 'not-open', the service then writes the file.
const tabAppend = new TabAppendBridge((id, path, text) => {
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return false
  win.webContents.send('dump-append', id, path, text)
  return true
})

function createCapture(): void {
  const service = new CaptureService({
    config,
    vault: () => vault,
    index: () => dumpIndex,
    appendInOpenTab: (path, text) => tabAppend.request(path, text)
  })
  capture = createCaptureWindow(service, {
    background: TEST_MODE,
    quitting: () => quitting,
    backgroundColor: currentWindowBg,
    theme: resolvedTheme,
    transcribe: (wav) => transcribeAudio(wav, config.data.dictation)
  })
  if (TEST_MODE) (app as NodeJS.EventEmitter).on('hushmark-test-capture', () => capture?.open())
}

// Bilder aus dem Notizordner anzeigen: vault://local/<relativer Pfad>
function registerProtocol(): void {
  protocol.handle('vault', (req) => {
    try {
      const rel = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ''))
      const abs = vault.abs(rel)
      if (!IMAGE_EXT.has(extname(abs).toLowerCase()) || !existsSync(abs)) return new Response(null, { status: 404 })
      return net.fetch(pathToFileURL(abs).toString())
    } catch {
      return new Response(null, { status: 403 })
    }
  })
}

// ---------- Start / Beenden ----------

// Testmodus: eigener Notizordner + eigene Einstellungen (z. B. für automatische Oberflächentests)
if (process.env.HUSHMARK_TEST_DIR) {
  app.setPath('userData', join(process.env.HUSHMARK_TEST_DIR, 'userdata'))
}

function sendAppAction(event: AppActionEvent): void {
  if (!win || win.isDestroyed()) throw new Error('Main window is not available')
  if (win.webContents.isLoading()) {
    pendingAppActions.push(event)
    return
  }
  win.webContents.send('app-action', event)
}

function runAppAction(spec: string): PipeAck {
  return dispatchAction(spec, {
    openCapture: (listQuery) => {
      if (!capture) throw new Error('Quick capture is not available')
      capture.open(listQuery)
    },
    showMainWindow: () => {
      if (!win || win.isDestroyed()) throw new Error('Main window is not available')
      if (win.webContents.isLoading() && !win.isVisible()) {
        if (!pendingShowOnReady) {
          pendingShowOnReady = true
          win.once('ready-to-show', () => {
            pendingShowOnReady = false
            showWindow()
          })
        }
        return
      }
      showWindow()
    },
    sendToRenderer: sendAppAction,
    findOrCreateToday: () => vault.findOrCreateToday(),
    findOrCreateInbox: () => {
      const existing = dumpIndex.global()?.path
      if (existing) return { path: existing, created: false }
      const path = vault.createGlobalDumpList()
      dumpIndex.update([path])
      return { path, created: true }
    },
    onNoteCreated: (path) => {
      backlinkIndex.update([path])
      semanticIndex?.update([path])
    }
  })
}

{
  app.setAppUserModelId('ch.glm.hushmark')

  app.whenReady().then(async () => {
    const startupAction = parseActionArg(process.argv)
    singleInstance = await acquireSingleInstance({
      pipe: pipeNameForUserData(app.getPath('userData')),
      action: startupAction,
      onShow: showWindow,
      onAction: runAppAction
    })
    if (!singleInstance.acquired) {
      if (singleInstance.ack && !singleInstance.ack.ok) {
        console.error(singleInstance.ack.error)
        app.exit(1)
      } else {
        app.exit(0)
      }
      return
    }
    const testDir = process.env.HUSHMARK_TEST_DIR
    // Umzug von "Notizen" (v0.1.0): bestehender Notizordner + alte Einstellungen weiterverwenden
    const legacyVault = join(app.getPath('documents'), 'Notizen')
    const defaultVault = testDir
      ? join(testDir, 'vault')
      : existsSync(legacyVault)
        ? legacyVault
        : join(app.getPath('documents'), 'Hushmark')
    const legacyConfigDir = testDir ? undefined : join(app.getPath('appData'), 'Notizen')
    config = new ConfigStore(app.getPath('userData'), defaultVault, legacyConfigDir)
    nativeTheme.themeSource = normalizeTheme(config.data.ui.theme)
    nativeTheme.on('updated', syncTheme)
    openVault(config.data.vaultPath)
    backupService = new BackupService({
      getVaultRoot: () => vault.root,
      loadConfig: () => config.data.backup,
      saveConfig: (b) => {
        config.data.backup = b
        config.save()
      },
      secrets: electronSecretStore,
      onBeforeBackup: () => flushRenderer(1500),
      onConfigChanged: () => updateTrayMenu()
    })
    registerIpc()
    registerProtocol()
    createTray()
    initAutostart()
    createWindow(process.argv.includes('--hidden') || isCaptureAction(startupAction))
    createCapture()
    if (startupAction) {
      const res = runAppAction(startupAction)
      if (!res.ok) console.error(res.error)
    }
    if (!globalShortcut.register(CAPTURE_SHORTCUT, () => capture?.open())) {
      console.warn(`Kürzel ${CAPTURE_SHORTCUT} ist bereits belegt`)
    }
    // Laptop zuklappen / Bildschirm sperren: vorsorglich speichern
    powerMonitor.on('suspend', () => win?.webContents.send('flush'))
    powerMonitor.on('lock-screen', () => win?.webContents.send('flush'))
  })

  // Vor dem Beenden: Oberfläche speichert alles, optionales on-quit Backup (nicht blockierend), erst dann wirklich beenden
  app.on('before-quit', (e) => {
    quitting = true
    if (flushedForQuit) return
    e.preventDefault()
    if (quitFlushInProgress) return
    quitFlushInProgress = true
    void (async () => {
      try {
        await flushRenderer(2000)
        if (!sessionEnding && backupService?.isEnabled()) {
          await Promise.race([
            backupService.runOnQuitIfNeeded({ skipFlush: true }),
            new Promise((resolve) => setTimeout(resolve, 5000))
          ])
        }
      } catch {
        // Calm shutdown: never block app exit on backup failure
      } finally {
        flushedForQuit = true
        quitFlushInProgress = false
        app.quit()
      }
    })()
  })

  app.on('will-quit', () => {
    activeTidyAbort?.abort()
    activeTidyAbort = null
    backupService?.dispose()
    if (!config) return
    globalShortcut.unregisterAll()
    capture?.destroy()
    void singleInstance?.close()
    stopWatch?.()
    semanticIndex?.flushSync()
  })

  // Tray-App: Fenster zu heisst nicht App beenden
  app.on('window-all-closed', () => {
    /* bleibt im Tray */
  })
}
