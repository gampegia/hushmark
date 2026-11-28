// @vitest-environment happy-dom
// Formelansicht: KaTeX-Darstellung, Quelltext per Klick bearbeiten, Fehleranzeige.
import type { Editor } from '@tiptap/core'
import katex from 'katex'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountEditor } from './helpers/round-trip'

// KaTeX checks the document mode once on import and refuses quirks mode. The app page has a
// doctype; happy-dom reports no compatMode, so set it before the imports run.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

/** Position of the first node of `type`, found in the document (preflight M2). */
function posOf(ed: Editor, type: 'inlineMath' | 'blockMath'): number {
  let pos = -1
  ed.state.doc.descendants((node, p) => {
    if (pos < 0 && node.type.name === type) pos = p
    return pos < 0
  })
  if (pos < 0) throw new Error(`no ${type}`)
  return pos
}

function openInline(ed: Editor): HTMLInputElement {
  ed.commands.setNodeSelection(posOf(ed, 'inlineMath'))
  return ed.view.dom.querySelector<HTMLInputElement>('input.math-source')!
}

function openBlock(ed: Editor): HTMLTextAreaElement {
  ed.commands.setNodeSelection(posOf(ed, 'blockMath'))
  return ed.view.dom.querySelector<HTMLTextAreaElement>('textarea.math-source')!
}

const key = (el: HTMLElement, k: string, init: KeyboardEventInit = {}): void => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }))
}

afterEach(() => vi.restoreAllMocks())

describe('Formelansicht', () => {
  it('renders KaTeX', () => {
    const ed = mountEditor('A $x^2$ B')
    expect(ed.view.dom.querySelector('.math-inline .math-render .katex')).not.toBeNull()
    expect(ed.view.dom.querySelector('.math-inline')!.getAttribute('data-latex')).toBe('x^2')
    ed.destroy()
  })

  it('renders a block formula in display mode', () => {
    const ed = mountEditor('$$\nx\n$$')
    expect(ed.view.dom.querySelector('.math-block .math-render .katex-display')).not.toBeNull()
    ed.destroy()
  })

  it('invalid LaTeX shows the source in error style', () => {
    const ed = mountEditor('A $\\frac{1}{$ B')
    const el = ed.view.dom.querySelector('.math-inline')!
    expect(el.classList.contains('math-error')).toBe(true)
    expect(el.textContent).toContain('\\frac{1}{')
    expect(el.querySelector('.math-render')!.getAttribute('title')).toMatch(/KaTeX/)
    ed.destroy()
  })

  it('selecting the formula opens the source editor, focused', () => {
    const ed = mountEditor('A $x$ B')
    const host = ed.view.dom.parentElement!
    document.body.append(host) // focus needs a connected element
    const input = openInline(ed)
    expect(input).not.toBeNull()
    expect(input.value).toBe('x')
    expect(document.activeElement).toBe(input)
    expect(ed.view.dom.querySelector('.math-inline')!.classList.contains('math-editing')).toBe(true)
    ed.destroy()
    host.remove()
  })

  it('editing the source changes the saved Markdown', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = 'y^2'
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $y^2$ B')
    const el = ed.view.dom.querySelector('.math-inline')!
    expect(el.classList.contains('math-editing')).toBe(false)
    expect(el.getAttribute('data-latex')).toBe('y^2')
    expect(ed.view.dom.querySelector('input.math-source')).toBeNull()
    ed.destroy()
  })

  it('an edit is one undo step', () => {
    const ed = mountEditor('A $x$ B')
    ed.view.dispatch(closeHistory(ed.state.tr)) // keep the load out of the edit's undo group
    const input = openInline(ed)
    input.value = 'y'
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $y$ B')
    ed.commands.undo()
    expect(ed.getMarkdown()).toBe('A $x$ B')
    ed.destroy()
  })

  it('block keeps its form after an edit', () => {
    const ed = mountEditor('$$\nx\n$$')
    const area = openBlock(ed)
    expect(area.value).toBe('x')
    area.value = 'z'
    key(area, 'Enter') // plain Enter is a new line in the block source
    // trim(): the editor keeps an empty paragraph after a final block (as in the round-trip suite)
    expect(ed.getMarkdown().trim()).toBe('$$\nx\n$$')
    key(area, 'Enter', { ctrlKey: true })
    expect(ed.getMarkdown().trim()).toBe('$$\nz\n$$')
    ed.destroy()
  })

  it('empty source deletes the formula', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = '   '
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A  B')
    ed.destroy()
  })

  it('Escape keeps the old source', () => {
    const ed = mountEditor('A $x$ B')
    const pos = posOf(ed, 'inlineMath')
    const input = openInline(ed)
    input.value = 'y'
    key(input, 'Escape')
    expect(ed.getMarkdown()).toBe('A $x$ B')
    expect(ed.view.dom.querySelector('input.math-source')).toBeNull()
    expect(ed.state.selection.empty).toBe(true)
    expect(ed.state.selection.from).toBe(pos + 1)
    ed.destroy()
  })

  it('blur commits the edit', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = 'w'
    input.dispatchEvent(new FocusEvent('blur'))
    expect(ed.getMarkdown()).toBe('A $w$ B')
    ed.destroy()
  })

  it('an unchanged source creates no transaction', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    const onUpdate = vi.fn()
    ed.on('update', onUpdate)
    key(input, 'Enter')
    expect(onUpdate).not.toHaveBeenCalled()
    expect(ed.view.dom.querySelector('input.math-source')).toBeNull()
    ed.destroy()
  })

  it('inline commit trims the source', () => {
    // An input field drops newlines itself (value sanitising); the commit also removes any left.
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = '  a + b  '
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $a + b$ B')
    ed.destroy()
  })

  it('an inline source with $ is refused and stays open as invalid', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = 'a$b'
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $x$ B')
    expect(ed.view.dom.contains(input)).toBe(true)
    expect(input.classList.contains('math-invalid')).toBe(true)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    input.value = 'ab'
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $ab$ B')
    ed.destroy()
  })

  it('an edited formula before a digit still saves as a formula', () => {
    const ed = mountEditor('A $$x$$5 B')
    expect(posOf(ed, 'inlineMath')).toBeGreaterThan(0)
    const input = openInline(ed)
    input.value = 'y'
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $$y$$5 B')
    ed.destroy()
  })

  it('an edit keeps the delimiter and the marks', () => {
    const ed = mountEditor('A **$$x$$** B')
    const input = openInline(ed)
    input.value = 'y'
    key(input, 'Enter')
    const node = ed.state.doc.nodeAt(posOf(ed, 'inlineMath'))!
    expect(node.attrs.delim).toBe('$$')
    expect(node.marks.map((m) => m.type.name)).toEqual(['bold'])
    expect(ed.getMarkdown()).toBe('A **$$y$$** B')
    ed.destroy()
  })

  it('an inline $$ formula alone in its paragraph displays as a block', () => {
    const ed = mountEditor('$$x$$\n\nA $$y$$ B')
    const [alone, inText] = [...ed.view.dom.querySelectorAll('.math-inline')]
    expect(alone.classList.contains('math-display')).toBe(true)
    expect(alone.querySelector('.katex-display')).not.toBeNull()
    expect(inText.classList.contains('math-display')).toBe(false)
    expect(inText.querySelector('.katex-display')).toBeNull()
    expect(ed.getMarkdown()).toBe('$$x$$\n\nA $$y$$ B')
    // Text added next to it: shown inline again.
    ed.commands.insertContentAt(posOf(ed, 'inlineMath') + 1, ' z')
    const first = ed.view.dom.querySelector('.math-inline')!
    expect(first.classList.contains('math-display')).toBe(false)
    expect(first.querySelector('.katex-display')).toBeNull()
    ed.destroy()
  })

  it('events inside the source field are not handled by the editor', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    const before = ed.getMarkdown()
    key(input, 'Backspace')
    key(input, 'a', { ctrlKey: true })
    expect(ed.getMarkdown()).toBe(before)
    expect(ed.view.dom.contains(input)).toBe(true)
    ed.destroy()
  })

  it('typing in a paragraph does not re-render formulas', () => {
    const spy = vi.spyOn(katex, 'render')
    const ed = mountEditor('A $x$ B $y$\n\n$$\nz\n$$\n\nText')
    expect(spy).toHaveBeenCalled() // the spy is wired (preflight m5)
    spy.mockClear()
    ed.commands.insertContentAt(ed.state.doc.content.size - 1, 'abc')
    expect(spy).not.toHaveBeenCalled()
    ed.destroy()
  })

  it('an edit re-renders only that formula', () => {
    const ed = mountEditor('A $x$ B $y$')
    const input = openInline(ed)
    const spy = vi.spyOn(katex, 'render')
    input.value = 'q'
    key(input, 'Enter')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0]).toBe('q')
    ed.destroy()
  })
})

describe('Formelansicht: Review-Runde 1', () => {
  const field = (ed: Editor) => ed.view.dom.querySelector<HTMLInputElement>('input.math-source')
  const commitEdit = (ed: Editor, latex: string): void => {
    const input = openInline(ed)
    input.value = latex
    key(input, 'Enter')
    ed.view.dispatch(closeHistory(ed.state.tr)) // separate undo steps
  }

  it('a click reopens the field after a blur left the formula selected', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.dispatchEvent(new FocusEvent('blur')) // unchanged: the node selection stays
    expect(field(ed)).toBeNull()
    ed.view.dom.querySelector('.math-inline')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(field(ed)).not.toBeNull()
    ed.destroy()
  })

  it('undo and redo go through edits without opening the field', () => {
    const ed = mountEditor('A $x$ B')
    ed.view.dispatch(closeHistory(ed.state.tr))
    commitEdit(ed, 'y')
    commitEdit(ed, 'z')
    expect(ed.getMarkdown()).toBe('A $z$ B')
    ed.commands.undo()
    expect(field(ed)).toBeNull()
    ed.commands.undo()
    expect(field(ed)).toBeNull()
    expect(ed.getMarkdown()).toBe('A $x$ B')
    ed.commands.redo()
    ed.commands.redo()
    expect(field(ed)).toBeNull()
    expect(ed.getMarkdown()).toBe('A $z$ B')
    ed.destroy()
  })

  it('Ctrl+Z in an untouched field undoes in the editor', () => {
    const ed = mountEditor('A $x$ B')
    ed.view.dispatch(closeHistory(ed.state.tr))
    commitEdit(ed, 'y')
    const input = openInline(ed)
    key(input, 'z', { ctrlKey: true })
    expect(ed.getMarkdown()).toBe('A $x$ B')
    expect(field(ed)).toBeNull()
    // The undo left the formula selected: a click opens the field again.
    ed.view.dom.querySelector('.math-inline')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    key(field(ed)!, 'y', { ctrlKey: true })
    expect(ed.getMarkdown()).toBe('A $y$ B')
    ed.destroy()
  })

  it('an app shortcut in the field commits first and still reaches the app', () => {
    const ed = mountEditor('A $x$ B')
    const host = ed.view.dom.parentElement!
    document.body.append(host)
    const seen: string[] = []
    const onKey = (e: KeyboardEvent): void => {
      seen.push(`${e.key}:${ed.getMarkdown()}:${e.defaultPrevented}`)
    }
    window.addEventListener('keydown', onKey)
    const input = openInline(ed)
    input.value = 'w'
    key(input, 'w', { ctrlKey: true }) // e.g. close tab: the save must see the edit
    expect(seen).toEqual(['w:A $w$ B:false'])
    window.removeEventListener('keydown', onKey)
    ed.destroy()
    host.remove()
  })

  it('AltGr characters and field shortcuts do not commit', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = 'x_'
    key(input, '{', { ctrlKey: true, altKey: true }) // AltGr+7 on a German keyboard
    key(input, 'a', { ctrlKey: true })
    key(input, 'c', { ctrlKey: true })
    expect(ed.getMarkdown()).toBe('A $x$ B')
    expect(field(ed)).toBe(input)
    ed.destroy()
  })

  it('a new latex from outside refreshes an untouched field', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    const pos = posOf(ed, 'inlineMath')
    const tr = ed.state.tr.setNodeAttribute(pos, 'latex', 'neu')
    ed.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
    expect(field(ed)).toBe(input)
    expect(input.value).toBe('neu')
    input.dispatchEvent(new FocusEvent('blur'))
    expect(ed.getMarkdown()).toBe('A $neu$ B') // the blur does not write the old source back
    ed.destroy()
  })

  it('a typed value survives a latex change from outside', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = 'mein'
    const pos = posOf(ed, 'inlineMath')
    const tr = ed.state.tr.setNodeAttribute(pos, 'latex', 'neu')
    ed.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
    expect(input.value).toBe('mein')
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $mein$ B')
    ed.destroy()
  })
})

describe('Formelansicht: PR-4-Review', () => {
  const field = (ed: Editor) => ed.view.dom.querySelector<HTMLInputElement>('input.math-source')

  it('an unchanged formula with an escaped dollar closes on Enter, file unchanged', () => {
    const ed = mountEditor('Kosten $\\$5$')
    const input = openInline(ed)
    expect(input.value).toBe('\\$5')
    key(input, 'Enter')
    expect(field(ed)).toBeNull()
    expect(input.classList.contains('math-invalid')).toBe(false)
    expect(ed.getMarkdown()).toBe('Kosten $\\$5$')
    ed.destroy()
  })

  it('an edit to an escaped dollar saves and reloads as math', () => {
    const ed = mountEditor('Kosten $\\$5$')
    const input = openInline(ed)
    input.value = '\\$6'
    key(input, 'Enter')
    expect(field(ed)).toBeNull()
    const md = ed.getMarkdown()
    expect(md).toBe('Kosten $\\$6$')
    const again = mountEditor(md)
    expect(again.state.doc.nodeAt(posOf(again, 'inlineMath'))!.attrs.latex).toBe('\\$6')
    again.destroy()
    ed.destroy()
  })

  it('an unescaped $ is still refused', () => {
    const ed = mountEditor('Kosten $\\$5$')
    const input = openInline(ed)
    input.value = '\\$5 $'
    key(input, 'Enter')
    expect(field(ed)).toBe(input)
    expect(input.classList.contains('math-invalid')).toBe(true)
    expect(ed.getMarkdown()).toBe('Kosten $\\$5$')
    ed.destroy()
  })

  it('a multi-line paste into the inline field drops % comments before joining', () => {
    const ed = mountEditor('A $x$ B')
    const input = openInline(ed)
    input.value = ''
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? 'a + b % sum\n + c' : '') } })
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(input.value).toBe('a + b + c')
    key(input, 'Enter')
    expect(ed.getMarkdown()).toBe('A $a + b + c$ B')
    ed.destroy()
  })
})
