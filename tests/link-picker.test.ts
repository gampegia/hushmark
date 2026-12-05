// @vitest-environment happy-dom
// Link-Picker: Suche, Notizbaum, Webadresse, Tastatursteuerung.
import { afterEach, expect, it } from 'vitest'
import type { TreeNode } from '../src/shared/api'
import { openLinkPicker } from '../src/renderer/src/link-picker'
import { matchNotes } from '../src/renderer/src/search'

const tree: TreeNode = { type: 'folder', name: 'Notizen', path: '', children: [
  { type: 'folder', name: 'Work', path: 'Work', children: [
    { type: 'note', name: 'Meeting with Team Alpha', path: 'Work/Meeting with Team Alpha.md' },
    { type: 'note', name: 'Todo', path: 'Work/Todo.md' } ] },
  { type: 'folder', name: 'Inbox', path: 'Inbox', children: [] } ] }
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }))
const q = <T extends Element>(s: string) => document.querySelector<T>(s)!

afterEach(() => { document.body.innerHTML = '' })

it('Suche filtert, zeigt Ordner als Hinweis, Enter fügt ein', async () => {
  const p = openLinkPicker({ tree }); const s = q<HTMLInputElement>('.lp-search')
  s.value = 'meet'; s.dispatchEvent(new Event('input'))
  expect(document.querySelectorAll('.lp-row.note')).toHaveLength(1)
  expect(q('.lp-row.note .lp-hint').textContent).toBe('Work')
  key(s, 'Enter')
  expect(await p).toEqual({ kind: 'note', path: 'Work/Meeting with Team Alpha.md' })
  expect(document.querySelector('.overlay')).toBeNull()
})
it('Baum: Pfeiltasten, Enter auf Ordner klappt auf', async () => {
  const p = openLinkPicker({ tree }); const s = q<HTMLInputElement>('.lp-search')
  expect([...document.querySelectorAll('.lp-row')].map((r) => r.textContent?.trim())).toEqual(['Work', 'Inbox'])
  key(s, 'Enter')                                   // Work aufklappen
  key(s, 'ArrowDown'); key(s, 'ArrowDown'); key(s, 'ArrowUp'); key(s, 'ArrowDown'); key(s, 'Enter')
  expect(await p).toEqual({ kind: 'note', path: 'Work/Todo.md' })
})
it('Esc bricht ab', async () => {
  const p = openLinkPicker({ tree }); key(q('.lp-search'), 'Escape')
  expect(await p).toBeNull()
})
it('Webadresse', async () => {
  const p = openLinkPicker({ tree }); const w = q<HTMLInputElement>('.lp-web')
  w.value = 'example.com'; key(w, 'Enter')
  expect(await p).toEqual({ kind: 'web', url: 'https://example.com' })
})
it('Bearbeiten: aktuelles Ziel ist vorausgewählt', async () => {
  const p = openLinkPicker({ tree, current: { kind: 'note', path: 'Work/Todo.md' } })
  expect(q('.lp-row.focus').textContent).toContain('Todo')
  key(q('.lp-search'), 'Enter'); expect(await p).toEqual({ kind: 'note', path: 'Work/Todo.md' })
  const w = openLinkPicker({ tree, current: { kind: 'web', url: 'https://a.ch' } })
  expect(q<HTMLInputElement>('.lp-web').value).toBe('https://a.ch'); key(q('.lp-web'), 'Escape'); await w
})
it('Webadresse: http/mailto bleiben, leer tut nichts', async () => {
  const p = openLinkPicker({ tree }); const w = q<HTMLInputElement>('.lp-web')
  key(w, 'Enter')
  expect(document.querySelector('.overlay')).not.toBeNull()
  w.value = 'mailto:a@b.ch'; key(w, 'Enter')
  expect(await p).toEqual({ kind: 'web', url: 'mailto:a@b.ch' })
})
it('Klick auf Notiz wählt sie, Klick auf Hintergrund bricht ab', async () => {
  const p = openLinkPicker({ tree, current: { kind: 'note', path: 'Work/Todo.md' } })
  q<HTMLElement>('.lp-row.note:not(.focus)').click()
  expect(await p).toEqual({ kind: 'note', path: 'Work/Meeting with Team Alpha.md' })
  const w = openLinkPicker({ tree })
  q('.overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  expect(await w).toBeNull()
})
it('Tab wechselt zwischen den Feldern', async () => {
  const p = openLinkPicker({ tree })
  key(q('.lp-search'), 'Tab'); expect(document.activeElement).toBe(q('.lp-web'))
  key(q('.lp-web'), 'Tab', { shiftKey: true }); expect(document.activeElement).toBe(q('.lp-search'))
  key(q('.lp-search'), 'Escape'); await p
})
it('matchNotes: alle Begriffe, Gross/Klein egal, Limit', () => {
  const notes = tree.children![0].children!
  expect(matchNotes(notes, 'TODO work').map((n) => n.name)).toEqual(['Todo'])
  expect(matchNotes(notes, '', 5)).toHaveLength(2)
  expect(matchNotes(notes, 'work', 1)).toHaveLength(1)
})
it('matchNotes: Akzent-/ß-Faltung und Ranking (Exakt > Präfix > Enthalten > Ordner)', () => {
  const notes: TreeNode[] = [
    { type: 'note', name: 'Notiz', path: 'Übersicht/Notiz.md' },
    { type: 'note', name: 'Alte Übersicht', path: 'Work/Alte Übersicht.md' },
    { type: 'note', name: 'Übersicht Straße', path: 'Work/Übersicht Straße.md' },
    { type: 'note', name: 'Übersicht', path: 'Work/Übersicht.md' }
  ]
  expect(matchNotes(notes, 'ubersicht').map((n) => n.path)).toEqual([
    'Work/Übersicht.md',
    'Work/Übersicht Straße.md',
    'Work/Alte Übersicht.md',
    'Übersicht/Notiz.md'
  ])
  expect(matchNotes(notes, 'strasse work').map((n) => n.path)).toEqual(['Work/Übersicht Straße.md'])
  expect(matchNotes(notes, '', 2).map((n) => n.path)).toEqual(['Übersicht/Notiz.md', 'Work/Alte Übersicht.md'])
})
it('Titel: einfügen ohne, bearbeiten mit bisherigem Ziel', async () => {
  const p = openLinkPicker({ tree })
  expect(q('.lp-title').textContent).toBe('Link einfügen')
  key(q('.lp-search'), 'Escape'); await p
  const e = openLinkPicker({ tree, current: { kind: 'web', url: 'https://a.ch' } })
  expect(q('.lp-title').textContent).toBe('Link bearbeiten')
  key(q('.lp-search'), 'Escape'); await e
})
