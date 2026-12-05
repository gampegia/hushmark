// Pure Markdown-to-HTML export pipeline for standalone HTML and Chromium PDF printing.
import katex from 'katex'
import { Marked, type Token, type Tokens } from 'marked'
import { basename } from 'node:path'
import type { NoteData } from '../shared/api'
import { calloutDefaultLabel, calloutIconSvg } from '../shared/callout-meta'
import { lowlight } from '../shared/code-languages'
import { findEmojiShortcodeStart, scanEmojiShortcode } from '../shared/emoji-shortcodes'
import { sanitizeMermaidSvg } from '../shared/mermaid'
import { formatMeta } from '../shared/note-meta'
import { calloutKind, parseCalloutMarker } from '../shared/syntax/callout-scan'
import { numberFootnotes, rawDefinitionIds } from '../shared/syntax/footnote-numbers'
import { atTopLevel, itemFootnoteText, scanFootnoteDefs, scanFootnoteRef } from '../shared/syntax/footnote-scan'
import { scanHtmlBlock, scanHtmlInline } from '../shared/syntax/html-scan'
import { prevMathChar, scanBlockMath, scanInlineMath, scanKeptEscape } from '../shared/syntax/math-scan'
import { tokenizeTilde } from '../shared/syntax/tilde-scan'
import { loadKatexCss } from './katex-assets'

export interface ExportHtmlOptions {
  forPdf?: boolean
  resolveImage?: (src: string) => { mime: string; data: Buffer } | null
  katexCss?: string | (() => string)
  footnotePrefix?: string
  resolveNoteLink?: (href: string) => string | null
  mermaidSvgs?: ReadonlyMap<string, string>
}

export interface RenderedNoteBody {
  bodyHtml: string
  hasMath: boolean
  docTitle: string
  meta: string
}

interface HastNode {
  type: string
  value?: string
  properties?: { className?: string[] }
  children?: HastNode[]
}

interface ExportFootnoteDef {
  id: string
  tokens: Token[]
}

interface DefToken {
  tag: string
  raw: string
  href: string
  title: string
}

interface InternalLexer {
  blockTokens: (src: string) => Token[]
  inlineTokens: (src: string) => Token[]
  isParagraphContinuation?: (line: string) => boolean
  tokenizer: { def: (src: string) => DefToken | undefined }
  tokens: { links: Record<string, { href: string; title: string }> }
}

const QUOTE_START = /^ {0,3}> ?\[!/
const HIGHLIGHT_RE = /^(==)(?!\s)([^=]*[^=\s])(==)/
const TASK_CHECK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function firstHit(src: string, candidates: RegExp, scan: (s: string) => string | null): number {
  candidates.lastIndex = 0
  for (let m = candidates.exec(src); m; m = candidates.exec(src)) {
    if (scan(src.slice(m.index))) return m.index
    candidates.lastIndex = m.index + 1
  }
  return -1
}

function quoteLines(text: string): string {
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n')
}

function renderHast(nodes: HastNode[]): string {
  let out = ''
  for (const n of nodes) {
    if (n.children) {
      const inner = renderHast(n.children)
      const cls = n.properties?.className
      out += cls?.length ? `<span class="${escapeHtml(cls.join(' '))}">${inner}</span>` : inner
    } else {
      out += escapeHtml(n.value ?? '')
    }
  }
  return out
}

function renderKatex(latex: string, displayMode: boolean): { html: string; error: string | null } {
  try {
    const html = katex.renderToString(latex, { displayMode, throwOnError: false, trust: false })
    const errMatch = /class="[^"]*\bkatex-error\b[^"]*"[^>]*title="([^"]*)"/.exec(html)
    if (errMatch) return { html: '', error: decodeBasicEntities(errMatch[1]) }
    if (html.includes('katex-error')) return { html: '', error: 'Ungültige Formel' }
    return { html, error: null }
  } catch (err) {
    return { html: '', error: err instanceof Error ? err.message : String(err) }
  }
}

function renderMathInline(latex: string): string {
  const res = renderKatex(latex, false)
  if (res.error !== null) {
    return `<span class="math-inline math-error" title="${escapeHtml(res.error)}">${escapeHtml(latex)}</span>`
  }
  return `<span class="math-inline">${res.html}</span>`
}

function renderMathBlock(latex: string): string {
  const res = renderKatex(latex, true)
  if (res.error !== null) {
    return `<div class="math-block math-error" title="${escapeHtml(res.error)}">${escapeHtml(latex)}</div>\n`
  }
  return `<div class="math-block">${res.html}</div>\n`
}

function collectPassInfo(tokens: Token[]): { hasMath: boolean; refIds: string[]; defIds: string[] } {
  let hasMath = false
  const refIds: string[] = []
  const defIds: string[] = []

  const visitList = (list: Token[] | undefined): void => {
    if (!list) return
    for (const rawTok of list) {
      const t = rawTok as Tokens.Generic
      if (t.type === 'inlineMath' || t.type === 'blockMath') hasMath = true
      if (t.type === 'footnoteRef' && typeof t.id === 'string') refIds.push(t.id)
      if (t.type === 'footnoteGroup' && !t.itemText) {
        if (t.complex && typeof t.text === 'string') defIds.push(...rawDefinitionIds(t.text))
        else if (Array.isArray(t.defs)) {
          for (const d of t.defs as ExportFootnoteDef[]) {
            defIds.push(d.id)
            visitList(d.tokens)
          }
        }
      }
      if (Array.isArray(t.titleTokens)) visitList(t.titleTokens as Token[])
      if (Array.isArray(t.tokens)) visitList(t.tokens as Token[])
      if (Array.isArray(t.items)) {
        for (const item of t.items as Tokens.ListItem[]) visitList(item.tokens)
      }
      if (Array.isArray(t.header)) {
        for (const cell of t.header as Tokens.TableCell[]) visitList(cell.tokens)
      }
      if (Array.isArray(t.rows)) {
        for (const row of t.rows as Tokens.TableCell[][]) {
          for (const cell of row) visitList(cell.tokens)
        }
      }
    }
  }

  visitList(tokens)
  return { hasMath, refIds, defIds }
}

export const BASE_CSS = `
:root {
  color-scheme: light;
  --bg: #ffffff;
  --bg-subtle: #f4f4f6;
  --border: #e5e5ea;
  --border-strong: #d4d4da;
  --text: #1f2328;
  --text-muted: #6b6f76;
  --text-faint: #9a9ea6;
  --accent: #3b6fe0;
  --link-underline: rgba(59, 111, 224, 0.35);
  --highlight: #fff3a3;
  --code-bg: #f3f4f6;
  --code-keyword: #3559a8;
  --code-function: #2e4c8a;
  --code-type: #2f6680;
  --code-attr: #4d5f99;
  --code-string: #42705c;
  --code-number: #8a5a2b;
  --code-comment: #6b6f76;
  --code-meta: #6e6a86;
  --raw-bg: #f6f6f8;
  --raw-text: #686c73;
  --raw-border: #d4d4da;
  --math-error: #b4475a;
  --callout-note: #3560cc;
  --callout-note-bg: #f1f5fe;
  --callout-tip: #2a7a50;
  --callout-tip-bg: #eff7f2;
  --callout-important: #7357c9;
  --callout-important-bg: #f4f1fc;
  --callout-warning: #93600f;
  --callout-warning-bg: #fcf6ea;
  --callout-caution: #c2414f;
  --callout-caution-bg: #fcf0f1;
  --callout-other: #6b6f76;
  --callout-other-bg: #f4f4f6;
  --radius: 8px;
  --radius-sm: 6px;
  --font: 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, sans-serif;
  --font-display: 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif;
  --font-mono: 'Cascadia Code', 'Cascadia Mono', Consolas, monospace;
  --page-width: 760px;
}
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font);
  font-size: 15.5px;
  line-height: 1.65;
}
.doc-page { max-width: var(--page-width); margin: 0 auto; padding: 48px 36px 80px; }
.doc-header { margin-bottom: 24px; }
.doc-title {
  font-family: var(--font-display);
  font-size: 30px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: var(--text);
  margin: 0 0 6px;
}
.doc-meta { color: var(--text-faint); font-size: 12.5px; }
.doc-body > * + * { margin-top: 0.6em; }
.doc-body > :first-child { margin-top: 0; }
.doc-body p { margin: 0; }
.doc-body h1, .doc-body h2, .doc-body h3, .doc-body h4 {
  font-family: var(--font-display);
  line-height: 1.3;
  letter-spacing: -0.01em;
  margin: 1.4em 0 0.4em;
}
.doc-body h1 { font-size: 1.7em; font-weight: 700; }
.doc-body h2 { font-size: 1.35em; font-weight: 650; }
.doc-body h3 { font-size: 1.12em; font-weight: 650; }
.doc-body h4 { font-size: 1em; font-weight: 650; }
.doc-body a {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-color: var(--link-underline);
  text-underline-offset: 2px;
}
.doc-body .note-link {
  color: var(--text);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-decoration-color: var(--border-strong);
  text-underline-offset: 2px;
}
.doc-body mark { background: var(--highlight); color: inherit; border-radius: 3px; padding: 0 2px; }
.doc-body code { font-family: var(--font-mono); font-size: 0.88em; background: var(--code-bg); padding: 2px 5px; border-radius: 4px; }
.doc-body pre { background: var(--code-bg); border-radius: var(--radius); padding: 12px 16px; overflow-x: auto; font-size: 13px; line-height: 1.55; margin: 0.8em 0; }
.doc-body pre code { background: none; padding: 0; font-size: inherit; }
.doc-body pre .hljs-keyword, .doc-body pre .hljs-built_in, .doc-body pre .hljs-tag, .doc-body pre .hljs-name { color: var(--code-keyword); }
.doc-body pre .hljs-title, .doc-body pre .hljs-title.function_ { color: var(--code-function); }
.doc-body pre .hljs-type, .doc-body pre .hljs-class, .doc-body pre .hljs-title.class_ { color: var(--code-type); }
.doc-body pre .hljs-attr, .doc-body pre .hljs-attribute, .doc-body pre .hljs-property, .doc-body pre .hljs-variable, .doc-body pre .hljs-template-variable { color: var(--code-attr); }
.doc-body pre .hljs-string, .doc-body pre .hljs-regexp, .doc-body pre .hljs-addition, .doc-body pre .hljs-link { color: var(--code-string); }
.doc-body pre .hljs-number, .doc-body pre .hljs-literal, .doc-body pre .hljs-deletion, .doc-body pre .hljs-symbol { color: var(--code-number); }
.doc-body pre .hljs-comment, .doc-body pre .hljs-quote { color: var(--code-comment); }
.doc-body pre .hljs-meta, .doc-body pre .hljs-bullet { color: var(--code-meta); }
.doc-body pre .hljs-section { color: var(--code-keyword); font-weight: 600; }
.doc-body pre .hljs-subst, .doc-body pre .hljs-params { color: var(--text); }
.doc-body pre .hljs-emphasis { font-style: italic; }
.doc-body pre .hljs-strong { font-weight: 600; }
.doc-body pre.raw-block { background: none; border: 1px dashed var(--raw-border); color: var(--raw-text); padding: 8px 12px; font-size: 12px; white-space: pre-wrap; }
.doc-body .raw-inline { font-family: var(--font-mono); font-size: 0.85em; color: var(--raw-text); background: var(--raw-bg); border-radius: 4px; padding: 1px 3px; }
.doc-body blockquote { margin: 0.8em 0; margin-left: 0; padding-left: 14px; border-left: 3px solid var(--border-strong); color: var(--text-muted); }
.doc-body .callout {
  --c: var(--callout-other); --c-bg: var(--callout-other-bg);
  display: grid; grid-template-columns: 18px minmax(0, 1fr); column-gap: 10px;
  margin: 0.8em 0; padding: 12px 16px 12px 14px; background: var(--c-bg); border-radius: var(--radius-sm);
}
.doc-body .callout[data-callout='note'] { --c: var(--callout-note); --c-bg: var(--callout-note-bg); }
.doc-body .callout[data-callout='tip'] { --c: var(--callout-tip); --c-bg: var(--callout-tip-bg); }
.doc-body .callout[data-callout='important'] { --c: var(--callout-important); --c-bg: var(--callout-important-bg); }
.doc-body .callout[data-callout='warning'] { --c: var(--callout-warning); --c-bg: var(--callout-warning-bg); }
.doc-body .callout[data-callout='caution'] { --c: var(--callout-caution); --c-bg: var(--callout-caution-bg); }
.doc-body .callout-icon { grid-column: 1; grid-row: 1; display: flex; align-items: center; height: 1.65em; color: var(--c); }
.doc-body .callout-body { grid-column: 2; grid-row: 1; min-width: 0; }
.doc-body .callout-body > * + * { margin-top: 0.4em; }
.doc-body .callout-body > p { margin: 0; }
.doc-body .callout-title { font-weight: 600; color: var(--c); }
.doc-body .callout .callout { margin: 0.4em 0; }
.doc-body .footnote-ref { font-size: 0.72em; line-height: 0; vertical-align: super; padding: 0 1px; color: var(--accent); font-variant-numeric: tabular-nums; }
.doc-body .footnote-ref a { color: inherit; text-decoration: none; }
.doc-body .footnote-ref.footnote-missing { color: var(--text-muted); }
.doc-body .emoji-shortcode { font-style: normal; }
.doc-body .footnote-group { margin-top: 1.2em; padding-top: 0.6em; border-top: 1px solid var(--border); font-size: 0.88em; line-height: 1.55; color: var(--text-muted); }
.doc-body .footnote-def { display: grid; grid-template-columns: 1.4em minmax(0, 1fr); column-gap: 0.4em; align-items: baseline; }
.doc-body .footnote-def + .footnote-def { margin-top: 0.25em; }
.doc-body .footnote-num { text-align: right; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.doc-body .footnote-body { min-width: 0; }
.doc-body hr { border: none; border-top: 1px solid var(--border); margin: 1.5em 0; }
.doc-body ul, .doc-body ol { padding-left: 1.5em; margin: 0.4em 0; }
.doc-body ul.task-list { padding-left: 0.2em; }
.doc-body li > p { margin: 0; }
.doc-body li + li { margin-top: 0.15em; }
.doc-body li.task-item { list-style: none; display: flex; align-items: flex-start; gap: 8px; }
.doc-body li.task-item > .task-box {
  width: 15px; height: 15px; margin-top: 0.28em; flex: none;
  border: 1.5px solid var(--border-strong); border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--bg); color: var(--bg);
}
.doc-body li.task-item[data-checked='true'] > .task-box { background: var(--accent); border-color: var(--accent); }
.doc-body li.task-item > .task-content { flex: 1; min-width: 0; }
.doc-body li.task-item > .task-content > p { margin: 0; }
.doc-body li.task-item[data-checked='true'] > .task-content { color: var(--text-faint); text-decoration: line-through; }
.doc-body img { max-width: 100%; height: auto; border-radius: var(--radius-sm); vertical-align: bottom; }
.doc-body .img-missing { font-size: 0.88em; color: var(--text-muted); background: var(--bg-subtle); padding: 2px 6px; border-radius: 4px; }
.doc-body table { border-collapse: collapse; width: 100%; font-size: 14px; margin: 0.8em 0; }
.doc-body th, .doc-body td { border: 1px solid var(--border); padding: 6px 10px; text-align: left; vertical-align: top; }
.doc-body th { background: var(--bg-subtle); font-weight: 600; }
.doc-body thead { display: table-header-group; }
.doc-body .math-inline { display: inline-block; }
.doc-body .math-block { display: block; margin: 0.8em 0; padding: 4px 8px; text-align: center; }
.doc-body .math-block .katex-display { margin: 0; }
.doc-body .math-error {
  font-family: var(--font-mono); font-size: 0.85em; color: var(--math-error);
  text-decoration: underline wavy var(--math-error); text-decoration-thickness: 1px; text-underline-offset: 3px;
}
.doc-body .mermaid-diagram { margin: 0.8em 0; text-align: center; }
.doc-body .mermaid-diagram svg { display: block; margin: 0 auto; max-width: 100%; height: auto; }
@media print {
  @page { size: A4; margin: 20mm 18mm; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { padding: 0; background: var(--bg); }
  .doc-page { max-width: none; padding: 0; }
  h1, h2, h3, h4, h5, h6 { break-after: avoid; page-break-after: avoid; }
  .callout, .math-block, .mermaid-diagram, blockquote, img, tr, .footnote-def { break-inside: avoid; page-break-inside: avoid; }
  pre { white-space: pre-wrap; word-break: break-word; }
}
`

function createExportMarked(options: ExportHtmlOptions = {}): {
  marked: Marked
  setFootnotes: (numbers: Map<string, number>, defined: Set<string>) => void
} {
  const forPdf = options.forPdf === true
  const resolveImage = options.resolveImage ?? (() => null)
  const footnotePrefix = (options.footnotePrefix ?? '').replace(/[^A-Za-z0-9_-]/g, '')
  const resolveNoteLink = options.resolveNoteLink

  let probing: string | null = null
  const afterTextLexers = new WeakSet<object>()
  let footnoteNumbers = new Map<string, number>()
  let definedSet = new Set<string>()
  const usedFootnoteAnchors = new Set<number>()

  const probeQuote = (src: string, lexer: InternalLexer): Tokens.Generic | undefined => {
    const before = probing
    probing = src
    try {
      return lexer.blockTokens(src)[0] as Tokens.Generic | undefined
    } finally {
      probing = before
    }
  }

  const m = new Marked({ gfm: true, breaks: false })
  m.use({
    extensions: [
      {
        name: 'blockMath',
        level: 'block',
        start(src: string) {
          for (let i = src.indexOf('\n$$\n'); i >= 0; i = src.indexOf('\n$$\n', i + 1)) {
            if (scanBlockMath(src.slice(i + 1))) return i + 1
          }
          return -1
        },
        tokenizer(src: string) {
          const hit = scanBlockMath(src)
          return hit ? { type: 'blockMath', raw: hit.raw, latex: hit.latex } : undefined
        },
        renderer(token: Tokens.Generic) {
          return renderMathBlock(String(token.latex ?? ''))
        }
      },
      {
        name: 'callout',
        level: 'block',
        childTokens: ['titleTokens', 'tokens'],
        start(src: string) {
          return src.search(/^ {0,3}> ?\[!/m)
        },
        tokenizer(src: string) {
          const lexer = this.lexer as unknown as InternalLexer
          if (src === probing || !QUOTE_START.test(src)) return undefined
          const first = src.split('\n', 1)[0]
          if (!parseCalloutMarker(first.replace(/^ {0,3}> ?/, ''))) return undefined
          const blank = /\n[ \t]*(?:\n|$)/.exec(src)
          const chunk = blank ? src.slice(0, blank.index + 1) : src
          const quote = probeQuote(chunk, lexer)
          const text = typeof quote?.text === 'string' ? quote.text : ''
          const nl = text.indexOf('\n')
          const marker = parseCalloutMarker(text)
          if (quote?.type !== 'blockquote' || !marker) return undefined
          const rest = nl < 0 ? '' : text.slice(nl + 1)
          const bodyTokens = rest.trim() !== '' ? (probeQuote(quoteLines(rest), lexer)?.tokens ?? []) : []
          return {
            type: 'callout',
            raw: quote.raw,
            calloutType: marker.type,
            fold: marker.fold,
            titleTokens: lexer.inlineTokens(marker.title),
            tokens: bodyTokens
          }
        },
        renderer(token: Tokens.Generic) {
          const rawType = String(token.calloutType ?? 'NOTE')
          const kind = calloutKind(rawType)
          const titleTokens = (token.titleTokens ?? []) as Token[]
          const bodyTokens = (token.tokens ?? []) as Token[]
          const titleHtml = titleTokens.length
            ? this.parser.parseInline(titleTokens)
            : escapeHtml(calloutDefaultLabel(kind, rawType))
          const bodyHtml = bodyTokens.length ? this.parser.parse(bodyTokens) : ''
          return (
            `<div class="callout" data-callout="${escapeHtml(kind)}">` +
            `<span class="callout-icon">${calloutIconSvg(kind, 16)}</span>` +
            `<div class="callout-body"><div class="callout-title">${titleHtml}</div>${bodyHtml}</div>` +
            `</div>\n`
          )
        }
      },
      {
        name: 'rawBlock',
        level: 'block',
        start(src: string) {
          return firstHit(src, /\n {0,3}</g, (s) => scanHtmlBlock(s.slice(1), true)) + 1 || -1
        },
        tokenizer(src: string) {
          const text = scanHtmlBlock(src)
          if (text === null) return undefined
          const raw = src.startsWith(text + '\n') ? text + '\n' : text
          return { type: 'rawBlock', raw, text }
        },
        renderer(token: Tokens.Generic) {
          return `<pre class="raw-block"><code>${escapeHtml(String(token.text ?? ''))}</code></pre>\n`
        }
      },
      {
        name: 'footnoteGroup',
        level: 'block',
        start: () => -1,
        tokenizer(src: string, tokens: Token[]) {
          const lexer = this.lexer as unknown as InternalLexer
          const run = scanFootnoteDefs(src)
          if (!run) return undefined
          const prev = tokens[tokens.length - 1]
          if (prev?.type === 'paragraph' || prev?.type === 'text') return undefined
          if (!atTopLevel(lexer)) {
            const raw = itemFootnoteText(src, lexer).replace(/\n$/, '')
            const text = raw.replace(/\n[ \t]+/g, '\n')
            return { type: 'footnoteGroup', raw, itemText: true, tokens: lexer.inlineTokens(text) }
          }
          if (run.complex) return { type: 'footnoteGroup', raw: run.raw, complex: true, text: run.raw.replace(/\n$/, '') }
          const defs: ExportFootnoteDef[] = run.defs.map((d) => ({ id: d.id, tokens: lexer.inlineTokens(d.text) }))
          return { type: 'footnoteGroup', raw: run.raw, complex: false, defs }
        },
        renderer(token: Tokens.Generic) {
          if (token.itemText) {
            return `<p>${this.parser.parseInline((token.tokens ?? []) as Token[])}</p>\n`
          }
          if (token.complex) {
            return `<pre class="raw-block"><code>${escapeHtml(String(token.text ?? ''))}</code></pre>\n`
          }
          const defs = (token.defs ?? []) as ExportFootnoteDef[]
          const rows = defs
            .map((d) => {
              const n = footnoteNumbers.get(d.id) ?? 1
              const idAttr = !usedFootnoteAnchors.has(n) ? (usedFootnoteAnchors.add(n), ` id="fn-${footnotePrefix}${n}"`) : ''
              const bodyHtml = this.parser.parseInline(d.tokens)
              return `<div class="footnote-def"${idAttr} data-n="${n}"><span class="footnote-num">${n}</span><div class="footnote-body">${bodyHtml}</div></div>`
            })
            .join('\n')
          return `<div class="footnote-group">\n${rows}\n</div>\n`
        }
      },
      {
        name: 'linkDefinitionBlock',
        level: 'block',
        start: () => -1,
        tokenizer(src: string, tokens: Token[]) {
          const lexer = this.lexer as unknown as InternalLexer
          const last = tokens[tokens.length - 1]
          if (last?.type === 'paragraph' || last?.type === 'text') {
            afterTextLexers.add(lexer)
            return undefined
          }
          afterTextLexers.delete(lexer)
          let raw = ''
          for (;;) {
            const def = lexer.tokenizer.def(src.slice(raw.length))
            if (!def || def.tag.startsWith('^')) break
            lexer.tokens.links[def.tag] ??= { href: def.href, title: def.title }
            const body = def.raw.replace(/\n+$/, '')
            raw += def.raw.length > body.length ? body + '\n' : body
            if (def.raw.length - body.length !== 1) break
          }
          if (!raw) return undefined
          return { type: 'linkDefinitionBlock', raw }
        },
        renderer() {
          return ''
        }
      },
      {
        name: 'keptEscape',
        level: 'inline',
        start: (src: string) => src.search(/\\[$()[\]]/),
        tokenizer(src: string, tokens: Token[]) {
          const hit = scanKeptEscape(src, tokens)
          return hit ? { type: 'keptEscape', ...hit } : undefined
        },
        renderer(token: Tokens.Generic) {
          const text = String(token.text ?? '')
          return token.tex ? `<span class="tex-source">${escapeHtml(text)}</span>` : escapeHtml(text)
        }
      },
      {
        name: 'inlineMath',
        level: 'inline',
        start: (src: string) => src.indexOf('$'),
        tokenizer(src: string, tokens: Token[]) {
          const hit = scanInlineMath(src, prevMathChar(tokens))
          return hit ? { type: 'inlineMath', raw: hit.raw, latex: hit.latex, delim: hit.delim } : undefined
        },
        renderer(token: Tokens.Generic) {
          return renderMathInline(String(token.latex ?? ''))
        }
      },
      {
        name: 'rawHtmlInline',
        level: 'inline',
        start: (src: string) => firstHit(src, /</g, scanHtmlInline),
        tokenizer(src: string) {
          const text = scanHtmlInline(src)
          return text === null ? undefined : { type: 'rawHtmlInline', raw: text, text }
        },
        renderer(token: Tokens.Generic) {
          return `<span class="raw-inline">${escapeHtml(String(token.text ?? ''))}</span>`
        }
      },
      {
        name: 'emojiShortcode',
        level: 'inline',
        start: (src: string) => findEmojiShortcodeStart(src),
        tokenizer(src: string, tokens: Token[]) {
          const prevToken = tokens[tokens.length - 1]
          const prevIsEmoji = prevToken?.type === 'emojiShortcode'
          const prevChar = prevToken?.raw?.slice(-1)
          const hit = scanEmojiShortcode(src, prevChar, prevIsEmoji)
          return hit ? { type: 'emojiShortcode', raw: hit.raw, shortcode: hit.shortcode, emoji: hit.emoji } : undefined
        },
        renderer(token: Tokens.Generic) {
          const shortcode = String(token.shortcode ?? '')
          const emoji = String(token.emoji ?? `:${shortcode}:`)
          return `<span class="emoji-shortcode" title=":${escapeHtml(shortcode)}:" role="img" aria-label="${escapeHtml(shortcode)}">${emoji}</span>`
        }
      },
      {
        name: 'footnoteRef',
        level: 'inline',
        start: (src: string) => src.indexOf('[^'),
        tokenizer(src: string, tokens: Token[]) {
          const prev = tokens[tokens.length - 1]?.raw?.slice(-1)
          const ref = scanFootnoteRef(src, prev)
          if (ref) return { type: 'footnoteRef', raw: ref.raw, id: ref.id }
          const label = scanFootnoteRef(src, 'x')
          return label ? { type: 'footnoteLiteral', raw: label.raw, text: label.raw } : undefined
        },
        renderer(token: Tokens.Generic) {
          const id = String(token.id ?? '')
          const n = footnoteNumbers.get(id) ?? 1
          if (definedSet.has(id)) {
            return `<sup class="footnote-ref"><a href="#fn-${footnotePrefix}${n}">${n}</a></sup>`
          }
          return `<sup class="footnote-ref footnote-missing" title="Diese Fussnote hat keinen Text">${n}</sup>`
        }
      },
      {
        name: 'footnoteLiteral',
        level: 'inline',
        start: () => -1,
        tokenizer: () => undefined,
        renderer(token: Tokens.Generic) {
          return escapeHtml(String(token.text ?? ''))
        }
      },
      {
        name: 'strike',
        level: 'inline',
        start: (src: string) => src.indexOf('~'),
        tokenizer(src: string) {
          return tokenizeTilde(src, (inner) => this.lexer.inlineTokens(inner))
        }
      },
      {
        name: 'highlight',
        level: 'inline',
        childTokens: ['tokens'],
        start: (src: string) => src.indexOf('=='),
        tokenizer(src: string) {
          const hit = HIGHLIGHT_RE.exec(src)
          if (!hit) return undefined
          return {
            type: 'highlight',
            raw: hit[0],
            text: hit[2],
            tokens: this.lexer.inlineTokens(hit[2])
          }
        },
        renderer(token: Tokens.Generic) {
          return `<mark>${this.parser.parseInline((token.tokens ?? []) as Token[])}</mark>`
        }
      }
    ],
    tokenizer: {
      def(this: { lexer: object }, src: string) {
        if (afterTextLexers.has(this.lexer) || /^ {0,3}\[\^/.test(src)) return undefined
        return false
      }
    },
    renderer: {
      html({ text, block }: Tokens.HTML | Tokens.Tag) {
        if (block) return `<pre class="raw-block"><code>${escapeHtml(text.replace(/\n$/, ''))}</code></pre>\n`
        return `<span class="raw-inline">${escapeHtml(text)}</span>`
      },
      paragraph({ tokens }: Tokens.Paragraph) {
        if (tokens.length === 1 && tokens[0].type === 'inlineMath' && (tokens[0] as Tokens.Generic).delim === '$$') {
          return renderMathBlock(String((tokens[0] as Tokens.Generic).latex ?? ''))
        }
        return `<p>${this.parser.parseInline(tokens)}</p>\n`
      },
      code({ text, lang }: Tokens.Code) {
        const tag = (lang || '').match(/^\S+/)?.[0] ?? ''
        const normalized = tag.toLowerCase()
        const clean = text.replace(/\n$/, '')
        if (normalized === 'mermaid') {
          const rawSvg = options.mermaidSvgs?.get(clean)
          const svg = rawSvg ? sanitizeMermaidSvg(rawSvg) : null
          if (svg) return `<figure class="mermaid-diagram">${svg}</figure>\n`
          return `<pre><code class="language-mermaid">${escapeHtml(clean)}</code></pre>\n`
        }
        if (normalized && lowlight.registered(normalized)) {
          const highlighted = renderHast(lowlight.highlight(normalized, clean).children as HastNode[])
          return `<pre><code class="language-${escapeHtml(normalized)}">${highlighted}</code></pre>\n`
        }
        return normalized
          ? `<pre><code class="language-${escapeHtml(normalized)}">${escapeHtml(clean)}</code></pre>\n`
          : `<pre><code>${escapeHtml(clean)}</code></pre>\n`
      },
      checkbox() {
        return ''
      },
      list(token: Tokens.List) {
        let body = ''
        for (const item of token.items) body += this.listitem(item)
        const tag = token.ordered ? 'ol' : 'ul'
        const start = token.ordered && token.start !== 1 && token.start !== '' ? ` start="${token.start}"` : ''
        const allTasks = !token.ordered && token.items.length > 0 && token.items.every((i) => i.task)
        const cls = allTasks ? ' class="task-list"' : ''
        return `<${tag}${start}${cls}>\n${body}</${tag}>\n`
      },
      listitem(item: Tokens.ListItem) {
        const inner = this.parser.parse(item.tokens)
        if (!item.task) return `<li>${inner}</li>\n`
        const checked = item.checked ? 'true' : 'false'
        const box = `<span class="task-box" aria-hidden="true">${item.checked ? TASK_CHECK_SVG : ''}</span>`
        return `<li class="task-item" data-checked="${checked}">${box}<div class="task-content">${inner}</div></li>\n`
      },
      link(token: Tokens.Link) {
        const inner = this.parser.parseInline(token.tokens)
        let href = (token.href ?? '').trim()
        if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1).trim()
        if (token.raw === token.text && /^www\./i.test(token.text) && href === 'http://' + token.text) {
          href = 'https://' + token.text
        }
        const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : ''
        if (href.startsWith('#')) {
          return `<a href="${escapeHtml(href)}"${titleAttr}>${inner}</a>`
        }
        if (/^(?:https?:|mailto:)/i.test(href)) {
          return `<a href="${escapeHtml(href)}"${titleAttr} target="_blank" rel="noopener noreferrer">${inner}</a>`
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) {
          return inner
        }
        const pathPart = href.split('#', 1)[0]
        let decoded = pathPart
        try {
          decoded = decodeURIComponent(pathPart)
        } catch {
          /* keep raw */
        }
        if (/\.md$/i.test(decoded.replace(/\\/g, '/'))) {
          const resolved = resolveNoteLink?.(href)?.trim() ?? null
          if (resolved && !/^[a-z][a-z0-9+.-]*:/i.test(resolved) && !resolved.startsWith('//')) {
            return `<a href="${escapeHtml(resolved)}"${titleAttr}>${inner}</a>`
          }
          return `<span class="note-link">${inner}</span>`
        }
        return inner
      },
      image(token: Tokens.Image) {
        const alt = token.tokens ? this.parser.parseInline(token.tokens, this.parser.textRenderer) : (token.text ?? '')
        const src = (token.href ?? '').trim()
        const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : ''
        if (/^https:\/\//i.test(src)) {
          if (forPdf) {
            return `<span class="img-missing">${alt ? `[Bild nicht eingebettet: ${escapeHtml(alt)}]` : '[Bild nicht eingebettet]'}</span>`
          }
          return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${titleAttr}>`
        }
        const asset = resolveImage(src)
        if (!asset) {
          return `<span class="img-missing">${alt ? `[Bild nicht gefunden: ${escapeHtml(alt)}]` : '[Bild nicht gefunden]'}</span>`
        }
        return `<img src="data:${asset.mime};base64,${asset.data.toString('base64')}" alt="${escapeHtml(alt)}"${titleAttr}>`
      }
    }
  })

  return {
    marked: m,
    setFootnotes: (numbers: Map<string, number>, defined: Set<string>) => {
      footnoteNumbers = numbers
      definedSet = defined
    }
  }
}

/** Lexes Markdown using the export pipeline's exact fence, raw-block, math, and callout rules. */
export function lexExportMarkdown(markdown: string): Token[] {
  const { marked } = createExportMarked()
  return marked.lexer(markdown.replace(/\r\n?/g, '\n'))
}

export function renderNoteBody(note: NoteData, options: ExportHtmlOptions = {}): RenderedNoteBody {
  const cleanBody = note.body.replace(/\r\n?/g, '\n')
  const { marked, setFootnotes } = createExportMarked(options)
  const tokens = marked.lexer(cleanBody)
  const info = collectPassInfo(tokens)
  setFootnotes(numberFootnotes(info.refIds, info.defIds), new Set(info.defIds))
  const bodyHtml = marked.parser(tokens)

  const title = note.title.trim()
  const docTitle = title || basename(note.path.replace(/\\/g, '/'), '.md') || 'Unbenannt'
  const meta = formatMeta(note.created, note.updated)
  return { bodyHtml, hasMath: info.hasMath, docTitle, meta }
}

export function exportNoteToHtml(note: NoteData, options: ExportHtmlOptions = {}): string {
  const forPdf = options.forPdf === true
  const { bodyHtml, hasMath, docTitle, meta } = renderNoteBody(note, options)
  const title = note.title.trim()
  const headerHtml =
    title || meta
      ? `<header class="doc-header">${title ? `<h1 class="doc-title">${escapeHtml(title)}</h1>` : ''}${meta ? `<div class="doc-meta">${escapeHtml(meta)}</div>` : ''}</header>`
      : ''

  const csp = forPdf
    ? "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"
    : "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:;"

  const katexStyle = hasMath
    ? `<style>${typeof options.katexCss === 'function' ? options.katexCss() : (options.katexCss ?? loadKatexCss())}</style>`
    : ''

  return `<!doctype html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${escapeHtml(docTitle)}</title>
${katexStyle}
<style>${BASE_CSS}</style>
</head>
<body>
<main class="doc-page">
${headerHtml}
<article class="doc-body">${bodyHtml}</article>
</main>
</body>
</html>
`
}
