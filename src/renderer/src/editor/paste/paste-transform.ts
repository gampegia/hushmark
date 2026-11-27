// Paste of AI answers (ChatGPT, Claude): pure transforms, no editor state.
// HTML from a selection carries KaTeX with the TeX source in an <annotation>; Markdown from a
// copy button writes formulas as `\( \)` and `\[ \]`. Both end up as the math nodes of Task 6.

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

/** One-line TeX: all outer whitespace trimmed, newlines become spaces. */
const oneLine = (tex: string): string => tex.replace(/\s*\n\s*/g, ' ').trim()

function convertMath(s: string): string {
  return (
    s
      // `\[` and `\]` on their own lines: a block, indentation kept, blank lines dropped.
      .replace(/^([ \t]*)\\\[[ \t]*\n([\s\S]*?)\n[ \t]*\\\][ \t]*$/gm, (all, ind: string, body: string) => {
        const lines = body.split('\n').filter((l) => l.trim() !== '')
        return lines.length ? `${ind}$$\n${lines.join('\n')}\n${ind}$$` : all
      })
      // `\[ x \]` within a line: inline `$$x$$`, shown as a block when alone (preflight C3).
      .replace(/(?<!\\)\\\[([\s\S]*?)(?<!\\)\\\]/g, (all, tex: string) => (oneLine(tex) ? `$$${oneLine(tex)}$$` : all))
      // `\( x \)`: inline `$x$`, all whitespace inside trimmed so it passes the `$` rule (preflight m8).
      .replace(/(?<!\\)\\\(([\s\S]*?)(?<!\\)\\\)/g, (all, tex: string) => (oneLine(tex) ? `$${oneLine(tex)}$` : all))
  )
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

/** Drops the newline before `</code></pre>` that chat pages write; it would save as a blank code line. */
export function trimCodeEnd(html: string): string {
  return html.replace(/\r?\n(<\/code>\s*<\/pre>)/gi, '$1')
}

const isBlank =(n: Node | null): boolean => !!n && n.nodeType === 3 && (n.textContent ?? '').trim() === ''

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

/**
 * KaTeX / MathML with a TeX annotation → `<span data-type="inline-math" data-latex>` or
 * `<div data-type="block-math" data-latex>`, the placeholders the math nodes parse. The HTML is
 * untrusted: parsed in a detached document, the TeX set via setAttribute only.
 */
export function mathFromHtml(html: string): string {
  if (!html.includes(TEX)) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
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
      const span = doc.createElement('span')
      span.setAttribute('data-type', 'inline-math')
      span.setAttribute('data-latex', oneLine(tex))
      container.replaceWith(span)
    }
  }
  return doc.body.innerHTML
}
