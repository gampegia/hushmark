// Textebene: Markdown-Links finden und nach Verschieben/Umbenennen umschreiben.
// Reine Logik, ohne Electron/Node-Abhängigkeiten.
import { createNoteIndex, noteHref, resolveLink, type NoteIndex } from './links'

export interface MdLink {
  text: string
  textStart: number
  textEnd: number
  href: string // rohes Ziel-Token inkl. <…>
  hrefStart: number
  hrefEnd: number
}

// Zaun-, Überschriften-, Listen- und Trennlinien-Muster für die Block-Erkennung (CommonMark).
const THEMATIC_BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/
const LIST_MARKER = /^([-*+]|\d{1,9}[.)])(?:[ \t]|$)/
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/
const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/

const isWs = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11

// Ende des Frontmatter-Blocks (Offset hinter dem Zeilenumbruch der schliessenden Zeile) oder 0.
function frontmatterEnd(s: string): number {
  const open = /^\uFEFF?---[ \t]*\r?\n/.exec(s)
  if (!open) return 0
  const re = /^---[ \t]*\r?$/gm
  re.lastIndex = open[0].length
  const close = re.exec(s)
  if (!close) return 0
  let pos = close.index + close[0].length
  if (s[pos] === '\r') pos++
  if (s[pos] === '\n') pos++
  return pos
}

interface Opener {
  index: number
  image: boolean
  linkEpoch: number
  outCount: number
}

// Inline-Scanner für einen zusammenhängenden Absatz oder eine Überschrift [start, end).
// Läuft strikt in O(N): Klammer-Stack (CommonMark), vorindizierte Backtick-Läufe und gecachte Klammer-Paare in Zielen.
function scanInline(s: string, start: number, end: number, out: MdLink[]): void {
  let tickRuns: Map<number, number[]> | null = null
  let tickCursors: Map<number, number> | null = null
  const matchCodeSpan = (openPos: number, len: number): number => {
    if (!tickRuns) {
      tickRuns = new Map()
      tickCursors = new Map()
      for (let p = openPos; p < end; ) {
        if (s[p] !== '`') {
          p++
          continue
        }
        let q = p + 1
        while (q < end && s[q] === '`') q++
        const l = q - p
        let arr = tickRuns.get(l)
        if (!arr) tickRuns.set(l, (arr = []))
        arr.push(p)
        p = q
      }
    }
    const arr = tickRuns.get(len)
    if (!arr) return -1
    let cur = tickCursors!.get(len) ?? 0
    const after = openPos + len
    while (cur < arr.length && arr[cur] < after) cur++
    tickCursors!.set(len, cur)
    return cur < arr.length ? arr[cur] : -1
  }

  // O(N)-Matching für Klammern in nackten Link-Zielen ohne Leerzeichen nach "(".
  let tokEnd = start
  let parenMatch: Map<number, number> | null = null
  let lastUnmatchedParen = -1
  const bareDestEndFromParen = (openParenPos: number): number => {
    if (openParenPos >= tokEnd) {
      parenMatch = new Map()
      const stack: number[] = []
      let p = openParenPos
      while (p < end && !isWs(s.charCodeAt(p))) {
        const ch = s[p]
        if (ch === '\\' && p + 1 < end && !isWs(s.charCodeAt(p + 1))) {
          p += 2
          continue
        }
        if (ch === '(') stack.push(p)
        else if (ch === ')' && stack.length > 0) parenMatch.set(stack.pop()!, p)
        p++
      }
      tokEnd = p
      lastUnmatchedParen = stack.length > 0 ? stack[stack.length - 1] : -1
    }
    const close = parenMatch!.get(openParenPos)
    if (close !== undefined) return close
    if (openParenPos === lastUnmatchedParen) return tokEnd
    return -1
  }

  const parseTail = (openParenPos: number): { hrefStart: number; hrefEnd: number; end: number } | null => {
    let j = openParenPos + 1
    while (j < end && isWs(s.charCodeAt(j))) j++
    if (j >= end) return null
    const hrefStart = j
    if (s[j] === '<') {
      j++
      while (j < end && s[j] !== '>') {
        if (s[j] === '\n' || s[j] === '\r' || s[j] === '<') return null
        j += s[j] === '\\' && j + 1 < end && s[j + 1] !== '\n' && s[j + 1] !== '\r' ? 2 : 1
      }
      if (j >= end || s[j] !== '>') return null
      j++
    } else if (hrefStart === openParenPos + 1) {
      const destEnd = bareDestEndFromParen(openParenPos)
      if (destEnd < 0) return null
      j = destEnd
    } else {
      let parens = 0
      while (j < end) {
        const ch = s[j]
        if (ch === '\\' && j + 1 < end && !isWs(s.charCodeAt(j + 1))) {
          j += 2
          continue
        }
        if (isWs(s.charCodeAt(j))) break
        if (ch === '(') {
          parens++
          j++
        } else if (ch === ')') {
          if (parens === 0) break
          parens--
          j++
        } else j++
      }
      if (parens !== 0) return null
    }
    const hrefEnd = j
    if (hrefEnd === hrefStart) return null
    const wsStart = j
    while (j < end && isWs(s.charCodeAt(j))) j++
    const q = j < end ? s[j] : ''
    // optionaler Titel: "…", '…' oder (…)
    if (j > wsStart && (q === '"' || q === "'" || q === '(')) {
      const closer = q === '(' ? ')' : q
      j++
      while (j < end && s[j] !== closer) {
        if (q === '(' && s[j] === '(') return null
        j += s[j] === '\\' && j + 1 < end ? 2 : 1
      }
      if (j >= end || s[j] !== closer) return null
      j++
      while (j < end && isWs(s.charCodeAt(j))) j++
    }
    if (j >= end || s[j] !== ')') return null
    return { hrefStart, hrefEnd, end: j + 1 }
  }

  const openers: Opener[] = []
  let linkCount = 0
  let i = start
  while (i < end) {
    const c = s[i]
    if (c === '\\') {
      i += i + 1 < end ? 2 : 1
    } else if (c === '`') {
      let n = 1
      while (i + n < end && s[i + n] === '`') n++
      const k = matchCodeSpan(i, n)
      i = k >= 0 ? k + n : i + n
    } else if (c === '!' && i + 1 < end && s[i + 1] === '[') {
      openers.push({ index: i + 1, image: true, linkEpoch: linkCount, outCount: out.length })
      i += 2
    } else if (c === '[') {
      openers.push({ index: i, image: false, linkEpoch: linkCount, outCount: out.length })
      i++
    } else if (c === ']') {
      if (openers.length === 0) {
        i++
        continue
      }
      const opener = openers.pop()!
      if (!opener.image && opener.linkEpoch !== linkCount) {
        i++
        continue
      }
      if (i + 1 < end && s[i + 1] === '(') {
        const tail = parseTail(i + 1)
        if (tail) {
          if (opener.image) {
            out.length = opener.outCount
          } else {
            out.push({
              text: s.slice(opener.index + 1, i),
              textStart: opener.index + 1,
              textEnd: i,
              href: s.slice(tail.hrefStart, tail.hrefEnd),
              hrefStart: tail.hrefStart,
              hrefEnd: tail.hrefEnd
            })
            linkCount++
          }
          i = tail.end
          continue
        }
      }
      i++
    } else {
      i++
    }
  }
}

// Nur Inline-Links; Frontmatter, Codeblöcke (Zaun + eingerückt), Code-Spans, Bilder und maskierte "\[" werden übersprungen.
export function findLinks(markdown: string): MdLink[] {
  const s = markdown
  const out: MdLink[] = []
  let lineStart = frontmatterEnd(s)
  let fence: { ch: string; len: number; bqDepth: number; listDepth: number; maxCloseIndent: number } | null = null
  let inParagraph = false
  let prevBqDepth = 0
  let listStack: { col: number; bqDepth: number }[] = []
  let blockStart = -1
  let blockEnd = -1

  const flushBlock = (): void => {
    if (blockStart >= 0) {
      scanInline(s, blockStart, blockEnd, out)
      blockStart = -1
      blockEnd = -1
    }
  }

  while (lineStart < s.length) {
    const nl = s.indexOf('\n', lineStart)
    const rawEnd = nl < 0 ? s.length : nl
    const lineEnd = rawEnd > lineStart && s[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd
    const nextLineStart = nl < 0 ? s.length : nl + 1
    const line = s.slice(lineStart, lineEnd)

    let pos = 0
    let col = 0
    let baseCol = 0
    const skipWs = (): void => {
      while (pos < line.length) {
        const ch = line[pos]
        if (ch === ' ') {
          col++
          pos++
        } else if (ch === '\t') {
          col += 4 - (col % 4)
          pos++
        } else break
      }
    }

    let bqDepth = 0
    let listIdx = 0
    for (;;) {
      skipWs()
      while (listIdx < listStack.length && listStack[listIdx].bqDepth === bqDepth && col >= listStack[listIdx].col) {
        baseCol = Math.max(baseCol, listStack[listIdx].col)
        listIdx++
      }
      if (pos < line.length && line[pos] === '>' && col - baseCol < 4) {
        bqDepth++
        pos++
        col++
        if (pos < line.length && line[pos] === ' ') {
          pos++
          col++
          baseCol = col
        } else if (pos < line.length && line[pos] === '\t') {
          baseCol = col + 1
          col += 4 - (col % 4)
          pos++
        } else {
          baseCol = col
        }
      } else break
    }

    if (fence) {
      if (bqDepth < fence.bqDepth || (pos < line.length && listIdx < fence.listDepth)) {
        fence = null
        inParagraph = false
        listStack.length = listIdx
        prevBqDepth = bqDepth
      } else {
        const cm = FENCE_OPEN.exec(line.slice(pos))
        if (
          cm &&
          col - baseCol <= fence.maxCloseIndent &&
          cm[1][0] === fence.ch &&
          cm[1].length >= fence.len &&
          /^[ \t]*$/.test(cm[2])
        ) {
          fence = null
        }
        lineStart = nextLineStart
        continue
      }
    }

    if (pos === line.length) {
      flushBlock()
      inParagraph = false
      while (listStack.length > 0 && listStack[listStack.length - 1].bqDepth > bqDepth) listStack.pop()
      prevBqDepth = bqDepth
      lineStart = nextLineStart
      continue
    }

    listStack.length = listIdx
    if (bqDepth > prevBqDepth) {
      flushBlock()
      inParagraph = false
    }
    prevBqDepth = bqDepth

    let handled = false
    for (;;) {
      const extraIndent = col - baseCol
      if (!inParagraph && extraIndent >= 4) {
        flushBlock()
        handled = true
        break
      }
      const rest = line.slice(pos)
      if (inParagraph && extraIndent < 4 && SETEXT_UNDERLINE.test(rest)) {
        flushBlock()
        inParagraph = false
        handled = true
        break
      }
      if (extraIndent < 4 && THEMATIC_BREAK.test(rest)) {
        flushBlock()
        inParagraph = false
        handled = true
        break
      }
      if (extraIndent < 4 || (listStack.length > 0 && inParagraph)) {
        const fm = FENCE_OPEN.exec(rest)
        if (fm && !(fm[1][0] === '`' && fm[2].includes('`'))) {
          flushBlock()
          fence = {
            ch: fm[1][0],
            len: fm[1].length,
            bqDepth,
            listDepth: listStack.length,
            maxCloseIndent: Math.max(3, col - baseCol)
          }
          inParagraph = false
          handled = true
          break
        }
      }
      if (extraIndent < 4 && ATX_HEADING.test(rest)) {
        flushBlock()
        scanInline(s, lineStart + pos, lineEnd, out)
        inParagraph = false
        handled = true
        break
      }
      if (extraIndent < 4 && line[pos] === '>') {
        flushBlock()
        inParagraph = false
        bqDepth++
        prevBqDepth = bqDepth
        pos++
        col++
        if (pos < line.length && line[pos] === ' ') {
          pos++
          col++
          baseCol = col
        } else if (pos < line.length && line[pos] === '\t') {
          baseCol = col + 1
          col += 4 - (col % 4)
          pos++
        } else {
          baseCol = col
        }
        skipWs()
        if (pos === line.length) {
          handled = true
          break
        }
        continue
      }
      if (extraIndent < 4) {
        const lm = LIST_MARKER.exec(rest)
        if (lm) {
          const marker = lm[1]
          const isUnordered = marker.length === 1
          if (!inParagraph || isUnordered || marker === '1.' || marker === '1)') {
            flushBlock()
            inParagraph = false
            const markerEndCol = col + marker.length
            pos += marker.length
            col = markerEndCol
            skipWs()
            const spacesAfter = col - markerEndCol
            if (pos === line.length || spacesAfter >= 5) {
              listStack.push({ col: markerEndCol + 1, bqDepth })
              handled = true
              break
            }
            listStack.push({ col, bqDepth })
            baseCol = col
            continue
          }
        }
      }
      break
    }

    if (!handled) {
      inParagraph = true
      if (blockStart < 0) blockStart = lineStart + pos
      blockEnd = lineEnd
    }
    lineStart = nextLineStart
  }

  flushBlock()
  return out
}

export interface PathMove {
  from: string
  to: string
} // Notizpfad oder Ordnerpräfix
export interface TitleChange {
  path: string
  from: string
  to: string
} // path = ALTER Pfad der umbenannten Notiz
export interface LinkChange {
  moves: PathMove[]
  title?: TitleChange
}
export interface RewritePlan {
  oldIndex: NoteIndex
  newIndex: NoteIndex
  change: LinkChange
}

export function mapPath(path: string, moves: PathMove[]): string {
  for (const m of moves) {
    if (path === m.from) return m.to
    if (path.startsWith(m.from + '/')) return m.to + path.slice(m.from.length)
  }
  return path
}

export function planRewrite(oldPaths: string[], change: LinkChange): RewritePlan {
  return {
    oldIndex: createNoteIndex(oldPaths),
    newIndex: createNoteIndex(oldPaths.map((p) => mapPath(p, change.moves))),
    change,
  }
}

const escapeText = (t: string): string => t.replace(/[\\[\]]/g, (c) => '\\' + c)

// Invariante: jeder Link, der auf Notiz T zeigte, zeigt danach auf mapPath(T).
export function rewriteLinks(markdown: string, oldNotePath: string, plan: RewritePlan): string {
  const { oldIndex, newIndex, change } = plan
  const newNote = mapPath(oldNotePath, change.moves)
  const edits: { start: number; end: number; value: string }[] = []
  for (const l of findLinks(markdown)) {
    const t0 = resolveLink(l.href, oldNotePath, oldIndex)
    if (t0.kind !== 'note') continue
    const t1 = mapPath(t0.path, change.moves)
    const now = resolveLink(l.href, newNote, newIndex)
    if (!(now.kind === 'note' && now.path === t1)) edits.push({ start: l.hrefStart, end: l.hrefEnd, value: noteHref(newNote, t1, t0.fragment) })
    const title = change.title
    if (title && t0.path === title.path && (l.text === title.from || l.text === escapeText(title.from))) edits.push({ start: l.textStart, end: l.textEnd, value: escapeText(title.to) })
  }
  if (!edits.length) return markdown
  edits.sort((a, b) => b.start - a.start)
  let out = markdown
  for (const e of edits) out = out.slice(0, e.start) + e.value + out.slice(e.end)
  return out
}
