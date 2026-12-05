// Safe Markdown clip formatting and strict http(s) URL validation.
import { entryText } from '../shared/dump'

export class ClipFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClipFormatError'
  }
}

/** Validates that `rawUrl` is a well-formed http: or https: URL and returns its normalized string. */
export function validateHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) throw new ClipFormatError('URL darf nicht leer sein.')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new ClipFormatError('Ungültige URL.')
  }
  const proto = parsed.protocol.toLowerCase()
  if (proto !== 'http:' && proto !== 'https:') {
    throw new ClipFormatError(`Nicht unterstütztes URL-Schema: ${parsed.protocol}`)
  }
  return parsed.toString()
}

/** Collapses CR, LF, and CRLF line breaks into single spaces and trims. */
function cleanSingleLine(raw: string): string {
  return entryText(raw.replace(/\r\n?/g, '\n'))
}

/** Escapes spaces, backslashes, parentheses, and angle brackets so Markdown `[title](url)` destinations stay valid. */
export function encodeMarkdownLinkUrl(url: string): string {
  return url.replace(/[ \\()<>]/g, (c) => (c === ' ' ? '%20' : '%' + c.charCodeAt(0).toString(16).toUpperCase()))
}

/** Normalizes a title to one line and escapes `\`, `[`, and `]` so it never breaks Markdown links. */
export function escapeMarkdownLinkTitle(rawTitle: string, fallback = 'Link'): string {
  const single = cleanSingleLine(rawTitle) || cleanSingleLine(fallback) || 'Link'
  return single.replace(/([\\[\]])/g, '\\$1')
}

export interface FormatClipOptions {
  title: string
  url: string
  note?: string
  noteLink?: string
}

/** Formats one dump-list entry body (without `- [ ] ` prefix). */
export function formatClipEntry(opts: FormatClipOptions): string {
  const normalizedUrl = validateHttpUrl(opts.url)
  const safeUrl = encodeMarkdownLinkUrl(normalizedUrl)
  const safeTitle = escapeMarkdownLinkTitle(opts.title, normalizedUrl)
  const cleanNote = opts.note ? cleanSingleLine(opts.note) : ''

  if (opts.noteLink && opts.noteLink.trim()) {
    const safeNoteLink = encodeMarkdownLinkUrl(opts.noteLink.trim())
    const base = `[${safeTitle}](${safeNoteLink}) · [Quelle](${safeUrl})`
    return cleanNote ? `${base} · ${cleanNote}` : base
  }

  const base = `[${safeTitle}](${safeUrl})`
  return cleanNote ? `${base} · ${cleanNote}` : base
}

/** Formats the Markdown body of a newly created clip summary note. */
export function formatClipNoteBody(opts: {
  title: string
  url: string
  note?: string
  summary: string
}): string {
  const normalizedUrl = validateHttpUrl(opts.url)
  const safeUrl = encodeMarkdownLinkUrl(normalizedUrl)
  const safeTitle = escapeMarkdownLinkTitle(opts.title, normalizedUrl)
  const cleanNote = opts.note ? cleanSingleLine(opts.note) : ''
  const lines = [`Quelle: [${safeTitle}](${safeUrl})`]
  if (cleanNote) lines.push(`Notiz: ${cleanNote}`)
  lines.push('', '## Zusammenfassung', '', opts.summary.trim())
  return lines.join('\n')
}
