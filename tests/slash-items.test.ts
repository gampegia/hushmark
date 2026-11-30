// @vitest-environment happy-dom
// Slash menu: offered commands (dry run + deny list), matching, menu model keys and running.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import type { NoteData } from '../src/shared/api'

// KaTeX refuses quirks mode on import; happy-dom reports no compatMode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const notes = new Map<string, NoteData>()
;(window as any).api = {
  readNote: vi.fn(async (path: string) => ({ ...notes.get(path)! })),
  saveNote: vi.fn(async (req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  saveNoteSync: vi.fn((req: { path: string; id: string }) => ({ path: req.path, id: req.id, updated: '' })),
  setTitle: vi.fn(),
  findById: vi.fn(async () => null)
}

const { createExtensions } = await import('../src/renderer/src/editor/extensions')
const { slashSession } = await import('../src/renderer/src/editor/slash')
const { SLASH_IDS } = await import('../src/renderer/src/commands')
const { SlashMenuModel, slashAvailable, slashMatches } = await import('../src/renderer/src/slash-items')
type SlashHooks = import('../src/renderer/src/editor/slash').SlashHooks
type Command = import('../src/renderer/src/commands').Command
type SlashView = import('../src/renderer/src/slash-items').SlashView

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
const type = (e: Editor, s: string) => {
  for (const ch of s) {
    const { from, to } = e.state.selection
    const v = e.view
    if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to))))
      v.dispatch(v.state.tr.insertText(ch, from, to))
  }
}
/** Caret at the end of the last non-empty textblock (TrailingNode may add an empty paragraph after a list). */
const caretEnd = (e: Editor) => {
  let end = 1
  e.state.doc.descendants((n, p) => {
    if (n.isTextblock && n.content.size > 0) end = p + 1 + n.content.size
  })
  e.commands.setTextSelection(end)
}
const backspace = (e: Editor) => {
  const { from } = e.state.selection
  e.view.dispatch(e.state.tr.delete(from - 1, from))
}
const ids = (cs: readonly Command[]) => cs.map((c) => c.id)
const host = () => ({ editLink: vi.fn() })

/** Editor with "md", caret at the end, typed text; returns editor and session. */
const at = (md: string, typed: string, h = host()) => {
  const e = make(md)
  caretEnd(e)
  type(e, typed)
  const s = slashSession(e.state)
  expect(s, md + typed).not.toBeNull()
  expect(e.state.doc.textBetween(s!.from - 3, s!.from - 1), md).toBe('oo')
  return { e, s: s!, h }
}

describe('slashAvailable', () => {
  it('paragraph: all 14 offered in spec order', () => {
    const { e, s, h } = at('foo', ' /')
    expect(ids(slashAvailable(e, s, h))).toEqual(SLASH_IDS)
  })

  it('bullet and task item: no headings, no divider, no quote', () => {
    const hidden = ['format.h1', 'format.h2', 'format.h3', 'insert.hr']
    const bullet = at('- foo', ' /')
    const b = ids(slashAvailable(bullet.e, bullet.s, bullet.h))
    for (const id of [...hidden, 'format.quote']) expect(b, id).not.toContain(id)
    expect(b).toContain('insert.link')
    // Ruling F8: quote availability in a task item is pinned by Task 6's matrix, not here.
    const task = at('- [ ] foo', ' /')
    const t = ids(slashAvailable(task.e, task.s, task.h))
    for (const id of hidden) expect(t, id).not.toContain(id)
    expect(t).toContain('insert.table')
  })

  it('callout body: no divider', () => {
    const { e, s, h } = at('> [!NOTE]\n> foo', ' /')
    const got = ids(slashAvailable(e, s, h))
    expect(got).not.toContain('insert.hr')
    expect(got).toContain('format.h1')
  })

  it('a list inside a callout gets both deny rows', () => {
    const { e, s, h } = at('> [!NOTE]\n> - foo', ' /')
    const got = ids(slashAvailable(e, s, h))
    for (const id of ['format.h1', 'format.h2', 'format.h3', 'insert.hr']) expect(got, id).not.toContain(id)
  })

  it('dry runs change nothing', () => {
    const { e, s, h } = at('foo', ' /')
    const before = e.state
    slashAvailable(e, s, h)
    expect(e.state).toBe(before)
    expect(h.editLink).not.toHaveBeenCalled()
  })
})

describe('slashMatches', () => {
  it('matching: /ta puts Tabelle first, Checkliste offered', () => {
    const { e, s, h } = at('foo', ' /ta')
    const got = ids(slashMatches(e, s, h))
    expect(got[0]).toBe('insert.table')
    expect(got).toContain('format.taskList')
  })

  it.each([
    ['/h2', 'format.h2'],
    ['/todo', 'format.taskList'],
    ['/table', 'insert.table'],
    ['/uberschrift', 'format.h1'],
    ['/code block', 'format.codeBlock']
  ])('matching: %s first is %s', (q, first) => {
    const { e, s, h } = at('foo', ' ' + q)
    expect(ids(slashMatches(e, s, h))[0]).toBe(first)
  })
})

describe('SlashMenuModel', () => {
  const setup = (md: string, h = host()) => {
    const render = vi.fn((_v: SlashView | null) => {})
    const model = new SlashMenuModel(() => h, render)
    const e = make(md, model)
    caretEnd(e)
    const last = () => render.mock.calls.at(-1)![0]
    return { e, model, render, last, h }
  }

  it('renders items with focus 0 on open', () => {
    const { e, last } = setup('foo')
    type(e, ' /')
    const v = last()!
    expect(v.editor).toBe(e)
    expect(v.focus).toBe(0)
    expect(ids(v.items)).toEqual(SLASH_IDS)
    expect(v.session).toEqual(slashSession(e.state))
  })

  it('arrows wrap, same query keeps the focus, a new query resets it', () => {
    const { e, model, last } = setup('foo')
    type(e, ' /')
    expect(model.onKey(e, 'ArrowUp')).toBe(true)
    expect(last()!.focus).toBe(SLASH_IDS.length - 1)
    expect(model.onKey(e, 'ArrowDown')).toBe(true)
    expect(last()!.focus).toBe(0)
    model.onKey(e, 'ArrowDown')
    model.onKey(e, 'ArrowDown')
    expect(last()!.focus).toBe(2)
    // same query, new session object: focus stays
    model.onChange(e, { ...slashSession(e.state)! })
    expect(last()!.focus).toBe(2)
    type(e, 'h')
    expect(last()!.focus).toBe(0)
  })

  it('no match: hidden, still tracking; Backspace brings it back', () => {
    const { e, last } = setup('foo')
    type(e, ' /xy')
    expect(last()).toBeNull()
    expect(slashSession(e.state)).not.toBeNull()
    backspace(e)
    backspace(e)
    expect(last()).not.toBeNull()
    expect(ids(last()!.items)).toEqual(SLASH_IDS)
  })

  it('no match and a typed space closes', () => {
    const { e, last } = setup('foo')
    type(e, ' /xy ')
    expect(slashSession(e.state)).toBeNull()
    expect(last()).toBeNull()
    expect(e.getMarkdown()).toBe('foo /xy ')
  })

  it('a space inside a still matching query keeps it open', () => {
    const { e, last } = setup('foo')
    type(e, ' /code ')
    expect(slashSession(e.state)).not.toBeNull()
    expect(ids(last()!.items)).toContain('format.codeBlock')
  })

  it('Enter with no match closes and returns false', () => {
    const { e, model } = setup('foo')
    type(e, ' /xy')
    expect(model.onKey(e, 'Enter')).toBe(false)
    expect(slashSession(e.state)).toBeNull()
    expect(e.getMarkdown()).toBe('foo /xy')
    expect(model.onKey(e, 'ArrowDown')).toBe(false)
  })

  it('Enter runs the focused command, "/query" is gone in one step', () => {
    const one = setup('foo')
    type(one.e, ' /ta')
    expect(one.model.onKey(one.e, 'Enter')).toBe(true)
    expect(one.e.state.doc.firstChild!.type.name).toBe('paragraph')
    expect(one.e.getMarkdown()).not.toContain('/ta')
    expect(one.e.getMarkdown()).toContain('|')
    expect(slashSession(one.e.state)).toBeNull()
    expect(one.last()).toBeNull()
    one.e.commands.undo()
    expect(one.e.getMarkdown()).toBe('foo /ta')

    const two = setup('foo')
    type(two.e, ' /h2')
    expect(two.model.onKey(two.e, 'Enter')).toBe(true)
    expect(two.e.getMarkdown().trimEnd()).toBe('## foo')
  })

  // Full key path: every plugin's handleKeyDown in priority order, then the editor keymaps.
  const press = (e: Editor, k: string) => {
    const ev = new KeyboardEvent('keydown', { key: k, cancelable: true })
    return !!e.view.someProp('handleKeyDown', (f) => f(e.view, ev))
  }

  it('a "/" followed by a space is plain text: Enter makes a new paragraph', () => {
    for (const [md, typed, text] of [
      ['Seite', ' 1 / 2', 'Seite 1 / 2'],
      ['Pfad:', ' / ', 'Pfad: / ']
    ]) {
      const { e, render } = setup(md)
      type(e, typed)
      expect(slashSession(e.state), typed).toBeNull()
      expect(render).toHaveBeenLastCalledWith(null)
      press(e, 'Enter')
      expect(e.state.doc.firstChild!.type.name).toBe('paragraph')
      expect(e.state.doc.firstChild!.textContent).toBe(text)
      expect(e.state.doc.childCount).toBe(2)
    }
  })

  it('Escape is swallowed only while rows are shown', () => {
    const shown = setup('foo')
    type(shown.e, ' /ta')
    expect(press(shown.e, 'Escape')).toBe(true)
    expect(slashSession(shown.e.state)).toBeNull()

    const hidden = setup('foo')
    type(hidden.e, ' /xy')
    expect(slashSession(hidden.e.state)).not.toBeNull()
    expect(hidden.last()).toBeNull()
    expect(press(hidden.e, 'Escape')).toBe(false)
    expect(slashSession(hidden.e.state)).toBeNull()
    expect(hidden.e.getMarkdown()).toBe('foo /xy')
  })

  it('Tab in a list item with the menu open indents the item', () => {
    const { e, last } = setup('- a\n- foo')
    type(e, ' /')
    expect(last()).not.toBeNull()
    press(e, 'Tab')
    expect(e.getMarkdown().trimEnd()).toBe('- a\n  - foo /')
  })

  it('choose(i) runs that row', () => {
    const { e, model, last } = setup('foo')
    type(e, ' /')
    expect(ids(last()!.items)[3]).toBe('format.bulletList')
    model.choose(3)
    expect(e.getMarkdown().trimEnd()).toBe('- foo')
    expect(slashSession(e.state)).toBeNull()
  })

  it('link: host gets the "/query" range, nothing replaced yet', () => {
    const { e, model, h } = setup('foo')
    type(e, ' /li')
    model.onKey(e, 'Enter')
    expect(h.editLink).toHaveBeenCalledWith(e, { from: 5, to: 8 })
    expect(e.getMarkdown()).toBe('foo /li')
    expect(slashSession(e.state)).toBeNull()
  })

  it('block command removes the space before "/" at the block end, link keeps it', () => {
    const blk = setup('foo')
    type(blk.e, ' /h1')
    blk.model.onKey(blk.e, 'Enter')
    expect(blk.e.getMarkdown().trimEnd()).toBe('# foo')

    const nbsp = setup('foo')
    type(nbsp.e, ' /h1')
    nbsp.model.onKey(nbsp.e, 'Enter')
    expect(nbsp.e.getMarkdown().trimEnd()).toBe('# foo')

    const lnk = setup('foo')
    type(lnk.e, ' /link')
    lnk.model.onKey(lnk.e, 'Enter')
    expect(lnk.h.editLink).toHaveBeenCalledWith(lnk.e, { from: 5, to: 10 })
  })

  it('close() ends the session on the tracked editor', () => {
    const { e, model, last } = setup('foo')
    type(e, ' /')
    model.close()
    expect(slashSession(e.state)).toBeNull()
    expect(last()).toBeNull()
    expect(e.getMarkdown()).toBe('foo /')
  })
})
