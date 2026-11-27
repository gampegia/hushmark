// @vitest-environment happy-dom
// Capture window: keys, list switching, draft debounce, submit and cancel.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CaptureApi, SubmitResult } from '../src/shared/api'
import { CaptureView, DRAFT_DELAY, keyAction } from '../src/renderer/src/capture/capture-view'

// The real markup from capture.html, so the test covers the shipped DOM
const html = readFileSync(resolve(__dirname, '../src/renderer/capture.html'), 'utf8')
const markup = new DOMParser().parseFromString(html, 'text/html').getElementById('capture')!.outerHTML

const state = {
  lists: [
    { key: '', label: 'Allgemein' },
    { key: 'H/Dump.md', label: 'Hushmark' },
    { key: 'B/Dump.md', label: 'Bachelor' }
  ],
  selected: 0,
  text: ''
}

let api: {
  onShow: ReturnType<typeof vi.fn>
  saveDraft: ReturnType<typeof vi.fn>
  submit: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  hide: ReturnType<typeof vi.fn>
}
let view: CaptureView
let input: HTMLInputElement

const selectedLabel = () => document.querySelector('[aria-selected="true"]')?.textContent
const key = (k: string, shiftKey = false) => {
  const e = new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true })
  input.dispatchEvent(e)
  return e
}
const type = (text: string) => {
  input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const deferred = () => {
  let resolve!: (r: SubmitResult) => void
  const promise = new Promise<SubmitResult>((r) => (resolve = r))
  return { promise, resolve }
}

beforeEach(() => {
  document.body.innerHTML = markup
  api = { onShow: vi.fn(), saveDraft: vi.fn(), submit: vi.fn(), cancel: vi.fn(), hide: vi.fn() }
  view = new CaptureView(document.getElementById('capture')!, api as unknown as CaptureApi)
  input = document.getElementById('capture-input') as HTMLInputElement
  view.show(state)
})
afterEach(() => {
  view.dispose()
  vi.useRealTimers()
})

it('keyAction', () => {
  expect(keyAction({ key: 'Enter', shiftKey: false })).toBe('submit')
  expect(keyAction({ key: 'Enter', shiftKey: false, isComposing: true })).toBeNull()
  expect(keyAction({ key: 'Escape', shiftKey: false })).toBe('cancel')
  expect(keyAction({ key: 'Tab', shiftKey: false })).toBe('next')
  expect(keyAction({ key: 'Tab', shiftKey: true })).toBe('prev')
  expect(keyAction({ key: 'ArrowDown', shiftKey: false })).toBe('next')
  expect(keyAction({ key: 'ArrowUp', shiftKey: false })).toBe('prev')
  expect(keyAction({ key: 'ArrowLeft', shiftKey: false })).toBeNull()
  expect(keyAction({ key: 'ArrowRight', shiftKey: false })).toBeNull()
})

it('show restores text and selection and focuses the input', () => {
  view.show({ ...state, text: 'Halb', selected: 2 })
  expect(input.value).toBe('Halb')
  expect(selectedLabel()).toBe('Bachelor')
  expect(document.activeElement).toBe(input)
  expect(document.querySelectorAll('[aria-selected="true"]')).toHaveLength(1)
})

it('Enter submits text with the selected key, then clears', async () => {
  api.submit.mockResolvedValue({ ok: true })
  type('Idee')
  key('Tab')
  key('Enter')
  expect(api.submit).toHaveBeenCalledWith('Idee', 'H/Dump.md')
  await vi.waitFor(() => expect(input.value).toBe(''))
})

it('Enter on empty input and Esc call cancel', () => {
  type('   ')
  key('Enter')
  expect(api.cancel).toHaveBeenCalledTimes(1)
  view.show(state)
  type('Weg damit')
  key('Escape')
  expect(api.cancel).toHaveBeenCalledTimes(2)
  expect(input.value).toBe('')
  expect(api.submit).not.toHaveBeenCalled()
})

it('Tab/Shift+Tab/ArrowUp/Down cycle with wrap; default prevented', () => {
  expect(key('Tab', true).defaultPrevented).toBe(true)
  expect(selectedLabel()).toBe('Bachelor')
  expect(key('Tab').defaultPrevented).toBe(true)
  expect(selectedLabel()).toBe('Allgemein')
  expect(key('ArrowDown').defaultPrevented).toBe(true)
  expect(selectedLabel()).toBe('Hushmark')
  expect(key('ArrowUp').defaultPrevented).toBe(true)
  expect(selectedLabel()).toBe('Allgemein')
})

it('ArrowLeft keeps its default', () => {
  expect(key('ArrowLeft').defaultPrevented).toBe(false)
  expect(key('ArrowRight').defaultPrevented).toBe(false)
})

it('clicking a list selects it and keeps focus in the input', () => {
  const item = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((b) => b.textContent === 'Bachelor')!
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  item.dispatchEvent(down)
  item.click()
  expect(down.defaultPrevented).toBe(true)
  expect(selectedLabel()).toBe('Bachelor')
  expect(document.activeElement).toBe(input)
})

it('draft saved 250 ms after typing and at once on window blur', () => {
  vi.useFakeTimers()
  type('a')
  vi.advanceTimersByTime(DRAFT_DELAY - 1)
  expect(api.saveDraft).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(api.saveDraft).toHaveBeenCalledWith('a', '')
  type('ab')
  window.dispatchEvent(new Event('blur'))
  expect(api.saveDraft).toHaveBeenLastCalledWith('ab', '')
  vi.advanceTimersByTime(DRAFT_DELAY * 2)
  expect(api.saveDraft).toHaveBeenCalledTimes(2) // the blur replaced the pending debounce
})

it('changing the list also saves the draft', () => {
  vi.useFakeTimers()
  type('x')
  key('Tab')
  vi.advanceTimersByTime(DRAFT_DELAY)
  expect(api.saveDraft).toHaveBeenCalledTimes(1)
  expect(api.saveDraft).toHaveBeenCalledWith('x', 'H/Dump.md')
})

it('submit error shows the message and keeps the text', async () => {
  api.submit.mockResolvedValue({ ok: false, error: 'E' })
  type('Idee')
  key('Enter')
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')!.textContent).toBe('E'))
  expect(input.value).toBe('Idee')
  // After a failed submit the window stays open: blur saves the draft again, Enter retries
  window.dispatchEvent(new Event('blur'))
  expect(api.saveDraft).toHaveBeenCalledWith('Idee', '')
  api.submit.mockResolvedValue({ ok: true })
  key('Enter')
  expect(api.submit).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')!.textContent).toBe(''))
})

it('a rejected submit shows a German message, logs the details and keeps the text', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const err = new Error("Error invoking remote method 'capture:submit': boom")
  api.submit.mockRejectedValue(err)
  type('Idee')
  key('Enter')
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Nicht gespeichert. Der Text bleibt erhalten.')
  )
  expect(input.value).toBe('Idee')
  expect(log).toHaveBeenCalledWith(expect.any(String), err)
  log.mockRestore()
})

it('second Enter while submitting is ignored', () => {
  api.submit.mockReturnValue(deferred().promise)
  type('Idee')
  key('Enter')
  key('Enter')
  expect(api.submit).toHaveBeenCalledTimes(1)
})

it('Esc then window blur sends no saveDraft', () => {
  vi.useFakeTimers()
  type('Verwerfen')
  key('Escape')
  window.dispatchEvent(new Event('blur'))
  vi.advanceTimersByTime(DRAFT_DELAY * 2)
  expect(api.cancel).toHaveBeenCalledOnce()
  expect(api.saveDraft).not.toHaveBeenCalled()
})

it('Enter, blur before the reply, then ok: no saveDraft with the text', async () => {
  vi.useFakeTimers()
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Erste Idee')
  key('Enter')
  window.dispatchEvent(new Event('blur'))
  reply.resolve({ ok: true })
  await vi.advanceTimersByTimeAsync(DRAFT_DELAY * 2)
  window.dispatchEvent(new Event('blur'))
  expect(api.saveDraft).not.toHaveBeenCalled()
  expect(input.value).toBe('')
  // The next show() re-arms the draft saving
  view.show(state)
  type('Neu')
  window.dispatchEvent(new Event('blur'))
  expect(api.saveDraft).toHaveBeenCalledWith('Neu', '')
})

const settle = () => new Promise((r) => setTimeout(r, 0))

it('reopened with the submitted text: a late ok clears it and nothing re-saves it', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Alt')
  key('Enter')
  // Main saved the in-flight text as the draft, so the reopened window shows it again
  view.show({ ...state, text: 'Alt' })
  reply.resolve({ ok: true })
  await settle()
  expect(input.value).toBe('')
  window.dispatchEvent(new Event('blur'))
  expect(api.saveDraft).not.toHaveBeenCalledWith('Alt', expect.anything())
})

it('reopened and edited: a late ok keeps the edit and saves it as the draft', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Alt')
  key('Enter')
  view.show({ ...state, text: 'Alt' })
  type('Alt und mehr')
  reply.resolve({ ok: true })
  await settle()
  expect(input.value).toBe('Alt und mehr')
  expect(api.saveDraft).toHaveBeenLastCalledWith('Alt und mehr', '')
})

it('Enter in a reopened window while the old submit is pending starts no second submit', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Alt')
  key('Enter')
  view.show({ ...state, text: 'Alt' })
  key('Enter')
  expect(api.submit).toHaveBeenCalledTimes(1)
  // Once it settled, Enter works again
  reply.resolve({ ok: true })
  await settle()
  api.submit.mockResolvedValue({ ok: true })
  type('Neu')
  key('Enter')
  expect(api.submit).toHaveBeenLastCalledWith('Neu', '')
})

it('a late error after reopening is ignored: main kept the draft', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Alt')
  key('Enter')
  view.show({ ...state, text: 'Alt' })
  reply.resolve({ ok: false, error: 'E' })
  await settle()
  expect(input.value).toBe('Alt')
  expect(document.querySelector('[role="alert"]')!.textContent).toBe('')
})

it('text typed while the submit is pending survives the ok as a draft', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Idee')
  key('Enter')
  type('Idee 2')
  reply.resolve({ ok: true })
  await settle()
  expect(input.value).toBe('Idee 2')
  expect(api.saveDraft).toHaveBeenCalledWith('Idee 2', '')
})

it('reopened with the submitted text and blurred before the late ok: the blur draft is cleared', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Alt')
  key('Enter')
  view.show({ ...state, text: 'Alt' })
  window.dispatchEvent(new Event('blur')) // a new draft object in main, which its ok does not clear
  expect(api.saveDraft).toHaveBeenLastCalledWith('Alt', '')
  reply.resolve({ ok: true })
  await settle()
  expect(api.saveDraft).toHaveBeenLastCalledWith('', '')
  expect(input.value).toBe('')
})

it('Esc or empty Enter in a reopened window while a submit is pending only hides', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Alt')
  key('Enter')
  view.show({ ...state, text: 'Alt' })
  key('Escape')
  view.show({ ...state, text: 'Alt' })
  type('')
  key('Enter')
  expect(api.hide).toHaveBeenCalledTimes(2)
  expect(api.cancel).not.toHaveBeenCalled()
  // The submit fails: main kept the draft, and nothing here discards or overwrites it
  reply.resolve({ ok: false, error: 'E' })
  await settle()
  expect(api.cancel).not.toHaveBeenCalled()
  expect(api.saveDraft).not.toHaveBeenCalled()
  // Settled: Esc discards again
  view.show({ ...state, text: 'Alt' })
  key('Escape')
  expect(api.cancel).toHaveBeenCalledOnce()
})

it('show displays the state notice in the alert line without blocking Enter', async () => {
  api.submit.mockResolvedValue({ ok: true })
  view.show({ ...state, text: 'Halb', notice: 'Liste nicht mehr vorhanden, Allgemein gewählt.' })
  const alert = document.querySelector('[role="alert"]')!
  expect(alert.textContent).toBe('Liste nicht mehr vorhanden, Allgemein gewählt.')
  key('Enter')
  expect(api.submit).toHaveBeenCalledWith('Halb', '')
  expect(alert.textContent).toBe('')
})

it('show without a notice clears an earlier notice', () => {
  view.show({ ...state, notice: 'Hinweis' })
  view.show(state)
  expect(document.querySelector('[role="alert"]')!.textContent).toBe('')
})

it('Enter while an earlier submit is pending shows a status, keeps the text, no second submit', async () => {
  const reply = deferred()
  api.submit.mockReturnValue(reply.promise)
  type('Eins')
  key('Enter')
  view.show({ ...state, text: 'Zwei' }) // window reopened while the first submit is pending
  key('Enter')
  const alert = document.querySelector('[role="alert"]')!
  expect(api.submit).toHaveBeenCalledTimes(1)
  expect(input.value).toBe('Zwei')
  expect(alert.textContent).toBe('Wird noch gespeichert …')
  // The pending submit settles: the status line is not left behind
  reply.resolve({ ok: true })
  await settle()
  expect(alert.textContent).toBe('')
})
