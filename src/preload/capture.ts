// Bridge of the capture window. Sandboxed preload: imports nothing at runtime except electron,
// so the build cannot put a chunk shared with the main preload next to it.
import { contextBridge, ipcRenderer } from 'electron'
import type { CaptureApi, CaptureState } from '../shared/api'
import type { ResolvedTheme } from '../shared/theme'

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

const api: CaptureApi = {
  onShow: (cb) => void ipcRenderer.on('capture:show', (_e, s: CaptureState) => cb(s)),
  saveDraft: (text, list) => ipcRenderer.send('capture:draft', text, list),
  submit: (text, list) => ipcRenderer.invoke('capture:submit', text, list),
  transcribe: (wavBytes) => ipcRenderer.invoke('capture:transcribe', wavBytes),
  cancel: () => ipcRenderer.send('capture:cancel'),
  hide: () => ipcRenderer.send('capture:hide')
}

contextBridge.exposeInMainWorld('capture', api)
