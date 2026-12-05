// Liest/schreibt den Frontmatter-Block (--- yaml ---) einer Notiz.
// Wichtig: unbekannte Felder, Reihenfolge und Kommentare bleiben erhalten.
import { Document, isMap, parseDocument } from 'yaml'

export interface ParsedNote {
  doc: Document
  body: string
  hadFrontmatter: boolean
}

const FM = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

export function parseNote(text: string): ParsedNote {
  const clean = text.replace(/^﻿/, '') // BOM von Windows-Editoren
  const m = FM.exec(clean)
  if (m) {
    const doc = parseDocument(m[1])
    if (doc.errors.length === 0 && (doc.contents === null || isMap(doc.contents))) {
      return { doc, body: clean.slice(m[0].length).replace(/^\r?\n/, ''), hadFrontmatter: true }
    }
  }
  // Kein oder ungültiges Frontmatter: ganzer Text ist Inhalt, nichts geht verloren.
  return { doc: new Document({}), body: clean, hadFrontmatter: false }
}

/**
 * Zerlegt den Text verlustfrei: head + body === text. Gleiche Gültigkeitsprüfung wie parseNote;
 * der Kopf enthält BOM, Frontmatter und die eine Leerzeile danach. body === parseNote(text).body.
 */
export function splitFrontmatter(text: string): { head: string; body: string } {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  const clean = bom ? text.slice(1) : text
  const m = FM.exec(clean)
  if (m) {
    const doc = parseDocument(m[1])
    if (doc.errors.length === 0 && (doc.contents === null || isMap(doc.contents))) {
      const rest = clean.slice(m[0].length)
      const blank = /^\r?\n/.exec(rest)?.[0] ?? ''
      return { head: bom + m[0] + blank, body: rest.slice(blank.length) }
    }
  }
  return { head: bom, body: clean }
}

// Wert: in Anführungszeichen oder bare; Rest = optionaler ` # Kommentar` plus Leerraum am Zeilenende.
const UPDATED_LINE = /^updated:([ \t]*)(?:(['"])[^\r\n]*?\2|[^\r\n]*?)((?:[ \t]+#[^\r\n]*)?[ \t]*)$/m

/**
 * Ersetzt nur den Wert der obersten `updated:`-Zeile. Anführungszeichen und ein Kommentar am Zeilenende
 * bleiben erhalten; ohne solche Zeile unverändert.
 */
export function setUpdatedLine(head: string, iso: string): string {
  return head.replace(UPDATED_LINE, (_m, sp: string, q: string | undefined, tail: string) =>
    `updated:${sp || ' '}${q ?? ''}${iso}${q ?? ''}${tail}`
  )
}

/** Roher Frontmatter-Block (ohne ---), ohne YAML zu parsen; null, wenn der Text keinen solchen Block hat. */
export function frontmatterBlock(text: string): string | null {
  return FM.exec(text.replace(/^﻿/, ''))?.[1] ?? null
}

const TITLE_LINE = /^title:[ \t]*(.*)$/m

/**
 * Fast frontmatter/body split for search: avoids full YAML AST parsing on plain unquoted titles.
 * Falls back to `parseDocument` only when `title:` uses quotes, escapes, block scalars, or inline comments.
 */
export function extractTitleAndBodyFast(text: string, fallbackTitle: string): { title: string; body: string } {
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text
  const m = FM.exec(clean)
  if (!m) return { title: fallbackTitle, body: clean }
  const fm = m[1]
  const body = clean.slice(m[0].length).replace(/^\r?\n/, '')
  const tm = TITLE_LINE.exec(fm)
  if (!tm) {
    const doc = parseDocument(fm)
    if (doc.errors.length === 0 && (doc.contents === null || isMap(doc.contents))) {
      return { title: fallbackTitle, body }
    }
    return { title: fallbackTitle, body: clean }
  }
  const raw = tm[1].trim()
  if (!raw) return { title: fallbackTitle, body }
  if (
    raw[0] === '"' ||
    raw[0] === "'" ||
    raw[0] === '|' ||
    raw[0] === '>' ||
    raw[0] === '[' ||
    raw[0] === '{' ||
    raw[0] === '#' ||
    raw.includes('\\') ||
    raw.includes(' #') ||
    raw.includes('\t#') ||
    raw.includes(': ')
  ) {
    const doc = parseDocument(fm)
    if (doc.errors.length === 0 && (doc.contents === null || isMap(doc.contents))) {
      return { title: getStr(doc, 'title') || fallbackTitle, body }
    }
    return { title: fallbackTitle, body: clean }
  }
  return { title: raw, body }
}

export function getStr(doc: Document, key: string): string {
  const v = doc.get(key)
  if (v === undefined || v === null) return ''
  if (v instanceof Date) return v.toISOString()
  return String(v)
}

export function setFields(doc: Document, fields: Record<string, string | number>): void {
  if (!doc.contents) doc.contents = doc.createNode({}) as never
  for (const [k, v] of Object.entries(fields)) doc.set(k, v)
}

export function serializeNote(doc: Document, body: string): string {
  const yaml = doc.toString({ lineWidth: 0 }).replace(/\n+$/, '')
  const cleanBody = body.replace(/^\n+/, '')
  return `---\n${yaml}\n---\n\n${cleanBody}${cleanBody.endsWith('\n') ? '' : '\n'}`
}

/** Lokale Zeit mit Zeitzone, z. B. 2026-11-06T14:32:00+01:00 */
export function localIso(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  )
}

/** Sortierbare, eindeutige ID (Zeit + Zufall), ähnlich ULID. */
export function newId(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let t = Date.now()
  let time = ''
  for (let i = 0; i < 10; i++) {
    time = alphabet[t % 32] + time
    t = Math.floor(t / 32)
  }
  let rand = ''
  for (let i = 0; i < 10; i++) rand += alphabet[Math.floor(Math.random() * 32)]
  return time + rand
}
