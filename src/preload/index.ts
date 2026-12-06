// Brücke zwischen Oberfläche und Main-Prozess. Die Oberfläche hat KEINEN direkten Dateizugriff.
import { contextBridge, ipcRenderer } from 'electron'
import type { AppActionEvent, NotesApi, TabAppendResult } from '../shared/api'
import type { ResolvedTheme } from '../shared/theme'

// Apply resolved theme before first paint and keep it synced on live nativeTheme updates.
let currentResolved: ResolvedTheme = 'light'
let observer: MutationObserver | null = null
let domListenerAdded = false
const syncHtmlTheme = (): boolean => {
  if (!document.documentElement) return false
  document.documentElement.dataset.theme = currentResolved
  observer?.disconnect()
  observer = null
  return true
}
const applyTheme = (resolved: ResolvedTheme): void => {
  currentResolved = resolved
  if (syncHtmlTheme()) return
  if (!observer && typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    observer = new MutationObserver(() => {
      syncHtmlTheme()
    })
    observer.observe(document, { childList: true })
  }
  if (!domListenerAdded) {
    domListenerAdded = true
    window.addEventListener(
      'DOMContentLoaded',
      () => {
        syncHtmlTheme()
      },
      { once: true }
    )
  }
}
applyTheme(ipcRenderer.sendSync('getResolvedTheme') as ResolvedTheme)
ipcRenderer.on('theme-changed', (_e, resolved: ResolvedTheme) => applyTheme(resolved))

const invoke =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args)

const api: NotesApi = {
  getVault: invoke('getVault') as NotesApi['getVault'],
  chooseVault: invoke('chooseVault') as NotesApi['chooseVault'],
  listTree: invoke('listTree') as NotesApi['listTree'],
  readNote: invoke('readNote') as NotesApi['readNote'],
  saveNote: invoke('saveNote') as NotesApi['saveNote'],
  saveNoteSync: (req) => ipcRenderer.sendSync('saveNoteSync', req),
  setTitle: invoke('setTitle') as NotesApi['setTitle'],
  createNote: invoke('createNote') as NotesApi['createNote'],
  createFolder: invoke('createFolder') as NotesApi['createFolder'],
  createDumpList: invoke('createDumpList') as NotesApi['createDumpList'],
  isDumpList: invoke('isDumpList') as NotesApi['isDumpList'],
  previewTidyDump: invoke('previewTidyDump') as NotesApi['previewTidyDump'],
  cancelTidyDump: invoke('cancelTidyDump') as NotesApi['cancelTidyDump'],
  applyTidyDump: invoke('applyTidyDump') as NotesApi['applyTidyDump'],
  renameFolder: invoke('renameFolder') as NotesApi['renameFolder'],
  move: invoke('move') as NotesApi['move'],
  trash: invoke('trash') as NotesApi['trash'],
  countNotes: invoke('countNotes') as NotesApi['countNotes'],
  saveImage: invoke('saveImage') as NotesApi['saveImage'],
  listTemplates: invoke('listTemplates') as NotesApi['listTemplates'],
  createTemplate: invoke('createTemplate') as NotesApi['createTemplate'],
  search: invoke('search') as NotesApi['search'],
  semanticSearch: invoke('semanticSearch') as NotesApi['semanticSearch'],
  backlinks: invoke('backlinks') as NotesApi['backlinks'],
  exportNote: invoke('exportNote') as NotesApi['exportNote'],
  exportFolder: invoke('exportFolder') as NotesApi['exportFolder'],
  findById: invoke('findById') as NotesApi['findById'],
  resolveNotes: invoke('resolveNotes') as NotesApi['resolveNotes'],
  noteId: invoke('noteId') as NotesApi['noteId'],
  reveal: invoke('reveal') as NotesApi['reveal'],
  openExternal: invoke('openExternal') as NotesApi['openExternal'],
  openCapture: invoke('openCapture') as NotesApi['openCapture'],
  getAutostart: invoke('getAutostart') as NotesApi['getAutostart'],
  setAutostart: invoke('setAutostart') as NotesApi['setAutostart'],
  loadState: invoke('loadState') as NotesApi['loadState'],
  saveState: invoke('saveState') as NotesApi['saveState'],
  setTheme: invoke('setTheme') as NotesApi['setTheme'],
  getSettings: invoke('getSettings') as NotesApi['getSettings'],
  setDictationConfig: invoke('setDictationConfig') as NotesApi['setDictationConfig'],
  backupGetState: invoke('backupGetState') as NotesApi['backupGetState'],
  backupSaveConfig: invoke('backupSaveConfig') as NotesApi['backupSaveConfig'],
  backupPickFolder: invoke('backupPickFolder') as NotesApi['backupPickFolder'],
  backupPickRestoreFolder: invoke('backupPickRestoreFolder') as NotesApi['backupPickRestoreFolder'],
  backupTestConnection: invoke('backupTestConnection') as NotesApi['backupTestConnection'],
  backupRunNow: invoke('backupRunNow') as NotesApi['backupRunNow'],
  backupListSnapshots: invoke('backupListSnapshots') as NotesApi['backupListSnapshots'],
  backupVerifyLatest: invoke('backupVerifyLatest') as NotesApi['backupVerifyLatest'],
  backupRestore: invoke('backupRestore') as NotesApi['backupRestore'],
  flushDone: () => ipcRenderer.send('flushDone'),
  onTreeChanged: (cb) => void ipcRenderer.on('tree-changed', () => cb()),
  onExternalChange: (cb) => void ipcRenderer.on('external-change', (_e, p: string) => cb(p)),
  onFlushRequest: (cb) => void ipcRenderer.on('flush', () => cb()),
  onOpenNote: (cb) => void ipcRenderer.on('open-note', (_e, n) => cb(n)),
  onAppAction: (cb) => void ipcRenderer.on('app-action', (_e, action: AppActionEvent) => cb(action)),
  onDumpAppend: (cb) =>
    void ipcRenderer.on('dump-append', (_e, id: number, path: string, text: string) => {
      // A throwing callback may already have put the entry into a tab: never answer not-open then
      const reply = (r: TabAppendResult) => ipcRenderer.send('dump-append-done', id, r)
      Promise.resolve()
        .then(() => cb(path, text))
        .then(reply, () => reply('save-failed'))
    })
}

contextBridge.exposeInMainWorld('api', api)
