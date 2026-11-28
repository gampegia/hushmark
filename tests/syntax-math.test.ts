// Pure math scanners: which `$` / `$$` text is a formula. Prices and escaped dollars stay text.
import { describe, expect, it } from 'vitest'
import { findTypedInlineMath, INLINE_MATH_INPUT, scanBlockMath, scanInlineMath } from '../src/renderer/src/editor/syntax/math-scan'

describe('scanInlineMath', () => {
  it('inline', () => expect(scanInlineMath('$E = mc^2$ gilt', ' ')).toEqual({ raw: '$E = mc^2$', latex: 'E = mc^2', delim: '$' }))
  it('prices stay text', () => {
    expect(scanInlineMath('$5 and $10', ' ')).toBeNull()
    expect(scanInlineMath('$10', ' ')).toBeNull()
  })
  it('space inside delimiters', () => expect(scanInlineMath('$ x $', '')).toBeNull())
  it('space before the closing dollar', () => expect(scanInlineMath('$x $', '')).toBeNull())
  it('escaped dollar', () => expect(scanInlineMath('$x$', '\\')).toBeNull())
  it('after a dollar', () => expect(scanInlineMath('$x$', '$')).toBeNull())
  it('closing followed by digit', () => expect(scanInlineMath('$a$5', '')).toBeNull())
  it('no line break inside', () => expect(scanInlineMath('$a\nb$', '')).toBeNull())
  it('escaped dollar inside stays in the source', () => expect(scanInlineMath('$a\\$b$', '')?.latex).toBe('a\\$b'))
  it('closing dollar after a backslash does not close', () => expect(scanInlineMath('$a\\$', '')).toBeNull())
  it('the first bare dollar decides', () => expect(scanInlineMath('$a $b$', '')).toBeNull())
  it('double inline', () => expect(scanInlineMath('$$x^2$$ und', ' ')?.delim).toBe('$$'))
  it('double keeps its source verbatim', () => expect(scanInlineMath('$$ a+b $$', '')).toEqual({ raw: '$$ a+b $$', latex: ' a+b ', delim: '$$' }))
  it('double without closing is not math, not even single', () => expect(scanInlineMath('$$x$ y', '')).toBeNull())
  it('empty is not math', () => {
    expect(scanInlineMath('$$', '')).toBeNull()
    expect(scanInlineMath('$$$$', '')).toBeNull()
  })
  it('does not start elsewhere', () => expect(scanInlineMath('a $x$', '')).toBeNull())
})

describe('scanBlockMath', () => {
  it('block lines', () =>
    expect(scanBlockMath('$$\n\\int_0^1 x\\,dx\n$$\nweiter')).toEqual({ raw: '$$\n\\int_0^1 x\\,dx\n$$\n', latex: '\\int_0^1 x\\,dx', form: 'lines' }))
  it('several lines, verbatim', () => expect(scanBlockMath('$$\n a \\\\\nb\n$$')?.latex).toBe(' a \\\\\nb'))
  // Preflight C3: a single line `$$x$$` is inline math (delim `$$`), not a block.
  it('block single is inline math', () => expect(scanBlockMath('$$x^2$$\n')).toBeNull())
  it('unclosed block is not math', () => expect(scanBlockMath('$$\nx\n\ntext')).toBeNull())
  it('whitespace-only line ends it', () => expect(scanBlockMath('$$\nx\n  \n$$')).toBeNull())
  it('empty block is not math', () => expect(scanBlockMath('$$\n$$')).toBeNull())
  it('delimiter lines must be exactly $$', () => {
    expect(scanBlockMath(' $$\nx\n$$')).toBeNull()
    expect(scanBlockMath('$$ \nx\n$$')).toBeNull()
    expect(scanBlockMath('$$\nx\n$$ ')).toBeNull()
  })
})

describe('typed inline math (INLINE_MATH_INPUT + scanInlineMath)', () => {
  const find = (text: string): string | null => findTypedInlineMath(text)?.match.raw ?? null
  it('the loose regex ends at the cursor', () => expect(INLINE_MATH_INPUT.exec('a $x$ b')).toBeNull())
  it('finds a typed formula at the end', () => expect(find('Die Formel $x^2$')).toBe('$x^2$'))
  it('finds nothing for a price', () => expect(find('Kostet $5 and $')).toBeNull())
  it('finds nothing after an escaped dollar', () => expect(find('Nur \\$x$')).toBeNull())
  it('finds nothing after a dollar', () => expect(find('$$x$')).toBeNull())
  it('reports where it starts', () => expect(findTypedInlineMath('ab $x$')?.index).toBe(3))
})
