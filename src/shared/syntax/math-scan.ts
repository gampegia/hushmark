// Pure scanners for math in Markdown and kept TeX escapes. One source of truth for what
// `$` / `$$` text is a formula and how `\(` / `\[` / `\$` escapes behave in editor and export.

export interface InlineMathMatch {
  raw: string
  latex: string
  delim: '$' | '$$'
}

export interface BlockMathMatch {
  raw: string
  latex: string
  /** Only the `$$` / content / `$$` line form is a block (preflight C3: `$$x$$` on one line is inline). */
  form: 'lines'
}

const WHITESPACE = /\s/
const DIGIT = /\d/

/**
 * Inline formula at the start of `src`, or null. `prev` is the character before `src` (`''` at
 * the start or after an escape). `$$…$$` on one line has delim `$$`. `$…$` needs a non-space
 * right after the opening `$`; the first `$` not preceded by `\` on the same line must close,
 * with no space or `\` before it and no digit after it. So `$5 and $10` stays text.
 */
export function scanInlineMath(src: string, prev: string): InlineMathMatch | null {
  if (src[0] !== '$' || prev === '\\' || prev === '$') return null
  if (src[1] === '$') {
    const close = src.indexOf('$$', 2)
    if (close < 0 || src.indexOf('$', 2) !== close) return null
    const latex = src.slice(2, close)
    if (latex.trim() === '' || latex.includes('\n')) return null
    return { raw: src.slice(0, close + 2), latex, delim: '$$' }
  }
  if (src.length < 2 || WHITESPACE.test(src[1])) return null
  for (let j = 1; j < src.length; j++) {
    const c = src[j]
    if (c === '\n') return null
    if (c !== '$' || src[j - 1] === '\\') continue
    if (WHITESPACE.test(src[j - 1]) || DIGIT.test(src[j + 1] ?? '')) return null
    return { raw: src.slice(0, j + 1), latex: src.slice(1, j), delim: '$' }
  }
  return null
}

/**
 * Block formula at the start of `src`, or null: a line that is exactly `$$`, one or more content
 * lines (kept verbatim), a line that is exactly `$$`. A blank line or the end before the closing
 * line means it is not a formula.
 */
export function scanBlockMath(src: string): BlockMathMatch | null {
  if (!src.startsWith('$$\n')) return null
  const lines: string[] = []
  let pos = 3
  while (pos <= src.length) {
    let end = src.indexOf('\n', pos)
    if (end < 0) end = src.length
    const line = src.slice(pos, end)
    if (line === '$$') {
      if (!lines.length) return null
      const rawEnd = end < src.length ? end + 1 : end
      return { raw: src.slice(0, rawEnd), latex: lines.join('\n'), form: 'lines' }
    }
    if (line.trim() === '') return null
    lines.push(line)
    pos = end + 1
  }
  return null
}

// A `%` with an even number of backslashes before it starts a TeX comment up to the line end.
const TEX_COMMENT = /(^|[^\\])((?:\\\\)*)%.*$/

/**
 * Multi-line TeX as one line: comments on all but the last line dropped (joined, they would
 * swallow the lines after them), lines trimmed, blank ones dropped, joined by a space.
 */
export function joinTexLines(tex: string): string {
  const lines = tex.split(/\r\n?|\n/)
  return lines
    .map((l, i) => (i < lines.length - 1 ? l.replace(TEX_COMMENT, '$1$2') : l).trim())
    .filter((l) => l !== '')
    .join(' ')
}

/**
 * True when an inline formula with `latex` saves and reads back as itself before `next` (the
 * character after it, `''` at the end): written with its own `delim`, or for `$` with the `$$`
 * fallback the serializer uses.
 */
export function inlineMathReadsBack(latex: string, next = '', delim: '$' | '$$' = '$'): boolean {
  return (delim === '$$' ? ['$$'] : ['$', '$$']).some((d) => {
    const raw = d + latex + d
    return scanInlineMath(raw + next, '')?.raw === raw
  })
}

/** Input rule candidate: a `$…$` run ending at the cursor. scanInlineMath decides (preflight m6). */
export const INLINE_MATH_INPUT = /\$[^$\n]+\$$/

/** The formula typed at the end of `text` (with its start index), or null. */
export function findTypedInlineMath(text: string): { index: number; match: InlineMathMatch } | null {
  const m = INLINE_MATH_INPUT.exec(text)
  if (!m) return null
  const match = scanInlineMath(m[0], text[m.index - 1] ?? '')
  return match && match.raw === m[0] ? { index: m.index, match } : null
}

// Tokens after which a `$` is not "after a dollar" or "after a backslash" for the price rule.
export const MATH_NEUTRAL_TOKENS = new Set(['escape', 'keptEscape', 'inlineMath'])

export function prevMathChar(tokens: readonly { type?: string; raw?: string }[]): string {
  const last = tokens[tokens.length - 1]
  if (!last || MATH_NEUTRAL_TOKENS.has(last.type ?? '')) return ''
  return (last.raw ?? '').slice(-1)
}

const KEPT_ESCAPE = /^\\[$()[\]]/

/** Length of a TeX span `\( … \)` / `\[ … \]` at the start of `src`, or 0. */
export function texSpan(src: string, tokens: readonly { raw?: string }[]): number {
  const open = src.slice(0, 2)
  if (open !== '\\(' && open !== '\\[') return 0
  const closer = open === '\\(' ? '\\)' : '\\]'
  // `\[x\]` is also how escaped literal brackets look: only `\[` and `\]` on their own lines count.
  if (open === '\\[') {
    const last = tokens[tokens.length - 1]
    if (src[2] !== '\n' || (last && !(last.raw ?? '').endsWith('\n'))) return 0
    const close = src.indexOf('\n\\]', 2)
    return close > 2 && /^(?:\n|$)/.test(src.slice(close + 3)) ? close + 3 : 0
  }
  const close = src.indexOf(closer, 2)
  if (close <= 2 || src.slice(2, close).trim() === '') return 0
  return close + 2
}

export interface KeptEscapeMatch {
  raw: string
  text: string
  tex?: true
}

/** Kept TeX span `\( … \)` / `\[ … \]` or kept backslash escape `\$`, `\(`, `\)`, `\[`, `\]`. */
export function scanKeptEscape(src: string, tokens: readonly { raw?: string }[]): KeptEscapeMatch | null {
  const span = texSpan(src, tokens)
  if (span) return { raw: src.slice(0, span), text: src.slice(0, span), tex: true }
  return KEPT_ESCAPE.test(src) ? { raw: src.slice(0, 2), text: src[1] } : null
}
