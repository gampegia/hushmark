import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureState, SubmitResult } from '../src/shared/api'

// Fake Electron: just enough BrowserWindow / ipcMain / screen for the capture window glue.
const h = vi.hoisted(() => {
  const state = {
    windows: [] as any[],
    handlers: new Map<string, (...a: any[]) => unknown>(),
    listeners: new Map<string, (...a: any[]) => void>(),
    cursor: { x: 2500, y: 300 },
    workArea: { x: 1920, y: 0, width: 1920, height: 1040 }
  }
  return { state }
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeWebContents extends EventEmitter {
    loading = true
    send = vi.fn()
    setWindowOpenHandler = vi.fn()
    isLoading = () => this.loading
    session = {
      permissionHandler: null as ((wc: unknown, perm: string, cb: (allow: boolean) => void) => void) | null,
      setPermissionRequestHandler(fn: (wc: unknown, perm: string, cb: (allow: boolean) => void) => void) {
        this.permissionHandler = fn
      }
    }
  }
  class FakeBrowserWindow extends EventEmitter {
    opts: any
    webContents = new FakeWebContents()
    visible = false
    focused = false
    destroyed = false
    calls: string[] = []
    constructor(opts: any) {
      super()
      this.opts = opts
      h.state.windows.push(this)
    }
    isVisible = () => this.visible
    isFocused = () => this.focused
    isDestroyed = () => this.destroyed
    loadURL = vi.fn()
    loadFile = vi.fn()
    setBounds = vi.fn((b: any) => this.calls.push(`setBounds ${b.x},${b.y},${b.width}x${b.height}`))
    setAlwaysOnTop = vi.fn((on: boolean) => this.calls.push(`setAlwaysOnTop ${on}`))
    setBackgroundColor = vi.fn((color: string) => this.calls.push(`setBackgroundColor ${color}`))
    show = vi.fn(() => {
      this.calls.push('show')
      this.visible = true
    })
    showInactive = vi.fn(() => {
      this.calls.push('showInactive')
      this.visible = true
    })
    focus = vi.fn(() => {
      this.calls.push('focus')
      this.focused = true
    })
    blur = vi.fn(() => {
      this.calls.push('blur')
      this.focused = false
    })
    hide = vi.fn(() => {
      this.calls.push('hide')
      this.visible = false
      this.focused = false
    })
    moveTop = vi.fn(() => this.calls.push('moveTop'))
    destroy = vi.fn(() => {
      this.destroyed = true
      this.emit('closed')
    })
  }
  const ipcMain = {
    on: (ch: string, fn: any) => h.state.listeners.set(ch, fn),
    handle: (ch: string, fn: any) => h.state.handlers.set(ch, fn),
    removeHandler: (ch: string) => h.state.handlers.delete(ch),
    removeAllListeners: (ch: string) => h.state.listeners.delete(ch)
  }
  const screen = {
    getCursorScreenPoint: () => h.state.cursor,
    getDisplayNearestPoint: () => ({ workArea: h.state.workArea })
  }
  return { BrowserWindow: FakeBrowserWindow, ipcMain, screen }
})

const { CAPTURE_SIZE, OFFSCREEN_X, centerIn, createCaptureWindow } = await import('../src/main/capture-window')

const STATE: CaptureState = { lists: [{ key: '', label: 'Allgemein' }], selected: 0, text: '' }

function fakeService() {
  return {
    state: vi.fn(() => STATE),
    saveDraft: vi.fn(),
    discard: vi.fn(),
    submit: vi.fn(async (): Promise<SubmitResult> => ({ ok: true }))
  }
}

const win = () => h.state.windows[h.state.windows.length - 1]
const send = (ch: string, sender: unknown, ...args: unknown[]) => h.state.listeners.get(ch)!({ sender }, ...args)
const invoke = (ch: string, sender: unknown, ...args: unknown[]) => h.state.handlers.get(ch)!({ sender }, ...args)
const loaded = (w: any) => {
  w.webContents.loading = false
  w.webContents.emit('did-finish-load')
}

beforeEach(() => {
  h.state.windows.length = 0
  h.state.handlers.clear()
  h.state.listeners.clear()
})

describe('centerIn', () => {
  it('centres the size in the work area, rounded to whole pixels', () => {
    expect(centerIn({ x: 1920, y: 0, width: 1920, height: 1040 }, { width: 560, height: 96 })).toEqual({
      x: 1920 + 680,
      y: 472
    })
    expect(centerIn({ x: 0, y: 0, width: 1365, height: 767 }, { width: 560, height: 96 })).toEqual({ x: 403, y: 336 })
  })
})

describe('createCaptureWindow', () => {
  it('creates the window hidden, frameless, topmost and 560 x 96 content size', () => {
    createCaptureWindow(fakeService(), { background: false })
    const o = win().opts
    expect(CAPTURE_SIZE).toEqual({ width: 560, height: 96 })
    expect(o).toMatchObject({
      show: false,
      frame: false,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      width: 560,
      height: 96,
      useContentSize: true
    })
    expect(o.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, backgroundThrottling: false })
    expect(o.webPreferences.preload).toMatch(/preload[\\/]capture\.js$/)
  })

  it('open: sends the state, centres on the display under the mouse, then shows and focuses', () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    expect(w.webContents.send).toHaveBeenCalledWith('capture:show', STATE)
    expect(w.calls).toEqual(['setAlwaysOnTop true', 'setBounds 2600,472,560x96', 'show', 'focus'])
  })

  it('open(listQuery) forwards listQuery to service.state both immediately and after did-finish-load', () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    c.open('Work')
    loaded(w)
    expect(s.state).toHaveBeenCalledWith('Work')
    w.emit('blur')
    c.open('Inbox')
    expect(s.state).toHaveBeenCalledWith('Inbox')
  })

  it('open while the page is still loading waits for did-finish-load, once', () => {
    const c = createCaptureWindow(fakeService(), { background: false })
    const w = win()
    c.open()
    c.open()
    expect(w.show).not.toHaveBeenCalled()
    loaded(w)
    expect(w.show).toHaveBeenCalledTimes(1)
    expect(w.webContents.send).toHaveBeenCalledTimes(1)
  })

  it('open when already visible only focuses', () => {
    const c = createCaptureWindow(fakeService(), { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    w.webContents.send.mockClear()
    c.open()
    expect(w.calls).toEqual(['focus'])
    expect(w.webContents.send).not.toHaveBeenCalled()
  })

  it('cancel discards and closes: not topmost, blur, hide', () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    send('capture:cancel', w.webContents)
    expect(s.discard).toHaveBeenCalledTimes(1)
    expect(w.calls).toEqual(['setAlwaysOnTop false', 'blur', 'hide'])
  })

  it('hide closes the same way but keeps the draft', () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    send('capture:hide', w.webContents)
    expect(s.discard).not.toHaveBeenCalled()
    expect(w.calls).toEqual(['setAlwaysOnTop false', 'blur', 'hide'])
  })

  it('does not blur a window that has no focus (blur would activate a random window)', () => {
    const c = createCaptureWindow(fakeService(), { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.focused = false
    w.calls.length = 0
    send('capture:cancel', w.webContents)
    expect(w.calls).toEqual(['setAlwaysOnTop false', 'hide'])
  })

  it('draft goes to saveDraft', () => {
    const s = fakeService()
    createCaptureWindow(s, { background: false })
    send('capture:draft', win().webContents, 'Idee', 'P/Dump.md')
    expect(s.saveDraft).toHaveBeenCalledWith('Idee', 'P/Dump.md')
  })

  it('submit ok closes the window before returning the result', async () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    const r = await invoke('capture:submit', w.webContents, 'Idee', '')
    expect(s.submit).toHaveBeenCalledWith('Idee', '')
    expect(r).toEqual({ ok: true })
    expect(w.calls).toEqual(['setAlwaysOnTop false', 'blur', 'hide'])
  })

  it('submit error keeps the window open and returns the error', async () => {
    const s = fakeService()
    s.submit.mockResolvedValueOnce({ ok: false, error: 'kaputt' })
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    expect(await invoke('capture:submit', w.webContents, 'Idee', '')).toEqual({ ok: false, error: 'kaputt' })
    expect(w.calls).toEqual([])
    expect(w.visible).toBe(true)
  })

  it('ignores every capture channel from another sender', async () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    const other = new EventEmitter()
    send('capture:draft', other, 'x', '')
    send('capture:cancel', other)
    send('capture:hide', other)
    await expect(invoke('capture:submit', other, 'x', '')).rejects.toThrow()
    expect(s.saveDraft).not.toHaveBeenCalled()
    expect(s.discard).not.toHaveBeenCalled()
    expect(s.submit).not.toHaveBeenCalled()
    expect(w.calls).toEqual([])
  })

  it('the window blur event (user clicked elsewhere) only hides', () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    w.emit('blur')
    expect(w.calls).toEqual(['hide'])
    expect(s.discard).not.toHaveBeenCalled()
  })

  it('a destroyed window is created again on the next open', () => {
    const c = createCaptureWindow(fakeService(), { background: false })
    const first = win()
    loaded(first)
    first.destroy()
    c.open()
    const second = win()
    expect(second).not.toBe(first)
    loaded(second)
    expect(second.show).toHaveBeenCalledTimes(1)
    expect(second.webContents.send).toHaveBeenCalledWith('capture:show', STATE)
  })

  it('a slow submit whose ok arrives after the window was opened again does not hide it (I2)', async () => {
    const s = fakeService()
    let finish!: (r: SubmitResult) => void
    s.submit.mockImplementationOnce(() => new Promise<SubmitResult>((res) => (finish = res)))
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    const pending = invoke('capture:submit', w.webContents, 'Idee', '')
    w.emit('blur') // user clicked away
    c.open() // and pressed Ctrl+Alt+N again
    w.calls.length = 0
    finish({ ok: true })
    expect(await pending).toEqual({ ok: true })
    expect(w.calls).toEqual([])
    expect(w.visible).toBe(true)
  })

  it('a submit ok still closes when the window was not opened again meanwhile', async () => {
    const s = fakeService()
    let finish!: (r: SubmitResult) => void
    s.submit.mockImplementationOnce(() => new Promise<SubmitResult>((res) => (finish = res)))
    const c = createCaptureWindow(s, { background: false })
    const w = win()
    loaded(w)
    c.open()
    const pending = invoke('capture:submit', w.webContents, 'Idee', '')
    c.open() // already visible: only focuses, not a new open
    finish({ ok: true })
    await pending
    expect(w.visible).toBe(false)
  })

  it('ignores capture IPC with non-string arguments instead of throwing (M1)', async () => {
    const s = fakeService()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const c = createCaptureWindow(s, { background: false })
      const w = win()
      loaded(w)
      c.open()
      w.calls.length = 0
      expect(() => send('capture:draft', w.webContents, 42, '')).not.toThrow()
      expect(() => send('capture:draft', w.webContents, 'x', null)).not.toThrow()
      await expect(invoke('capture:submit', w.webContents, { t: 1 }, '')).rejects.toThrow()
      await expect(invoke('capture:submit', w.webContents, 'x', 7)).rejects.toThrow()
      expect(s.saveDraft).not.toHaveBeenCalled()
      expect(s.submit).not.toHaveBeenCalled()
      expect(w.calls).toEqual([])
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('Alt+F4 hides the window instead of destroying it (M3)', () => {
    const s = fakeService()
    const c = createCaptureWindow(s, { background: false, quitting: () => false })
    const w = win()
    loaded(w)
    c.open()
    w.calls.length = 0
    const e = { preventDefault: vi.fn() }
    w.emit('close', e)
    expect(e.preventDefault).toHaveBeenCalled()
    expect(w.calls).toEqual(['setAlwaysOnTop false', 'blur', 'hide'])
    expect(s.discard).not.toHaveBeenCalled()
    // the next open reuses the loaded window
    c.open()
    expect(h.state.windows).toHaveLength(1)
    expect(w.show).toHaveBeenCalledTimes(2)
  })

  it('while the app quits, close is not blocked (M3)', () => {
    let quitting = false
    const c = createCaptureWindow(fakeService(), { background: false, quitting: () => quitting })
    const w = win()
    loaded(w)
    c.open()
    quitting = true
    const e = { preventDefault: vi.fn() }
    w.emit('close', e)
    expect(e.preventDefault).not.toHaveBeenCalled()
  })

  it('destroy removes the IPC handlers and the window', () => {
    const c = createCaptureWindow(fakeService(), { background: false })
    const w = win()
    c.destroy()
    expect(w.destroyed).toBe(true)
    expect(h.state.handlers.size).toBe(0)
    expect(h.state.listeners.size).toBe(0)
    c.open()
    expect(h.state.windows).toHaveLength(1)
  })

  it('uses dynamic backgroundColor option on creation/recreation and updates live via setBackgroundColor', () => {
    let bg = '#181a1f'
    const c = createCaptureWindow(fakeService(), { background: false, backgroundColor: () => bg })
    const first = win()
    expect(first.opts.backgroundColor).toBe('#181a1f')
    c.setBackgroundColor('#ffffff')
    expect(first.setBackgroundColor).toHaveBeenCalledWith('#ffffff')
    bg = '#ffffff'
    first.destroy()
    c.setBackgroundColor('#181a1f')
    expect(first.setBackgroundColor).toHaveBeenCalledTimes(1)
    c.open()
    const second = win()
    expect(second.opts.backgroundColor).toBe('#ffffff')
  })

  it('forwards theme updates via setTheme and syncs current theme on open', () => {
    let current: 'light' | 'dark' = 'dark'
    const c = createCaptureWindow(fakeService(), { background: false, theme: () => current })
    const w = win()
    loaded(w)
    c.open()
    expect(w.webContents.send).toHaveBeenNthCalledWith(1, 'theme-changed', 'dark')
    expect(w.webContents.send).toHaveBeenNthCalledWith(2, 'capture:show', STATE)
    current = 'light'
    c.setTheme('light')
    expect(w.webContents.send).toHaveBeenLastCalledWith('theme-changed', 'light')
    w.destroy()
    const count = w.webContents.send.mock.calls.length
    c.setTheme('dark')
    expect(w.webContents.send).toHaveBeenCalledTimes(count)
  })

  describe('background mode (automated tests): never takes OS focus', () => {
    it('is not topmost and opens off-screen with showInactive, no focus', () => {
      const c = createCaptureWindow(fakeService(), { background: true })
      const w = win()
      expect(w.opts.alwaysOnTop).toBe(false)
      loaded(w)
      c.open()
      expect(w.calls).toEqual([`setBounds ${OFFSCREEN_X},472,560x96`, 'showInactive'])
      expect(w.webContents.send).toHaveBeenCalledWith('capture:show', STATE)
      c.open()
      expect(w.calls).toEqual([`setBounds ${OFFSCREEN_X},472,560x96`, 'showInactive'])
    })

    it('closes with hide only', async () => {
      const c = createCaptureWindow(fakeService(), { background: true })
      const w = win()
      loaded(w)
      c.open()
      w.calls.length = 0
      await invoke('capture:submit', w.webContents, 'Idee', '')
      expect(w.calls).toEqual(['hide'])
    })
  })

  describe('dictation permission and IPC', () => {
    it('grants media permission strictly to the capture webContents', () => {
      const c = createCaptureWindow(fakeService(), { background: false })
      const w = win()
      const handler = w.webContents.session.permissionHandler
      expect(handler).toBeTypeOf('function')

      const cb = vi.fn()
      handler!(w.webContents, 'media', cb)
      expect(cb).toHaveBeenLastCalledWith(true)

      handler!(w.webContents, 'notifications', cb)
      expect(cb).toHaveBeenLastCalledWith(false)

      handler!(new EventEmitter(), 'media', cb)
      expect(cb).toHaveBeenLastCalledWith(false)

      c.destroy()
      handler!(w.webContents, 'media', cb)
      expect(cb).toHaveBeenLastCalledWith(false)
    })

    it('gates capture:transcribe by sender and 10 MB cap and forwards valid WAV bytes', async () => {
      const transcribe = vi.fn(async () => ({ ok: true as const, text: 'Diktierter Text' }))
      createCaptureWindow(fakeService(), { background: false, transcribe })
      const w = win()
      const other = new EventEmitter()

      await expect(invoke('capture:transcribe', other, new Uint8Array([1, 2]))).rejects.toThrow()
      await expect(invoke('capture:transcribe', w.webContents, 'not-bytes')).rejects.toThrow()
      expect(await invoke('capture:transcribe', w.webContents, new Uint8Array(0))).toEqual({
        ok: false,
        error: 'Keine Aufnahme vorhanden.'
      })
      expect(await invoke('capture:transcribe', w.webContents, new Uint8Array(10 * 1024 * 1024 + 1))).toEqual({
        ok: false,
        error: 'Aufnahme zu groß (max. 10 MB).'
      })

      const wav = new Uint8Array([82, 73, 70, 70])
      expect(await invoke('capture:transcribe', w.webContents, wav)).toEqual({ ok: true, text: 'Diktierter Text' })
      expect(transcribe).toHaveBeenCalledWith(wav)
    })
  })
})
