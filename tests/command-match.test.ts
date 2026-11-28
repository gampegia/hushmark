// Befehlspalette: Filter und Reihenfolge (rein, ohne DOM).
import { expect, it } from 'vitest'
import { fold, matchCommands } from '../src/renderer/src/command-match'

const c = (id: string, title: string, keywords: string[] = []) => ({ id, title, keywords })
const items = [
  c('note.new', 'Neue Notiz', ['new', 'note']),
  c('note.fromTemplate', 'Neue Notiz aus Vorlage …', ['template']),
  c('note.delete', 'Notiz löschen', ['delete', 'entfernen']),
  c('format.bold', 'Fett', ['bold']),
  c('format.highlight', 'Markieren', ['highlight']),
  c('format.h1', 'Überschrift 1', ['h1', 'heading']),
  c('format.h2', 'Überschrift 2', ['h2', 'heading']),
  c('format.taskList', 'Checkliste', ['checkbox', 'todo'])
]
const ids = (q: string, recent: string[] = []) => matchCommands(items, q, recent).map((i) => i.id)

it('fold', () => {
  expect(fold('Überschrift')).toBe('uberschrift'); expect(fold('LÖSCHEN')).toBe('loschen'); expect(fold('Straße')).toBe('strasse')
})
it('accent-insensitive', () => {
  expect(ids('loschen')).toEqual(['note.delete'])
  expect(ids('uberschrift')).toEqual(['format.h1', 'format.h2'])
})
it('uppercase umlauts', () => expect(ids('ÜBERSCHRIFT 2')).toEqual(['format.h2']))
it('keywords: English and synonyms', () => {
  expect(ids('bold')).toEqual(['format.bold']); expect(ids('entfernen')).toEqual(['note.delete'])
  expect(ids('todo')).toEqual(['format.taskList']); expect(ids('h1')).toEqual(['format.h1'])
})
it('word-start subsequence', () => expect(ids('nn')[0]).toBe('note.new'))
it('every term must match', () => {
  expect(ids('neue vorlage')).toEqual(['note.fromTemplate'])
  expect(ids('fett xyz')).toEqual([])
})
it('tier order: prefix > word start > substring > keyword > subsequence', () => {
  const t = [c('sub', 'Abcmark'), c('kw', 'Zzz', ['mark']), c('word', 'Text mark'), c('pre', 'Markieren'), c('seq', 'Mehr Arbeit Rund Kurz')]
  expect(matchCommands(t, 'mark', []).map((i) => i.id)).toEqual(['pre', 'word', 'sub', 'kw', 'seq'])
})
it('ties: recent first, then input order', () => {
  expect(ids('neue')).toEqual(['note.new', 'note.fromTemplate'])
  expect(ids('neue', ['note.fromTemplate'])).toEqual(['note.fromTemplate', 'note.new'])
})
it('empty query: 5 recent first, then the rest in input order, no duplicates', () => {
  const recent = ['format.h2', 'format.bold', 'x.gone', 'note.delete', 'format.h1', 'note.new', 'format.taskList']
  expect(ids('', recent)).toEqual(['format.h2', 'format.bold', 'note.delete', 'format.h1', 'note.new',
    'note.fromTemplate', 'format.highlight', 'format.taskList'])
})
it('recent skips unavailable', () => expect(ids('', ['x.gone', 'format.bold'])[0]).toBe('format.bold'))
it('blank query', () => expect(ids('   ')).toEqual(ids('')))
