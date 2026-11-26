// Link-Auflösung für Notiz-Links: reine Logik, ohne Electron/Node-Abhängigkeiten.

export interface NoteIndex {
  byPath: Map<string, string> // Pfad klein geschrieben → echter Vault-relativer Pfad
  byName: Map<string, string[]> // Dateiname klein geschrieben → echte Pfade
}

export type LinkTarget =
  | { kind: 'web'; url: string }
  | { kind: 'note'; path: string; fragment: string } // fragment inkl. "#" oder ''
  | { kind: 'broken'; path: string } // dekodierter .md-Pfad ohne Treffer
  | { kind: 'other' }
export type LinkKind = LinkTarget['kind']

export function createNoteIndex(paths: Iterable<string>): NoteIndex {
  const byPath = new Map<string, string>()
  const byName = new Map<string, string[]>()
  for (const p of paths) {
    byPath.set(p.toLowerCase(), p)
    const name = p.slice(p.lastIndexOf('/') + 1).toLowerCase()
    const list = byName.get(name)
    if (list) list.push(p)
    else byName.set(name, [p])
  }
  return { byPath, byName }
}

// Entfernt "." und ".."; null, wenn der Pfad über die Vault-Wurzel hinausführt.
function normalize(segments: string[]): string | null {
  const out: string[] = []
  for (const s of segments) {
    if (s === '' || s === '.') continue
    if (s === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(s)
  }
  return out.join('/')
}

export function resolveLink(href: string, fromNote: string, index: NoteIndex): LinkTarget {
  let h = href.trim()
  if (h.startsWith('<') && h.endsWith('>')) h = h.slice(1, -1).trim()
  if (/^(https?:|mailto:)/i.test(h)) return { kind: 'web', url: h }
  if (/^www\./i.test(h)) return { kind: 'web', url: 'https://' + h }
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return { kind: 'other' }

  const hash = h.indexOf('#')
  const rawPath = hash < 0 ? h : h.slice(0, hash)
  const fragment = hash < 0 ? '' : h.slice(hash)
  let path: string
  try {
    path = decodeURIComponent(rawPath)
  } catch {
    path = rawPath // ungültige Kodierung: roh verwenden
  }
  path = path.replace(/\\/g, '/')
  if (!path || !/\.md$/i.test(path)) return { kind: 'other' }

  const hit = (p: string | null): string | undefined => (p === null ? undefined : index.byPath.get(p.toLowerCase()))
  const segs = path.split('/')
  let found: string | undefined
  if (path.startsWith('/')) found = hit(normalize(segs))
  else {
    const dir = fromNote.split('/').slice(0, -1)
    found = hit(normalize([...dir, ...segs])) ?? hit(normalize(segs))
    if (!found && !path.includes('/')) {
      const same = index.byName.get(path.toLowerCase())
      if (same && same.length === 1) found = same[0]
    }
  }
  return found ? { kind: 'note', path: found, fragment } : { kind: 'broken', path }
}

// Kodiert genau die Zeichen, die in Markdown-Links Probleme machen; Umlaute bleiben lesbar.
export function encodeHrefPath(path: string): string {
  return path
    .split('/')
    .map((s) => s.replace(/[%\s()[\]#<>?]/g, (c) => (c === ' ' ? '%20' : '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))))
    .join('/')
}

// Standard-Href: Pfad relativ zur verlinkenden Notiz, kodiert.
export function noteHref(fromNote: string, target: string, fragment = ''): string {
  const from = fromNote.split('/').slice(0, -1)
  const to = target.split('/')
  let common = 0
  while (common < from.length && common < to.length - 1 && from[common].toLowerCase() === to[common].toLowerCase()) common++
  const up = from.length - common
  return '../'.repeat(up) + encodeHrefPath(to.slice(common).join('/')) + fragment
}
