// Befehlspalette: zuletzt benutzte Befehle (rein, ohne DOM).
import { expect, it } from 'vitest'
import { pushRecent, sanitizeRecent } from '../src/renderer/src/recent-commands'

const known = new Set(['a', 'b', 'c'])

it('sanitizeRecent', () => {
  expect(sanitizeRecent(['b', 'x', 'a', 'b', 3, null, 'c'], known)).toEqual(['b', 'a', 'c'])
  expect(sanitizeRecent('a', known)).toEqual([])
  expect(sanitizeRecent(undefined, known)).toEqual([])
  const many = Array.from({ length: 30 }, (_, i) => `id${i}`)
  expect(sanitizeRecent(many, new Set(many))).toEqual(many.slice(0, 20))
})

it('pushRecent', () => {
  expect(pushRecent(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
  expect(pushRecent([], 'a')).toEqual(['a'])
  const full = Array.from({ length: 20 }, (_, i) => `id${i}`)
  expect(pushRecent(full, 'new')).toEqual(['new', ...full.slice(0, 19)])
})
