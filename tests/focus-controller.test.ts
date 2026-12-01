// @vitest-environment happy-dom
// FocusController: DOM classes, exit button visibility, popup closing, and focus preservation.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FocusController } from '../src/renderer/src/focus-controller'

let app: HTMLElement
let exitBtn: HTMLButtonElement
let noteView: HTMLElement
let titleInput: HTMLInputElement
let editorEl: HTMLElement
let treeEl: HTMLElement
let closePopups: ReturnType<typeof vi.fn<() => void>>
let refreshDim: ReturnType<typeof vi.fn<() => void>>
let focusEditor: ReturnType<typeof vi.fn<() => void>>
let onChange: ReturnType<typeof vi.fn<() => void>>
let ctrl: FocusController

beforeEach(() => {
  document.body.innerHTML = ''
  app = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'app' }))
  treeEl = app.appendChild(Object.assign(document.createElement('div'), { id: 'tree', tabIndex: 0 }))
  exitBtn = app.appendChild(Object.assign(document.createElement('button'), { id: 'focus-exit', hidden: true }))
  noteView = app.appendChild(Object.assign(document.createElement('div'), { className: 'note-view active' }))
  titleInput = noteView.appendChild(Object.assign(document.createElement('input'), { className: 'note-title' }))
  editorEl = noteView.appendChild(Object.assign(document.createElement('div'), { className: 'tiptap', tabIndex: 0 }))

  closePopups = vi.fn<() => void>()
  refreshDim = vi.fn<() => void>()
  focusEditor = vi.fn<() => void>(() => editorEl.focus())
  onChange = vi.fn<() => void>()
  ctrl = new FocusController(app, exitBtn, { closePopups, refreshDim, focusEditor, onChange })
})

describe('FocusController', () => {
  it('starts off with dimming enabled and typewriter disabled for when focus mode turns on', () => {
    expect(ctrl.mode).toBe(false)
    expect(ctrl.dim).toBe(true)
    expect(ctrl.dimming).toBe(false)
    expect(ctrl.typewriter).toBe(false)
    expect(ctrl.typewriterActive).toBe(false)
    expect(app.classList.contains('focus-mode')).toBe(false)
    expect(app.classList.contains('focus-dim')).toBe(false)
    expect(app.classList.contains('focus-typewriter')).toBe(false)
    expect(exitBtn.hidden).toBe(true)
  })

  it('load applies persisted state without calling onChange or stealing focus', () => {
    treeEl.focus()
    ctrl.load(true, true, true)
    expect(ctrl.mode).toBe(true)
    expect(ctrl.dim).toBe(true)
    expect(ctrl.dimming).toBe(true)
    expect(ctrl.typewriter).toBe(true)
    expect(ctrl.typewriterActive).toBe(true)
    expect(app.classList.contains('focus-mode')).toBe(true)
    expect(app.classList.contains('focus-dim')).toBe(true)
    expect(app.classList.contains('focus-typewriter')).toBe(true)
    expect(exitBtn.hidden).toBe(false)
    expect(refreshDim).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()
    expect(focusEditor).not.toHaveBeenCalled()
    expect(closePopups).not.toHaveBeenCalled()
  })

  it('toggleMode turns focus mode and dimming on/off, closes popups, refreshes dim, and persists', () => {
    ctrl.toggleMode()
    expect(ctrl.mode).toBe(true)
    expect(ctrl.dimming).toBe(true)
    expect(app.classList.contains('focus-mode')).toBe(true)
    expect(app.classList.contains('focus-dim')).toBe(true)
    expect(exitBtn.hidden).toBe(false)
    expect(closePopups).toHaveBeenCalledOnce()
    expect(refreshDim).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledOnce()

    ctrl.toggleMode()
    expect(ctrl.mode).toBe(false)
    expect(ctrl.dimming).toBe(false)
    expect(app.classList.contains('focus-mode')).toBe(false)
    expect(app.classList.contains('focus-dim')).toBe(false)
    expect(exitBtn.hidden).toBe(true)
    expect(closePopups).toHaveBeenCalledTimes(2)
    expect(refreshDim).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('toggleDim flips paragraph dimming independently while keeping focus mode active', () => {
    ctrl.load(true, true)
    refreshDim.mockClear()

    ctrl.toggleDim()
    expect(ctrl.mode).toBe(true)
    expect(ctrl.dim).toBe(false)
    expect(ctrl.dimming).toBe(false)
    expect(app.classList.contains('focus-mode')).toBe(true)
    expect(app.classList.contains('focus-dim')).toBe(false)
    expect(refreshDim).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledOnce()

    ctrl.toggleDim()
    expect(ctrl.dim).toBe(true)
    expect(ctrl.dimming).toBe(true)
    expect(app.classList.contains('focus-dim')).toBe(true)
  })

  it('toggleTypewriter toggles .focus-typewriter only while focus mode is active', () => {
    ctrl.load(true, true, false)
    onChange.mockClear()

    ctrl.toggleTypewriter()
    expect(ctrl.typewriter).toBe(true)
    expect(ctrl.typewriterActive).toBe(true)
    expect(app.classList.contains('focus-typewriter')).toBe(true)
    expect(onChange).toHaveBeenCalledOnce()

    // Leaving focus mode removes .focus-typewriter while keeping the persisted preference
    ctrl.toggleMode()
    expect(ctrl.mode).toBe(false)
    expect(ctrl.typewriter).toBe(true)
    expect(ctrl.typewriterActive).toBe(false)
    expect(app.classList.contains('focus-typewriter')).toBe(false)

    // Re-entering focus mode restores .focus-typewriter
    ctrl.toggleMode()
    expect(ctrl.mode).toBe(true)
    expect(ctrl.typewriterActive).toBe(true)
    expect(app.classList.contains('focus-typewriter')).toBe(true)

    ctrl.toggleTypewriter()
    expect(ctrl.typewriter).toBe(false)
    expect(ctrl.typewriterActive).toBe(false)
    expect(app.classList.contains('focus-typewriter')).toBe(false)
  })

  it('preserves focus when activeElement is inside .note-view.active (title, editor, or math-source)', () => {
    titleInput.focus()
    ctrl.toggleMode()
    expect(focusEditor).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(titleInput)

    const mathSource = noteView.appendChild(Object.assign(document.createElement('input'), { className: 'math-source' }))
    mathSource.focus()
    ctrl.toggleMode()
    expect(focusEditor).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(mathSource)
  })

  it('moves focus to the active editor when toggled from sidebar or from the hidden exit button', () => {
    treeEl.focus()
    ctrl.toggleMode()
    expect(focusEditor).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(editorEl)

    focusEditor.mockClear()
    exitBtn.focus()
    ctrl.toggleMode()
    expect(exitBtn.hidden).toBe(true)
    expect(focusEditor).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(editorEl)
  })

  it('moves focus to the active editor when entering focus mode from .note-backlinks', () => {
    const bl = noteView.appendChild(Object.assign(document.createElement('section'), { className: 'note-backlinks' }))
    const blBtn = bl.appendChild(document.createElement('button'))
    blBtn.focus()
    ctrl.toggleMode()
    expect(ctrl.mode).toBe(true)
    expect(focusEditor).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(editorEl)
  })
})
