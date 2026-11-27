// Capture window: one line of text plus the list chooser. The input keeps focus at all times.
import type { CaptureApi, CaptureState, DumpListOption } from '../../../shared/api'

export type KeyAction = 'submit' | 'cancel' | 'next' | 'prev' | null

/** ArrowLeft/ArrowRight are not mapped: they stay text-cursor keys. */
export function keyAction(e: { key: string; shiftKey: boolean; isComposing?: boolean }): KeyAction {
  if (e.isComposing) return null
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

export class CaptureView {
  private input: HTMLInputElement
  private chooser: HTMLElement
  private error: HTMLElement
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

  constructor(
    root: HTMLElement,
    private api: CaptureApi
  ) {
    this.input = root.querySelector<HTMLInputElement>('#capture-input')!
    this.chooser = root.querySelector<HTMLElement>('.capture-lists')!
    this.error = root.querySelector<HTMLElement>('[role="alert"]')!
    this.input.addEventListener('keydown', this.onKey)
    this.input.addEventListener('input', this.scheduleDraft)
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
    window.removeEventListener('blur', this.onBlur)
  }

  private onKey = (e: KeyboardEvent): void => {
    const action = keyAction(e)
    if (!action) return
    e.preventDefault()
    if (this.closing) return
    if (action === 'next' || action === 'prev') {
      this.select(this.selected + (action === 'next' ? 1 : -1))
    } else if (action === 'cancel' || this.input.value.trim() === '') {
      this.beginClose()
      this.input.value = ''
      // A submit from an earlier opening is still pending: if it fails, main's draft is the
      // only copy of the thought, so only hide the window and do not discard it
      if (this.submitting) this.api.hide()
      else this.api.cancel()
    } else {
      void this.submit()
    }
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
    if (this.closing) return
    this.clearTimer()
    this.api.saveDraft(this.input.value, this.key())
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
