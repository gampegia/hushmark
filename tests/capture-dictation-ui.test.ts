// @vitest-environment happy-dom
// Quick Capture dictation UI: mic button, Ctrl+M, state machine, caret insertion, blur cleanup.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureApi, TranscribeResult } from '../src/shared/api'
import { createAudioRecorder, type ActiveRecording, type AudioRecorder } from '../src/renderer/src/capture/audio-recorder'
import { CaptureView, DRAFT_DELAY, keyAction } from '../src/renderer/src/capture/capture-view'

const html = readFileSync(resolve(__dirname, '../src/renderer/capture.html'), 'utf8')
const markup = new DOMParser().parseFromString(html, 'text/html').getElementById('capture')!.outerHTML

const state = {
  lists: [{ key: '', label: 'Allgemein' }],
  selected: 0,
  text: ''
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('CaptureView dictation UI', () => {
  let api: {
    onShow: ReturnType<typeof vi.fn>
    saveDraft: ReturnType<typeof vi.fn>
    submit: ReturnType<typeof vi.fn>
    transcribe: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
    hide: ReturnType<typeof vi.fn>
  }
  let recorder: AudioRecorder
  let startMock: ReturnType<typeof vi.fn<() => Promise<ActiveRecording>>>
  let activeRec: {
    stop: ReturnType<typeof vi.fn<() => Promise<Uint8Array>>>
    cancel: ReturnType<typeof vi.fn<() => void>>
  }
  let view: CaptureView
  let input: HTMLInputElement
  let mic: HTMLButtonElement
  let alert: HTMLElement

  const key = (k: string, opts: { ctrlKey?: boolean; shiftKey?: boolean; isComposing?: boolean } = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts })
    input.dispatchEvent(e)
    return e
  }

  beforeEach(() => {
    document.body.innerHTML = markup
    api = {
      onShow: vi.fn(),
      saveDraft: vi.fn(),
      submit: vi.fn(async () => ({ ok: true as const })),
      transcribe: vi.fn(async (): Promise<TranscribeResult> => ({ ok: true, text: 'Diktat' })),
      cancel: vi.fn(),
      hide: vi.fn()
    }
    activeRec = {
      stop: vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([82, 73, 70, 70, 0, 0])),
      cancel: vi.fn<() => void>()
    }
    startMock = vi.fn<() => Promise<ActiveRecording>>(async () => activeRec)
    recorder = { start: startMock }
    view = new CaptureView(document.getElementById('capture')!, api as unknown as CaptureApi, recorder)
    input = document.getElementById('capture-input') as HTMLInputElement
    mic = document.getElementById('capture-mic') as HTMLButtonElement
    alert = document.querySelector('[role="alert"]') as HTMLElement
    view.show(state)
  })

  afterEach(() => {
    view.dispose()
    vi.useRealTimers()
  })

  it('renders #capture-mic inside .capture-input-row with required accessibility attributes and keeps focus', () => {
    expect(document.querySelector('.capture-input-row #capture-input')).toBe(input)
    expect(document.querySelector('.capture-input-row #capture-mic')).toBe(mic)
    expect(mic.tabIndex).toBe(-1)
    expect(mic.getAttribute('aria-label')).toBe('Diktieren (Ctrl+M)')
    expect(mic.getAttribute('aria-pressed')).toBe('false')

    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    mic.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    mic.click()
    expect(document.activeElement).toBe(input)
  })

  it('maps Ctrl+M to dictate without interfering with other modifiers', () => {
    expect(keyAction({ key: 'm', shiftKey: false, ctrlKey: true })).toBe('dictate')
    expect(keyAction({ key: 'M', shiftKey: false, ctrlKey: true })).toBe('dictate')
    expect(keyAction({ key: 'm', shiftKey: true, ctrlKey: true })).toBeNull()
    expect(keyAction({ key: 'm', shiftKey: false, ctrlKey: true, altKey: true })).toBeNull()
    expect(keyAction({ key: 'm', shiftKey: false, ctrlKey: true, isComposing: true })).toBeNull()
  })

  it('Ctrl+M toggles recording and inserts transcript at caret with smart spacing and draft save', async () => {
    vi.useFakeTimers()
    input.value = 'HalloWelt'
    input.setSelectionRange(5, 5)

    const tr = deferred<TranscribeResult>()
    api.transcribe.mockReturnValue(tr.promise)

    const e = key('m', { ctrlKey: true })
    expect(e.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))
    expect(mic.getAttribute('aria-pressed')).toBe('true')

    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('transcribing'))
    expect(mic.disabled).toBe(true)
    expect(mic.getAttribute('aria-pressed')).toBe('false')
    expect(api.transcribe).toHaveBeenCalledTimes(1)

    tr.resolve({ ok: true, text: 'schöne' })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('idle'))
    expect(mic.disabled).toBe(false)
    expect(input.value).toBe('Hallo schöne Welt')
    expect(input.selectionStart).toBe('Hallo schöne'.length)
    expect(document.activeElement).toBe(input)

    vi.advanceTimersByTime(DRAFT_DELAY)
    expect(api.saveDraft).toHaveBeenCalledWith('Hallo schöne Welt', '')
  })

  it('Enter while recording stops and transcribes instead of submitting or closing', async () => {
    api.transcribe.mockResolvedValue({ ok: true, text: 'Einkaufen' })
    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))

    key('Enter')
    expect(api.submit).not.toHaveBeenCalled()
    expect(api.cancel).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(input.value).toBe('Einkaufen'))
    expect(mic.dataset.state).toBe('idle')
  })

  it('Enter while transcribing does not blindly submit', async () => {
    const tr = deferred<TranscribeResult>()
    api.transcribe.mockReturnValue(tr.promise)
    input.value = 'Vorher'

    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))
    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('transcribing'))

    key('Enter')
    expect(api.submit).not.toHaveBeenCalled()

    tr.resolve({ ok: true, text: 'danach' })
    await vi.waitFor(() => expect(input.value).toBe('Vorher danach'))
  })

  it('Esc while recording cancels without closing and keeps existing text', async () => {
    input.value = 'Bleibt'
    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))

    key('Escape')
    expect(activeRec.cancel).toHaveBeenCalledTimes(1)
    expect(activeRec.stop).not.toHaveBeenCalled()
    expect(api.transcribe).not.toHaveBeenCalled()
    expect(api.cancel).not.toHaveBeenCalled()
    expect(api.hide).not.toHaveBeenCalled()
    expect(input.value).toBe('Bleibt')
    expect(mic.dataset.state).toBe('idle')
  })

  it('Esc while transcribing cancels pending insertion without closing', async () => {
    const tr = deferred<TranscribeResult>()
    api.transcribe.mockReturnValue(tr.promise)
    input.value = 'Basis'

    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))
    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('transcribing'))

    key('Escape')
    expect(api.cancel).not.toHaveBeenCalled()
    expect(mic.dataset.state).toBe('idle')

    tr.resolve({ ok: true, text: 'Zu spät' })
    await new Promise((r) => setTimeout(r, 0))
    expect(input.value).toBe('Basis')
  })

  it('window blur while recording stops and discards the mic stream cleanly', async () => {
    input.value = 'Entwurf'
    key('m', { ctrlKey: true })
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))

    window.dispatchEvent(new Event('blur'))
    expect(activeRec.cancel).toHaveBeenCalledTimes(1)
    expect(api.transcribe).not.toHaveBeenCalled()
    expect(api.saveDraft).toHaveBeenCalledWith('Entwurf', '')
    expect(mic.dataset.state).toBe('idle')
  })

  it('shows German error messages when microphone permission fails or transcription fails', async () => {
    const denied = new Error('denied')
    denied.name = 'NotAllowedError'
    startMock.mockRejectedValueOnce(denied)

    mic.click()
    await vi.waitFor(() => expect(alert.textContent).toBe('Mikrofonzugriff verweigert.'))
    expect(mic.dataset.state).toBe('idle')

    api.transcribe.mockResolvedValueOnce({ ok: false, error: 'Kein lokaler Spracherkenner.' })
    mic.click()
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))
    mic.click()
    await vi.waitFor(() => expect(alert.textContent).toBe('Kein lokaler Spracherkenner.'))
    expect(mic.dataset.state).toBe('idle')
  })

  it('keeps startingRecording guarded across cancel-while-starting followed by immediate restart', async () => {
    const start1 = deferred<ActiveRecording>()
    const start2 = deferred<ActiveRecording>()
    const rec1 = { stop: vi.fn<() => Promise<Uint8Array>>(), cancel: vi.fn<() => void>() }
    const rec2 = { stop: vi.fn<() => Promise<Uint8Array>>(), cancel: vi.fn<() => void>() }
    startMock.mockReturnValueOnce(start1.promise).mockReturnValueOnce(start2.promise)

    // Start 1st recording, cancel via Esc before getUserMedia resolves, then immediately restart
    key('m', { ctrlKey: true })
    key('Escape')
    key('m', { ctrlKey: true })
    expect(startMock).toHaveBeenCalledTimes(2)

    // Resolve stale 1st start: must cancel rec1 and NOT clear startingRecording for 2nd start
    start1.resolve(rec1)
    await new Promise((r) => setTimeout(r, 0))
    expect(rec1.cancel).toHaveBeenCalledTimes(1)
    expect(mic.dataset.state).toBe('idle')

    // A duplicate Ctrl+M while 2nd start is still pending must be ignored
    key('m', { ctrlKey: true })
    expect(startMock).toHaveBeenCalledTimes(2)

    // Resolving 2nd start enters recording normally
    start2.resolve(rec2)
    await vi.waitFor(() => expect(mic.dataset.state).toBe('recording'))
    expect(rec2.cancel).not.toHaveBeenCalled()
  })
})

describe('createAudioRecorder', () => {
  it('captures PCM chunks at 16 kHz WAV and stops stream tracks on stop and cancel', async () => {
    const stopTrack = vi.fn()
    const stream = { getTracks: () => [{ stop: stopTrack }] }
    const processor = {
      onaudioprocess: null as ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn()
    }
    const source = { connect: vi.fn(), disconnect: vi.fn() }
    const mute = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
    const closeCtx = vi.fn(async () => {})

    class FakeAudioContext {
      sampleRate = 16000
      state = 'running'
      destination = {}
      createMediaStreamSource = () => source
      createScriptProcessor = () => processor
      createGain = () => mute
      close = closeCtx
    }

    vi.stubGlobal('AudioContext', FakeAudioContext)
    const getUserMedia = vi.fn(async () => stream)
    const origMediaDevicesDesc = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })

    try {
      const rec = createAudioRecorder()
      const active = await rec.start()
      processor.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array([0.25, -0.25]) }
      })
      const wav = await active.stop()
      expect(stopTrack).toHaveBeenCalledTimes(1)
      expect(closeCtx).toHaveBeenCalledTimes(1)
      expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
      expect(wav.byteLength).toBe(44 + 4)

      const active2 = await rec.start()
      active2.cancel()
      expect(stopTrack).toHaveBeenCalledTimes(2)
      expect(closeCtx).toHaveBeenCalledTimes(2)
    } finally {
      if (origMediaDevicesDesc) {
        Object.defineProperty(navigator, 'mediaDevices', origMediaDevicesDesc)
      } else {
        delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices
      }
      vi.unstubAllGlobals()
    }
  })
})
