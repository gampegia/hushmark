// @vitest-environment happy-dom
// Paste of AI answers: pure transforms (delimiters, Markdown detection, source choice, KaTeX HTML).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  choosePasteSource,
  looksLikeMarkdown,
  cleanPastedHtml,
  mathFromHtml,
  normalizeMathDelimiters
} from '../src/renderer/src/editor/paste/paste-transform'

const read = (name: string): string => readFileSync(join(__dirname, 'fixtures', 'paste', name), 'utf8').replace(/\r\n/g, '\n')

describe('normalizeMathDelimiters', () => {
  it('inline and display delimiters', () => {
    expect(normalizeMathDelimiters('Es gilt \\( a^2 \\) und\n\\[\nb\n\\]')).toBe('Es gilt $a^2$ und\n$$\nb\n$$')
  })
  it('code stays untouched', () => {
    const md = '```\n\\(x\\)\n```\n`\\[y\\]`'
    expect(normalizeMathDelimiters(md)).toBe(md)
  })
  it('trims all whitespace inside \\( \\) (preflight m8)', () => {
    expect(normalizeMathDelimiters('a \\(  x  \\) b')).toBe('a $x$ b')
    expect(normalizeMathDelimiters('a \\(\tx\n\\) b')).toBe('a $x$ b')
  })
  it('\\[ \\] on one line becomes inline $$ math (C3)', () => {
    expect(normalizeMathDelimiters('Also \\[  x^2  \\] fertig')).toBe('Also $$x^2$$ fertig')
  })
  it('own-line \\[ \\] keeps the indentation and drops blank lines inside', () => {
    expect(normalizeMathDelimiters('- a\n  \\[\n  x\n\n  y\n  \\]')).toBe('- a\n  $$\n  x\n  y\n  $$')
  })
  it('a formula followed by a digit or holding a $ uses $$, else stays as written', () => {
    expect(normalizeMathDelimiters('a \\(x\\)2')).toBe('a $$x$$2')
    expect(normalizeMathDelimiters('a \\(\\$x\\) b')).toBe('a $\\$x$ b')
    expect(normalizeMathDelimiters('a \\(x$y\\) b')).toBe('a \\(x$y\\) b')
    expect(normalizeMathDelimiters('a \\[x$y\\] b')).toBe('a \\[x$y\\] b')
  })
  it('empty or escaped delimiters stay', () => {
    expect(normalizeMathDelimiters('leer \\( \\) und \\\\(x\\\\)')).toBe('leer \\( \\) und \\\\(x\\\\)')
  })
  it('code in the fixture keeps its \\( \\)', () => {
    const out = normalizeMathDelimiters(read('chatgpt-copy.md'))
    expect(out).toContain('# kostet $5, siehe \\(c\\)')
    expect(out).toContain('$E = mc^2$')
    expect(out).toContain('$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$')
    expect(out).toContain('$\\text{kg}$')
  })
})

describe('looksLikeMarkdown', () => {
  it('markdown detection', () => {
    expect(looksLikeMarkdown(read('chatgpt-copy.md'))).toBe(true)
    expect(looksLikeMarkdown(read('plain-prices.txt'))).toBe(false)
    expect(looksLikeMarkdown('Kostet $5 and $10.')).toBe(false)
  })
  it('single markers count', () => {
    for (const t of ['## Titel', 'x\n- a', '1. a', '2) b', '```js', '> Zitat', '| a |\n|---|', 'ein **fett** Wort', '[a](b)', 'mit \\(x\\)', 'mit \\[x\\]', 'x\n$$\ny\n$$']) {
      expect(looksLikeMarkdown(t), t).toBe(true)
    }
    for (const t of ['Ein ganz normaler Satz.', 'E-Mail an mich - bitte', '#hashtag', '3.5 Prozent']) {
      expect(looksLikeMarkdown(t), t).toBe(false)
    }
  })
})

describe('choosePasteSource', () => {
  it('source choice', () => {
    expect(choosePasteSource({ html: read('chatgpt-selection.html'), text: 'garbled' })).toBe('html')
    expect(choosePasteSource({ html: '<p>x</p>', text: read('claude-copy.md') })).toBe('markdown')
    expect(choosePasteSource({ html: '', text: read('plain-prices.txt') })).toBe('default')
  })
  it('rich HTML without TeX stays html (preflight M4)', () => {
    const html = '<p>Erstens <strong>wichtig</strong></p><ol><li>a</li></ol>'
    expect(choosePasteSource({ html, text: '1. a\n2. b' })).toBe('html')
    expect(choosePasteSource({ html: '<table><tr><td>a</td></tr></table>', text: '| a |' })).toBe('html')
    expect(choosePasteSource({ html: '<p>Siehe <a href="x">Link</a></p>', text: '- a' })).toBe('html')
  })
  it('trivial HTML with Markdown text goes the Markdown path', () => {
    expect(choosePasteSource({ html: '<div><span style="color:red">## a</span></div>', text: '## a' })).toBe('markdown')
  })
})

describe('mathFromHtml', () => {
  it('KaTeX HTML becomes math placeholders with the TeX source', () => {
    const out = mathFromHtml(read('chatgpt-selection.html'))
    expect(out).toContain('data-type="inline-math" data-latex="E = mc^2"')
    expect(out).toContain('data-type="block-math"')
    expect(out).not.toContain('katex-html')
  })
  it('bare MathML with a TeX annotation counts too', () => {
    const html = '<p>A <math display="block"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math></p>'
    expect(mathFromHtml(html)).toContain('data-type="block-math" data-latex="x"')
  })
  it('display math alone in a paragraph replaces the paragraph', () => {
    const out = mathFromHtml(read('chatgpt-selection.html'))
    expect(out).toContain('<div data-type="block-math" data-latex="\\int_0^1 x\\,dx = \\frac{1}{2}"></div>')
    expect(out).not.toMatch(/<p>\s*<div/)
  })
  it('display math inside text splits the paragraph', () => {
    const html = '<p>vor <span class="katex-display"><span class="katex"><annotation encoding="application/x-tex">y</annotation></span></span> nach</p>'
    expect(mathFromHtml(html)).toBe('<p>vor </p><div data-type="block-math" data-latex="y"></div><p> nach</p>')
  })
  it('block TeX loses outer and blank lines, inline TeX has no newline', () => {
    const out = mathFromHtml(read('claude-selection.html'))
    expect(out).toContain('data-latex="c = \\sqrt{a^2 + b^2}"')
    const inline = '<p><span class="katex"><annotation encoding="application/x-tex"> a\n+ b </annotation></span></p>'
    expect(mathFromHtml(inline)).toBe('<p><span data-type="inline-math" data-latex="a + b"></span></p>')
    const block = '<div class="katex-display"><annotation encoding="application/x-tex">a\n\n b</annotation></div>'
    expect(mathFromHtml(block)).toBe('<div data-type="block-math" data-latex="a\n b"></div>')
  })
  it('TeX is set as an attribute, never as markup', () => {
    const html = '<p><span class="katex"><annotation encoding="application/x-tex">a &lt; b"&gt;&lt;img src=x onerror=alert(1)&gt;</annotation></span></p>'
    const out = mathFromHtml(html)
    const doc = new DOMParser().parseFromString(out, 'text/html')
    expect(doc.querySelector('img')).toBeNull()
    expect(doc.querySelector('span')?.getAttribute('data-latex')).toBe('a < b"><img src=x onerror=alert(1)>')
  })
  it('HTML without TeX comes back unchanged in content', () => {
    expect(mathFromHtml('<p>Kostet $5</p>')).toBe('<p>Kostet $5</p>')
  })
})

describe('cleanPastedHtml', () => {
  const codeOf = (html: string): { lang: string | null; text: string; pres: number } => {
    const doc = new DOMParser().parseFromString(cleanPastedHtml(html), 'text/html')
    const code = doc.querySelector('pre > code')
    return { lang: code?.getAttribute('class') ?? null, text: code?.textContent ?? '', pres: doc.querySelectorAll('pre').length }
  }
  it('ChatGPT code block: header and copy button dropped, language kept', () => {
    const out = cleanPastedHtml(read('chatgpt-selection-ui.html'))
    expect(out).toContain('<pre><code class="language-python">def f(x):\n    return x * 2</code></pre>')
    expect(out).not.toContain('Code kopieren')
    expect(out).not.toContain('button')
    expect(out).toContain('data-type="inline-math" data-latex="x"')
    expect(out).toContain('data-type="block-math" data-latex="f(x) = x^2"')
  })
  it('Claude code block: header outside the pre and icon button dropped', () => {
    const out = cleanPastedHtml(read('claude-selection-ui.html'))
    expect(out).toContain('<pre><code class="language-python">import math\nprint(math.hypot(3, 4))  # 5.0</code></pre>')
    expect(out).not.toMatch(/>\s*python\s*</)
    expect(out).toContain('<table')
    expect(out).toContain('Seiten messen')
  })
  it('language from the header label when the code has no class', () => {
    expect(codeOf('<pre><div><div>bash</div><button>Copy</button><code>ls -la\n</code></div></pre>')).toEqual({ lang: 'language-bash', text: 'ls -la', pres: 1 })
  })
  it('a label that is not the language stays text', () => {
    const out = cleanPastedHtml('<div>Beispiel<pre><code class="language-js">x\n</code></pre></div>')
    expect(out).toBe('<div>Beispiel<pre><code class="language-js">x</code></pre></div>')
  })
  it('a code block inside a list item keeps the item text', () => {
    const out = cleanPastedHtml('<ul><li>Schritt<pre><code>a</code></pre></li></ul>')
    expect(out).toBe('<ul><li>Schritt<pre><code>a</code></pre></li></ul>')
  })
  it('plain pre without code and HTML without code or TeX stay as they are', () => {
    expect(cleanPastedHtml('<pre>a\n</pre>')).toBe('<pre>a\n</pre>')
    expect(cleanPastedHtml('<p>Kostet $5</p>')).toBe('<p>Kostet $5</p>')
  })
  it('code text is set as text, never as markup', () => {
    const out = cleanPastedHtml('<pre><code>&lt;img src=x onerror=alert(1)&gt;</code></pre>')
    expect(out).toBe('<pre><code>&lt;img src=x onerror=alert(1)&gt;</code></pre>')
  })
  it('the chat fixtures still choose the HTML path', () => {
    expect(choosePasteSource({ html: read('chatgpt-selection-ui.html'), text: 'x' })).toBe('html')
    expect(choosePasteSource({ html: read('claude-selection-ui.html'), text: '1. Seiten messen' })).toBe('html')
  })
})

describe('PR-4-Review', () => {
  it('% comments are dropped before multi-line TeX is joined (Markdown and HTML)', () => {
    expect(normalizeMathDelimiters('\\( a + b % sum\n + c \\)')).toBe('$a + b + c$')
    expect(normalizeMathDelimiters('\\( a \\% b\n + c \\)')).toBe('$a \\% b + c$')
    expect(normalizeMathDelimiters('\\( a \\\\% b\n + c \\)')).toBe('$a \\\\ + c$')
    const html = '<p><span class="katex"><annotation encoding="application/x-tex">a + b % sum\n + c</annotation></span></p>'
    expect(mathFromHtml(html)).toBe('<p><span data-type="inline-math" data-latex="a + b + c"></span></p>')
  })
  it('inline TeX that would not read back as a formula stays text', () => {
    const tex = (t: string, after = ''): string => `<p>A <span class="katex"><annotation encoding="application/x-tex">${t}</annotation></span>${after}</p>`
    expect(mathFromHtml(tex('a$b'))).toBe('<p>A a$b</p>')
    expect(mathFromHtml(tex('\\$', '5'))).toBe('<p>A \\$5</p>')
    expect(mathFromHtml(tex('\\text{a} \\$5', ' B'))).toBe('<p>A <span data-type="inline-math" data-latex="\\text{a} \\$5"></span> B</p>')
  })
  it('a pre with several code elements keeps all of them', () => {
    expect(cleanPastedHtml('<pre><code>l1</code>\n<code>l2</code></pre>')).toBe('<pre><code>l1\nl2</code></pre>')
    const lang = cleanPastedHtml('<pre><div>js</div><code class="language-js">a</code>\n<code>b\n</code></pre>')
    expect(lang).toBe('<pre><code class="language-js">a\nb</code></pre>')
  })
})
