// @vitest-environment happy-dom
// Paste of AI answers into the editor: KaTeX HTML and Markdown with `\( \)` become math nodes,
// prices stay text, a code block takes the text verbatim. Every paste saves clean Markdown.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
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

  it('ChatGPT selection with code header and copy button saves a clean python block', () => {
    const ed = mountEditor('')
    pasteHTML(ed, read('chatgpt-selection-ui.html'), 'x')
    const md = ed.getMarkdown()
    expect(md).toContain('```python\ndef f(x):\n    return x * 2\n```')
    expect(md).not.toContain('Code kopieren')
    expect(md).toContain('$x$')
    expect(md).toContain('$$\nf(x) = x^2\n$$')
    expect(md).toContain('**O(1)**')
    expect(md).toMatch(/\| x\s*\| f\(x\)\s*\|/)
    expect(count(ed, 'codeBlock')).toBe(1)
    expectStable(md)
    ed.destroy()
  })

  it('Claude selection with code header outside the pre has no stray label', () => {
    const ed = mountEditor('')
    pasteHTML(ed, read('claude-selection-ui.html'), 'x')
    const md = ed.getMarkdown()
    expect(md).toContain('```python\nimport math\nprint(math.hypot(3, 4))  # 5.0\n```')
    expect(md).not.toMatch(/^python$/m)
    expect(md).toContain('$c$')
    expect(md).toContain('$$\nc = \\sqrt{a^2 + b^2}\n$$')
    expect(md).toContain('2. Wurzel *ziehen*')
    expectStable(md)
    ed.destroy()
  })

  it('Markdown formula followed by a digit still becomes a formula', () => {
    const ed = mountEditor('')
    pasteText(ed, '## Wert\n\nEs gilt \\(x\\)2 mal')
    expect(count(ed, 'inlineMath')).toBe(1)
    const md = ed.getMarkdown()
    expect(md).toContain('$$x$$2 mal')
    expectStable(md)
    ed.destroy()
  })

  it('paste inside inline code is verbatim plain text', () => {
    const ed = mountEditor('Text `ab` hier')
    ed.commands.setTextSelection(7) // between a and b
    pasteText(ed, '## \\(x\\) **y**')
    expect(ed.getMarkdown()).toBe('Text `a## \\(x\\) **y**b` hier')
    expect(count(ed, 'inlineMath')).toBe(0)
    ed.destroy()
  })

  it('HTML paste inside inline code is verbatim plain text', () => {
    const ed = mountEditor('Text `ab` hier')
    ed.commands.setTextSelection(7)
    dispatchPaste(ed, { 'text/html': read('chatgpt-selection.html'), 'text/plain': 'E = mc^2\nzwei' })
    expect(ed.getMarkdown()).toBe('Text `aE = mc^2 zweib` hier')
    ed.destroy()
  })

  it('paste inside inline raw HTML is verbatim plain text', () => {
    const ed = mountEditor('Text <kbd>ab</kbd> hier')
    ed.commands.setTextSelection(10) // inside the raw tag text
    pasteText(ed, '\\(x\\)')
    expect(count(ed, 'inlineMath')).toBe(0)
    expect(ed.getMarkdown()).toContain('\\(x\\)')
    ed.destroy()
  })

  it('a paste is one undo step', () => {
    for (const paste of [
      (ed: Editor) => pasteText(ed, read('claude-copy.md')),
      (ed: Editor) => pasteHTML(ed, read('chatgpt-selection-ui.html'), 'x')
    ]) {
      const ed = mountEditor('Vorher')
      const before = ed.state.doc
      ed.view.dispatch(closeHistory(ed.state.tr))
      ed.commands.setTextSelection(ed.state.doc.content.size - 1)
      paste(ed)
      expect(ed.state.doc.eq(before)).toBe(false)
      ed.commands.undo()
      expect(ed.state.doc.eq(before)).toBe(true)
      ed.destroy()
    }
  })

  it('HTML inline TeX with an escaped or a bare $ saves and reloads the same', () => {
    const ann = (t: string): string => `<span class="katex"><annotation encoding="application/x-tex">${t}</annotation></span>`
    const ed = mountEditor('')
    pasteHTML(ed, `<p>Preis ${ann('\\text{a} \\$5')} und ${ann('a$b')} und ${ann('\\$')}5 Ende</p>`, 'x')
    expect(count(ed, 'inlineMath')).toBe(1)
    const md = ed.getMarkdown()
    expect(md).toContain('$\\text{a} \\$5$')
    const again = mountEditor(md)
    expect(again.getJSON()).toEqual(ed.getJSON())
    again.destroy()
    expectStable(md)
    ed.destroy()
  })

  it('pasting text with line breaks into a heading joins lines with spaces', () => {
    const ed = mountEditor('# ')
    const before = ed.state.doc.childCount
    ed.commands.setTextSelection(1)
    pasteText(ed, 'Tq\nw')
    expect(ed.state.doc.childCount).toBe(before)
    expect(ed.state.doc.firstChild!.type.name).toBe('heading')
    expect(ed.state.doc.firstChild!.textContent).toBe('Tq w')
    expect(ed.getMarkdown().trim()).toBe('# Tq w')
    expectStable(ed.getMarkdown())
    ed.destroy()
  })

  it('pasting HTML code, multiple paragraphs, or Markdown into a heading keeps one heading line', () => {
    const ed = mountEditor('# ')
    const before = ed.state.doc.childCount
    ed.commands.setTextSelection(1)
    pasteHTML(ed, '<pre><code>Tq\nw</code></pre>', 'Tq\nw')
    expect(ed.state.doc.childCount).toBe(before)
    expect(ed.getMarkdown().trim()).toBe('# Tq w')
    ed.destroy()

    const ed2 = mountEditor('# Titel')
    const before2 = ed2.state.doc.childCount
    ed2.commands.setTextSelection(1 + 'Titel'.length)
    pasteHTML(ed2, '<p> Eins</p><p>Zwei</p>', ' Eins\nZwei')
    expect(ed2.state.doc.childCount).toBe(before2)
    expect(ed2.getMarkdown().trim()).toBe('# Titel Eins Zwei')
    ed2.destroy()

    const ed3 = mountEditor('# ')
    const before3 = ed3.state.doc.childCount
    ed3.commands.setTextSelection(1)
    pasteText(ed3, '**Fett**\nText')
    expect(ed3.state.doc.childCount).toBe(before3)
    expect(ed3.getMarkdown().trim()).toBe('# **Fett** Text')
    ed3.destroy()

    const ed4 = mountEditor('# ')
    const before4 = ed4.state.doc.childCount
    ed4.commands.setTextSelection(1)
    pasteText(ed4, '1. a\n2. b')
    expect(ed4.state.doc.childCount).toBe(before4)
    expect(ed4.state.doc.firstChild!.type.name).toBe('heading')
    expect(ed4.getMarkdown().trim()).not.toContain('\n')
    ed4.destroy()
  })

  it('pasting block math Markdown or KaTeX display HTML into a heading keeps the formula inline', () => {
    const ed = mountEditor('# Titel')
    const before = ed.state.doc.childCount
    ed.commands.setTextSelection(1 + 'Titel'.length)
    pasteText(ed, '$$\nx^2\n$$')
    expect(ed.state.doc.childCount).toBe(before)
    expect(count(ed, 'inlineMath')).toBe(1)
    expect(count(ed, 'blockMath')).toBe(0)
    const md = ed.getMarkdown().trim()
    expect(md).toContain('# Titel')
    expect(md).toContain('$x^2$')
    expect(md).not.toContain('\n')
    expectStable(ed.getMarkdown())
    ed.destroy()

    const ed2 = mountEditor('# Titel')
    const before2 = ed2.state.doc.childCount
    ed2.commands.setTextSelection(1 + 'Titel'.length)
    pasteHTML(ed2, '<div class="katex-display"><math><annotation encoding="application/x-tex">a^2 + b^2</annotation></math></div>', 'a^2 + b^2')
    expect(ed2.state.doc.childCount).toBe(before2)
    expect(count(ed2, 'inlineMath')).toBe(1)
    expect(count(ed2, 'blockMath')).toBe(0)
    const md2 = ed2.getMarkdown().trim()
    expect(md2).toContain('$a^2 + b^2$')
    expect(md2).not.toContain('\n')
    expectStable(ed2.getMarkdown())
    ed2.destroy()
  })

  it('pasting HTML code across a selection from a heading into a paragraph leaves no raw newline in the heading', () => {
    const ed = mountEditor('# Head\n\nPara')
    // Select from middle of "# Head" ("He|ad") into middle of "Para" ("Pa|ra").
    ed.commands.setTextSelection({ from: 3, to: 9 })
    pasteHTML(ed, '<pre><code>Tq\nw</code></pre>', 'Tq\nw')
    expect(ed.state.doc.firstChild!.type.name).toBe('heading')
    expect(ed.state.doc.firstChild!.textContent).not.toContain('\n')
    expect(ed.getMarkdown().trim()).toBe('# HeTq wra')
    expectStable(ed.getMarkdown())
    ed.destroy()

    const ed2 = mountEditor('# Head\n\nPara')
    ed2.commands.setTextSelection({ from: 3, to: 9 })
    pasteHTML(ed2, '<pre><code>Tq\nw</code></pre><p>Next</p>', 'Tq\nw\nNext')
    expect(ed2.state.doc.firstChild!.type.name).toBe('heading')
    expect(ed2.state.doc.firstChild!.textContent).not.toContain('\n')
    expect(ed2.getMarkdown().trim()).toBe('# HeTq w\n\nNextra')
    expectStable(ed2.getMarkdown())
    ed2.destroy()
  })
})
