// Pure scanner for callout markers: `[!TYPE]`, an optional fold sign and an optional title on
// the first line of a blockquote (after `> `). The type keeps its case as written.

export const CALLOUT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const

export type CalloutKind = (typeof CALLOUT_TYPES)[number] | 'other'

export interface CalloutMarker {
  type: string
  fold: '' | '+' | '-'
  title: string
  /** Whitespace between the marker and the title, only present when it is not a single space. */
  sep?: string
  /** Whitespace at the end of the line, only present when there is some. */
  tail?: string
}

// Marker, then the line end or whitespace and the title. `[!NOTE]x` and `[!NOTE](x)` are text.
const MARKER = /^\[!([A-Za-z][\w-]*)\]([+-]?)(?:([ \t]+)(.*?))?([ \t]*)$/

/** Marker on the first line of `line`, or null when the line is not a callout marker. */
export function parseCalloutMarker(line: string): CalloutMarker | null {
  const nl = line.indexOf('\n')
  const m = MARKER.exec(nl < 0 ? line : line.slice(0, nl))
  if (!m) return null
  const marker: CalloutMarker = { type: m[1], fold: m[2] as CalloutMarker['fold'], title: m[4] ?? '' }
  // Without a title the separator is trailing whitespace too.
  const tail = (marker.title ? '' : (m[3] ?? '')) + m[5]
  if (marker.title && m[3] !== ' ') marker.sep = m[3]
  if (tail) marker.tail = tail
  return marker
}

/** Known callout kind of a type (case-insensitive), else 'other'. */
export function calloutKind(type: string): CalloutKind {
  const t = type.toLowerCase()
  return (CALLOUT_TYPES as readonly string[]).includes(t) ? (t as CalloutKind) : 'other'
}
