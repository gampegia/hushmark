// Note memory: recent notes and favorites (pure state, no window.api).
import { expect, it, vi } from 'vitest'
import {
  NoteMemory, pushNote, quickList, sanitizeRefs, toggleFavorite
} from '../src/renderer/src/note-memory'
import type { NoteRef } from '../src/shared/api'

const r = (id: string, path = id + '.md'): NoteRef => ({ id, path })

function deferred(): {
  resolver: (refs: NoteRef[]) => Promise<NoteRef[]>
  calls: { refs: NoteRef[]; resolve: (result: NoteRef[]) => void }[]
} {
  const calls: { refs: NoteRef[]; resolve: (result: NoteRef[]) => void }[] = []
  const resolver = (refs: NoteRef[]): Promise<NoteRef[]> =>
    new Promise((resolve) => { calls.push({ refs, resolve }) })
  return { resolver, calls }
}

it('sanitizeRefs', () => {
  expect(sanitizeRefs([r('A'), { id: '', path: 'x' }, { id: 'B' }, 3, r('A', 'dup.md'), r('C')])).toEqual([r('A'), r('C')])
  expect(sanitizeRefs('kaputt')).toEqual([]); expect(sanitizeRefs(undefined)).toEqual([])
  const many = Array.from({ length: 30 }, (_, i) => r(`N${i}`)); expect(sanitizeRefs(many, 20)).toEqual(many.slice(0, 20))
})
it('pushNote', () => {
  expect(pushNote([r('A'), r('B'), r('C')], r('C', 'neu.md'))).toEqual([r('C', 'neu.md'), r('A'), r('B')])
  const full = Array.from({ length: 20 }, (_, i) => r(`N${i}`)); expect(pushNote(full, r('X'))).toEqual([r('X'), ...full.slice(0, 19)])
})
it('toggleFavorite appends, removes by id', () => {
  expect(toggleFavorite([r('A')], r('B'))).toEqual([r('A'), r('B')]); expect(toggleFavorite([r('A'), r('B')], r('A', 'other.md'))).toEqual([r('B')])
})
it('quickList: active excluded, favorites deduped, cap 8, stars', () => {
  const recent = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((x) => r(x))
  const q = quickList(recent, [r('J'), r('C'), r('Z')], 'A', () => true)
  expect(q.recent.map((x) => x.id)).toEqual(['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'])
  expect(q.recent.find((x) => x.id === 'C')!.star).toBe(true); expect(q.recent.find((x) => x.id === 'B')!.star).toBe(false)
  expect(q.favorites.map((x) => [x.id, x.star])).toEqual([['J', true], ['Z', true]])
})
it('quickList: no active id excludes nothing; invisible refs dropped first', () => {
  expect(quickList([r('A'), r('B')], [], null, (x) => x.id !== 'A').recent.map((x) => x.id)).toEqual(['B'])
  expect(quickList([r('A'), r('B')], [], null, () => true).recent.map((x) => x.id)).toEqual(['A', 'B'])
})
it('quickList: only the active note gives empty sections', () => {
  expect(quickList([r('A')], [], 'A', () => true)).toEqual({ recent: [], favorites: [] })
})
it('record skips templates, empty ids, null and the current head', () => {
  const m = new NoteMemory(async () => []); const change = vi.fn(); m.onChange = change
  m.record(null); m.record({ id: '', path: 'X.md' }); m.record({ id: 'T', path: '.templates/T.md' }); expect(change).not.toHaveBeenCalled()
  m.record(r('A')); m.record(r('A')); expect(change).toHaveBeenCalledTimes(1); expect(m.recent).toEqual([r('A')])
})
it('load caps recent at 20 and does not call onChange', () => {
  const m = new NoteMemory(async () => []); const change = vi.fn(); m.onChange = change
  const many = Array.from({ length: 25 }, (_, i) => r(`N${i}`))
  m.load({ recentNotes: many, favorites: many })
  expect(m.recent).toHaveLength(20); expect(m.favorites).toHaveLength(25)
  expect(m.recent).toEqual(many.slice(0, 20)); expect(change).not.toHaveBeenCalled()
})
it('toggleFavorite on the class always calls onChange', () => {
  const m = new NoteMemory(async () => []); const change = vi.fn(); m.onChange = change
  m.toggleFavorite(r('A')); expect(m.isFavorite('A')).toBe(true)
  m.toggleFavorite(r('A')); expect(m.isFavorite('A')).toBe(false); expect(change).toHaveBeenCalledTimes(2)
})
it('refreshPath updates both lists without reordering', () => {
  const m = new NoteMemory(async () => []); m.load({ recentNotes: [r('A'), r('B')], favorites: [r('B')] })
  const change = vi.fn(); m.onChange = change
  m.refreshPath({ id: 'B', path: 'P/B2.md' })
  expect(m.recent).toEqual([r('A'), r('B', 'P/B2.md')]); expect(m.favorites).toEqual([r('B', 'P/B2.md')])
  m.refreshPath({ id: 'B', path: 'P/B2.md' }); expect(change).toHaveBeenCalledTimes(1)
  m.refreshPath(null); m.refreshPath({ id: '', path: 'x.md' }); m.refreshPath({ id: 'A', path: '.templates/A.md' })
  expect(change).toHaveBeenCalledTimes(1)
})
it('resolve replaces paths by id and hides missing ids, keeping them stored', async () => {
  const m = new NoteMemory(async () => [r('A', 'neu/A.md')]); m.load({ recentNotes: [r('A'), r('B')], favorites: [r('B')] })
  await m.resolve()
  expect(m.recent).toEqual([r('A', 'neu/A.md'), r('B')]); expect(m.isMissing('B')).toBe(true)
  expect(m.shownFavorites(new Set(['B.md', 'neu/A.md']))).toEqual([])
})
it('resolve hides a missing id even when its path exists', async () => {
  const m = new NoteMemory(async () => []); m.load({ recentNotes: [], favorites: [r('OLD', 'Ideen.md')] })
  await m.resolve(); expect(m.shownFavorites(new Set(['Ideen.md']))).toEqual([])
  expect(m.quick(null, new Set(['Ideen.md']))).toEqual({ recent: [], favorites: [] })
})
it('shown refs need their path in the tree', async () => {
  const m = new NoteMemory(async (refs) => refs); m.load({ recentNotes: [r('A'), r('B')], favorites: [r('B')] })
  await m.resolve()
  expect(m.shownFavorites(new Set(['A.md']))).toEqual([])
  expect(m.quick(null, new Set(['A.md'])).recent.map((x) => x.id)).toEqual(['A'])
})
it('empty lists do not call the resolver', async () => {
  const resolver = vi.fn(async () => [] as NoteRef[]); const m = new NoteMemory(resolver)
  await m.resolve(); expect(resolver).not.toHaveBeenCalled()
})
it('latest resolve wins', async () => {
  const d = deferred(); const m = new NoteMemory(d.resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  const p1 = m.resolve(), p2 = m.resolve()
  d.calls[1].resolve([r('A', 'zwei.md')]); d.calls[0].resolve([r('A', 'eins.md')]); await Promise.all([p1, p2])
  expect(m.recent).toEqual([r('A', 'zwei.md')])
})
it('record during an in-flight resolve survives', async () => {
  const d = deferred(); const m = new NoteMemory(d.resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  const p = m.resolve(); m.record(r('N')); d.calls[0].resolve([r('A')]); await p
  expect(m.recent.map((x) => x.id)).toEqual(['N', 'A']); expect(m.isMissing('N')).toBe(false)
})
it('a recorded note is no longer missing', async () => {
  const m = new NoteMemory(async () => []); m.load({ recentNotes: [r('A'), r('B')], favorites: [] })
  await m.resolve(); expect(m.isMissing('B')).toBe(true)
  m.record(r('B')); expect(m.isMissing('B')).toBe(false)
})
it('rejected resolve keeps state', async () => {
  const m = new NoteMemory(async () => { throw new Error('boom') }); m.load({ recentNotes: [r('A')], favorites: [r('B')] })
  const change = vi.fn(); m.onChange = change
  await expect(m.resolve()).resolves.toBeUndefined()
  expect(m.recent).toEqual([r('A')]); expect(m.favorites).toEqual([r('B')]); expect(change).not.toHaveBeenCalled()
  expect(m.isMissing('A')).toBe(false)
})

it('resolveIfChanged skips an unchanged tree key', async () => {
  const resolver = vi.fn(async (refs: NoteRef[]) => refs); const m = new NoteMemory(resolver)
  m.load({ recentNotes: [r('A')], favorites: [] })
  await m.resolveIfChanged('a.md'); await m.resolveIfChanged('a.md')
  expect(resolver).toHaveBeenCalledTimes(1)
})
it('resolveIfChanged resolves again after record, toggleFavorite or a new key', async () => {
  const resolver = vi.fn(async (refs: NoteRef[]) => refs); const m = new NoteMemory(resolver)
  m.load({ recentNotes: [r('A')], favorites: [] })
  await m.resolveIfChanged('k'); m.record(r('B')); await m.resolveIfChanged('k')
  expect(resolver).toHaveBeenCalledTimes(2)
  m.toggleFavorite(r('B')); await m.resolveIfChanged('k'); expect(resolver).toHaveBeenCalledTimes(3)
  await m.resolveIfChanged('k2'); expect(resolver).toHaveBeenCalledTimes(4)
  await m.resolveIfChanged('k2'); expect(resolver).toHaveBeenCalledTimes(4)
})
it('resolveIfChanged retries after a rejected resolver', async () => {
  const resolver = vi.fn().mockRejectedValueOnce(new Error('x')).mockImplementation(async (refs: NoteRef[]) => refs)
  const m = new NoteMemory(resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  await m.resolveIfChanged('k'); await m.resolveIfChanged('k')
  expect(resolver).toHaveBeenCalledTimes(2)
})
it('resolveIfChanged: a record during an in-flight resolve keeps the memory dirty', async () => {
  const d = deferred(); const m = new NoteMemory(d.resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  const p = m.resolveIfChanged('k'); m.record(r('B')); d.calls[0].resolve([r('A')]); await p
  void m.resolveIfChanged('k'); expect(d.calls.length).toBe(2)
})
it('resolveIfChanged retries when its resolve was superseded', async () => {
  const d = deferred(); const m = new NoteMemory(d.resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  const p1 = m.resolveIfChanged('k'); const p2 = m.resolve()
  d.calls[1].resolve([r('A')]); d.calls[0].resolve([r('A')]); await Promise.all([p1, p2])
  void m.resolveIfChanged('k'); expect(d.calls.length).toBe(3)
})
