// @vitest-environment happy-dom
// Syntax colors in fenced code blocks: display only, and only for the blocks a change touches.
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { LANGUAGES, lowlight } from '../src/renderer/src/editor/nodes/code-highlight'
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

  it('the language tag is matched case-insensitively, the tag itself is kept', () => {
    const ed = mountEditor('```Python\ndef f(): pass\n```')
    expect(ed.view.dom.querySelector('pre code .hljs-keyword')?.textContent).toBe('def')
    expect(ed.getMarkdown().trim()).toBe('```Python\ndef f(): pass\n```')
    // Also the lookup itself, not only highlight.js's own lower-casing.
    const registered = vi.spyOn(lowlight, 'registered')
    ed.commands.setTextSelection(codeStart(ed, 0))
    ed.commands.insertContentAt(codeStart(ed, 0), 'x = 1\n')
    expect(registered).toHaveBeenCalledWith('python')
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
  }, 30_000) // 5000 code lines to load and highlight

  it.each([
    ['paragraph', (ed: Editor) => ed.commands.setParagraph()],
    ['heading', (ed: Editor) => ed.commands.setHeading({ level: 2 })],
    ['toggle off', (ed: Editor) => ed.commands.toggleCodeBlock()]
  ])('a highlighted block turned into a %s keeps no color spans', (_name, run) => {
    const ed = mountEditor('```js\nconst a = 1\n```\n\nText')
    ed.commands.setTextSelection(codeStart(ed, 0) + 2)
    run(ed)
    expect(ed.state.doc.firstChild?.type.name).not.toBe('codeBlock')
    expect(ed.view.dom.querySelector('[class*="hljs"]')).toBeNull()
    ed.destroy()
  })
})

/** Code blocks render like in a fresh editor built from the same document, and no color span sits outside code. */
function expectFresh(ed: Editor): void {
  const fresh = new Editor({ element: document.createElement('div'), extensions: createExtensions(), content: ed.getJSON() })
  const pres = (e: Editor): string[] => [...e.view.dom.querySelectorAll('pre')].map((p) => p.outerHTML)
  expect(pres(ed)).toEqual(pres(fresh)) // placeholder classes elsewhere depend on focus, so compare code only
  fresh.destroy()
  for (const el of ed.view.dom.querySelectorAll('[class*="hljs"]')) expect(el.closest('pre')).not.toBeNull()
}

describe('Code colors follow every kind of change', () => {
  const TWO = '```js\nconst a = 1\n```\n\n```python\ndef f(): pass\n```\n\nText'
  const CASES: [string, string, (ed: Editor) => void][] = [
    ['split a block in two', TWO, (ed) => ed.view.dispatch(ed.state.tr.split(codeStart(ed, 0) + 5))],
    ['join two blocks', '```js\nconst a = 1\n```\n\n```js\nlet b = 2\n```', (ed) => ed.view.dispatch(ed.state.tr.join(codeStart(ed, 1) - 1))],
    ['undo and redo typing', TWO, (ed) => {
      ed.commands.insertContentAt(codeStart(ed, 1), 'class X: pass\n')
      ed.commands.undo()
      expectFresh(ed)
      ed.commands.redo()
    }],
    ['delete a block', TWO, (ed) => {
      const from = codeStart(ed, 0) - 1
      ed.commands.deleteRange({ from, to: from + ed.state.doc.resolve(from).nodeAfter!.nodeSize })
    }],
    ['type in code inside a list item', '- Punkt\n\n  ```js\n  const a = 1\n  ```', (ed) => ed.commands.insertContentAt(codeStart(ed, 0), 'let ')],
    ['lift code out of a list item', '- ```js\n  const a = 1\n  ```', (ed) => {
      ed.commands.setTextSelection(codeStart(ed, 0) + 1)
      ed.commands.liftListItem('listItem')
    }],
    ['type in code inside a callout', '> [!NOTE]\n> ```js\n> const a = 1\n> ```', (ed) => ed.commands.insertContentAt(codeStart(ed, 0), 'let ')],
    ['block becomes a paragraph', TWO, (ed) => {
      ed.commands.setTextSelection(codeStart(ed, 1) + 1)
      ed.commands.setParagraph()
    }],
    ['reload with setContent', TWO, (ed) => ed.commands.setContent('```css\na { color: red }\n```\n\n```\nplain\n```', { contentType: 'markdown' })]
  ]
  it.each(CASES)('%s', (_name, md, run) => {
    const ed = mountEditor(md)
    expect(ed.view.dom.querySelector('pre code [class*="hljs"]')).not.toBeNull()
    run(ed)
    expectFresh(ed)
    ed.destroy()
  })
})

describe('Registered grammars', () => {
  const SAMPLES: Record<string, string> = {
    bash: 'echo "hi"', c: 'int main() { return 0; }', cpp: 'int main() { return 0; }', csharp: 'public class A {}',
    css: 'a { color: red; }', diff: '+ added', go: 'func main() {}', java: 'public class A {}',
    javascript: 'const a = 1', json: '{"a": 1}', markdown: '# Titel', php: '<?php echo 1; ?>',
    powershell: 'Get-ChildItem -Path .', python: 'def f(): pass', rust: 'fn main() {}', sql: 'SELECT 1',
    typescript: 'const a: number = 1', xml: '<a href="x"></a>', yaml: 'a: 1'
  }
  it.each(Object.keys(LANGUAGES))('%s highlights a one-line sample', (lang) => {
    expect(SAMPLES[lang], `sample for ${lang}`).toBeDefined()
    const tree = lowlight.highlight(lang, SAMPLES[lang])
    const hasToken = JSON.stringify(tree).includes('"className"')
    expect(hasToken).toBe(true)
  })
})
