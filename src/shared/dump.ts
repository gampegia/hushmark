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

/** Splits into chunks that keep their own line ending (a lone CR is not supported). */
function chunksOf(body: string): string[] {
  return body.split(/(?<=\n)/).filter((c) => c !== '')
}
const lineOf = (chunk: string): string => chunk.replace(/\r?\n$/, '')

const FENCE_OPEN = /^\s*(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})[ \t]*$/

/** Index of the last `## Erledigt` heading outside code fences, or -1. */
function findHeading(lines: string[]): number {
  let fence: { char: '`' | '~'; len: number } | null = null
  let found = -1
  lines.forEach((line, i) => {
    if (fence) {
      const close = FENCE_CLOSE.exec(line)
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) fence = null
      return
    }
    const m = FENCE_OPEN.exec(line)
    if (m) {
      const char = m[1][0] as '`' | '~'
      if (char === '`' && m[2].includes('`')) {
        if (HEADING.test(line)) found = i
        return
      }
      fence = { char, len: m[1].length }
    } else if (HEADING.test(line)) {
      found = i
    }
  })
  return found
}

/**
 * Appends `- [ ] text` after the last open entry (before `## Erledigt`, else at the end).
 * Existing lines keep their own line endings; only inserted lines use the dominant style
 * (CRLF if the body contains any, else LF).
 */
export function appendEntry(body: string, text: string): string {
  const eol = body.includes('\r\n') ? '\r\n' : '\n'
  const chunks = chunksOf(body)
  const lines = chunks.map(lineOf)

  const entry = `- [ ] ${text}${eol}`
  const heading = findHeading(lines)
  const regionEnd = heading >= 0 ? heading : lines.length
  let k = -1
  for (let i = regionEnd - 1; i >= 0; i--) {
    if (lines[i].trim() !== '') {
      k = i
      break
    }
  }

  if (k < 0) {
    // Empty open region: blank lines before the heading are dropped.
    return heading >= 0 ? entry + eol + chunks.slice(heading).join('') : entry
  }
  const joined = LIST_LINE.test(lines[k]) || CONTINUATION.test(lines[k])
  const kChunk = chunks[k].endsWith('\n') ? chunks[k] : chunks[k] + eol
  return [...chunks.slice(0, k), kChunk, joined ? '' : eol, entry, ...chunks.slice(k + 1)].join('')
}

export interface SplitDumpBody {
  open: string
  done: string
}

/**
 * Splits a dump list body at the last `## Erledigt` heading outside code fences.
 * Always satisfies `open + done === body` so the done section stays preserved byte-for-byte.
 */
export function splitDumpBody(body: string): SplitDumpBody {
  const chunks = chunksOf(body)
  const heading = findHeading(chunks.map(lineOf))
  if (heading < 0) return { open: body, done: '' }
  return {
    open: chunks.slice(0, heading).join(''),
    done: chunks.slice(heading).join('')
  }
}

/** Normalizes line endings to LF and strips leading blank lines and trailing whitespace. */
export function normalizeOpenText(open: string): string {
  return open.replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd()
}

/**
 * Reconstructs a dump list body from `tidiedOpen` while preserving `## Erledigt` byte-for-byte
 * and matching the original body's dominant line ending style.
 */
export function joinDumpBody(originalBody: string, tidiedOpen: string): string {
  const { open, done } = splitDumpBody(originalBody)
  const eol = originalBody.includes('\r\n') ? '\r\n' : '\n'
  const normalized = normalizeOpenText(tidiedOpen)
  const withEol = normalized.replace(/\n/g, eol)
  if (!done) {
    if (!withEol) return ''
    return withEol + (/(\r?\n)$/.test(open) ? eol : '')
  }
  if (!withEol) return done
  const trailing = /(\r?\n)+$/.exec(open)?.[0]
  const sep = trailing && (trailing.match(/\n/g)?.length ?? 0) >= 2 ? trailing : eol + eol
  return withEol + sep + done
}
