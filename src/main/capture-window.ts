// Quick capture window: created hidden at startup so Ctrl+Alt+N shows it at once. Never shows or
// focuses the main window. Closing hands focus back to the program the user came from.
import { BrowserWindow, ipcMain, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import type { TranscribeResult } from '../shared/api'
import type { ResolvedTheme } from '../shared/theme'
import type { CaptureService } from './capture-service'
import { MAX_AUDIO_BYTES } from './dictation'

/** Content size of the capture page (Task 8 layout: 54 px input row + 42 px chooser row). */
export const CAPTURE_SIZE = { width: 560, height: 96 }

/** Background mode puts the window here, outside every display. */
export const OFFSCREEN_X = -10000

export interface CaptureWindow {
  open(listQuery?: string): void
  setBackgroundColor(color: string): void
  setTheme(theme: ResolvedTheme): void
  destroy(): void
}

export interface CaptureWindowOptions {
  /**
   * Automated tests: never take OS focus from the user's active program. Not topmost, opened
   * off-screen with showInactive(), no focus(), no blur().
   */
  background?: boolean
  /** True once the app quits: then a window close is not turned into a hide (it would block the quit). */
  quitting?: () => boolean
  /** Returns the current window background hex so creation and recreation never flash the wrong theme. */
  backgroundColor?: () => string
  /** Returns the current resolved theme so the capture page stays in sync on open. */
  theme?: () => ResolvedTheme
  /** Local speech-to-text handler for recorded 16 kHz mono WAV bytes. */
  transcribe?: (wav: Uint8Array) => Promise<TranscribeResult>
}

type Service = Pick<CaptureService, 'state' | 'saveDraft' | 'discard' | 'submit'>

const CHANNELS = ['capture:draft', 'capture:cancel', 'capture:hide'] as const

export function centerIn(area: Rectangle, size: { width: number; height: number }): { x: number; y: number } {
  return {
    x: Math.round(area.x + (area.width - size.width) / 2),
    y: Math.round(area.y + (area.height - size.height) / 2)
  }
}

export function createCaptureWindow(
  service: Service,
  opts: CaptureWindowOptions = { background: !!process.env.HUSHMARK_TEST_DIR }
): CaptureWindow {
  const background = !!opts.background
  let win: BrowserWindow | null = null
  let pendingOpen = false
  let pendingListQuery: string | undefined
  let destroyed = false
  // Counts present() calls: a slow submit's ok must not hide a window the user opened again (I2)
  let opens = 0
  const quitting = opts.quitting ?? (() => false)

  function make(): BrowserWindow {
    const w = new BrowserWindow({
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: !background,
      ...CAPTURE_SIZE,
      useContentSize: true,
      title: 'Schnell erfassen',
      backgroundColor: opts.backgroundColor?.() ?? '#ffffff',
      webPreferences: {
        preload: join(__dirname, '../preload/capture.js'),
        contextIsolation: true,
        sandbox: true,
        spellcheck: true,
        backgroundThrottling: false
      }
    })
    // Same rules as the main window: no navigation, no new windows.
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    // Grant microphone access strictly to the active capture window.
    w.webContents.session?.setPermissionRequestHandler((webContents, permission, callback) => {
      callback(!!win && !win.isDestroyed() && webContents === win.webContents && permission === 'media')
    })
    // User clicked elsewhere: just hide. The renderer has saved the draft on its own blur.
    w.on('blur', () => {
      if (!w.isDestroyed() && w.isVisible()) w.hide()
    })
    // Alt+F4: hide instead of destroying, like a click away. The hide fires the renderer's blur,
    // which saves the draft while the window still exists, and the next open stays fast.
    w.on('close', (e) => {
      if (quitting() || destroyed) return
      e.preventDefault()
      if (win === w) close()
    })
    w.on('closed', () => {
      if (win === w) win = null
      pendingOpen = false
      pendingListQuery = undefined
    })
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}/capture.html`)
    else void w.loadFile(join(__dirname, '../renderer/capture.html'))
    return w
  }

  function present(w: BrowserWindow, listQuery?: string): void {
    if (w.isDestroyed()) return
    opens++
    if (opts.theme) w.webContents.send('theme-changed', opts.theme())
    w.webContents.send('capture:show', listQuery !== undefined ? service.state(listQuery) : service.state())
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const { x, y } = centerIn(area, CAPTURE_SIZE)
    if (background) {
      w.setBounds({ x: OFFSCREEN_X, y, ...CAPTURE_SIZE })
      w.showInactive()
      return
    }
    w.setAlwaysOnTop(true) // removed again on close (F-M4)
    w.setBounds({ x, y, ...CAPTURE_SIZE })
    w.show()
    w.focus()
  }

  /**
   * On Windows blur() activates the next window in z-order: the program the user came from.
   * Not topmost first, else the next window can be another topmost one (taskbar). An unfocused
   * window is not blurred: that would activate some unrelated window.
   */
  function close(): void {
    if (!win || win.isDestroyed()) return
    if (!background) {
      win.setAlwaysOnTop(false)
      if (win.isFocused()) win.blur()
    }
    win.hide()
  }

  const fromCapture = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
    !!win && !win.isDestroyed() && e.sender === win.webContents

  // Only reachable from our own renderer, but a throw inside ipcMain.on is an uncaught main exception
  const strings = (ch: string, text: unknown, list: unknown): boolean => {
    if (typeof text === 'string' && typeof list === 'string') return true
    console.warn(`${ch}: text and list must be strings`)
    return false
  }

  ipcMain.on('capture:draft', (e, text: unknown, list: unknown) => {
    if (fromCapture(e) && strings('capture:draft', text, list)) service.saveDraft(text as string, list as string)
  })
  ipcMain.on('capture:cancel', (e) => {
    if (!fromCapture(e)) return
    service.discard()
    close()
  })
  // Hide without discarding (Esc in a reopened window while an earlier submit is still pending).
  ipcMain.on('capture:hide', (e) => {
    if (fromCapture(e)) close()
  })
  ipcMain.handle('capture:submit', async (e, text: unknown, list: unknown) => {
    if (!fromCapture(e)) throw new Error('capture:submit from an unknown sender')
    if (!strings('capture:submit', text, list)) throw new Error('capture:submit with invalid arguments')
    const at = opens
    const r = await service.submit(text as string, list as string)
    // Reopened while the submit was pending: the user is typing a new thought, leave the window be
    if (r.ok && opens === at) close()
    return r
  })
  ipcMain.handle('capture:transcribe', async (e, wavBytes: unknown): Promise<TranscribeResult> => {
    if (!fromCapture(e)) throw new Error('capture:transcribe from an unknown sender')
    if (!(wavBytes instanceof Uint8Array)) throw new Error('capture:transcribe expects Uint8Array')
    if (wavBytes.byteLength === 0) return { ok: false, error: 'Keine Aufnahme vorhanden.' }
    if (wavBytes.byteLength > MAX_AUDIO_BYTES) return { ok: false, error: 'Aufnahme zu groß (max. 10 MB).' }
    if (!opts.transcribe) return { ok: false, error: 'Diktat ist nicht eingerichtet.' }
    return opts.transcribe(wavBytes)
  })

  win = make()

  return {
    open(listQuery?: string) {
      if (destroyed) return
      if (!win || win.isDestroyed()) win = make()
      const w = win
      if (w.isVisible()) {
        if (!background) w.focus()
        return
      }
      if (w.webContents.isLoading()) {
        pendingListQuery = listQuery
        if (pendingOpen) return
        pendingOpen = true
        w.webContents.once('did-finish-load', () => {
          pendingOpen = false
          const query = pendingListQuery
          pendingListQuery = undefined
          if (win === w) present(w, query)
        })
        return
      }
      present(w, listQuery)
    },
    setBackgroundColor(color: string) {
      if (win && !win.isDestroyed()) win.setBackgroundColor(color)
    },
    setTheme(theme: ResolvedTheme) {
      if (win && !win.isDestroyed()) win.webContents.send('theme-changed', theme)
    },
    destroy() {
      destroyed = true
      for (const ch of CHANNELS) ipcMain.removeAllListeners(ch)
      ipcMain.removeHandler('capture:submit')
      ipcMain.removeHandler('capture:transcribe')
      if (win && !win.isDestroyed()) win.destroy()
      win = null
    }
  }
}
