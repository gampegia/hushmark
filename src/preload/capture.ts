// Bridge of the capture window. Sandboxed preload: imports nothing at runtime except electron,
// so the build cannot put a chunk shared with the main preload next to it.
import { contextBridge, ipcRenderer } from 'electron'
import type { CaptureApi, CaptureState } from '../shared/api'

const api: CaptureApi = {
  onShow: (cb) => void ipcRenderer.on('capture:show', (_e, s: CaptureState) => cb(s)),
  saveDraft: (text, list) => ipcRenderer.send('capture:draft', text, list),
  submit: (text, list) => ipcRenderer.invoke('capture:submit', text, list),
  cancel: () => ipcRenderer.send('capture:cancel'),
  hide: () => ipcRenderer.send('capture:hide')
}

contextBridge.exposeInMainWorld('capture', api)
