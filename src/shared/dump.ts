// Dump-Listen: Flag im Frontmatter und Text-Ebene-Anhängen eines Eintrags.
// appendEntry arbeitet auf dem Text, ohne die Notiz neu zu serialisieren.

export type DumpKind = 'global' | 'project'

export const GLOBAL_KEY = '' // chooser key of the global list (exists or not)
export const GLOBAL_LABEL = 'Allgemein'
export const ERLEDIGT = 'Erledigt'

/** Frontmatter value of `dump`: true | 'true' → project, 'global' → global, else null. */
export function dumpKindOf(value: unknown): DumpKind | null {
  if (value === true || value === 'true') return 'project'
  if (value === 'global') return 'global'
  return null
}

/** Line breaks become one space, result is trimmed. */
export function entryText(raw: string): string {
  return raw.replace(/\s*\r?\n\s*/g, ' ').trim()
}

const HEADING = new RegExp(`^##[ \t]+${ERLEDIGT}[ \t]*#*[ \t]*$`)
const LIST_LINE = /^\s*([-*+]|\d+[.)])\s/
const CONTINUATION = /^\s+\S/

/** Index of the last `## Erledigt` heading outside code fences, or -1. */
function findHeading(lines: string[]): number {
  let fence: string | null = null
  let found = -1
  lines.forEach((line, i) => {
    const m = /^\s*(```|~~~)/.exec(line)
    if (fence) {
      if (m && m[1] === fence) fence = null
      return
    }
    if (m) fence = m[1]
    else if (HEADING.test(line)) found = i
  })
  return found
}

/** Appends `- [ ] text` after the last open entry (before `## Erledigt`, else at the end). */
export function appendEntry(body: string, text: string): string {
  const eol = body.includes('\r\n') ? '\r\n' : '\n'
  const lines = body.split(/\r?\n/)
  const hadFinalNewline = lines.length > 1 && lines[lines.length - 1] === ''
  if (lines[lines.length - 1] === '') lines.pop()

  const entry = `- [ ] ${text}`
  const heading = findHeading(lines)
  const regionEnd = heading >= 0 ? heading : lines.length
  let k = -1
  for (let i = regionEnd - 1; i >= 0; i--) {
    if (lines[i].trim() !== '') {
      k = i
      break
    }
  }

  let out: string[]
  let atEnd: boolean
  if (k < 0) {
    out = heading >= 0 ? [entry, '', ...lines.slice(heading)] : [entry]
    atEnd = heading < 0
  } else {
    const joined = LIST_LINE.test(lines[k]) || CONTINUATION.test(lines[k])
    out = [...lines.slice(0, k + 1), ...(joined ? [] : ['']), entry, ...lines.slice(k + 1)]
    atEnd = k + 1 >= lines.length
  }
  return out.join(eol) + (hadFinalNewline || atEnd ? eol : '')
}
