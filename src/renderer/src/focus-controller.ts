// Focus mode controller: toggles chrome hiding and paragraph dimming, closes popups, preserves editor/title/math focus.
export interface FocusHost {
  closePopups(): void
  refreshDim(): void
  focusEditor(): void
  onChange(): void
}

export class FocusController {
  mode = false
  dim = true
  typewriter = false

  constructor(
    private app: HTMLElement,
    private exitBtn: HTMLButtonElement,
    private host: FocusHost
  ) {}

  /** True when both focus mode and paragraph dimming are active. */
  get dimming(): boolean {
    return this.mode && this.dim
  }

  /** True when both focus mode and typewriter scrolling are active. */
  get typewriterActive(): boolean {
    return this.mode && this.typewriter
  }

  /** Applies persisted state at startup without triggering save or stealing focus. */
  load(mode: boolean, dim: boolean, typewriter = false): void {
    this.mode = mode
    this.dim = dim
    this.typewriter = typewriter
    this.apply()
  }

  toggleMode(): void {
    const active = document.activeElement
    const insideNote =
      active instanceof Element && !!active.closest('.note-view.active') && !active.closest('.note-backlinks')
    this.host.closePopups()
    this.mode = !this.mode
    this.apply()
    if (!insideNote) this.host.focusEditor()
    this.host.onChange()
  }

  toggleDim(): void {
    this.dim = !this.dim
    this.apply()
    this.host.onChange()
  }

  toggleTypewriter(): void {
    this.typewriter = !this.typewriter
    this.apply()
    this.host.onChange()
  }

  private apply(): void {
    this.app.classList.toggle('focus-mode', this.mode)
    this.app.classList.toggle('focus-dim', this.dimming)
    this.app.classList.toggle('focus-typewriter', this.typewriterActive)
    this.exitBtn.hidden = !this.mode
    this.host.refreshDim()
  }
}
