// Pure scanners for raw HTML in Markdown. They only find where HTML starts and ends;
// the editor keeps that text verbatim and never renders it as HTML.

const TAG_NAME = /^[A-Za-z][\w-]*/
const ATTR = String.raw`(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>` + '`' + String.raw`]+|'[^']*'|"[^"]*"))?)`
const OPEN_TAG = new RegExp(String.raw`^<([A-Za-z][\w-]*)${ATTR}*\s*(\/?)>`)
const CLOSE_TAG = /^<\/([A-Za-z][\w-]*)\s*>/

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '))

// CommonMark HTML block types 1 and 6: these may interrupt a paragraph.
const BLOCK_LEVEL = new Set(
  (
    'pre script style textarea ' +
    'address article aside base basefont blockquote body caption center col colgroup dd details ' +
    'dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 ' +
    'head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option ' +
    'p param search section summary table tbody td tfoot th thead title tr track ul'
  ).split(' ')
)

function lineEnd(src: string, from: number): number {
  const i = src.indexOf('\n', from)
  return i < 0 ? src.length : i
}

/** Text up to (not including) the first blank line, without the trailing newline. */
function untilBlankLine(src: string): string {
  const m = /\n[ \t]*(?:\n|$)/.exec(src)
  return m ? src.slice(0, m.index) : src
}

/**
 * Index just after the tag that closes the `name` element opened before `from`,
 * counting nested same-name elements. -1 when there is none before `limit`.
 */
function findMatchingClose(src: string, name: string, from: number, limit = src.length): number {
  const re = new RegExp(String.raw`<(\/?)${name}(?=[\s/>])`, 'gi')
  re.lastIndex = from
  let depth = 1
  for (let m = re.exec(src); m && m.index < limit; m = re.exec(src)) {
    const rest = src.slice(m.index)
    if (m[1]) {
      const close = CLOSE_TAG.exec(rest)
      if (close && --depth === 0) return m.index + close[0].length
    } else {
      const open = OPEN_TAG.exec(rest)
      if (!open || !open[2]) depth++
    }
  }
  return -1
}

/**
 * Raw text of an HTML block at the start of `src` (no trailing newline), or null.
 * With `interrupting`, only blocks that may interrupt an open paragraph count
 * (comments and block-level tags, CommonMark types 1, 2 and 6).
 */
export function scanHtmlBlock(src: string, interrupting = false): string | null {
  const indent = /^ {0,3}/.exec(src)![0].length
  const rest = src.slice(indent)
  if (rest[0] !== '<') return null

  if (rest.startsWith('<!--')) {
    const end = src.indexOf('-->', indent + 4)
    return end < 0 ? untilBlankLine(src) : src.slice(0, lineEnd(src, end + 3))
  }

  const closing = rest[1] === '/'
  const nameMatch = TAG_NAME.exec(rest.slice(closing ? 2 : 1))
  if (!nameMatch) return null
  const after = rest[(closing ? 2 : 1) + nameMatch[0].length]
  if (after !== undefined && !/[\s/>]/.test(after)) return null
  const name = nameMatch[0].toLowerCase()

  let tagLength = 0
  if (!BLOCK_LEVEL.has(name)) {
    // Type 7: a complete open or close tag, alone on its line. It never interrupts a paragraph.
    if (interrupting) return null
    const tag = (closing ? CLOSE_TAG : OPEN_TAG).exec(rest)
    if (!tag) return null
    const firstLine = src.slice(indent + tag[0].length, lineEnd(src, indent))
    if (firstLine.trim() !== '' || tag[0].includes('\n')) return null
    tagLength = tag[0].length
  }

  if (!closing && !VOID.has(name)) {
    const open = OPEN_TAG.exec(rest)
    if (!open || !open[2]) {
      const close = findMatchingClose(src, nameMatch[0], indent + (tagLength || 1 + nameMatch[0].length))
      if (close >= 0) return src.slice(0, lineEnd(src, close))
    }
  }
  return untilBlankLine(src)
}

/**
 * Raw text of an inline HTML run at the start of `src`, or null: a comment, a single
 * open or close tag, or `<tag …>…</tag>` closed on the same line.
 */
export function scanHtmlInline(src: string): string | null {
  if (src[0] !== '<') return null
  if (src.startsWith('<!--')) {
    const end = src.indexOf('-->', 4)
    return end < 0 ? null : src.slice(0, end + 3)
  }
  const close = CLOSE_TAG.exec(src)
  if (close) return close[0]
  const open = OPEN_TAG.exec(src)
  if (!open) return null
  if (open[2] || VOID.has(open[1].toLowerCase())) return open[0]
  const end = findMatchingClose(src, open[1], open[0].length, lineEnd(src, open[0].length))
  return end >= 0 ? src.slice(0, end) : open[0]
}
