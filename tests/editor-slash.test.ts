// @vitest-environment happy-dom
// Slash plugin: typed trigger, session mapping, close rules, key hooks, decoration, replace range.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { undoDepth } from '@tiptap/pm/history'
import type { NoteData } from '../src/shared/api'

// KaTeX refuses quirks mode on import; happy-dom reports no compatMode (see editor-math-view.test.ts).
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

const { createExtensions } = await import('../src/renderer/src/editor/extensions')
const { closeSlash, slashKey, slashReplaceRange, slashSession } = await import('../src/renderer/src/editor/slash')
const { commandById } = await import('../src/renderer/src/commands')
const { Tabs } = await import('../src/renderer/src/tabs')
type SlashHooks = import('../src/renderer/src/editor/slash').SlashHooks

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))

const make = (md: string, hooks?: SlashHooks) => {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const e = new Editor({ element: el, extensions: createExtensions({ slash: hooks }) })
  editors.push(e)
  e.commands.setContent(md, { contentType: 'markdown' })
  return e
}
// Keyboard input as the browser does it: handleTextInput first, else a plain insert.
const type = (e: Editor, s: string) => {
  for (const ch of s) {
    const { from, to } = e.state.selection
    const v = e.view
    if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to))))
      v.dispatch(v.state.tr.insertText(ch, from, to))
  }
}
// The slash plugin's own keydown handler (other plugins would handle Enter etc. themselves).
const key = (e: Editor, k: string, mods: KeyboardEventInit = {}) =>
  !!slashKey.get(e.state)!.props.handleKeyDown!.call(undefined as never, e.view, new KeyboardEvent('keydown', { key: k, ...mods }))
/** Caret at the end of the last textblock (TrailingNode may add an empty paragraph after a heading). */
const caretEnd = (e: Editor) => e.commands.setTextSelection(endOfLastText(e))
function endOfLastText(e: Editor): number {
  let end = 1
  e.state.doc.descendants((n, p) => {
    if (n.isTextblock) end = p + 1 + n.content.size
  })
  return end
}
/** End of the content of the first node of that type. */
const endOf = (e: Editor, name: string) => {
  let end = -1
  e.state.doc.descendants((n, p) => {
    if (end < 0 && n.type.name === name) end = p + 1 + n.content.size
  })
  return end
}
const fake = () => ({ onChange: vi.fn(), onKey: vi.fn((_e: Editor, _k: string) => true) })
const docTrs = (e: Editor) => {
  const c = { n: 0 }
  e.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) c.n++
  })
  return c
}
const md = (e: Editor) => e.getMarkdown()

describe('trigger', () => {
  it.each([
    ['', '/'],
    ['foo', ' /'],
    ['foo', '\t/'],
    ['foo', '\u00a0/']
  ])('opens in %j after typing %j', (body, typed) => {
    const e = make(body)
    caretEnd(e)
    type(e, typed)
    const s = slashSession(e.state)
    expect(s).not.toBeNull()
    expect(s!.query).toBe('')
    expect(e.state.doc.textBetween(s!.from, s!.to)).toBe('/')
  })

  it('opens after a hard break', () => {
    const e = make('a')
    caretEnd(e)
    e.commands.setHardBreak()
    type(e, '/')
    expect(slashSession(e.state)).not.toBeNull()
  })

  it('opens in a heading, list item, task item, quote and callout body', () => {
    for (const body of ['# foo', '- foo', '- [ ] foo', '> foo', '> [!NOTE]\n> foo']) {
      const e = make(body)
      caretEnd(e)
      type(e, ' /')
      expect(slashSession(e.state), body).not.toBeNull()
    }
  })

  it.each(['https:/', 'x 1/', 'a/', 'C:/'])('no trigger in %j', (typed) => {
    const e = make('')
    caretEnd(e)
    type(e, typed)
    expect(slashSession(e.state)).toBeNull()
    expect(md(e).endsWith(typed)).toBe(true)
  })

  it('no trigger in a code block, inline code, a stored code mark, a table cell, a callout title, a footnote definition', () => {
    const cases: [string, (e: Editor) => void][] = [
      ['```\nfoo\n```', (e) => e.commands.setTextSelection(3)],
      ['a `foo` b', (e) => e.commands.setTextSelection(5)],
      ['foo', (e) => (caretEnd(e), e.commands.setMark('code'))],
      ['| a | b |\n| --- | --- |\n| c | d |', (e) => e.commands.setTextSelection(3)],
      ['> [!NOTE] Titel\n> body', (e) => e.commands.setTextSelection(3)],
      ['A[^1]\n\n[^1]: Notiz', (e) => e.commands.setTextSelection(endOf(e, 'footnoteDef'))]
    ]
    for (const [body, place] of cases) {
      const e = make(body)
      place(e)
      if (body.startsWith('|')) expect(e.state.selection.$from.node(1).type.name).toBe('table')
      if (body.startsWith('> [!')) expect(e.state.selection.$from.parent.type.name).toBe('calloutTitle')
      if (body.startsWith('A[^')) expect(e.state.selection.$from.parent.type.name).toBe('footnoteDef')
      if (body.startsWith('```')) expect(e.state.selection.$from.parent.type.name).toBe('codeBlock')
      type(e, ' /')
      expect(slashSession(e.state), body).toBeNull()
    }
  })

  it('no trigger after an inline node', () => {
    const e = make('![](a.png)')
    caretEnd(e)
    expect(e.state.selection.$from.nodeBefore?.type.name).toBe('image')
    type(e, '/')
    expect(slashSession(e.state)).toBeNull()
  })

  it('no trigger with a non-empty selection', () => {
    const e = make('a foo')
    e.commands.setTextSelection({ from: 3, to: 6 })
    type(e, '/')
    expect(slashSession(e.state)).toBeNull()
    expect(md(e)).toBe('a /')
  })

  it('no trigger while composing', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' ')
    Object.defineProperty(e.view, 'composing', { get: () => true, configurable: true })
    type(e, '/')
    expect(slashSession(e.state)).toBeNull()
  })

  it('a pasted or programmatic "/" does not open', () => {
    const e = make('foo')
    caretEnd(e)
    e.commands.insertContent(' /')
    expect(md(e)).toBe('foo /')
    expect(slashSession(e.state)).toBeNull()
  })

  it('the "/" is inserted once, as text, in one transaction', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' ')
    const c = docTrs(e)
    type(e, '/')
    expect(c.n).toBe(1)
    expect(md(e)).toBe('foo /')
    expect(slashSession(e.state)).toEqual({ from: 5, to: 6, query: '' })
  })
})

describe('session', () => {
  it('the query follows typing, spaces included', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /code bl')
    expect(slashSession(e.state)).toEqual({ from: 5, to: 13, query: 'code bl' })
  })

  it('Backspace past the "/" closes', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /t')
    e.commands.deleteRange({ from: 6, to: 7 })
    expect(slashSession(e.state)?.query).toBe('')
    e.commands.deleteRange({ from: 5, to: 6 })
    expect(slashSession(e.state)).toBeNull()
    expect(md(e)).toBe('foo ')
  })

  it('caret before the "/" or after the query end closes', () => {
    const e = make('foo bar')
    e.commands.setTextSelection(4)
    type(e, ' /ta')
    expect(slashSession(e.state)).toEqual({ from: 5, to: 8, query: 'ta' })
    e.commands.setTextSelection(6)
    expect(slashSession(e.state)).not.toBeNull()
    e.commands.setTextSelection(5)
    expect(slashSession(e.state)).toBeNull()

    const f = make('foo bar')
    f.commands.setTextSelection(4)
    type(f, ' /ta')
    f.commands.setTextSelection(9)
    expect(slashSession(f.state)).toBeNull()
  })

  it('a non-empty selection closes', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /ta')
    e.commands.setTextSelection({ from: 6, to: 8 })
    expect(slashSession(e.state)).toBeNull()
  })

  it('a query longer than 30 characters closes', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /' + 'a'.repeat(30))
    expect(slashSession(e.state)?.query).toHaveLength(30)
    type(e, 'a')
    expect(slashSession(e.state)).toBeNull()
  })

  it('Enter splitting the block closes', () => {
    const h = fake()
    h.onKey.mockReturnValue(false)
    const e = make('foo', h)
    caretEnd(e)
    type(e, ' /ta')
    expect(key(e, 'Enter')).toBe(false)
    expect(h.onKey).toHaveBeenCalledWith(e, 'Enter')
    e.commands.splitBlock()
    expect(slashSession(e.state)).toBeNull()
  })

  it('replacing the document closes', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /ta')
    e.commands.setContent('x', { emitUpdate: false })
    expect(slashSession(e.state)).toBeNull()
  })

  it('blur closes', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /ta')
    e.view.dom.dispatchEvent(new FocusEvent('blur'))
    expect(slashSession(e.state)).toBeNull()
    expect(md(e)).toBe('foo /ta')
  })

  it('Escape closes, keeps "/query", and typing on does not reopen', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /ta')
    expect(key(e, 'Escape')).toBe(true)
    expect(slashSession(e.state)).toBeNull()
    expect(md(e)).toBe('foo /ta')
    type(e, 'x')
    expect(slashSession(e.state)).toBeNull()
    expect(md(e)).toBe('foo /tax')
  })

  it('opening, filtering and closing add no undo step besides the typed text', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /ta')
    const depth = undoDepth(e.state)
    key(e, 'Escape')
    expect(undoDepth(e.state)).toBe(depth)

    type(e, ' /')
    const depth2 = undoDepth(e.state)
    let changed: boolean | undefined
    e.on('transaction', ({ transaction }) => (changed = transaction.docChanged))
    closeSlash(e)
    expect(changed).toBe(false)
    expect(slashSession(e.state)).toBeNull()
    expect(undoDepth(e.state)).toBe(depth2)
  })

  it('hooks: onChange on open, query change and close; onKey only for plain keys while active', () => {
    const h = fake()
    const e = make('foo', h)
    caretEnd(e)
    type(e, ' ')
    expect(key(e, 'ArrowDown')).toBe(false)
    expect(h.onChange).not.toHaveBeenCalled()
    type(e, '/')
    expect(h.onChange).toHaveBeenLastCalledWith(e, { from: 5, to: 6, query: '' })
    type(e, 't')
    expect(h.onChange).toHaveBeenLastCalledWith(e, { from: 5, to: 7, query: 't' })
    const calls = h.onChange.mock.calls.length
    e.view.dispatch(e.state.tr.setMeta('x', 1)) // unchanged session: no call
    expect(h.onChange).toHaveBeenCalledTimes(calls)

    for (const k of ['ArrowUp', 'ArrowDown', 'Enter']) expect(key(e, k)).toBe(true)
    expect(h.onKey.mock.calls.map((c) => c[1])).toEqual(['ArrowUp', 'ArrowDown', 'Enter'])
    expect(key(e, 'Tab')).toBe(false) // left to the editor (list indent)
    expect(key(e, 'Enter', { shiftKey: true })).toBe(false)
    expect(key(e, 'ArrowDown', { ctrlKey: true })).toBe(false)
    expect(key(e, 'ArrowDown', { altKey: true })).toBe(false)
    expect(key(e, 'a')).toBe(false)
    expect(h.onKey).toHaveBeenCalledTimes(3)

    closeSlash(e)
    expect(h.onChange).toHaveBeenLastCalledWith(e, null)
    expect(key(e, 'Enter')).toBe(false)
    expect(h.onKey).toHaveBeenCalledTimes(3)
  })

  it('destroy reports the end of an active session', () => {
    const h = fake()
    const e = make('foo', h)
    caretEnd(e)
    type(e, ' /')
    e.destroy()
    expect(h.onChange).toHaveBeenLastCalledWith(e, null)
  })

  it('without hooks, keys other than Escape are not handled', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /')
    expect(key(e, 'ArrowDown')).toBe(false)
    expect(key(e, 'Enter')).toBe(false)
  })

  it('decoration covers "/query" while active and is gone after close', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /ta')
    expect(e.view.dom.querySelector('.slash-query')?.textContent).toBe('/ta')
    closeSlash(e)
    expect(e.view.dom.querySelector('.slash-query')).toBeNull()
  })
})

describe('replace range', () => {
  const host = { editLink: vi.fn() }

  it('block command at the block end takes the spaces before "/"', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, '  /h1')
    expect(slashReplaceRange(e.state, slashSession(e.state)!, 'toggle')).toEqual({ from: 4, to: 9 })

    const f = make('foo')
    caretEnd(f)
    type(f, ' \t\u00a0/h1')
    expect(slashReplaceRange(f.state, slashSession(f.state)!, 'toggle')).toEqual({ from: 4, to: 10 })
  })

  it('block command at the block end also takes hard breaks before "/" (a trailing break does not round-trip)', () => {
    const e = make('foo')
    caretEnd(e)
    e.commands.setHardBreak()
    type(e, ' ')
    e.commands.setHardBreak()
    type(e, '/h1')
    // foo = 1..4, break 4, space 5, break 6, "/h1" 7..10
    expect(slashReplaceRange(e.state, slashSession(e.state)!, 'toggle')).toEqual({ from: 4, to: 10 })
    expect(slashReplaceRange(e.state, slashSession(e.state)!, 'inline')).toEqual({ from: 7, to: 10 })
  })

  it('not at the block end, or inline: only "/query"', () => {
    const e = make('foo bar')
    e.commands.setTextSelection(4)
    type(e, ' /h1')
    const s = slashSession(e.state)!
    expect(slashReplaceRange(e.state, s, 'toggle')).toEqual({ from: 5, to: 8 })

    const f = make('foo')
    caretEnd(f)
    type(f, ' /h1')
    const t = slashSession(f.state)!
    expect(slashReplaceRange(f.state, t, 'inline')).toEqual({ from: 5, to: 8 })
    expect(slashReplaceRange(f.state, t, 'toggle')).toEqual({ from: 4, to: 8 })
  })

  it('block insert mid-block takes the blanks before "/" and after the query', () => {
    const e = make('foo bar')
    e.commands.setTextSelection(4)
    type(e, ' /tabl')
    // "foo" 1..4, space 4, "/tabl" 5..10, space 10, "bar" 11..14
    const s = slashSession(e.state)!
    expect(slashReplaceRange(e.state, s, 'insert')).toEqual({ from: 4, to: 11 })
    expect(slashReplaceRange(e.state, s, 'toggle')).toEqual({ from: 5, to: 10 })
    expect(slashReplaceRange(e.state, s, 'inline')).toEqual({ from: 5, to: 10 })

    const f = make('foo')
    caretEnd(f)
    type(f, ' \t/hr')
    f.commands.setHardBreak()
    type(f, '\u00a0bar')
    // "foo" 1..4, space 4, tab 5, "/hr" 6..9, break 9, NBSP 10, "bar" 11..14
    const t = { from: 6, to: 9, query: 'hr' }
    expect(slashReplaceRange(f.state, t, 'insert')).toEqual({ from: 4, to: 11 })
  })

  it('block insert at the block end takes only the blanks before "/"', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /tabl')
    expect(slashReplaceRange(e.state, slashSession(e.state)!, 'insert')).toEqual({ from: 4, to: 10 })
  })

  it('undo after a mid-block insert restores "foo /tabl bar"', () => {
    const e = make('foo bar')
    e.commands.setTextSelection(4)
    type(e, ' /tabl')
    const s = slashSession(e.state)!
    commandById('insert.table')!.edit!(e, host, slashReplaceRange(e.state, s, 'insert'))
    const doc = e.state.doc
    expect(doc.firstChild!.textContent).toBe('foo')
    expect(doc.child(1).type.name).toBe('table')
    expect(doc.lastChild!.textContent).toBe('bar')
    e.commands.undo()
    expect(e.getMarkdown()).toBe('foo /tabl bar')
  })

  it('a "/" at the block start has nothing before it to take', () => {
    const e = make('')
    caretEnd(e)
    type(e, '/h1')
    expect(slashReplaceRange(e.state, slashSession(e.state)!, 'toggle')).toEqual({ from: 1, to: 4 })
  })

  it('undo after a slash command restores /query', () => {
    const e = make('foo')
    caretEnd(e)
    type(e, ' /h1')
    const s = slashSession(e.state)!
    commandById('format.h1')!.edit!(e, host, slashReplaceRange(e.state, s, 'toggle'))
    expect(e.getMarkdown().trimEnd()).toBe('# foo')
    e.commands.undo()
    expect(e.getMarkdown()).toBe('foo /h1')
  })

  it('loading a note is not an undo step', async () => {
    const div = () => document.body.appendChild(document.createElement('div'))
    const tabs = new Tabs(div(), div(), div())
    notes.set('P/S.md', { path: 'P/S.md', id: 'id-s', title: 'S', created: '', updated: '', body: 'foo' })
    const tab = (await tabs.open('P/S.md'))!
    try {
      const e = tab.editor
      caretEnd(e)
      type(e, ' /h1')
      const s = slashSession(e.state)!
      commandById('format.h1')!.edit!(e, host, slashReplaceRange(e.state, s, 'toggle'))
      expect(e.getMarkdown().trimEnd()).toBe('# foo')
      for (let i = 0; i < 5; i++) {
        e.commands.undo()
        expect(e.getMarkdown()).not.toBe('')
      }
      expect(e.getMarkdown()).toBe('foo')
    } finally {
      clearTimeout(tab.timer)
      await tabs.close(tab, false)
    }
  })

  it('link decorations stay mapped after a typed "/"', () => {
    const el = document.createElement('div')
    const e = new Editor({ element: el, extensions: createExtensions({ linkKind: () => 'broken' }) })
    editors.push(e)
    e.commands.setContent('x [a](gone.md)', { contentType: 'markdown' })
    e.commands.setTextSelection(1)
    type(e, '/')
    expect(slashSession(e.state)).not.toBeNull()
    expect(el.querySelector('.link-broken')?.textContent).toBe('a')
  })
})
