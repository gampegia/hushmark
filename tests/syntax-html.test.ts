// Pure scanners for raw HTML in Markdown (blocks and inline runs).
import { describe, expect, it } from 'vitest'
import { scanHtmlBlock, scanHtmlInline } from '../src/renderer/src/editor/syntax/html-scan'

describe('scanHtmlBlock', () => {
  it('details spans blank lines and Markdown up to its closing tag', () => {
    const src = '<details>\n<summary>Mehr</summary>\n\nVersteckter **Text**\n\n- Punkt\n\n</details>\n\nNachher'
    expect(scanHtmlBlock(src)).toBe('<details>\n<summary>Mehr</summary>\n\nVersteckter **Text**\n\n- Punkt\n\n</details>')
  })
  it('nested same-name tags close at the outer tag', () => {
    expect(scanHtmlBlock('<div>\n<div>a</div>\n\nb\n</div>\nx')).toBe('<div>\n<div>a</div>\n\nb\n</div>')
  })
  it('unclosed details ends at the blank line', () => {
    expect(scanHtmlBlock('<details>\n<summary>S</summary>\n\nRest')).toBe('<details>\n<summary>S</summary>')
  })
  it('comment block', () => expect(scanHtmlBlock('<!-- Notiz\nzwei -->\n\nx')).toBe('<!-- Notiz\nzwei -->'))
  it('not HTML', () => expect(scanHtmlBlock('a <b>c</b>')).toBeNull())

  // CommonMark rules (preflight C2)
  it('allows up to three leading spaces', () => expect(scanHtmlBlock('   <div>\n\nx')).toBe('   <div>'))
  it('four spaces is not HTML', () => expect(scanHtmlBlock('    <div>\n\nx')).toBeNull())
  it('an autolink is not HTML', () => expect(scanHtmlBlock('<https://x.ch>')).toBeNull())
  it('a line that starts with inline HTML is not a block', () => {
    expect(scanHtmlBlock('<kbd>Ctrl</kbd>+S speichert.')).toBeNull()
  })
  it('a non-block tag alone on its line is a block', () => {
    expect(scanHtmlBlock('<kbd>\nx\n\ny')).toBe('<kbd>\nx')
  })
  it('tag name must end with whitespace, / or >', () => expect(scanHtmlBlock('<div.x>\n')).toBeNull())
  it('closing block tag runs to the blank line', () => expect(scanHtmlBlock('</div>\nx\n\ny')).toBe('</div>\nx'))
  it('a void tag runs to the blank line', () => expect(scanHtmlBlock('<hr>\nx\n\ny')).toBe('<hr>\nx'))
  it('interrupt mode accepts block-level tags and comments', () => {
    expect(scanHtmlBlock('<div>\n\nx', true)).toBe('<div>')
    expect(scanHtmlBlock('<!-- c -->', true)).toBe('<!-- c -->')
  })
  it('interrupt mode rejects other tags', () => expect(scanHtmlBlock('<kbd>\n\nx', true)).toBeNull())
})

describe('scanHtmlInline', () => {
  it('inline kbd', () => expect(scanHtmlInline('<kbd>Ctrl</kbd>+S')).toBe('<kbd>Ctrl</kbd>'))
  it('inline br', () => expect(scanHtmlInline('<br>weiter')).toBe('<br>'))
  // m1: a single well-formed tag counts as inline HTML
  it('inline unclosed tag is a single tag', () => expect(scanHtmlInline('<kbd>Ctrl')).toBe('<kbd>'))
  it('a less-than sign is not HTML', () => expect(scanHtmlInline('< 5')).toBeNull())
  it('self-closing tag', () => expect(scanHtmlInline('<br/>x')).toBe('<br/>'))
  it('void tag with attributes', () => expect(scanHtmlInline('<img src="a.png" alt=\'x\'> y')).toBe('<img src="a.png" alt=\'x\'>'))
  it('closing tag', () => expect(scanHtmlInline('</kbd> x')).toBe('</kbd>'))
  it('comment', () => expect(scanHtmlInline('<!-- c --> x')).toBe('<!-- c -->'))
  it('nested same-name tags', () => expect(scanHtmlInline('<b>a <b>b</b> c</b> d')).toBe('<b>a <b>b</b> c</b>'))
  it('close on a later line is not part of the run', () => expect(scanHtmlInline('<kbd>a\nb</kbd>')).toBe('<kbd>'))
  it('an autolink is not HTML', () => expect(scanHtmlInline('<https://x.ch>')).toBeNull())
  it('an email autolink is not HTML', () => expect(scanHtmlInline('<a@b.ch>')).toBeNull())
  it('arrows are not HTML', () => expect(scanHtmlInline('<- zurück')).toBeNull())
})
