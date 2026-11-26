import { describe, expect, it } from 'vitest'
import { createNoteIndex, noteHref, resolveLink } from '../src/shared/links'

const idx = createNoteIndex(['Work/Todo.md', 'Work/Meeting Alpha.md', 'Inbox/Idee.md', 'Über/Ärger.md', 'A/Dup.md', 'B/Dup.md', 'Root.md', '100%.md'])
const note = (href: string, from = 'Inbox/Idee.md') => resolveLink(href, from, idx)

describe('resolveLink', () => {
  it('löst relative, kodierte und <…>-Pfade auf', () => {
    expect(note('../Work/Todo.md')).toEqual({ kind: 'note', path: 'Work/Todo.md', fragment: '' })
    expect(note('../Work/Meeting%20Alpha.md#agenda')).toEqual({ kind: 'note', path: 'Work/Meeting Alpha.md', fragment: '#agenda' })
    expect(note('<../Work/Meeting Alpha.md>')).toMatchObject({ kind: 'note', path: 'Work/Meeting Alpha.md' })
    expect(note('../%C3%9Cber/%C3%84rger.md')).toMatchObject({ kind: 'note', path: 'Über/Ärger.md' })
    expect(note('../Über/Ärger.md')).toMatchObject({ kind: 'note', path: 'Über/Ärger.md' })
    expect(note('work/todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' }) // Gross/klein egal
    expect(note('100%.md', 'Root.md')).toMatchObject({ kind: 'note', path: '100%.md' }) // ungültige Kodierung = roh
  })
  it('Fremd-Editoren: Vault-Wurzel und eindeutiger Dateiname', () => {
    expect(note('Work/Todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' })
    expect(note('/Work/Todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' })
    expect(note('Todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' })
    expect(note('Dup.md', 'A/x.md')).toMatchObject({ kind: 'note', path: 'A/Dup.md' }) // relativ zuerst
    expect(note('Dup.md')).toEqual({ kind: 'broken', path: 'Dup.md' }) // mehrdeutig
  })
  it('kaputt, Web und Sonstiges', () => {
    expect(note('../Work/Gone.md').kind).toBe('broken')
    expect(note('../../outside.md').kind).toBe('broken')
    expect(note('https://x.ch')).toEqual({ kind: 'web', url: 'https://x.ch' })
    expect(note('www.x.ch')).toEqual({ kind: 'web', url: 'https://www.x.ch' })
    expect(note('mailto:a@b.ch').kind).toBe('web')
    for (const h of ['doc.pdf', '#kapitel', 'file:///C:/x.md', '']) expect(note(h).kind).toBe('other')
  })
})

describe('noteHref', () => {
  it('schreibt die Standardform', () => {
    expect(noteHref('Inbox/Idee.md', 'Work/Todo.md')).toBe('../Work/Todo.md')
    expect(noteHref('Work/Todo.md', 'Work/Meeting Alpha.md')).toBe('Meeting%20Alpha.md')
    expect(noteHref('Root.md', 'Work/Todo.md', '#x')).toBe('Work/Todo.md#x')
    expect(noteHref('A/B/c.md', 'A/d.md')).toBe('../d.md')
    expect(noteHref('Inbox/Idee.md', 'Über/Ärger.md')).toBe('../Über/Ärger.md') // Umlaute bleiben lesbar
    expect(noteHref('x.md', 'Notes (alt)/[1] #2 100%.md')).toBe('Notes%20%28alt%29/%5B1%5D%20%232%20100%25.md')
  })
  it('round-trips odd names', () => {
    const paths = ['Notes (alt)/[1] #2 100%.md', 'Über Arbeit/Ärger mit Ö.md', 'a/b/c.md']
    const i = createNoteIndex(paths)
    for (const from of paths)
      for (const to of paths) expect(resolveLink(noteHref(from, to), from, i)).toMatchObject({ kind: 'note', path: to })
  })
})
