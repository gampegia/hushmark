// Capture window: one line of text plus the list chooser. The input keeps focus at all times.
import type { CaptureApi, CaptureState, DumpListOption } from '../../../shared/api'
import { createAudioRecorder, type ActiveRecording, type AudioRecorder } from './audio-recorder'

export type KeyAction = 'submit' | 'cancel' | 'next' | 'prev' | 'dictate' | null
export type DictationState = 'idle' | 'recording' | 'transcribing'

/** ArrowLeft/ArrowRight are not mapped: they stay text-cursor keys. */
export function keyAction(e: {
  key: string
  shiftKey: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
  isComposing?: boolean
}): KeyAction {
  if (e.isComposing) return null
  if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'm') {
    return 'dictate'
  }
  switch (e.key) {
    case 'Enter':
      return 'submit'
    case 'Escape':
      return 'cancel'
    case 'Tab':
      return e.shiftKey ? 'prev' : 'next'
    case 'ArrowDown':
      return 'next'
    case 'ArrowUp':
      return 'prev'
    default:
      return null
  }
}

export const DRAFT_DELAY = 250

/** Shown when the submit itself fails (IPC error); main's own errors are already German. */
export const SUBMIT_FAILED = 'Nicht gespeichert. Der Text bleibt erhalten.'

/** Enter in a reopened window while an earlier submit has not been answered yet. */
export const STILL_SAVING = 'Wird noch gespeichert …'

function micErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'Mikrofonzugriff verweigert.'
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'Kein Mikrofon gefunden.'
  return 'Mikrofon konnte nicht gestartet werden.'
}

export class CaptureView {
  private input: HTMLInputElement
  private mic: HTMLButtonElement | null
  private chooser: HTMLElement
  private error: HTMLElement
  private defaultPlaceholder: string
  private lists: DumpListOption[] = []
  private selected = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private submitting = false
  /**
   * Set before submit()/cancel(): main closes the window, which fires the window blur.
   * While set, neither the blur nor the debounce may save the text as a draft again.
   */
  private closing = false
  /** Bumped by show(): tells a reply to an earlier opening's submit apart */
  private session = 0
  private dictation: DictationState = 'idle'
  private dictationSeq = 0
  private activeRecording: ActiveRecording | null = null
  private startingRecording = false

  constructor(
    root: HTMLElement,
    private api: CaptureApi,
    private recorder: AudioRecorder = createAudioRecorder()
  ) {
    this.input = root.querySelector<HTMLInputElement>('#capture-input')!
    this.mic = root.querySelector<HTMLButtonElement>('#capture-mic')
    this.chooser = root.querySelector<HTMLElement>('.capture-lists')!
    this.error = root.querySelector<HTMLElement>('[role="alert"]')!
    this.defaultPlaceholder = this.input.getAttribute('placeholder') ?? 'Gedanke …'
    this.input.addEventListener('keydown', this.onKey)
    this.input.addEventListener('input', this.scheduleDraft)
    if (this.mic) {
      this.mic.addEventListener('mousedown', (e) => e.preventDefault())
      this.mic.addEventListener('click', () => {
        if (!this.closing && !this.submitting) void this.toggleDictation()
        this.input.focus()
      })
    }
    // Buttons never take focus: select on click, the input keeps the caret
    this.chooser.addEventListener('mousedown', (e) => e.preventDefault())
    this.chooser.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[data-index]')
      if (item) this.select(Number(item.dataset.index))
      this.input.focus()
    })
    window.addEventListener('blur', this.onBlur)
  }

  show(s: CaptureState): void {
    this.clearTimer()
    this.cancelDictation()
    this.session++
    this.closing = false
    // `submitting` stays as it is: Enter is blocked until a pending submit settles
    this.setError(s.notice ?? '')
    this.lists = s.lists
    this.selected = Math.min(Math.max(s.selected, 0), Math.max(s.lists.length - 1, 0))
    this.renderLists()
    this.input.value = s.text
    this.input.focus()
    this.input.setSelectionRange(s.text.length, s.text.length)
  }

  /** Removes the window listener (tests; the real window lives as long as the app). */
  dispose(): void {
    this.clearTimer()
    this.cancelDictation()
    window.removeEventListener('blur', this.onBlur)
  }

  private onKey = (e: KeyboardEvent): void => {
    const action = keyAction(e)
    if (!action) return
    e.preventDefault()
    if (this.closing) return
    if (action === 'dictate') {
      if (!this.submitting) void this.toggleDictation()
      return
    }
    if (action === 'next' || action === 'prev') {
      this.select(this.selected + (action === 'next' ? 1 : -1))
      return
    }
    if (action === 'cancel') {
      if (this.dictation !== 'idle' || this.startingRecording) {
        this.cancelDictation()
        return
      }
      this.closeWithCancel()
      return
    }
    // action === 'submit'
    if (this.dictation === 'recording') {
      void this.stopAndTranscribe()
      return
    }
    if (this.dictation === 'transcribing') return
    if (this.input.value.trim() === '') {
      this.closeWithCancel()
    } else {
      void this.submit()
    }
  }

  private closeWithCancel(): void {
    this.beginClose()
    this.input.value = ''
    // A submit from an earlier opening is still pending: if it fails, main's draft is the
    // only copy of the thought, so only hide the window and do not discard it
    if (this.submitting) this.api.hide()
    else this.api.cancel()
  }

  private async submit(): Promise<void> {
    if (this.submitting) {
      // A reopened window: the text stays, main still holds it as the draft
      this.setError(STILL_SAVING)
      return
    }
    const session = this.session
    const text = this.input.value
    this.submitting = true
    this.beginClose()
    this.setError('')
    let error: string | null
    try {
      const r = await this.api.submit(text, this.key())
      error = r.ok ? null : r.error
    } catch (err) {
      console.error('Erfassen fehlgeschlagen:', err)
      error = SUBMIT_FAILED
    }
    this.submitting = false
    // A status shown to a reopened window while this submit was pending is stale now
    if (session !== this.session && this.error.textContent === STILL_SAVING) this.setError('')
    if (error === null) {
      // The entry is saved and main cleared the draft. Text typed meanwhile (or a reopened
      // window whose restored text was edited) is newer: keep it and save it as the draft.
      if (this.input.value === text) {
        this.input.value = ''
        // A reopened window may have saved this text again (blur) as a draft that main's ok
        // does not clear: clear it here
        if (session !== this.session) this.api.saveDraft('', this.key())
      } else {
        this.api.saveDraft(this.input.value, this.key())
      }
    } else if (session === this.session) {
      // The window stays open with the text: draft saving works again
      this.closing = false
      this.setError(error)
      this.revealSelected() // the error narrows the chooser row
      this.input.focus()
    }
  }

  private beginClose(): void {
    this.closing = true
    this.clearTimer()
    this.cancelDictation()
  }

  private async toggleDictation(): Promise<void> {
    if (this.dictation === 'idle') {
      if (!this.startingRecording) await this.startRecording()
    } else if (this.dictation === 'recording') {
      await this.stopAndTranscribe()
    }
  }

  private async startRecording(): Promise<void> {
    const seq = ++this.dictationSeq
    this.startingRecording = true
    this.setError('')
    try {
      const rec = await this.recorder.start()
      if (seq !== this.dictationSeq || this.closing || this.submitting) {
        rec.cancel()
        return
      }
      this.activeRecording = rec
      this.setDictationState('recording')
    } catch (err) {
      if (seq !== this.dictationSeq) return
      this.setDictationState('idle')
      this.setError(micErrorMessage(err))
      this.revealSelected()
      this.input.focus()
    } finally {
      if (seq === this.dictationSeq) this.startingRecording = false
    }
  }

  private async stopAndTranscribe(): Promise<void> {
    const rec = this.activeRecording
    if (this.dictation !== 'recording' || !rec) return
    this.activeRecording = null
    const seq = ++this.dictationSeq
    this.setDictationState('transcribing')
    try {
      const wav = await rec.stop()
      if (seq !== this.dictationSeq || this.closing) return
      const res = await this.api.transcribe(wav)
      if (seq !== this.dictationSeq || this.closing) return
      this.setDictationState('idle')
      if (!res.ok) {
        this.setError(res.error)
        this.revealSelected()
        this.input.focus()
        return
      }
      const transcript = res.text.trim()
      if (!transcript) {
        this.setError('Keine Sprache erkannt.')
        this.revealSelected()
        this.input.focus()
        return
      }
      this.insertAtCaret(transcript)
      this.scheduleDraft()
    } catch (err) {
      if (seq !== this.dictationSeq || this.closing) return
      console.error('Diktat fehlgeschlagen:', err)
      this.setDictationState('idle')
      this.setError('Diktat fehlgeschlagen.')
      this.revealSelected()
      this.input.focus()
    }
  }

  private cancelDictation(): void {
    this.dictationSeq++
    this.startingRecording = false
    if (this.activeRecording) {
      const rec = this.activeRecording
      this.activeRecording = null
      rec.cancel()
    }
    if (this.dictation !== 'idle') this.setDictationState('idle')
  }

  private setDictationState(next: DictationState): void {
    this.dictation = next
    if (this.mic) {
      this.mic.dataset.state = next
      this.mic.setAttribute('aria-pressed', String(next === 'recording'))
      this.mic.disabled = next === 'transcribing'
      const label =
        next === 'recording'
          ? 'Aufnahme stoppen (Ctrl+M)'
          : next === 'transcribing'
            ? 'Transkribiere …'
            : 'Diktieren (Ctrl+M)'
      this.mic.setAttribute('aria-label', label)
      this.mic.title = label
    }
    this.input.placeholder =
      next === 'recording'
        ? 'Aufnahme läuft …'
        : next === 'transcribing'
          ? 'Transkribiere …'
          : this.defaultPlaceholder
  }

  private insertAtCaret(transcript: string): void {
    const val = this.input.value
    const start = this.input.selectionStart ?? val.length
    const end = this.input.selectionEnd ?? val.length
    const before = val.slice(0, start)
    const after = val.slice(end)
    const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : ''
    const trail = after.length > 0 && !/^\s/.test(after) ? ' ' : ''
    const next = before + lead + transcript + trail + after
    const caret = before.length + lead.length + transcript.length
    this.input.value = next
    this.input.focus()
    this.input.setSelectionRange(caret, caret)
  }

  private select(i: number): void {
    const n = this.lists.length
    if (n === 0) return
    const next = ((i % n) + n) % n
    if (next === this.selected) return
    this.selected = next
    for (const item of this.chooser.children) {
      item.setAttribute('aria-selected', String(Number((item as HTMLElement).dataset.index) === next))
    }
    this.revealSelected()
    this.scheduleDraft()
  }

  private renderLists(): void {
    this.chooser.replaceChildren(
      ...this.lists.map((l, i) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.tabIndex = -1
        b.className = 'capture-list'
        b.setAttribute('role', 'option')
        b.setAttribute('aria-selected', String(i === this.selected))
        b.dataset.index = String(i)
        b.textContent = l.label
        b.title = l.label
        return b
      })
    )
    this.revealSelected()
  }

  private revealSelected(): void {
    this.chooser.children[this.selected]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  private key(): string {
    return this.lists[this.selected]?.key ?? ''
  }

  private setError(text: string): void {
    this.error.textContent = text
    this.error.title = text // the line truncates long messages
  }

  private scheduleDraft = (): void => {
    if (this.closing) return
    this.clearTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.closing) this.api.saveDraft(this.input.value, this.key())
    }, DRAFT_DELAY)
  }

  private onBlur = (): void => {
    this.cancelDictation()
    if (this.closing) return
    this.clearTimer()
    this.api.saveDraft(this.input.value, this.key())
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
