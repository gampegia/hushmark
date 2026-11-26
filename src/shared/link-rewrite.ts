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

// Zaun-Zeile, auch in Zitaten (">") und Listeneinträgen (beliebige Einrückung, Marker).
const FENCE = /^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})/
// Absatzgrenze: Leerzeile oder Zaun-Zeile (Code-Spans reichen nicht darüber hinaus).
const PARA_END = /\r?\n[ \t>]*\r?\n|\n(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(?:`{3,}|~{3,})/

// Ende des Frontmatter-Blocks (Offset hinter der schliessenden Zeile) oder 0.
function frontmatterEnd(s: string): number {
  const open = /^\uFEFF?---[ \t]*\r?\n/.exec(s)
  if (!open) return 0
  const re = /^---[ \t]*$/gm
  re.lastIndex = open[0].length
  const close = re.exec(s)
  return close ? close.index + close[0].length : 0
}

// Versucht ab s[i] === '[' einen Inline-Link zu lesen; liefert Link samt Endposition.
function parseLink(s: string, i: number): { link: MdLink; end: number } | null {
  let j = i + 1
  let depth = 1
  while (j < s.length && depth > 0) {
    const c = s[j]
    if (c === '\\') j += 2
    else {
      if (c === '[') depth++
      else if (c === ']') depth--
      j++
    }
  }
  if (depth > 0 || s[j - 1] !== ']' || s[j] !== '(') return null
  const textStart = i + 1
  const textEnd = j - 1
  j++
  while (s[j] === ' ' || s[j] === '\t') j++
  const hrefStart = j
  if (s[j] === '<') {
    j++
    while (j < s.length && s[j] !== '>') {
      if (s[j] === '\n' || s[j] === '<') return null
      j += s[j] === '\\' ? 2 : 1
    }
    if (s[j] !== '>') return null
    j++
  } else {
    let parens = 0
    while (j < s.length) {
      const c = s[j]
      if (c === '\\') j += 2
      else if (/\s/.test(c)) break
      else if (c === '(') {
        parens++
        j++
      } else if (c === ')') {
        if (parens === 0) break
        parens--
        j++
      } else j++
    }
    if (parens !== 0) return null
  }
  const hrefEnd = j
  if (hrefEnd === hrefStart) return null
  while (s[j] === ' ' || s[j] === '\t' || s[j] === '\n') j++
  // optionaler Titel: "…", '…' oder (…)
  const q = s[j]
  if (j > hrefEnd && (q === '"' || q === "'" || q === '(')) {
    const closer = q === '(' ? ')' : q
    j++
    while (j < s.length && s[j] !== closer) j += s[j] === '\\' ? 2 : 1
    if (s[j] !== closer) return null
    j++
    while (s[j] === ' ' || s[j] === '\t' || s[j] === '\n') j++
  }
  if (s[j] !== ')') return null
  return {
    link: { text: s.slice(textStart, textEnd), textStart, textEnd, href: s.slice(hrefStart, hrefEnd), hrefStart, hrefEnd },
    end: j + 1,
  }
}

// Nur Inline-Links; Frontmatter, Codeblöcke, Code-Spans, Bilder und maskierte "\[" werden übersprungen.
export function findLinks(markdown: string): MdLink[] {
  const s = markdown
  const out: MdLink[] = []
  let i = frontmatterEnd(s)
  let fence: { ch: string; len: number } | null = null
  let lineStart = i === 0 || s[i - 1] === '\n'
  while (i < s.length) {
    if (lineStart) {
      const lineEnd = s.indexOf('\n', i) < 0 ? s.length : s.indexOf('\n', i)
      const line = s.slice(i, lineEnd)
      const m = FENCE.exec(line)
      if (fence) {
        const c = FENCE.exec(line)
        if (c && c[1][0] === fence.ch && c[1].length >= fence.len && /^[ \t]*\r?$/.test(line.slice(c[0].length))) fence = null
        i = lineEnd + 1
        continue
      }
      if (m) {
        fence = { ch: m[1][0], len: m[1].length }
        i = lineEnd + 1
        continue
      }
    }
    const c = s[i]
    lineStart = c === '\n'
    if (c === '\\') {
      lineStart = s[i + 1] === '\n'
      i += 2
    } else if (c === '`') {
      let n = 1
      while (s[i + n] === '`') n++
      // schliessender Lauf: genau gleich lang
      const cut = PARA_END.exec(s.slice(i + n))
      const limit = cut ? i + n + cut.index : s.length
      let k = -1
      for (let p = s.indexOf('`', i + n); p >= 0 && p < limit; ) {
        let e = p
        while (s[e] === '`') e++
        if (e - p === n) {
          k = p
          break
        }
        p = s.indexOf('`', e)
      }
      i = k >= 0 ? k + n : i + n
    } else if (c === '!' && s[i + 1] === '[') {
      const r = parseLink(s, i + 1)
      i = r ? r.end : i + 1
    } else if (c === '[') {
      const r = parseLink(s, i)
      if (r) {
        out.push(r.link)
        i = r.end
      } else i++
    } else i++
  }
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
