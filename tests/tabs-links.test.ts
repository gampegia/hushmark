// @vitest-environment happy-dom
// Tabs: Verlauf (zurück / vor) und Link-Anpassung nach Umbenennen/Verschieben – ungespeicherte Änderungen bleiben.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNoteIndex } from '../src/shared/links'
import type { LinkUpdateResult, NoteData } from '../src/shared/api'

const notes = new Map<string, NoteData>()
const note = (path: string, body: string, title = path.replace(/^.*\//, '').replace(/\.md$/, '')): void => {
  notes.set(path, { path, id: 'id-' + path, title, created: '', updated: '', body })
}
const fakeApi = {
  readNote: vi.fn(async (path: string) => {
    const n = notes.get(path)
    if (!n) throw new Error('nicht gefunden')
    return { ...n }
  }),
  saveNote: vi.fn(async (req: { path: string; id: string; body?: string }) => ({ path: req.path, id: req.id, updated: '' })),
  setTitle: vi.fn(),
  findById: vi.fn(async () => null)
}
;(window as any).api = fakeApi
const { Tabs } = await import('../src/renderer/src/tabs')

const div = () => document.body.appendChild(Object.assign(document.createElement('div'), { className: 'test-area' }))
let tabs: InstanceType<typeof Tabs>
beforeEach(() => {
  notes.clear()
  vi.clearAllMocks()
  // Toast-Container bleibt (ui.ts merkt ihn sich), nur die Tab-Bereiche ersetzen
  document.querySelectorAll('.test-area').forEach((e) => e.remove())
  tabs = new Tabs(div(), div(), div())
})
// Close every tab of this test's Tabs instance without saving. Otherwise a tab left dirty (e.g. the
// first applyLinkUpdate test) keeps its 500 ms autosave timer, which fires during a later test and
// lands in the shared saveNote mock. A closed tab's timer and queued saves are no-ops.
afterEach(async () => {
  for (const t of [...tabs.tabs]) {
    clearTimeout(t.timer)
    await tabs.close(t, false)
  }
})

const rename = (from: string, to: string, extra: Partial<LinkUpdateResult> = {}): LinkUpdateResult => ({
  path: to,
  change: { moves: [{ from, to }] },
  rewritten: [],
  failed: [],
  ...extra
})

describe('applyLinkUpdate', () => {
  it('applyLinkUpdate rewrites a dirty tab in memory', async () => {
    fakeApi.readNote.mockResolvedValueOnce({ path: 'Work/Todo.md', id: 'T1', title: 'Todo', created: '', updated: '', body: '[Ich](Todo.md)' })
    tabs.noteIndex = () => createNoteIndex(['Work/Todo.md'])
    const tab = (await tabs.open('Work/Todo.md'))!
    // Über den Titel schmutzig machen: insertContent('x') würde den (inklusiven) Link verlängern
    tab.titleInput.value = 'Todo x'
    tab.titleInput.dispatchEvent(new Event('input'))
    tabs.applyLinkUpdate(rename('Work/Todo.md', 'Work/Aufgaben.md'))
    await tab.queue
    expect(tab.path).toBe('Work/Aufgaben.md')
    expect(tab.dirty).toBe(true)
    expect(tab.editor.getMarkdown()).toContain('[Ich](Aufgaben.md)')
  })

  it('Umbenennen über den Titel: Selbst-Link und Tippen während des Umbenennens bleiben erhalten', async () => {
    note('Work/Todo.md', '[Todo](Todo.md) Ende', 'Todo')
    tabs.noteIndex = () => createNoteIndex(['Work/Todo.md'])
    const tab = (await tabs.open('Work/Todo.md'))!
    let finish!: (r: LinkUpdateResult) => void
    fakeApi.setTitle.mockImplementationOnce(() => new Promise((res) => (finish = res)))

    tab.titleInput.value = 'Aufgaben'
    tab.titleInput.dispatchEvent(new Event('input'))
    const committing = tabs.commitTitle(tab)
    await vi.waitFor(() => expect(fakeApi.setTitle).toHaveBeenCalledWith('Work/Todo.md', 'Aufgaben', 'Todo'))

    // Während das Umbenennen läuft: weitertippen, und der Speicher-Timer läuft ab
    tab.editor.chain().focus('end').insertContent('!').run()
    const cursor = tab.editor.state.selection.from
    const saving = tabs.save(tab)
    finish(
      rename('Work/Todo.md', 'Work/Aufgaben.md', {
        change: {
          moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }],
          title: { path: 'Work/Todo.md', from: 'Todo', to: 'Aufgaben' }
        },
        rewritten: ['Work/Aufgaben.md']
      })
    )
    await committing
    await saving
    await tab.queue

    expect(tab.path).toBe('Work/Aufgaben.md')
    expect(tab.editor.getMarkdown().trim()).toBe('[Aufgaben](Aufgaben.md) Ende!')
    expect(tab.editor.state.selection.from).toBe(cursor + 'Aufgaben'.length - 'Todo'.length)
    const last = fakeApi.saveNote.mock.calls.at(-1)![0] as { path: string; body: string }
    expect(last.path).toBe('Work/Aufgaben.md')
    expect(last.body).toContain('[Aufgaben](Aufgaben.md) Ende!')
  })

  it('sauberer Tab wird neu geladen, wenn seine Datei umgeschrieben wurde', async () => {
    note('Inbox/Idee.md', '[T](../Work/Todo.md)')
    tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Work/Todo.md'])
    const tab = (await tabs.open('Inbox/Idee.md'))!
    note('Inbox/Idee.md', '[T](../Job/Todo.md)')
    tabs.applyLinkUpdate({ ...rename('Work', 'Job'), rewritten: ['Inbox/Idee.md'] })
    await tab.queue
    expect(tab.dirty).toBe(false)
    expect(tab.editor.getMarkdown().trim()).toBe('[T](../Job/Todo.md)')
  })

  it('Rückgängig nach dem Umbenennen holt die alten Links nicht zurück (sauberer Tab)', async () => {
    note('Inbox/Idee.md', '[T](../Work/Todo.md)')
    tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Work/Todo.md'])
    const tab = (await tabs.open('Inbox/Idee.md'))!
    note('Inbox/Idee.md', '[T](../Job/Todo.md)')
    tabs.applyLinkUpdate({ ...rename('Work', 'Job'), rewritten: ['Inbox/Idee.md'] })
    await tab.queue
    tab.editor.commands.undo()
    expect(tab.editor.getMarkdown().trim()).toBe('[T](../Job/Todo.md)')
    expect(tab.dirty).toBe(false)
  })

  it('Rückgängig nach dem Umbenennen holt die alten Links nicht zurück (ungespeicherter Tab)', async () => {
    note('Inbox/Idee.md', '[T](../Work/Todo.md)')
    tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Work/Todo.md'])
    const tab = (await tabs.open('Inbox/Idee.md'))!
    tab.titleInput.value = 'Idee x'
    tab.titleInput.dispatchEvent(new Event('input'))
    tabs.applyLinkUpdate(rename('Work', 'Job'))
    await tab.queue
    tab.editor.commands.undo()
    expect(tab.editor.getMarkdown().trim()).toBe('[T](../Job/Todo.md)')
  })

  it('Ordner umbenennen passt Pfade und Verlauf aller Tabs an', async () => {
    note('Work/a.md', 'a')
    note('Work/b.md', 'b')
    const tab = (await tabs.open('Work/a.md'))!
    await tabs.navigate(tab, 'Work/b.md')
    tabs.applyLinkUpdate(rename('Work', 'Job'))
    await tab.queue
    expect(tab.path).toBe('Job/b.md')
    expect(tab.history.back).toEqual(['Job/a.md'])
  })

  it('relink: Index von vor dem Umbenennen, auch wenn der Baum während des Aufrufs neu geladen wird', async () => {
    note('Inbox/Idee.md', '[T](../Work/Todo.md)')
    tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Work/Todo.md'])
    const tab = (await tabs.open('Inbox/Idee.md'))!
    await tabs.relink(async () => {
      // Während des Aufrufs: weitergetippt, und der Datei-Watcher hat den Index schon erneuert
      tab.titleInput.value = 'Idee x'
      tab.titleInput.dispatchEvent(new Event('input'))
      tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Job/Todo.md'])
      return rename('Work', 'Job')
    })
    await tab.queue
    expect(tab.editor.getMarkdown().trim()).toBe('[T](../Job/Todo.md)')
  })

  it('relink: Speichern während eines langsamen Aufrufs schreibt die neuen Links (Notiz mit ID)', async () => {
    note('Inbox/Idee.md', '[T](../Work/Todo.md) Ende')
    tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Work/Todo.md'])
    const tab = (await tabs.open('Inbox/Idee.md'))!
    let finish!: (r: LinkUpdateResult) => void
    const relinking = tabs.relink(() => new Promise((res) => (finish = res)))
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))

    // Während der Vault umbenennt: weitertippen, und der Speicher-Timer läuft ab
    tab.editor.chain().focus('end').insertContent('!').run()
    void tabs.save(tab)
    await new Promise((r) => setTimeout(r, 0))
    note('Inbox/Idee.md', '[T](../Job/Todo.md) Ende') // vom Vault umgeschrieben
    finish({ ...rename('Work', 'Job'), rewritten: ['Inbox/Idee.md'] })
    await relinking
    await vi.waitFor(() => expect(tab.dirty).toBe(false))
    await tab.queue

    expect(tab.editor.getMarkdown().trim()).toBe('[T](../Job/Todo.md) Ende!')
    const bodies = fakeApi.saveNote.mock.calls.map((c) => (c[0] as { body: string }).body)
    expect(bodies.some((b) => b.includes('Work/Todo.md'))).toBe(false)
    expect(bodies.at(-1)).toContain('[T](../Job/Todo.md) Ende!')
  })

  it('relink: Speichern während des Verschiebens setzt den Pfad nicht zurück (Notiz ohne ID)', async () => {
    notes.set('Work/Fremd.md', { path: 'Work/Fremd.md', id: '', title: 'Fremd', created: '', updated: '', body: 'Text' })
    tabs.noteIndex = () => createNoteIndex(['Work/Fremd.md'])
    const tab = (await tabs.open('Work/Fremd.md'))!
    let finish!: (r: LinkUpdateResult) => void
    const relinking = tabs.relink(() => new Promise((res) => (finish = res)))
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))

    // Antwort des Speicherns kommt erst nach dem Verschieben (der Vault arbeitet der Reihe nach)
    let saved: (() => void) | undefined
    fakeApi.saveNote.mockImplementationOnce(
      (req: { path: string; id: string }) => new Promise((res) => (saved = () => res({ path: req.path, id: req.id, updated: '' })))
    )
    tab.editor.chain().focus('end').insertContent('!').run()
    void tabs.save(tab)
    await new Promise((r) => setTimeout(r, 0))
    finish(rename('Work/Fremd.md', 'Job/Fremd.md'))
    await relinking
    await vi.waitFor(() => expect(saved).toBeTypeOf('function'))
    saved!()
    await vi.waitFor(() => expect(tab.dirty).toBe(false))
    await tab.queue

    expect(tab.path).toBe('Job/Fremd.md')
    const paths = fakeApi.saveNote.mock.calls.map((c) => (c[0] as { path: string }).path)
    expect(paths).toEqual(['Job/Fremd.md'])
  })

  it('Umbenennen über den Titel hält die anderen Tabs an: ihr Speichern schreibt die neuen Links', async () => {
    note('Work/Todo.md', 'Text', 'Todo')
    note('Inbox/Idee.md', '[Todo](../Work/Todo.md) Ende')
    tabs.noteIndex = () => createNoteIndex(['Work/Todo.md', 'Inbox/Idee.md'])
    const other = (await tabs.open('Inbox/Idee.md'))!
    const tab = (await tabs.open('Work/Todo.md'))!
    let finish!: (r: LinkUpdateResult) => void
    fakeApi.setTitle.mockImplementationOnce(() => new Promise((res) => (finish = res)))
    tab.titleInput.value = 'Aufgaben'
    tab.titleInput.dispatchEvent(new Event('input'))
    const committing = tabs.commitTitle(tab)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))

    // Im anderen Tab weitertippen, sein Speicher-Timer läuft ab, während der Vault umbenennt
    other.editor.chain().focus('end').insertContent('!').run()
    void tabs.save(other)
    await new Promise((r) => setTimeout(r, 0))
    note('Inbox/Idee.md', '[Aufgaben](../Work/Aufgaben.md) Ende')
    finish({
      path: 'Work/Aufgaben.md',
      change: { moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }], title: { path: 'Work/Todo.md', from: 'Todo', to: 'Aufgaben' } },
      rewritten: ['Inbox/Idee.md'],
      failed: []
    })
    await committing
    await vi.waitFor(() => expect(other.dirty).toBe(false))
    await other.queue

    expect(other.editor.getMarkdown().trim()).toBe('[Aufgaben](../Work/Aufgaben.md) Ende!')
    const bodies = fakeApi.saveNote.mock.calls
      .map((c) => c[0] as { path: string; body: string })
      .filter((c) => c.path === 'Inbox/Idee.md')
      .map((c) => c.body)
    expect(bodies.some((b) => b.includes('Work/Todo.md'))).toBe(false)
  })

  it('Umbenennen über den Titel und Verschieben im Explorer gleichzeitig: beide laufen nacheinander durch', async () => {
    note('Work/Todo.md', 'Text', 'Todo')
    note('Inbox/Idee.md', 'Idee')
    const other = (await tabs.open('Inbox/Idee.md'))!
    const tab = (await tabs.open('Work/Todo.md'))!
    let finish!: (r: LinkUpdateResult) => void
    fakeApi.setTitle.mockImplementationOnce(() => new Promise((res) => (finish = res)))
    tab.titleInput.value = 'Aufgaben'
    tab.titleInput.dispatchEvent(new Event('input'))
    const committing = tabs.commitTitle(tab)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const moveFn = vi.fn(async () => rename('Inbox/Idee.md', 'Idee.md'))
    const moving = tabs.relink(moveFn)
    await new Promise((r) => setTimeout(r, 0))
    expect(moveFn).not.toHaveBeenCalled() // wartet auf das Umbenennen
    finish(rename('Work/Todo.md', 'Work/Aufgaben.md'))
    await committing
    await moving
    expect(tab.path).toBe('Work/Aufgaben.md')
    expect(other.path).toBe('Idee.md')
  })

  it('sauber beim Umbenennen, dann bearbeitet, bevor das Neuladen dran ist: im Speicher umschreiben', async () => {
    note('Inbox/Idee.md', '[T](../Work/Todo.md) Ende')
    tabs.noteIndex = () => createNoteIndex(['Inbox/Idee.md', 'Work/Todo.md'])
    const tab = (await tabs.open('Inbox/Idee.md'))!
    // Ein Speichern läuft noch (dirty ist schon false): das Neuladen reiht sich dahinter ein
    tab.editor.chain().focus('end').insertContent(' a').run()
    let saved: (() => void) | undefined
    fakeApi.saveNote.mockImplementationOnce(
      (req: { path: string; id: string }) => new Promise((res) => (saved = () => res({ path: req.path, id: req.id, updated: '' })))
    )
    const saving = tabs.save(tab)
    await vi.waitFor(() => expect(saved).toBeTypeOf('function'))
    note('Inbox/Idee.md', '[T](../Job/Todo.md) Ende a')
    tabs.applyLinkUpdate({ ...rename('Work', 'Job'), rewritten: ['Inbox/Idee.md'] })
    tab.editor.chain().focus('end').insertContent('!').run()
    saved!()
    await saving
    await tab.queue

    expect(tab.dirty).toBe(true)
    expect(tab.editor.getMarkdown().trim()).toBe('[T](../Job/Todo.md) Ende a!')
  })

  it('Link-Host wird mit dem aktuellen Pfad des Tabs verbunden', async () => {
    note('a.md', '[x](b.md)')
    let getPath: (() => string) | undefined
    const kind = vi.fn(() => 'note' as const)
    tabs.linkHost = (g) => ((getPath = g), { kind, open: vi.fn(), menu: vi.fn(), trigger: vi.fn() })
    const tab = (await tabs.open('a.md'))!
    expect(kind).toHaveBeenCalledWith('b.md')
    tab.path = 'c.md'
    expect(getPath?.()).toBe('c.md')
  })

  it('nicht angepasste Notizen werden gemeldet', async () => {
    tabs.applyLinkUpdate(rename('a.md', 'b.md', { failed: ['x.md', 'y.md'] }))
    expect(document.body.textContent).toContain('2 Notizen')
  })
})

describe('navigate / back / forward', () => {
  beforeEach(() => {
    note('a.md', 'Text A')
    note('b.md', 'Text B')
  })

  it('wechselt im selben Tab, zurück und vor; Rückgängig holt die alte Notiz nicht zurück', async () => {
    const tab = (await tabs.open('a.md'))!
    await tabs.navigate(tab, 'b.md')
    expect(tabs.tabs).toHaveLength(1)
    expect(tab.path).toBe('b.md')
    expect(tab.titleInput.value).toBe('b')
    expect(tab.editor.getMarkdown().trim()).toBe('Text B')
    tab.editor.commands.undo()
    expect(tab.editor.getMarkdown().trim()).toBe('Text B')

    await tabs.back()
    expect(tab.path).toBe('a.md')
    expect(tab.history.peekForward()).toBe('b.md')
    await tabs.forward()
    expect(tab.path).toBe('b.md')
    expect(tab.history.back).toEqual(['a.md'])
  })

  it('speichert ungespeicherte Änderungen vor dem Wechsel', async () => {
    const tab = (await tabs.open('a.md'))!
    tab.editor.chain().focus('end').insertContent(' mehr').run()
    await tabs.navigate(tab, 'b.md')
    expect(fakeApi.saveNote).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'a.md', body: expect.stringContaining('Text A mehr') })
    )
    expect(tab.dirty).toBe(false)
  })

  it('Tippen während des Einlesens geht nicht verloren', async () => {
    const tab = (await tabs.open('a.md'))!
    let finish!: (n: NoteData) => void
    fakeApi.readNote.mockImplementationOnce(() => new Promise((res) => (finish = res)))
    const going = tabs.navigate(tab, 'b.md')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    tab.editor.chain().focus('end').insertContent(' spät').run()
    finish({ ...notes.get('b.md')! })
    await going
    expect(fakeApi.saveNote).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: 'a.md', body: expect.stringContaining('Text A spät') })
    )
    expect(tab.path).toBe('b.md')
  })

  it('Speichern schlägt fehl: Notiz bleibt mit den Änderungen offen', async () => {
    const tab = (await tabs.open('a.md'))!
    tab.editor.chain().focus('end').insertContent(' mehr').run()
    fakeApi.saveNote.mockRejectedValueOnce(new Error('voll'))
    await tabs.navigate(tab, 'b.md')
    expect(tab.path).toBe('a.md')
    expect(tab.dirty).toBe(true)
    expect(tab.editor.getMarkdown()).toContain('Text A mehr')
  })

  it('Zurück mit noch nicht übernommenem Titel: Datei wird zuerst umbenannt, Links nachgezogen', async () => {
    note('Inbox/Idee.md', '[b](../b.md) Ende')
    const tab = (await tabs.open('a.md'))!
    const other = (await tabs.open('Inbox/Idee.md', { background: true }))!
    tabs.activate(tab)
    tabs.noteIndex = () => createNoteIndex(['a.md', 'b.md', 'Inbox/Idee.md'])
    await tabs.navigate(tab, 'b.md')
    fakeApi.setTitle.mockImplementationOnce(async () => ({
      path: 'c.md',
      change: { moves: [{ from: 'b.md', to: 'c.md' }], title: { path: 'b.md', from: 'b', to: 'c' } },
      rewritten: ['Inbox/Idee.md'],
      failed: []
    }))
    note('Inbox/Idee.md', '[c](../c.md) Ende')
    // Neuer Titel getippt, Fokus bleibt im Titelfeld (Zurück-Pfeil, Alt+←): kein blur
    tab.titleInput.value = 'c'
    tab.titleInput.dispatchEvent(new Event('input'))
    await tabs.back()
    await other.queue

    expect(fakeApi.setTitle).toHaveBeenCalledWith('b.md', 'c', 'b')
    expect(tab.path).toBe('a.md')
    expect(tab.history.peekForward()).toBe('c.md')
    expect(other.editor.getMarkdown().trim()).toBe('[c](../c.md) Ende')
  })

  it('Zurück, aber das Umbenennen schlägt fehl: Notiz bleibt offen', async () => {
    const tab = (await tabs.open('a.md'))!
    await tabs.navigate(tab, 'b.md')
    fakeApi.setTitle.mockRejectedValueOnce(new Error('gesperrt'))
    tab.titleInput.value = 'c'
    tab.titleInput.dispatchEvent(new Event('input'))
    await tabs.back()
    expect(tab.path).toBe('b.md')
    expect(tab.titleInput.value).toBe('c')
    expect(document.body.textContent).toContain('Umbenennen fehlgeschlagen: gesperrt')
  })

  it('in anderem Tab offene Notiz: dorthin wechseln, Verlauf bleibt', async () => {
    const a = (await tabs.open('a.md'))!
    const b = (await tabs.open('b.md'))!
    await tabs.navigate(a, 'b.md')
    expect(tabs.active).toBe(b)
    expect(a.path).toBe('a.md')
    expect(a.history.canBack).toBe(false)
  })

  it('fehlende Notiz: Hinweis, und der Eintrag verschwindet aus dem Verlauf', async () => {
    const tab = (await tabs.open('a.md'))!
    await tabs.navigate(tab, 'b.md')
    notes.delete('a.md')
    await tabs.back()
    expect(tab.path).toBe('b.md')
    expect(tab.history.canBack).toBe(false)
    expect(document.body.textContent).toContain('Notiz nicht gefunden: a.md')
  })
})
