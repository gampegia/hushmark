// Paste of AI answers (ChatGPT, Claude): pure transforms, no editor state.
// HTML from a selection carries KaTeX with the TeX source in an <annotation>; Markdown from a
// copy button writes formulas as `\( \)` and `\[ \]`. Both end up as the math nodes of Task 6.

import { inlineMathReadsBack, joinTexLines, scanInlineMath } from '../syntax/math-scan'

export type PasteSource = 'html' | 'markdown' | 'default'

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g

/** Applies `fn` to every piece of `md` outside fenced code and inline code. */
function outsideCode(md: string, fn: (s: string) => string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let prose: string[] = []
  const flush = (): void => {
    if (!prose.length) return
    const text = prose.join('\n')
    let res = ''
    let last = 0
    for (const m of text.matchAll(INLINE_CODE)) {
      res += fn(text.slice(last, m.index)) + m[0]
      last = m.index + m[0].length
    }
    out.push(res + fn(text.slice(last)))
    prose = []
  }
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i])
    if (!open) {
      prose.push(lines[i])
      continue
    }
    flush()
    const ch = open[1][0]
    const len = open[1].length
    out.push(lines[i])
    for (i++; i < lines.length; i++) {
      out.push(lines[i])
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i])
      if (close && close[1][0] === ch && close[1].length >= len) break
    }
  }
  flush()
  return out.join('\n')
}

/** One-line TeX: all outer whitespace trimmed, newlines become spaces, `%` comments before them dropped. */
const oneLine = joinTexLines

/**
 * `$tex$` (or `$$tex$$` with `wide`) when that reloads as the same formula in front of `after`;
 * else `$$tex$$` (a digit after `$x$` or a `\$` keeps it text); else null, the TeX stays as written.
 */
function dollarMath(tex: string, prev: string, after: string, wide: boolean): string | null {
  for (const d of wide ? ['$$'] : ['$', '$$']) {
    const candidate = `${d}${tex}${d}`
    if (scanInlineMath(candidate + after, prev)?.raw === candidate) return candidate
  }
  return null
}

const TEX_SPAN = /(?<!\\)\\([[(])([\s\S]*?)(?<!\\)\\([\])])/g

function convertMath(s: string): string {
  // `\[` and `\]` on their own lines: a block, indentation kept, blank lines dropped.
  s = s.replace(/^([ \t]*)\\\[[ \t]*\n([\s\S]*?)\n[ \t]*\\\][ \t]*$/gm, (all, ind: string, body: string) => {
    const lines = body.split('\n').filter((l) => l.trim() !== '')
    return lines.length ? `${ind}$$\n${lines.join('\n')}\n${ind}$$` : all
  })
  // `\( x \)` → `$x$`, `\[ x \]` within a line → inline `$$x$$` (shown as a block when alone,
  // preflight C3). All whitespace inside trimmed (preflight m8); checked against the `$` rule.
  let out = ''
  let last = 0
  for (const m of s.matchAll(TEX_SPAN)) {
    const [all, open, body, close] = m
    if ((open === '(') !== (close === ')')) continue
    const tex = oneLine(body)
    const end = m.index + all.length
    out += s.slice(last, m.index)
    const math = tex ? dollarMath(tex, out.slice(-1), s.slice(end), open === '[') : null
    out += math ?? all
    last = end
  }
  return out + s.slice(last)
}
/** `\( \)` → `$ $`, `\[ \]` → `$$ $$`, never inside fenced or inline code. */
export function normalizeMathDelimiters(md: string): string {
  if (!/\\[([]/.test(md)) return md
  return outsideCode(md, convertMath)
}

const MD_LINE = [
  /^#{1,6} /, // heading
  /^\s*(?:[-*+]|\d+[.)]) /, // list item
  /^```/, // fence
  /^> /, // quote
  /^\|?\s*:?-{3,}/, // table separator
  /^[ \t]*\$\$/ // $$ line
]
const MD_INLINE = [/\*\*[^*\n]+\*\*/, /\[[^\]\n]+\]\([^)\s]+\)/, /\\\(|\\\[/]

/** True when `text` shows Markdown structure. Prices and plain sentences: false. */
export function looksLikeMarkdown(text: string): boolean {
  if (MD_INLINE.some((re) => re.test(text))) return true
  return text.split(/\r?\n/).some((line) => MD_LINE.some((re) => re.test(line)))
}

const TEX = 'application/x-tex'
const RICH = /<(?:h[1-6]|li|table|strong|b|em|i|pre|a)[\s>/]/i

/** HTML with formulas or structure wins; Markdown text only when the HTML adds nothing (preflight M4). */
export function choosePasteSource(c: { html: string; text: string }): PasteSource {
  if (c.html && (c.html.includes(TEX) || RICH.test(c.html))) return 'html'
  return looksLikeMarkdown(c.text) ? 'markdown' : 'default'
}

const isBlank = (n: Node | null): boolean => !!n && n.nodeType === 3 && (n.textContent ?? '').trim() === ''

/** Puts a block placeholder where `container` stood, splitting a surrounding <p> around it. */
function placeBlock(container: Element, div: Element): void {
  const p = container.parentElement
  if (p?.tagName !== 'P') {
    container.replaceWith(div)
    return
  }
  const after = p.ownerDocument.createElement('p')
  while (container.nextSibling) after.appendChild(container.nextSibling)
  container.remove()
  p.after(div)
  if (Array.from(after.childNodes).some((n) => !isBlank(n))) div.after(after)
  if (Array.from(p.childNodes).every(isBlank)) p.remove()
}

/** KaTeX / MathML with a TeX annotation in `doc` → math placeholders. */
function mathInDoc(doc: Document): void {
  for (const ann of Array.from(doc.querySelectorAll(`annotation[encoding="${TEX}"]`))) {
    if (!ann.isConnected) continue // inside a container replaced before
    const container = ann.closest('.katex-display') ?? ann.closest('.katex') ?? ann.closest('math')
    if (!container) continue
    const tex = ann.textContent ?? ''
    if (tex.trim() === '') continue
    const block = container.classList.contains('katex-display') || (container.tagName.toLowerCase() === 'math' && container.getAttribute('display') === 'block')
    if (block) {
      // A blank line would end the `$$` block in the file.
      const latex = tex.split('\n').filter((l) => l.trim() !== '').join('\n').trim()
      const div = doc.createElement('div')
      div.setAttribute('data-type', 'block-math')
      div.setAttribute('data-latex', latex)
      placeBlock(container, div)
    } else {
      const latex = oneLine(tex)
      // Same check as the Markdown path: a formula that would not read back after a save
      // (a bare `$`, a `\$` before a digit) stays as its TeX source in plain text.
      const after = container.nextSibling
      const next = after?.nodeType === 3 ? (after.textContent ?? '')[0] ?? '' : ''
      if (!inlineMathReadsBack(latex, next)) {
        container.replaceWith(doc.createTextNode(tex.replace(/\s+/g, ' ').trim()))
        continue
      }
      const span = doc.createElement('span')
      span.setAttribute('data-type', 'inline-math')
      span.setAttribute('data-latex', latex)
      container.replaceWith(span)
    }
  }
}

const LABEL = /^[A-Za-z][\w+#.-]{0,19}$/

/** Text nodes of `el` in document order. */
function textNodes(el: Element): Node[] {
  const out: Node[] = []
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n)
  return out
}

/**
 * Text of `el` outside the code body and outside buttons, read as a code-block header: '' (none),
 * the language label (one word, repeated at most), or null when it is real content.
 */
function headerLabel(el: Element, inBody: (n: Node) => boolean): string | null {
  const words: string[] = []
  for (const n of textNodes(el)) {
    if (inBody(n) || n.parentElement?.closest('button')) continue
    words.push(...(n.textContent ?? '').split(/\s+/).filter(Boolean))
  }
  if (!words.length) return ''
  return words.every((w) => w === words[0]) && LABEL.test(words[0]) ? words[0] : null
}

const FOLLOWING = 4 // Node.DOCUMENT_POSITION_FOLLOWING
const PRECEDING = 2 // Node.DOCUMENT_POSITION_PRECEDING

/**
 * Code body of a `<pre>`: its `<code>` elements and, with several, everything between the first
 * and the last one (the newlines that separate per-line code elements).
 */
function codeBody(codes: Element[]): (n: Node) => boolean {
  const first = codes[0]
  const last = codes[codes.length - 1]
  return (n) =>
    first.contains(n) ||
    last.contains(n) ||
    ((first.compareDocumentPosition(n) & FOLLOWING) !== 0 && (last.compareDocumentPosition(n) & PRECEDING) !== 0)
}

/**
 * Chat code blocks → `<pre><code class="language-x">text</code></pre>`. The chat UI wraps the code
 * in a header (language label, copy button) inside or around the `<pre>`; that chrome is dropped,
 * the language kept. A wrapping <div> is only taken along when everything else in it is chrome.
 */
function codeInDoc(doc: Document): void {
  for (const pre of Array.from(doc.querySelectorAll('pre'))) {
    const codes = Array.from(pre.querySelectorAll('code'))
    if (!codes.length || !pre.isConnected) continue
    const inBody = codeBody(codes)
    const classLang = codes.map((c) => /(?:^|\s)language-([\w+#.-]+)/.exec(c.getAttribute('class') ?? '')?.[1]).find(Boolean)
    const fits = (label: string | null): label is string => label !== null && (!label || !classLang || label.toLowerCase() === classLang.toLowerCase())
    let label = headerLabel(pre, inBody)
    if (!fits(label)) label = '' // text inside a pre beside the code: keep the code only
    let wrap: Element = pre
    for (let up = pre.parentElement; up?.tagName === 'DIV' && up.querySelectorAll('pre').length === 1; up = up.parentElement) {
      const l = headerLabel(up, inBody)
      if (!fits(l) || (l && label && l !== label)) break
      label ||= l
      wrap = up
    }
    const clean = doc.createElement('pre')
    const inner = clean.appendChild(doc.createElement('code'))
    const lang = classLang ?? label
    if (lang) inner.setAttribute('class', `language-${lang}`)
    const text = textNodes(pre)
      .filter((n) => inBody(n) && (codes.some((c) => c.contains(n)) || !n.parentElement?.closest('button')))
      .map((n) => n.textContent ?? '')
      .join('')
    inner.textContent = text.replace(/\r?\n$/, '')
    wrap.replaceWith(clean)
  }
}

/**
 * KaTeX / MathML with a TeX annotation → `<span data-type="inline-math" data-latex>` or
 * `<div data-type="block-math" data-latex>`, the placeholders the math nodes parse. The HTML is
 * untrusted: parsed in a detached document, the TeX set via setAttribute only.
 */
export function mathFromHtml(html: string): string {
  if (!html.includes(TEX)) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  mathInDoc(doc)
  return doc.body.innerHTML
}

const CELL_BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR'])
const CELL_NEEDS_FLATTEN = 'br, p, div, ul, ol, li, blockquote, pre, h1, h2, h3, h4, h5, h6, hr'

/**
 * Flattens multi-block or `<br>` content inside `container` into one inline DOM run separated by
 * spaces, converting `block-math` placeholders to `inline-math` when round-trip safe.
 */
function flattenElementInline(container: Element, doc: Document): void {
  if (!container.querySelector(CELL_NEEDS_FLATTEN) && !/[\r\n]/.test(container.textContent ?? '')) return
  const out: Node[] = []
  let needSpace = false
  const endsWithSpace = (): boolean => {
    const last = out[out.length - 1]
    return last?.nodeType === 3 && /\s$/.test(last.textContent ?? '')
  }
  const pushSpace = (): void => {
    if (out.length && !endsWithSpace()) out.push(doc.createTextNode(' '))
  }
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        const text = (child.textContent ?? '').replace(/[ \t]*\r?\n+[ \t]*/g, ' ')
        if (!text) continue
        if (needSpace && !/^\s/.test(text)) pushSpace()
        needSpace = false
        out.push(doc.createTextNode(text))
      } else if (child.nodeType === 1) {
        const el = child as Element
        const tag = el.tagName.toUpperCase()
        if (tag === 'BR') {
          needSpace = true
        } else if (el.getAttribute('data-type') === 'block-math') {
          const latex = oneLine(el.getAttribute('data-latex') ?? '')
          if (!latex) continue
          if (out.length || needSpace) pushSpace()
          needSpace = false
          if (inlineMathReadsBack(latex, '')) {
            const span = doc.createElement('span')
            span.setAttribute('data-type', 'inline-math')
            span.setAttribute('data-latex', latex)
            out.push(span)
          } else {
            out.push(doc.createTextNode(latex))
          }
          needSpace = true
        } else if (CELL_BLOCKS.has(tag)) {
          if (out.length) needSpace = true
          walk(el)
          if (out.length) needSpace = true
        } else {
          if (needSpace && !/^\s/.test(el.textContent ?? '')) pushSpace()
          needSpace = false
          for (const tn of textNodes(el)) {
            tn.textContent = (tn.textContent ?? '').replace(/[ \t]*\r?\n+[ \t]*/g, ' ')
          }
          out.push(el)
        }
      }
    }
  }
  walk(container)
  container.replaceChildren(...out)
}

/**
 * Flattens multi-block or `<br>` content inside `<td>`/`<th>` elements into one inline run
 * separated by spaces so ProseMirror's single-paragraph cell schema never splits one cell
 * into extra columns or introduces `<br>`.
 */
function cellsInDoc(doc: Document): void {
  for (const cell of Array.from(doc.querySelectorAll('td, th'))) {
    flattenElementInline(cell, doc)
  }
}

/**
 * Pasted HTML cleaned for the editor: chat code blocks normalised, formulas as math placeholders,
 * and table cells flattened inline. When `flattenBody` is true (pasting non-table HTML into a
 * table cell), the whole HTML body is flattened inline before ProseMirror's DOMParser runs.
 */
export function cleanPastedHtml(html: string, flattenBody = false): string {
  const hasCode = /<pre[\s>]/i.test(html)
  const hasCell = /<(?:td|th)[\s>]/i.test(html)
  const shouldFlattenBody = flattenBody && !/<(?:table|tr|td|th)[\s>]/i.test(html)
  if (!hasCode && !hasCell && !shouldFlattenBody && !html.includes(TEX)) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  if (hasCode) codeInDoc(doc)
  mathInDoc(doc)
  if (hasCell) cellsInDoc(doc)
  if (shouldFlattenBody) flattenElementInline(doc.body, doc)
  return doc.body.innerHTML
}