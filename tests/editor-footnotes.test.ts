// @vitest-environment happy-dom
// Footnotes in the editor: numbers shown as decorations (display only, the document never
// changes), Enter inside a definition, and edits that keep the saved bytes stable.
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RESCAN_DELAY } from '../src/renderer/src/editor/typing'
import { mountEditor, roundTrip } from './helpers/round-trip'

// KaTeX refuses quirks mode; happy-dom reports no compatMode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

afterEach(() => vi.useRealTimers())

const md = (ed: Editor): string => ed.getMarkdown().trim()
const refNumbers = (ed: Editor): (string | null)[] => [...ed.view.dom.querySelectorAll('.footnote-ref')].map((e) => e.getAttribute('data-n'))

/** Position of the first node of `type`. */
function posOf(ed: Editor, type: string): number {
  let pos = -1
  ed.state.doc.descendants((node, p) => {
    if (pos < 0 && node.type.name === type) pos = p
    return pos < 0
  })
  if (pos < 0) throw new Error(`no ${type}`)
  return pos
}

/** Position two characters into the first `footnoteLiteral` text (inside `[^`). */
function inLiteral(ed: Editor): number {
  let at = -1
  ed.state.doc.descendants((n, pos) => {
    if (at < 0 && n.marks.some((m) => m.type.name === 'footnoteLiteral')) at = pos + 2
  })
  if (at < 0) throw new Error('no literal')
  return at
}

const literalTexts = (ed: Editor): string[] => {
  const out: string[] = []
  ed.state.doc.descendants((n) => {
    if (n.isText && n.marks.some((m) => m.type.name === 'footnoteLiteral')) out.push(n.text ?? '')
  })
  return out
}

function press(ed: Editor, key: string): void {
  ed.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

describe('footnote numbers', () => {
  it('refs and defs show their number', () => {
    const ed = mountEditor('X[^note] Y[^1]\n\n[^1]: Eins.\n[^note]: Zwei.')
    expect(refNumbers(ed)).toEqual(['1', '2'])
    expect(ed.view.dom.querySelector('.footnote-def[data-id="note"]')?.getAttribute('data-n')).toBe('1')
    expect(ed.view.dom.querySelector('.footnote-def[data-id="1"]')?.getAttribute('data-n')).toBe('2')
    ed.destroy()
  })

  it('missing definition is marked', () => {
    const ed = mountEditor('A[^x]')
    const ref = ed.view.dom.querySelector('.footnote-ref')
    expect(ref?.classList.contains('footnote-missing')).toBe(true)
    expect(ref?.getAttribute('data-n')).toBe('1')
    ed.destroy()
  })

  it('a ref with a definition is not marked missing', () => {
    const ed = mountEditor('A[^x]\n\n[^x]: da.')
    expect(ed.view.dom.querySelector('.footnote-ref')?.classList.contains('footnote-missing')).toBe(false)
    ed.destroy()
  })

  it('a definition kept as a Markdown raw block counts as defined (m4)', () => {
    const ed = mountEditor('A[^m] B[^n]\n\n[^m]: Eins.\n\n    Zwei.\n\n[^n]: Drei.')
    const refs = [...ed.view.dom.querySelectorAll('.footnote-ref')]
    expect(refs.map((e) => e.classList.contains('footnote-missing'))).toEqual([false, false])
    expect(refs.map((e) => e.getAttribute('data-n'))).toEqual(['1', '2'])
    ed.destroy()
  })

  it('a definition written as list item text counts and gets its number', () => {
    const ed = mountEditor('- li[^l]\n- [^l]: def in item')
    const ref = ed.view.dom.querySelector('.footnote-ref')
    expect(ref?.classList.contains('footnote-missing')).toBe(false)
    expect(ref?.getAttribute('data-n')).toBe('1')
    const items = ed.view.dom.querySelectorAll('li > p')
    expect(items[1]?.getAttribute('data-n')).toBe('1')
    expect(items[0]?.hasAttribute('data-n')).toBe(false)
    expect(md(ed)).toBe('- li[^l]\n- [^l]: def in item')
    ed.destroy()
  })

  it('definition text stays editable and round-trips', () => {
    const ed = mountEditor('X[^1]\n\n[^1]: Eins.')
    const def = posOf(ed, 'footnoteDef')
    const end = def + ed.state.doc.nodeAt(def)!.nodeSize - 1
    ed.view.dispatch(ed.state.tr.insertText(' mehr', end))
    expect(md(ed)).toBe('X[^1]\n\n[^1]: Eins. mehr')
    ed.destroy()
  })

  it('numbers are display only: loading leaves the document and the bytes untouched', () => {
    const src = 'X[^b] Y[^a]\n\n[^a]: Eins.\n[^b]: Zwei.\n[^c]: Drei.'
    const ed = mountEditor(src)
    const doc = ed.state.doc
    expect(ed.view.dom.querySelector('.footnote-def[data-id="c"]')?.getAttribute('data-n')).toBe('3')
    expect(ed.state.doc.eq(doc)).toBe(true)
    expect(JSON.stringify(ed.getJSON())).not.toContain('data-n')
    expect(md(ed)).toBe(src)
    ed.destroy()
  })

  it('numbers follow a non-typing edit at once', () => {
    const ed = mountEditor('A[^a] B[^b]\n\n[^a]: Eins.\n[^b]: Zwei.')
    const ref = ed.state.schema.nodes.footnoteRef.create({ id: 'b' })
    ed.view.dispatch(ed.state.tr.insert(1, ref))
    expect(refNumbers(ed)).toEqual(['1', '2', '1'])
    expect(ed.view.dom.querySelector('.footnote-def[data-id="b"]')?.getAttribute('data-n')).toBe('1')
    ed.destroy()
  })

  it('while typing the numbers settle after the rescan delay', () => {
    vi.useFakeTimers()
    const ed = mountEditor('A[^a]\n\n[^a]: Eins.')
    const ref = ed.state.schema.nodes.footnoteRef.create({ id: 'b' })
    press(ed, 'x')
    ed.view.dispatch(ed.state.tr.insert(1, ref))
    // Mapped only: the new ref has no number yet.
    expect(refNumbers(ed)).toEqual([null, '1'])
    vi.advanceTimersByTime(RESCAN_DELAY + 10)
    expect(refNumbers(ed)).toEqual(['1', '2'])
    expect(ed.view.dom.querySelector('.footnote-ref')?.classList.contains('footnote-missing')).toBe(true)
    ed.destroy()
  })
})

describe('footnote definitions while editing', () => {
  it('Enter inside a definition inserts a hard break, not a second definition (m13)', () => {
    const ed = mountEditor('A[^1]\n\n[^1]: EinsZwei.')
    const def = posOf(ed, 'footnoteDef')
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, def + 1 + 'Eins'.length)))
    press(ed, 'Enter')
    const group = ed.state.doc.nodeAt(posOf(ed, 'footnoteGroup'))!
    expect(group.childCount).toBe(1)
    expect(group.child(0).content.content.map((n) => n.type.name)).toContain('hardBreak')
    const saved = md(ed)
    expect(saved).toBe('A[^1]\n\n[^1]: Eins  \nZwei.')
    // The saved form reloads to the same and stays stable.
    expect(roundTrip(saved).trim()).toBe(saved)
    ed.destroy()
  })

  it('maps changed ranges through later steps of the same transaction', () => {
    const ed = mountEditor('Text\n[^1]: x')
    const at = inLiteral(ed)
    ed.view.dispatch(ed.state.tr.insertText(' ', at).insertText('0123456789', 1))
    expect(ed.state.doc.textContent).toContain('[^ 1]: x')
    expect(literalTexts(ed)).toEqual([])
    ed.destroy()
  })

  it('typing in a kept label and undoing restores the exact bytes', () => {
    const src = 'Text\n[^1]: x'
    const ed = mountEditor(src)
    ed.view.dispatch(closeHistory(ed.state.tr.insertText(' ', inLiteral(ed))))
    expect(literalTexts(ed)).toEqual([])
    ed.commands.undo()
    expect(literalTexts(ed)).toEqual(['[^1]'])
    expect(md(ed)).toBe(src)
    ed.destroy()
  })

  it('indented continuation lines in list item text stay stable over three saves', () => {
    for (const src of ['- [^1]: x\n    weiter', '- [^1]: x\n  [^2]: y\n      weiter', '- [^1]: x\n weiter', '- a\n\n  [^1]: x\n      weiter']) {
      const first = roundTrip(src).trim()
      const second = roundTrip(first).trim()
      const third = roundTrip(second).trim()
      expect([src, second, third]).toEqual([src, first, first])
    }
  })
})
