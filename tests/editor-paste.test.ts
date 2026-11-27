// @vitest-environment happy-dom
// Paste of AI answers into the editor: KaTeX HTML and Markdown with `\( \)` become math nodes,
// prices stay text, a code block takes the text verbatim. Every paste saves clean Markdown.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { describe, expect, it, vi } from 'vitest'
import { mountEditor, roundTrip } from './helpers/round-trip'

// KaTeX refuses quirks mode; happy-dom reports no compatMode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const read = (name: string): string => readFileSync(join(__dirname, 'fixtures', 'paste', name), 'utf8').replace(/\r\n/g, '\n')

/** A paste event as the browser delivers it (preflight M3). */
function fakeEvent(data: Record<string, string>): ClipboardEvent {
  const clipboardData = { getData: (t: string) => data[t] ?? '', files: [] as unknown as FileList, types: Object.keys(data) }
  return { clipboardData, preventDefault: () => {} } as unknown as ClipboardEvent
}

function pasteText(ed: Editor, text: string): void {
  ed.view.pasteText(text, fakeEvent({ 'text/plain': text }))
}

function pasteHTML(ed: Editor, html: string, text = ''): void {
  ed.view.pasteHTML(html, fakeEvent({ 'text/html': html, 'text/plain': text }))
}

/** A real paste event on the editor, with HTML and text like the browser clipboard. */
function dispatchPaste(ed: Editor, data: Record<string, string>): void {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: fakeEvent(data).clipboardData })
  ed.view.dom.dispatchEvent(event)
}

function count(ed: Editor, type: string): number {
  let n = 0
  ed.state.doc.descendants((node) => {
    if (node.type.name === type) n++
  })
  return n
}

/** Saving the pasted result, reloading and saving again gives the same file. */
function expectStable(md: string): void {
  expect(roundTrip(md)).toBe(md)
}

describe('Einfügen von KI-Antworten', () => {
  it('HTML selection with KaTeX becomes math nodes', () => {
    const ed = mountEditor('')
    pasteHTML(ed, read('chatgpt-selection.html'), 'garbled')
    const md = ed.getMarkdown()
    expect(md).toContain('$E = mc^2$')
    expect(md).toMatch(/\$\$\n[\s\S]+\n\$\$/)
    expect(md).toContain('$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$')
    expect(md).toContain('$\\text{kg}$')
    expect(md).toContain('```python')
    expect(md).toContain('# kostet $5')
    expect(md).toContain('### Energie und Masse')
    expect(md).toContain('**Joule**')
    expect(md).toMatch(/\| Grösse\s*\| Einheit\s*\|/)
    expect(md).not.toContain('katex')
    expect(count(ed, 'inlineMath')).toBe(2)
    expect(count(ed, 'blockMath')).toBe(1)
    expectStable(md)
    ed.destroy()
  })

  it('Claude HTML selection keeps formulas, list, code and link', () => {
    const ed = mountEditor('')
    pasteHTML(ed, read('claude-selection.html'), 'garbled')
    const md = ed.getMarkdown()
    expect(md).toContain('## Satz des Pythagoras')
    expect(md).toContain('$a^2 + b^2 = c^2$')
    expect(md).toContain('$$\nc = \\sqrt{a^2 + b^2}\n$$')
    expect(md).toContain('1. Seiten *messen*')
    expect(md).toContain('`c = sqrt(a*a + b*b)`')
    expect(md).toContain('```python\nimport math\nprint(math.hypot(3, 4))  # 5.0, kein $x$\n```')
    expect(md).toContain('[Wikipedia](https://de.wikipedia.org/wiki/Satz_des_Pythagoras)')
    expectStable(md)
    ed.destroy()
  })

  it('Markdown with \\( \\) is inserted rendered with $ math', () => {
    const ed = mountEditor('')
    pasteText(ed, read('claude-copy.md'))
    const md = ed.getMarkdown()
    expect(md).toContain('$a^2$')
    expect(md).toContain('# Satz des Pythagoras')
    expect(md).not.toMatch(/\\\((?!c\\\))/) // only the `\(c\)` in inline code stays
    expect(md).toContain('`\\(c\\)`')
    expect(md).toContain('$$\nc = \\sqrt{a^2 + b^2}\n$$')
    expect(md).toContain('# 5.0, kostet $5')
    expect(count(ed, 'heading')).toBe(1)
    expect(count(ed, 'inlineMath')).toBe(2)
    expect(count(ed, 'blockMath')).toBe(1)
    expectStable(md)
    ed.destroy()
  })

  it('ChatGPT Markdown keeps table, list and code with $ inside', () => {
    const ed = mountEditor('')
    pasteText(ed, read('chatgpt-copy.md'))
    const md = ed.getMarkdown()
    expect(md).toContain('$E = mc^2$')
    expect(md).toContain('1. Masse in $\\text{kg}$')
    expect(md).toMatch(/\| Grösse\s*\| Einheit\s*\|/)
    expect(md).toContain('# kostet $5, siehe \\(c\\)')
    expect(count(ed, 'table')).toBe(1)
    expect(count(ed, 'blockMath')).toBe(1)
    expectStable(md)
    ed.destroy()
  })

  it('plain text with prices stays plain', () => {
    const ed = mountEditor('')
    pasteText(ed, 'Kostet $5 and $10.')
    expect(ed.getMarkdown()).toBe('Kostet $5 and $10.')
    expect(count(ed, 'inlineMath')).toBe(0)
    ed.destroy()
  })

  it('plain prices fixture stays text', () => {
    const ed = mountEditor('')
    pasteText(ed, read('plain-prices.txt'))
    const md = ed.getMarkdown()
    expect(count(ed, 'inlineMath')).toBe(0)
    expect(md).toContain('$5 pro Monat und $10 im Jahr.')
    expectStable(md)
    ed.destroy()
  })

  it('paste into code block stays plain', () => {
    const ed = mountEditor('```\n\n```')
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, 1)))
    const before = ed.state.doc.childCount
    const raw = read('claude-copy.md')
    pasteText(ed, raw)
    const block = ed.state.doc.firstChild!
    expect(block.type.name).toBe('codeBlock')
    expect(block.textContent).toBe(raw)
    expect(ed.state.doc.childCount).toBe(before)
    ed.destroy()
  })

  it('HTML paste into code block keeps the plain text', () => {
    const ed = mountEditor('```\n\n```')
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, 1)))
    dispatchPaste(ed, { 'text/html': read('chatgpt-selection.html'), 'text/plain': 'E = mc^2' })
    expect(ed.state.doc.firstChild!.textContent).toBe('E = mc^2')
    expect(count(ed, 'inlineMath')).toBe(0)
    ed.destroy()
  })

  it('a paste event without clipboard data falls back to the default insert', () => {
    const ed = mountEditor('')
    ed.view.pasteText('## kein Markdown-Pfad', { clipboardData: null } as unknown as ClipboardEvent)
    expect(ed.getMarkdown()).toContain('kein Markdown-Pfad')
    expect(count(ed, 'heading')).toBe(0)
    ed.destroy()
  })

  it('Markdown paste lands at the cursor inside existing text', () => {
    const ed = mountEditor('Vorher\n\nNachher')
    ed.commands.setTextSelection(7) // end of "Vorher"
    pasteText(ed, 'Es gilt \\( a^2 \\) hier')
    const md = ed.getMarkdown()
    expect(md).toContain('VorherEs gilt $a^2$ hier')
    expect(md).toContain('Nachher')
    expectStable(md)
    ed.destroy()
  })
})
