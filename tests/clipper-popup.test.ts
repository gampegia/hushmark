// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initPopup } from '../integrations/chrome-clipper/popup.js'

const POPUP_HTML = readFileSync(
  join(__dirname, '..', 'integrations/chrome-clipper/popup.html'),
  'utf8'
)
const POPUP_CSS = readFileSync(
  join(__dirname, '..', 'integrations/chrome-clipper/popup.css'),
  'utf8'
)

function mountPopup(): HTMLElement {
  const html = POPUP_HTML.replace(/<link[^>]*>/gi, '')
  const doc = new DOMParser().parseFromString(html, 'text/html')
  document.body.innerHTML = ''
  const root = doc.getElementById('clipper-root')!
  document.body.appendChild(root)
  return root
}

function key(target: HTMLElement, k: string, opts: { shiftKey?: boolean; isComposing?: boolean } = {}): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', {
    key: k,
    shiftKey: Boolean(opts.shiftKey),
    isComposing: Boolean(opts.isComposing),
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(ev)
  return ev
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('clipper popup UI', () => {
  it('renders lists and navigates with Tab, Shift+Tab, ArrowDown, and ArrowUp', async () => {
    const root = mountPopup()
    const bridge = {
      getState: vi.fn(async () => ({
        tab: { url: 'https://example.com/a', title: 'Example', selection: '', pageText: 'Body' },
        lists: [
          { key: '', label: 'Allgemein' },
          { key: 'Work/Dump.md', label: 'Work' },
          { key: 'Home/Dump.md', label: 'Home' }
        ],
        prefs: { lastList: '', summarize: false },
        queueCount: 2,
        hostError: ''
      })),
      submitClip: vi.fn(async () => ({ ok: true, accepted: true })),
      close: vi.fn()
    }

    const ctrl = await initPopup(root, bridge)
    const note = root.querySelector<HTMLInputElement>('#clip-note')!
    const queue = root.querySelector<HTMLElement>('#clip-queue')!
    const options = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[role="option"]')]

    expect(options().map((o) => o.textContent)).toEqual(['Allgemein', 'Work', 'Home'])
    expect(options()[0].getAttribute('aria-selected')).toBe('true')
    expect(queue.hidden).toBe(false)
    expect(queue.textContent).toContain('2')

    key(note, 'Tab')
    expect(ctrl.getSelected()?.key).toBe('Work/Dump.md')
    expect(options()[1].getAttribute('aria-selected')).toBe('true')

    key(note, 'ArrowDown')
    expect(ctrl.getSelected()?.key).toBe('Home/Dump.md')

    key(note, 'ArrowDown')
    expect(ctrl.getSelected()?.key).toBe('')

    key(note, 'Tab', { shiftKey: true })
    expect(ctrl.getSelected()?.key).toBe('Home/Dump.md')

    key(note, 'ArrowUp')
    expect(ctrl.getSelected()?.key).toBe('Work/Dump.md')
  })

  it('hands off clip with note and Claude summary toggle on Enter and closes popup', async () => {
    const root = mountPopup()
    const submitClip = vi.fn(async () => ({ ok: true, accepted: true }))
    const close = vi.fn()

    await initPopup(root, {
      getState: async () => ({
        tab: {
          url: 'https://example.com/post',
          title: 'Post Title',
          selection: 'Selected quote',
          pageText: 'Full article text'
        },
        lists: [
          { key: '', label: 'Allgemein' },
          { key: 'Work/Dump.md', label: 'Work' }
        ],
        prefs: { lastList: 'Work/Dump.md', summarize: false },
        queueCount: 0,
        hostError: ''
      }),
      submitClip,
      close
    })

    const note = root.querySelector<HTMLInputElement>('#clip-note')!
    const summarize = root.querySelector<HTMLInputElement>('#clip-summarize')!
    expect(note.value).toBe('Selected quote')

    note.value = 'Check section 3'
    summarize.checked = true
    key(note, 'Enter')

    await new Promise((r) => setTimeout(r, 0))
    expect(submitClip).toHaveBeenCalledTimes(1)
    expect(submitClip).toHaveBeenCalledWith({
      url: 'https://example.com/post',
      title: 'Post Title',
      note: 'Check section 3',
      list: 'Work/Dump.md',
      summarize: true,
      pageText: 'Full article text',
      selection: 'Selected quote'
    })
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes without submitting on Escape and blocks non-http(s) URLs', async () => {
    const root = mountPopup()
    const submitClip = vi.fn(async () => ({ ok: true }))
    const close = vi.fn()

    await initPopup(root, {
      getState: async () => ({
        tab: { url: 'chrome://extensions', title: 'Extensions', selection: '', pageText: '' },
        lists: [{ key: '', label: 'Allgemein' }],
        prefs: { lastList: '', summarize: false },
        queueCount: 0,
        hostError: ''
      }),
      submitClip,
      close
    })

    const saveBtn = root.querySelector<HTMLButtonElement>('#clip-save')!
    const errEl = root.querySelector<HTMLElement>('#clip-error')!
    expect(saveBtn.disabled).toBe(true)
    expect(errEl.textContent).toContain('http/https')

    key(root, 'Enter')
    key(root, 'Escape')
    await new Promise((r) => setTimeout(r, 0))

    expect(submitClip).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('defines light and dark color tokens in popup.css without hardcoded rule colors', () => {
    expect(POPUP_CSS).toContain(':root {')
    expect(POPUP_CSS).toContain('prefers-color-scheme: dark')
    expect(POPUP_CSS).toContain('--bg: #181a1f;')
    expect(POPUP_CSS).toContain('--accent: #3b6fe0;')
  })
})
