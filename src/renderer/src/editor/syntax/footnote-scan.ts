// Pure scanners for footnotes: references `[^id]` and runs of definitions `[^id]: text`.

const REF = /^\[\^([^\]\s^]+)\]/
const DEF_LINE = /^\[\^([^\]\s^]+)\]:[ \t]*(.*)$/
const BLANK = /^[ \t]*$/
const INDENTED = /^(?: {4}|\t)/

export interface FootnoteDefs {
  raw: string
  defs: { id: string; text: string }[]
  /** True when a definition continues with an indented block after a blank line. */
  complex: boolean
}

/** `[^id]` at the start of `src`, unless it opens a definition (`[^id]:`). */
export function scanFootnoteRef(src: string): { raw: string; id: string } | null {
  const m = REF.exec(src)
  if (!m || src[m[0].length] === ':') return null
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
  const defs: { id: string; text: string }[] = []
  let end = 0
  for (const line of lines(src, 0)) {
    if (BLANK.test(line.text)) break
    const def = DEF_LINE.exec(line.text)
    if (def) defs.push({ id: def[1], text: def[2] })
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
