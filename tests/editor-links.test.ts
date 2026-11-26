// @vitest-environment happy-dom
// Notiz-Links im Editor: Klassen für kaputte Links, [[-Auslöser und Link-Befehle.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { createExtensions, refreshLinkStyles, type ExtensionOptions } from '../src/renderer/src/editor/extensions'
import { applyLink, linkAt, removeLink } from '../src/renderer/src/editor/link-commands'

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))

const make = (md: string, opts: ExtensionOptions = {}) => {
  const el = document.createElement('div')
  const e = new Editor({ element: el, extensions: createExtensions(opts) })
  editors.push(e)
  e.commands.setContent(md, { contentType: 'markdown' })
  return { e, el }
}
// Simuliert eine Tastatureingabe wie der Browser: zuerst handleTextInput, sonst normal einfügen.
const type = (e: Editor, ch: string) => {
  const { from, to } = e.state.selection
  const v = e.view
  if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to))))
    v.dispatch(v.state.tr.insertText(ch, from, to))
}
const broken = (el: HTMLElement) => [...el.querySelectorAll('.link-broken')].map((a) => a.textContent)

describe('Link-Darstellung', () => {
  it('kaputte Links bekommen eine eigene Klasse, Markdown bleibt gleich', () => {
    let gone = 'gone.md'
    const { e, el } = make('[a](ok.md) [b](gone.md)', { linkKind: (h) => (h === gone ? 'broken' : 'note') })
    expect(broken(el)).toEqual(['b'])
    expect(el.querySelector('a:has(.link-broken)')?.textContent).toBe('b')
    expect(el.querySelector('.link-broken')?.getAttribute('title')).toBe('Verlinkte Notiz nicht gefunden')
    gone = 'ok.md'
    refreshLinkStyles(e)
    expect(broken(el)).toEqual(['a'])
    expect(e.getMarkdown().trim()).toBe('[a](ok.md) [b](gone.md)')
  })

  it('setContent und programmatische Änderungen werden sofort neu bewertet', () => {
    const { e, el } = make('x', { linkKind: (h) => (h === 'gone.md' ? 'broken' : 'note') })
    e.commands.setContent('[c](gone.md)', { contentType: 'markdown' })
    expect(broken(el)).toEqual(['c'])
    e.commands.insertContentAt(1, { type: 'text', text: 'y', marks: [{ type: 'link', attrs: { href: 'gone.md' } }] })
    expect(el.querySelectorAll('.link-broken').length).toBeGreaterThan(0)
    expect(el.querySelector('.link-note')).toBeNull()
  })

  it('Tippen bewertet nicht bei jedem Tastendruck neu', () => {
    let calls = 0
    const { e } = make('[a](ok.md) Ende', { linkKind: () => (calls++, 'note') })
    const before = calls
    e.commands.setTextSelection(e.state.doc.content.size - 1)
    type(e, 'x')
    type(e, 'y')
    expect(calls).toBe(before)
  })

  it('nach dem Tippen wird 250 ms später neu bewertet', () => {
    vi.useFakeTimers()
    try {
      let gone = 'x'
      const { e, el } = make('[a](ok.md) Ende', { linkKind: (h) => (h === gone ? 'broken' : 'note') })
      gone = 'ok.md'
      e.commands.setTextSelection(e.state.doc.content.size - 1)
      type(e, 'x')
      vi.advanceTimersByTime(200)
      type(e, 'y')
      vi.advanceTimersByTime(200)
      expect(broken(el)).toEqual([])
      vi.advanceTimersByTime(60)
      expect(broken(el)).toEqual(['a'])
      expect(e.getMarkdown().trim()).toBe('[a](ok.md) Endexy')
    } finally {
      vi.useRealTimers()
    }
  })

  it('Löschen per Browser (nach dem keydown, später vom DOM-Observer) bewertet nicht neu', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      let gone = 'x'
      const { e, el } = make('[a](ok.md) Ende', { linkKind: (h) => (calls++, h === gone ? 'broken' : 'note') })
      gone = 'ok.md'
      const before = calls
      const v = e.view
      v.someProp('handleKeyDown', (f) => f(v, new KeyboardEvent('keydown', { key: 'Backspace' })))
      await Promise.resolve() // Mikrotask-Grenze: Browser löscht nativ, Änderung kommt später
      vi.advanceTimersByTime(20)
      const end = e.state.doc.content.size - 1
      v.dispatch(v.state.tr.delete(end - 1, end))
      expect(calls).toBe(before)
      vi.advanceTimersByTime(260)
      expect(broken(el)).toEqual(['a'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('ohne linkKind keine Klassen', () => {
    const { el } = make('[a](ok.md)')
    expect(el.querySelector('[class^="link-"]')).toBeNull()
  })
})

describe('[[-Auslöser', () => {
  it('[[ löst den Picker aus, nicht im Code', () => {
    const calls: { from: number; to: number }[] = []
    const { e } = make('Hi', { onLinkTrigger: (r) => calls.push(r) })
    e.commands.setTextSelection(3)
    type(e, '[')
    type(e, '[')
    expect(calls).toHaveLength(1)
    expect(e.state.doc.textBetween(calls[0].from, calls[0].to)).toBe('[[')
    e.commands.setContent('```\nx\n```', { contentType: 'markdown' })
    e.commands.setTextSelection(2)
    type(e, '[')
    type(e, '[')
    expect(calls).toHaveLength(1)
  })

  it('nicht in Inline-Code', () => {
    const calls: unknown[] = []
    const { e } = make('a `code` b', { onLinkTrigger: (r) => calls.push(r) })
    e.commands.setTextSelection(5) // mitten in "code"
    type(e, '[')
    type(e, '[')
    expect(calls).toHaveLength(0)
  })
})

describe('Link-Befehle', () => {
  it('applyLink: leere Auswahl fügt Titel ein, danach wird nicht weiterverlinkt', () => {
    const { e } = make('Hallo')
    e.commands.setTextSelection(6)
    e.commands.insertContent(' ')
    applyLink(e, { href: 'Todo.md', text: 'Todo' })
    e.commands.insertContent(' weiter')
    expect(e.getMarkdown().trim()).toBe('Hallo [Todo](Todo.md) weiter')
  })

  it('applyLink zweimal hintereinander ergibt zwei Links', () => {
    const { e } = make('Hallo')
    e.commands.setTextSelection(6)
    e.commands.insertContent(' ')
    applyLink(e, { href: 'A.md', text: 'A' })
    applyLink(e, { href: 'B.md', text: 'B' })
    expect(e.getMarkdown().trim()).toBe('Hallo [A](A.md)[B](B.md)')
  })

  it('applyLink: Cursor im Link ändert ihn', () => {
    const { e } = make('x [alt](a.md) y')
    e.commands.setTextSelection(5)
    applyLink(e, { href: 'b.md', text: 'B' })
    expect(e.getMarkdown().trim()).toBe('x [alt](b.md) y')
  })

  it('applyLink: Auswahl wird Linktext', () => {
    const { e } = make('siehe hier')
    e.commands.setTextSelection({ from: 7, to: 11 })
    applyLink(e, { href: 'Todo.md', text: 'Todo' })
    expect(e.getMarkdown().trim()).toBe('siehe [hier](Todo.md)')
  })

  it('applyLink: ersetzt [[ und ändert bestehende Links', () => {
    const { e } = make('A [[')
    applyLink(e, { href: 'Todo.md', text: 'Todo' }, { from: 3, to: 5 })
    expect(e.getMarkdown().trim()).toBe('A [Todo](Todo.md)')
    const b = make('[alt](a.md)').e
    b.commands.setTextSelection(2)
    applyLink(b, { href: 'b.md', text: 'B' })
    expect(b.getMarkdown().trim()).toBe('[alt](b.md)')
  })

  it('removeLink behält den Text; linkAt findet den Bereich', () => {
    const { e } = make('[alt](a.md) x')
    expect(linkAt(e, 2)).toEqual({ from: 1, to: 4, href: 'a.md' })
    expect(linkAt(e, 6)).toBeNull()
    removeLink(e, 2)
    expect(e.getMarkdown().trim()).toBe('alt x')
  })
})
