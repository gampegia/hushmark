// @vitest-environment happy-dom
// Command palette overlay: rows, keys, focus restore, template step, no side effects on Esc.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { undoDepth } from '@tiptap/pm/history'
import type { NoteData } from '../src/shared/api'
import type { Tab } from '../src/renderer/src/tabs'
import { mountEditor } from './helpers/round-trip'

// KaTeX refuses quirks mode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const notes = new Map<string, NoteData>()
const fakeApi = {
  readNote: vi.fn(async (path: string) => ({ ...notes.get(path)! })),
  saveNote: vi.fn(async (req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  saveNoteSync: vi.fn((req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  setTitle: vi.fn(),
  findById: vi.fn(async () => null)
}
;(window as any).api = fakeApi
const { COMMANDS } = await import('../src/renderer/src/commands')
const { openPalette, closePalette, isPaletteOpen } = await import('../src/renderer/src/palette')
const { Tabs } = await import('../src/renderer/src/tabs')
type Ctx = import('../src/renderer/src/commands').CommandContext

function fakeCtx(over: Partial<Ctx> = {}): Ctx {
  const app = {
    newNote: vi.fn(), newFolder: vi.fn(), templates: vi.fn(async () => ['Meeting', 'Projekt']), newNoteFromTemplate: vi.fn(),
    newTemplate: vi.fn(), renameNote: vi.fn(), deleteNote: vi.fn(), reveal: vi.fn(), createDumpList: vi.fn(), tidyDumpList: vi.fn(), saveAll: vi.fn(),
    openSearch: vi.fn(), back: vi.fn(), forward: vi.fn(), cycleTab: vi.fn(), closeTab: vi.fn(), openCapture: vi.fn(),
    chooseVault: vi.fn(), toggleAutostart: vi.fn(), editLink: vi.fn(), toggleFavorite: vi.fn(), openRecent: vi.fn(),
    toggleFocusMode: vi.fn(), toggleFocusDim: vi.fn(), toggleFocusTypewriter: vi.fn(), setTheme: vi.fn(), openSettings: vi.fn(),
    backlinks: vi.fn(async () => []), openBacklink: vi.fn(), exportNote: vi.fn(),
    folders: vi.fn(() => [{ path: 'P', name: 'P' }]), exportFolder: vi.fn(),
    openBackupSetup: vi.fn(), runBackupNow: vi.fn(), openBackupRestore: vi.fn()
  }
  return {
    tab: null, activeNote: null, tabCount: 0, canBack: false, canForward: false,
    autostart: false, favorite: false, focusMode: false, focusDim: true, focusTypewriter: false, theme: 'system', app, ...over
  }
}

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!
const type = (text: string) => {
  const input = q<HTMLInputElement>('.palette-input')
  input.value = text
  input.dispatchEvent(new Event('input'))
}
const key = (k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  q('.palette-input').dispatchEvent(e)
  return e
}

let editor: Editor
let ctx: Ctx
let onRun: ReturnType<typeof vi.fn<(id: string) => void>>
const open = (recent: string[] = []) => openPalette({ commands: COMMANDS, ctx, recent, onRun })

afterEach(() => {
  closePalette()
  document.body.innerHTML = ''
})

describe('palette', () => {
  beforeEach(() => {
    editor = mountEditor('Erster Absatz mit Wort drin')
    document.body.append(editor.view.dom.parentElement!)
    const tab = { path: 'P/A.md', editor } as unknown as Tab
    ctx = fakeCtx({ tab, activeNote: 'P/A.md', tabCount: 1 })
    onRun = vi.fn()
  })
  afterEach(() => {
    if (!editor.isDestroyed) editor.destroy()
  })

  it('markup reuses the search box', () => {
    open()
    expect(q('.overlay > .search-box.palette > .search-head .palette-input')).toBeTruthy()
    expect(q<HTMLInputElement>('.palette-input').placeholder).toBe('Befehl suchen …')
    expect(document.activeElement).toBe(q('.palette-input'))
    expect(q('.search-results.palette-results .palette-row')).toBeTruthy()
  })

  it('shows rows with title, group and shortcut keys', () => {
    open(); type('fett')
    const row = q('.palette-row.focus')
    expect(row.querySelector('.palette-title')!.textContent).toBe('Fett')
    expect(row.querySelector('.palette-group')!.textContent).toBe('Format')
    expect([...row.querySelectorAll('.palette-keys kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'B'])
    expect(row.querySelector('.palette-ico svg')).toBeTruthy()
  })

  it('empty result', () => {
    open(); type('qqqq')
    expect(q('.search-empty').textContent).toBe('Kein Befehl gefunden')
  })

  it('arrows wrap', () => {
    open(); type('neue') // Neue Notiz, Neue Notiz aus Vorlage …, Neuer Ordner, Neue Vorlage …
    key('ArrowUp'); expect(q('.palette-row.focus').dataset.id).toBe('app.newTemplate')
    key('ArrowDown'); expect(q('.palette-row.focus').dataset.id).toBe('note.new')
    key('ArrowDown'); expect(q('.palette-row.focus').dataset.id).toBe('note.fromTemplate')
  })

  it('typing resets the focus to the first row', () => {
    open(); type('neue'); key('ArrowDown'); type('neue ')
    expect(q('.palette-row.focus').dataset.id).toBe('note.new')
  })

  it('Enter closes first, then runs, and records the id', () => {
    const order: string[] = []
    onRun.mockImplementation(() => order.push(`onRun:${!!document.querySelector('.overlay')}`))
    ctx.app.saveAll = vi.fn(() => { order.push(`run:${!!document.querySelector('.overlay')}`) })
    open(); type('speichern'); key('Enter')
    expect(order).toEqual(['onRun:false', 'run:false'])
    expect(onRun).toHaveBeenCalledWith('note.saveAll')
    expect(onRun).toHaveBeenCalledTimes(1)
  })

  it('Fett on a selection gives the Ctrl+B document', () => {
    editor.commands.setTextSelection({ from: 19, to: 23 })
    const before = undoDepth(editor.state) // mountEditor's setContent is already one step
    open(); type('fett'); key('Enter')
    expect(editor.getMarkdown()).toContain('Erster Absatz mit **Wort** drin')
    expect(undoDepth(editor.state)).toBe(before + 1) // exactly one step, like Ctrl+B
  })

  it('Esc leaves document, selection and undo history untouched', () => {
    editor.commands.setTextSelection({ from: 19, to: 23 })
    const doc = editor.state.doc, sel = editor.state.selection, depth = undoDepth(editor.state)
    const updates = vi.fn(); editor.on('update', updates)
    const transactions = vi.fn(); editor.on('transaction', transactions)
    open(); type('fett'); key('Escape')
    expect(document.querySelector('.overlay')).toBeNull()
    expect(editor.state.doc).toBe(doc)
    expect(editor.state.selection.eq(sel)).toBe(true)
    expect(undoDepth(editor.state)).toBe(depth)
    expect(updates).not.toHaveBeenCalled()
    expect(transactions).not.toHaveBeenCalled()
    expect(onRun).not.toHaveBeenCalled()
  })

  it('Esc returns focus to the editor when it had it', () => {
    editor.commands.setTextSelection({ from: 19, to: 23 })
    editor.view.focus()
    const sel = editor.state.selection
    open(); expect(document.activeElement).toBe(q('.palette-input'))
    key('Escape')
    expect(editor.view.dom.contains(document.activeElement)).toBe(true)
    expect(editor.state.selection.eq(sel)).toBe(true)
  })

  it('Esc returns focus to the title input', () => {
    const title = document.body.appendChild(document.createElement('input')); title.focus()
    open(); key('Escape')
    expect(document.activeElement).toBe(title)
  })

  it('Ctrl+Shift+P closes; Tab does nothing', () => {
    open()
    const tab = key('Tab'); expect(tab.defaultPrevented).toBe(true); expect(isPaletteOpen()).toBe(true)
    key('Tab', { shiftKey: true }); expect(isPaletteOpen()).toBe(true)
    key('P', { ctrlKey: true, shiftKey: true }); expect(isPaletteOpen()).toBe(false)
    expect(onRun).not.toHaveBeenCalled()
  })

  it('swallows other app shortcuts, keeps text editing keys', () => {
    const outer = vi.fn(); document.addEventListener('keydown', outer)
    open()
    const n = key('n', { ctrlKey: true })
    expect(n.defaultPrevented).toBe(true); expect(outer).not.toHaveBeenCalled(); expect(isPaletteOpen()).toBe(true)
    const a = key('a', { ctrlKey: true })
    expect(a.defaultPrevented).toBe(false)
    const z = key('Z', { ctrlKey: true, shiftKey: true })
    expect(z.defaultPrevented).toBe(false)
    const back = key('ArrowLeft', { altKey: true })
    expect(back.defaultPrevented).toBe(true)
    expect(outer).not.toHaveBeenCalled()
    const plain = key('x')
    expect(plain.defaultPrevented).toBe(false); expect(outer).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', outer)
  })

  it('AltGr characters can be typed, app still does not see them', () => {
    const outer = vi.fn(); document.addEventListener('keydown', outer)
    open()
    for (const ch of ['@', '{', '\\', '€']) {
      const e = key(ch, { ctrlKey: true, altKey: true })
      expect(e.defaultPrevented).toBe(false)
    }
    expect(outer).not.toHaveBeenCalled(); expect(isPaletteOpen()).toBe(true)
    expect(key('ArrowLeft', { ctrlKey: true, altKey: true }).defaultPrevented).toBe(true)
    key('P', { ctrlKey: true, shiftKey: true }); expect(isPaletteOpen()).toBe(false)
    document.removeEventListener('keydown', outer)
  })

  it('removes its keydown listener on close', () => {
    open(); closePalette()
    const outer = vi.fn(); document.addEventListener('keydown', outer)
    const e = new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true, cancelable: true })
    document.body.dispatchEvent(e)
    expect(outer).toHaveBeenCalledTimes(1); expect(e.defaultPrevented).toBe(false)
    document.removeEventListener('keydown', outer)
  })

  it('does nothing while another overlay is open', () => {
    document.body.append(Object.assign(document.createElement('div'), { className: 'overlay' }))
    open()
    expect(document.querySelector('.palette')).toBeNull()
    expect(isPaletteOpen()).toBe(false)
  })

  it('click on a row runs it; backdrop mousedown closes', () => {
    open()
    const row = q('.palette-row[data-id="note.new"]')
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    row.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    row.click()
    expect(ctx.app.newNote).toHaveBeenCalledOnce()
    expect(onRun).toHaveBeenCalledWith('note.new')
    expect(isPaletteOpen()).toBe(false)

    onRun.mockClear()
    open()
    q('.overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(isPaletteOpen()).toBe(false)
    expect(onRun).not.toHaveBeenCalled()
  })

  it('recent commands come first on an empty query', () => {
    open(['format.italic', 'nav.open'])
    const ids = [...document.querySelectorAll<HTMLElement>('.palette-row')].map((r) => r.dataset.id)
    expect(ids.slice(0, 2)).toEqual(['format.italic', 'nav.open'])
    expect(ids.filter((i) => i === 'nav.open')).toHaveLength(1)
  })

  it('no tab hides editor commands', () => {
    ctx = fakeCtx(); open(); type('fett')
    expect(document.querySelector('.palette-row')).toBeNull()
  })

  it('editor command on a closed tab is a no-op', () => {
    open(); type('fett'); editor.destroy()
    expect(() => key('Enter')).not.toThrow()
    expect(isPaletteOpen()).toBe(false)
  })

  it('Enter on no result keeps the palette open', () => {
    open(); type('qqqq'); key('Enter'); q('.search-empty').click()
    expect(isPaletteOpen()).toBe(true)
    expect(onRun).not.toHaveBeenCalled()
  })

  it('template step: lists templates, filters, Enter creates, records the parent id', async () => {
    open(); type('vorlage'); key('Enter') // focused: note.fromTemplate (tier 1 tie with app.newTemplate, registry order)
    await vi.waitFor(() => expect(q<HTMLInputElement>('.palette-input').placeholder).toBe('Vorlage wählen …'))
    expect(q<HTMLInputElement>('.palette-input').value).toBe('')
    expect([...document.querySelectorAll('.palette-title')].map((t) => t.textContent)).toEqual(['Meeting', 'Projekt', 'Neue Vorlage …'])
    expect([...document.querySelectorAll('.palette-group')].map((t) => t.textContent)).toEqual(['', '', ''])
    expect(document.querySelectorAll('.palette-keys kbd')).toHaveLength(0)
    expect(onRun).not.toHaveBeenCalled()
    type('proj'); key('Enter')
    expect(ctx.app.newNoteFromTemplate).toHaveBeenCalledWith('Projekt')
    expect(onRun).toHaveBeenCalledWith('note.fromTemplate')
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(isPaletteOpen()).toBe(false)
  })

  it('template step: Esc closes without running', async () => {
    open(); type('vorlage'); key('Enter')
    await vi.waitFor(() => expect(q<HTMLInputElement>('.palette-input').placeholder).toBe('Vorlage wählen …'))
    key('Escape')
    expect(isPaletteOpen()).toBe(false)
    expect(onRun).not.toHaveBeenCalled()
    expect(ctx.app.newNoteFromTemplate).not.toHaveBeenCalled()
    expect(ctx.app.newTemplate).not.toHaveBeenCalled()
  })

  it('template load failure: toast and close', async () => {
    ctx.app.templates = vi.fn(async () => { throw new Error('boom') })
    open(); type('vorlage'); key('Enter')
    await vi.waitFor(() => expect(isPaletteOpen()).toBe(false))
    expect(q('.toast.error').textContent).toBe('Vorlagen konnten nicht geladen werden')
    expect(onRun).not.toHaveBeenCalled()
  })

  it('backlinks pick step: shows pickMeta empty state, renders .palette-detail, supports Ctrl+Enter and Ctrl+Click', async () => {
    // 0 backlinks -> pickMeta.empty
    open(); type('rückverweise'); key('Enter')
    await vi.waitFor(() => expect(q<HTMLInputElement>('.palette-input').placeholder).toBe('Rückverweise durchsuchen …'))
    expect(q('.search-empty').textContent).toBe('Keine Rückverweise')
    key('Escape')

    // Non-empty backlinks -> renders .palette-detail while .palette-group stays empty; filtered to 0 shows 'Nichts gefunden'
    ctx.app.backlinks = vi.fn(async () => [
      { path: 'Work/Quelle.md', title: 'Quelle', snippet: 'Kontext zu A.' },
      { path: 'Inbox/Zweite.md', title: 'Zweite', snippet: '' }
    ])
    open(); type('rückverweise'); key('Enter')
    await vi.waitFor(() => expect(document.querySelectorAll('.palette-row')).toHaveLength(2))
    const rows = [...document.querySelectorAll<HTMLElement>('.palette-row')]
    expect(rows[0].querySelector('.palette-detail')!.textContent).toBe('Work · Kontext zu A.')
    expect(rows[0].querySelector('.palette-group')!.textContent).toBe('')
    expect(rows[1].querySelector('.palette-detail')!.textContent).toBe('Inbox')

    type('zzzz')
    expect(q('.search-empty').textContent).toBe('Nichts gefunden')

    // Ctrl+Enter opens in new tab
    type('quelle')
    key('Enter', { ctrlKey: true })
    expect(ctx.app.openBacklink).toHaveBeenLastCalledWith('Work/Quelle.md', true)
    expect(onRun).toHaveBeenCalledWith('nav.backlinks')
    expect(isPaletteOpen()).toBe(false)

    // Ctrl+Click opens in new tab
    open(); type('rückverweise'); key('Enter')
    await vi.waitFor(() => expect(document.querySelectorAll('.palette-row')).toHaveLength(2))
    const row = document.querySelectorAll<HTMLElement>('.palette-row')[1]
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    expect(ctx.app.openBacklink).toHaveBeenLastCalledWith('Inbox/Zweite.md', true)
    expect(isPaletteOpen()).toBe(false)
  })
})

describe('palette with real tabs', () => {
  const div = () => document.body.appendChild(Object.assign(document.createElement('div'), { className: 'test-area' }))
  let tabs: InstanceType<typeof Tabs>
  beforeEach(() => {
    notes.clear()
    vi.clearAllMocks()
    tabs = new Tabs(div(), div(), div())
    notes.set('P/A.md', { path: 'P/A.md', id: 'id-a', title: 'A', created: '', updated: '', body: 'Erster Absatz mit Wort drin' })
  })
  afterEach(async () => {
    for (const t of [...tabs.tabs]) {
      clearTimeout(t.timer)
      await tabs.close(t, false)
    }
  })

  it('open and Esc trigger no autosave', async () => {
    const tab = (await tabs.open('P/A.md'))!
    tab.editor.view.focus()
    const doc = tab.editor.state.doc
    onRun = vi.fn()
    ctx = fakeCtx({ tab, activeNote: 'P/A.md', tabCount: 1 })
    open(); type('fett'); key('Escape')
    await new Promise((r) => setTimeout(r, 700)) // SAVE_DELAY is 500
    expect(fakeApi.saveNote).not.toHaveBeenCalled()
    expect(tab.dirty).toBe(false)
    expect(tab.editor.state.doc).toBe(doc)
  })

  it('flushes pending editor DOM selection before palette input steals focus', async () => {
    const tab = (await tabs.open('P/A.md'))!
    tab.editor.view.focus()
    const obs = (tab.editor.view as unknown as { domObserver: { flush(): void } }).domObserver
    let focusedDuringFlush = false
    const spy = vi.spyOn(obs, 'flush').mockImplementation(() => {
      focusedDuringFlush = document.activeElement === tab.editor.view.dom
    })
    try {
      onRun = vi.fn()
      ctx = fakeCtx({ tab, activeNote: 'P/A.md', tabCount: 1 })
      open()
      expect(spy).toHaveBeenCalled()
      expect(focusedDuringFlush).toBe(true)
      expect(document.activeElement).toBe(q('.palette-input'))
    } finally {
      spy.mockRestore()
    }
  })
})
