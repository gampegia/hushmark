// Pure scanners for footnotes: references `[^id]` and runs of definitions `[^id]: text`.

const REF = /^\[\^([^\]\s^]+)\]/
const DEF_LINE = /^\[\^([^\]\s^]+)\]:([ \t]*)(.*)$/
const BLANK = /^[ \t]*$/
const INDENTED = /^(?: {4}|\t)/

export interface FootnoteDef {
  id: string
  text: string
  /** Whitespace between `:` and the text, only present when it is not a single space. */
  sep?: string
}

export interface FootnoteDefs {
  raw: string
  defs: FootnoteDef[]
  /** True when a definition continues with an indented block after a blank line. */
  complex: boolean
}

/**
 * `[^id]` at the start of `src`. `prev` is the character before `src` (undefined at the start
 * of the text). At a line start `[^id]:` opens a definition, so it is not a ref there.
 */
export function scanFootnoteRef(src: string, prev?: string): { raw: string; id: string } | null {
  const m = REF.exec(src)
  if (!m) return null
  if (src[m[0].length] === ':' && (prev === undefined || prev === '\n')) return null
  return { raw: m[0], id: m[1] }
}

/** Lines of `src` from `from`, each with the index just past its newline (or the end). */
function* lines(src: string, from: number): Generator<{ text: string; end: number }> {
  let pos = from
  while (pos < src.length) {
    const nl = src.indexOf('\n', pos)
    const end = nl < 0 ? src.length : nl + 1
    yield { text: src.slice(pos, nl < 0 ? src.length : nl), end }
    pos = end
  }
}

/**
 * A run of consecutive definition lines at the start of `src`, each with lazy continuation
 * lines, ending at a blank line. A run followed by blank line + indented blocks is complex;
 * its raw then also covers those blocks.
 */
export function scanFootnoteDefs(src: string): FootnoteDefs | null {
  if (!DEF_LINE.test(src.split('\n', 1)[0])) return null
  const defs: FootnoteDef[] = []
  let end = 0
  for (const line of lines(src, 0)) {
    if (BLANK.test(line.text)) break
    const def = DEF_LINE.exec(line.text)
    if (def) defs.push(def[2] === ' ' ? { id: def[1], text: def[3] } : { id: def[1], text: def[3], sep: def[2] })
    else defs[defs.length - 1].text += '\n' + line.text
    end = line.end
  }

  // Blank lines followed by an indented block belong to the last definition.
  let complex = false
  let blockEnd = end
  let inBlock = false
  for (const line of lines(src, end)) {
    if (BLANK.test(line.text)) {
      inBlock = false
      continue
    }
    if (!inBlock && !INDENTED.test(line.text)) break
    inBlock = true
    complex = true
    blockEnd = line.end
  }
  return { raw: src.slice(0, complex ? blockEnd : end), defs, complex }
}

/**
 * True when the lexer reads top-level blocks (document or blockquote); inside list items marked
 * reads line-by-line `text` blocks.
 */
export function atTopLevel(lexer: { blockTokens: (src: string) => { type?: string }[] }): boolean {
  return lexer.blockTokens('x')[0]?.type === 'paragraph'
}

/**
 * Item text starting with a definition-looking line: that line and every following line that
 * marked would add to the same text (definition-looking lines and paragraph continuations), up
 * to a blank line. Includes the newline after the last line (the caller drops it).
 */
export function itemFootnoteText(src: string, lexer: { isParagraphContinuation?: (line: string) => boolean }): string {
  let end = src.indexOf('\n') + 1 || src.length
  while (end < src.length) {
    const nl = src.indexOf('\n', end)
    const line = src.slice(end, nl < 0 ? src.length : nl)
    if (!line.trim() || !(scanFootnoteDefs(line) || lexer.isParagraphContinuation?.(line))) break
    end = nl < 0 ? src.length : nl + 1
  }
  return src.slice(0, end)
}
