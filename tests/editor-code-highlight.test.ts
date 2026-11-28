// @vitest-environment happy-dom
// Syntax colors in fenced code blocks: display only, and only for the blocks a change touches.
import type { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lowlight } from '../src/renderer/src/editor/nodes/code-highlight'
import { mountEditor } from './helpers/round-trip'

afterEach(() => vi.restoreAllMocks())

/** Content position of the n-th code block (0-based), i.e. right after its opening. */
function codeStart(ed: Editor, n: number): number {
  const starts: number[] = []
  ed.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') starts.push(pos + 1)
    return node.type.name !== 'codeBlock'
  })
  return starts[n]
}

const blocks = (ed: Editor): HTMLElement[] => [...ed.view.dom.querySelectorAll<HTMLElement>('pre code')]

describe('Code colors', () => {
  it('known language gets token classes', () => {
    const ed = mountEditor('```js\nconst a = 1\n```')
    expect(ed.view.dom.querySelector('pre code .hljs-keyword')?.textContent).toBe('const')
    ed.destroy()
  })

  it('aliases of registered grammars work (ts, html, sh)', () => {
    const ed = mountEditor('```ts\nconst a = 1\n```\n\n```html\n<div></div>\n```\n\n```sh\necho hi\n```')
    const [ts, html, sh] = blocks(ed)
    expect(ts.querySelector('.hljs-keyword')?.textContent).toBe('const')
    expect(html.querySelector('.hljs-tag')).not.toBeNull()
    expect(sh.querySelector('.hljs-built_in')?.textContent).toBe('echo')
    ed.destroy()
  })

  it('missing or unknown language stays plain, without auto detection (m14)', () => {
    const auto = vi.spyOn(lowlight, 'highlightAuto')
    const ed = mountEditor('```\nconst a = 1\n```\n\n```mermaid\ngraph TD; A-->B\n```\n\n```plaintext\nif x\n```')
    expect(ed.view.dom.querySelector('pre code [class*="hljs"]')).toBeNull()
    expect(auto).not.toHaveBeenCalled()
    ed.destroy()
  })

  it('typing in a paragraph does not re-highlight', () => {
    const spy = vi.spyOn(lowlight, 'highlight')
    const ed = mountEditor('```js\nconst a = 1\n```\n\nText')
    ed.commands.setTextSelection(ed.state.doc.content.size - 1) // end paragraph (M5)
    spy.mockClear()
    ed.commands.insertContentAt(ed.state.doc.content.size - 1, 'abc')
    expect(spy).not.toHaveBeenCalled()
    expect(ed.view.dom.querySelector('pre code .hljs-keyword')?.textContent).toBe('const')
    ed.destroy()
  })

  it('typing in block A highlights only block A', () => {
    const spy = vi.spyOn(lowlight, 'highlight')
    const ed = mountEditor('```js\nconst a = 1\n```\n\n```python\ndef f(): pass\n```')
    ed.commands.setTextSelection(codeStart(ed, 0))
    spy.mockClear()
    ed.commands.insertContentAt(codeStart(ed, 0), 'let b = 2\n')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0]).toBe('js')
    const [a, b] = blocks(ed)
    expect([...a.querySelectorAll('.hljs-keyword')].map((e) => e.textContent)).toEqual(['let', 'const'])
    expect(b.querySelector('.hljs-keyword')?.textContent).toBe('def')
    ed.destroy()
  })

  it('changing the language re-highlights the block', () => {
    const ed = mountEditor('```\nconst a = 1\n```')
    expect(ed.view.dom.querySelector('pre code .hljs-keyword')).toBeNull()
    ed.commands.setTextSelection(codeStart(ed, 0))
    ed.commands.updateAttributes('codeBlock', { language: 'js' })
    expect(ed.view.dom.querySelector('pre code .hljs-keyword')?.textContent).toBe('const')
    ed.commands.updateAttributes('codeBlock', { language: 'mermaid' })
    expect(ed.view.dom.querySelector('pre code [class*="hljs"]')).toBeNull()
    ed.destroy()
  })

  it('a new code block from a paragraph gets colors', () => {
    const ed = mountEditor('Text\n\nconst a = 1')
    ed.commands.setTextSelection(ed.state.doc.content.size - 1)
    ed.commands.setCodeBlock({ language: 'js' })
    expect(ed.view.dom.querySelector('pre code .hljs-keyword')?.textContent).toBe('const')
    ed.destroy()
  })

  it('highlighting never changes the document or marks the note dirty', async () => {
    const md = '```js\nconst a = 1\n```\n\n```python\ndef f(): pass\n```'
    const ed = mountEditor(md)
    const updates = vi.fn()
    ed.on('update', updates)
    await new Promise((r) => setTimeout(r, 0))
    expect(updates).not.toHaveBeenCalled()
    expect(ed.getMarkdown().trim()).toBe(md) // trim: the mounted view adds a trailing paragraph
    ed.destroy()
  })

  it('50 blocks of 100 lines: typing in a paragraph calls lowlight not at all', () => {
    const block = '```js\n' + Array.from({ length: 100 }, (_, i) => `const v${i} = ${i} // n`).join('\n') + '\n```'
    const md = Array.from({ length: 50 }, () => block).join('\n\n') + '\n\nText'
    const hl = vi.spyOn(lowlight, 'highlight')
    const auto = vi.spyOn(lowlight, 'highlightAuto')
    const ed = mountEditor(md)
    expect(hl).toHaveBeenCalledTimes(50)
    ed.commands.setTextSelection(ed.state.doc.content.size - 1)
    hl.mockClear()
    for (const ch of 'Hallo Welt') ed.commands.insertContentAt(ed.state.selection.from, ch)
    ed.commands.deleteRange({ from: ed.state.selection.from - 2, to: ed.state.selection.from })
    expect(hl).not.toHaveBeenCalled()
    expect(auto).not.toHaveBeenCalled()
    ed.destroy()
  })
})
