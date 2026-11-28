// Pure scanners for footnote references and definitions.
import { describe, expect, it } from 'vitest'
import { scanFootnoteDefs, scanFootnoteRef } from '../src/renderer/src/editor/syntax/footnote-scan'
import { numberFootnotes } from '../src/renderer/src/editor/syntax/footnote-numbers'

describe('scanFootnoteRef', () => {
  it('ref', () => expect(scanFootnoteRef('[^1] und')).toEqual({ raw: '[^1]', id: '1' }))
  it('definition is not a ref', () => expect(scanFootnoteRef('[^1]: x')).toBeNull())
  it('word id', () => expect(scanFootnoteRef('[^note].')).toEqual({ raw: '[^note]', id: 'note' }))
  it('rejects empty ids, spaces and a second caret', () => {
    expect(scanFootnoteRef('[^] x')).toBeNull()
    expect(scanFootnoteRef('[^a b]')).toBeNull()
    expect(scanFootnoteRef('[^a^b]')).toBeNull()
  })
  it('only at the start', () => expect(scanFootnoteRef('x[^1]')).toBeNull())
  it('mid-line `[^id]:` is a ref', () => {
    expect(scanFootnoteRef('[^1]: dort.', 'e')).toEqual({ raw: '[^1]', id: '1' })
  })
  it('`[^id]:` after a newline is not a ref', () => expect(scanFootnoteRef('[^1]: x', '\n')).toBeNull())
})

describe('scanFootnoteDefs', () => {
  it('tight run of definitions', () => {
    expect(scanFootnoteDefs('[^1]: Erste.\n[^note]: Zweite\nweiter\n\nText')).toEqual({
      raw: '[^1]: Erste.\n[^note]: Zweite\nweiter\n',
      complex: false,
      defs: [
        { id: '1', text: 'Erste.' },
        { id: 'note', text: 'Zweite\nweiter' }
      ]
    })
  })
  it('indented continuation paragraph is complex', () => {
    expect(scanFootnoteDefs('[^1]: Eins.\n\n    Zwei.\n')?.complex).toBe(true)
  })
  it('complex raw covers every following indented block', () => {
    const src = '[^1]: Eins.\n\n    Zwei.\n\n    Drei.\n\nText'
    expect(scanFootnoteDefs(src)?.raw).toBe('[^1]: Eins.\n\n    Zwei.\n\n    Drei.\n')
  })
  it('ends at the end of the source without a newline', () => {
    expect(scanFootnoteDefs('[^a]: Eins.')).toEqual({ raw: '[^a]: Eins.', complex: false, defs: [{ id: 'a', text: 'Eins.' }] })
  })
  it('empty definition text', () => {
    expect(scanFootnoteDefs('[^a]:\n')?.defs).toEqual([{ id: 'a', text: '', sep: '' }])
  })
  it('keeps a separator other than one space', () => {
    expect(scanFootnoteDefs('[^a]:\tx\n[^b]:  y\n[^c]:z\n[^d]: w')?.defs).toEqual([
      { id: 'a', text: 'x', sep: '\t' },
      { id: 'b', text: 'y', sep: '  ' },
      { id: 'c', text: 'z', sep: '' },
      { id: 'd', text: 'w' }
    ])
  })
  it('a following unindented block is not part of the run', () => {
    expect(scanFootnoteDefs('[^a]: Eins.\n\nText')?.complex).toBe(false)
  })
  it('needs a definition at the start', () => {
    expect(scanFootnoteDefs('Text\n[^1]: x')).toBeNull()
    expect(scanFootnoteDefs('[^1] x')).toBeNull()
    expect(scanFootnoteDefs('[^a b]: x')).toBeNull()
  })
})

describe('numberFootnotes', () => {
  it('numbers by first reference', () => {
    expect([...numberFootnotes(['b', 'a', 'b'], ['a', 'b', 'c'])]).toEqual([['b', 1], ['a', 2], ['c', 3]])
  })
  it('a reference without definition still gets a number; a repeated definition does not count twice', () => {
    expect([...numberFootnotes(['x'], ['c', 'c', 'd'])]).toEqual([['x', 1], ['c', 2], ['d', 3]])
  })
  it('empty', () => expect(numberFootnotes([], []).size).toBe(0))
})
