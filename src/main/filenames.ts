// Regeln für sichere Windows-Dateinamen.
import { existsSync, readdirSync } from 'node:fs'

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i
const MAX_NAME = 120

/** Macht aus einem beliebigen Titel einen gültigen Datei-/Ordnernamen (ohne Endung). */
export function sanitizeName(title: string, fallback = 'Unbenannt'): string {
  let name = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ') // verbotene Zeichen
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '') // kein Punkt/Leerzeichen am Ende
    .replace(/^\.+/, '') // kein Punkt am Anfang (wären versteckte Dateien)
    .trim()
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME).replace(/[. ]+$/g, '').trim()
  if (!name) name = fallback
  if (RESERVED.test(name)) name = name + '_'
  return name
}

/**
 * Liefert einen freien Namen im Ordner: "Name", "Name (2)", "Name (3)" …
 * Vergleich ohne Gross-/Kleinschreibung (wie Windows).
 * `ignore` = aktueller Name der Datei selbst (beim Umbenennen).
 */
export function uniqueName(dir: string, base: string, ext: string, ignore?: string): string {
  const taken = new Set<string>()
  if (existsSync(dir)) for (const f of readdirSync(dir)) taken.add(f.toLowerCase())
  if (ignore) taken.delete(ignore.toLowerCase())
  let candidate = base + ext
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = `${base} (${i})${ext}`
  return candidate
}

/** Bildnamen: nur a–z, 0–9 und "-", damit Markdown-Links ohne Sonderzeichen auskommen. */
export function sanitizeAssetName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return s || 'bild'
}
