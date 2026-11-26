// Link-Befehle für den Editor: Link finden, setzen/ändern und entfernen.
// Arbeiten direkt mit Transaktionen, damit Notiz-Pfade nicht durch die URL-Prüfung von setLink fallen.
import { getMarkRange, type Editor } from '@tiptap/core'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import type { Mark } from '@tiptap/pm/model'

export interface LinkRange {
  from: number
  to: number
  href: string
}

/**
 * Link an der Position (Standard: Cursor). Direkt hinter einem Link zählt nur dazu, wenn dort
 * weitergetippter Text noch verlinkt würde (nicht z. B. direkt nach applyLink).
 */
export function linkAt(editor: Editor, pos?: number): LinkRange | null {
  const { state } = editor
  const type = state.schema.marks.link
  const $pos = state.doc.resolve(pos ?? state.selection.head)
  const after = $pos.parent.childAfter($pos.parentOffset).node
  if (!after || !type.isInSet(after.marks)) {
    const marks = (pos === undefined && state.storedMarks) || $pos.marks()
    if (!type.isInSet(marks)) return null
  }
  const range = getMarkRange($pos, type)
  if (!range) return null
  const mark = state.doc.nodeAt(range.from)?.marks.find((m) => m.type === type)
  return mark ? { ...range, href: mark.attrs.href as string } : null
}

/**
 * Setzt einen Link:
 * - replace gegeben (z. B. getipptes "[["): Bereich durch verlinkten Text ersetzen
 * - Cursor in einem Link: nur dessen Ziel ändern, Text bleibt
 * - Auswahl: Auswahl wird Linktext
 * - sonst: verlinkten Text am Cursor einfügen
 */
export function applyLink(editor: Editor, link: { href: string; text: string }, replace?: { from: number; to: number }): void {
  const { state } = editor
  const type = state.schema.marks.link
  const mark = type.create({ href: link.href })
  const tr = state.tr
  const { from, to, empty } = state.selection
  const current = !replace && empty ? linkAt(editor) : null

  if (replace) insertLinked(tr, replace.from, replace.to, link, mark)
  else if (current) tr.removeMark(current.from, current.to, type).addMark(current.from, current.to, mark)
  else if (!empty) tr.addMark(from, to, mark)
  else insertLinked(tr, from, to, link, mark)
  editor.view.dispatch(tr)
}

/** Entfernt den Link an der Position (Standard: Cursor); der Text bleibt stehen. */
export function removeLink(editor: Editor, pos?: number): void {
  const range = linkAt(editor, pos)
  if (!range) return
  const type = editor.schema.marks.link
  editor.view.dispatch(editor.state.tr.removeMark(range.from, range.to, type).removeStoredMark(type))
}

// Fügt den Linktext ein und setzt den Cursor dahinter – ohne Link-Markierung,
// damit Weitertippen normaler Text wird (der Link-Mark ist sonst "inclusive").
function insertLinked(
  tr: Transaction,
  from: number,
  to: number,
  link: { href: string; text: string },
  mark: Mark
): void {
  const text = link.text || link.href
  const $from = tr.doc.resolve(from)
  const marks = mark.addToSet($from.marks())
  tr.replaceWith(from, to, tr.doc.type.schema.text(text, marks))
  const end = from + text.length
  tr.setSelection(TextSelection.create(tr.doc, end)).removeStoredMark(mark.type)
}
