import { beforeEach, describe, expect, it } from 'vitest'
import { DumpIndex, buildChooser, type DumpSource } from '../src/main/dump-lists'
import type { DumpListFile } from '../src/main/vault'

const proj = (path: string, title = 'Dump'): DumpListFile => ({ path, title, kind: 'project' })
const glob = (path: string, title = 'Allgemein'): DumpListFile => ({ path, title, kind: 'global' })

describe('DumpIndex', () => {
  let files: Map<string, DumpListFile | null>
  let reads: number
  let index: DumpIndex

  const source: DumpSource = {
    notePaths: () => [...files.keys()],
    readDumpInfo: (rel) => {
      reads++
      return files.get(rel) ?? null
    }
  }

  beforeEach(() => {
    files = new Map()
    reads = 0
    index = new DumpIndex(source)
  })

  it('finds flagged notes anywhere, ignores others', () => {
    files.set('Z/Dump.md', proj('Z/Dump.md'))
    files.set('A/Nur Text.md', null)
    files.set('B/Sub/Dump.md', proj('B/Sub/Dump.md'))
    index.rescan()
    expect(index.lists().map((l) => l.path)).toEqual(['B/Sub/Dump.md', 'Z/Dump.md'])
  })

  it('global by flag after rename', () => {
    files.set('A/Allg.md', glob('A/Allg.md'))
    index.rescan()
    expect(index.global()?.path).toBe('A/Allg.md')
    files.delete('A/Allg.md')
    files.set('Z/Neu.md', glob('Z/Neu.md'))
    index.update(['A/Allg.md', 'Z/Neu.md'])
    expect(index.global()?.path).toBe('Z/Neu.md')
  })

  it('two global flags: first by path order wins and the other is not a project list', () => {
    files.set('B/g.md', glob('B/g.md'))
    files.set('A/g.md', glob('A/g.md'))
    files.set('C/Dump.md', proj('C/Dump.md'))
    index.rescan()
    expect(index.global()?.path).toBe('A/g.md')
    expect(buildChooser(index.lists(), []).map((o) => o.key)).toEqual(['', 'C/Dump.md'])
  })

  it('update re-reads only changed notes, rescans on folder events', () => {
    files.set('P/Dump.md', proj('P/Dump.md'))
    files.set('Q/Dump.md', proj('Q/Dump.md'))
    index.rescan()
    reads = 0
    index.update(['P/Dump.md', '_assets/x.png'])
    expect(reads).toBe(1)
    index.update(['Projekte'])
    expect(reads).toBe(1)
  })

  it('ignores changed paths under _assets (hidden like in the vault, case-insensitive)', () => {
    files.set('P/Dump.md', proj('P/Dump.md'))
    index.rescan()
    files.set('P/_assets/Fake.md', proj('P/_assets/Fake.md'))
    files.set('P/_Assets/Fake.md', proj('P/_Assets/Fake.md'))
    reads = 0
    index.update(['P/_assets/Fake.md', 'P/_Assets/Fake.md', '_assets/x.md', 'P/Dump.md'])
    expect(reads).toBe(1)
    expect(index.lists().map((l) => l.path)).toEqual(['P/Dump.md'])
  })

  it('folder event reads only new paths and drops vanished ones', () => {
    files.set('Alt/Dump.md', proj('Alt/Dump.md'))
    files.set('Fix/Dump.md', proj('Fix/Dump.md'))
    index.rescan()
    reads = 0
    files.delete('Alt/Dump.md')
    files.set('Neu/Dump.md', proj('Neu/Dump.md'))
    index.update(['Alt', 'Neu'])
    expect(reads).toBe(1)
    expect(index.lists().map((l) => l.path)).toEqual(['Fix/Dump.md', 'Neu/Dump.md'])
  })

  it('folder with a dot in its name: rename moves the list', () => {
    files.set('Uni.WS23/Dump.md', proj('Uni.WS23/Dump.md'))
    index.rescan()
    files.delete('Uni.WS23/Dump.md')
    files.set('Uni.WS24/Dump.md', proj('Uni.WS24/Dump.md'))
    index.update(['Uni.WS23', 'Uni.WS24'])
    expect(index.lists().map((l) => l.path)).toEqual(['Uni.WS24/Dump.md'])
  })

  it('folder rename that only changes case updates the stored path', () => {
    files.set('Uni/Dump.md', proj('Uni/Dump.md'))
    index.rescan()
    files.delete('Uni/Dump.md')
    files.set('uni/Dump.md', proj('uni/Dump.md'))
    index.update(['uni'])
    expect(index.lists().map((l) => l.path)).toEqual(['uni/Dump.md'])
  })

  it('a note gaining its flag in place appears', () => {
    files.set('P/Notiz.md', null)
    index.rescan()
    files.set('P/Notiz.md', proj('P/Notiz.md'))
    index.update(['P/Notiz.md'])
    expect(index.lists().map((l) => l.path)).toEqual(['P/Notiz.md'])
  })

  it('a note losing its flag in place disappears', () => {
    files.set('P/Dump.md', proj('P/Dump.md'))
    index.rescan()
    files.set('P/Dump.md', null)
    index.update(['P/Dump.md'])
    expect(index.lists()).toEqual([])
  })

  it('removed file disappears', () => {
    files.set('P/Dump.md', proj('P/Dump.md'))
    index.rescan()
    files.delete('P/Dump.md')
    index.update(['P/Dump.md'])
    expect(index.lists()).toEqual([])
  })

  it('path keys are case-insensitive', () => {
    files.set('P/Dump.md', proj('P/Dump.md'))
    index.rescan()
    files.delete('P/Dump.md')
    files.set('p/dump.md', proj('p/dump.md'))
    index.update(['p/dump.md'])
    expect(index.lists().map((l) => l.path)).toEqual(['p/dump.md'])
  })

  it('sorts with the numeric German collator', () => {
    files.set('L10/Dump.md', proj('L10/Dump.md'))
    files.set('L2/Dump.md', proj('L2/Dump.md'))
    index.rescan()
    expect(index.lists().map((l) => l.path)).toEqual(['L2/Dump.md', 'L10/Dump.md'])
  })
})

describe('buildChooser', () => {
  it('Allgemein first even without a global file', () =>
    expect(buildChooser([], [])).toEqual([{ key: '', label: 'Allgemein' }]))

  it('labels are folder names; root is "Notizen"; umlauts kept', () =>
    expect(
      buildChooser([proj('Über Uni/Bachelor/Dump.md'), proj('Root.md')], []).map((o) => o.label)
    ).toEqual(['Allgemein', 'Notizen', 'Bachelor']))

  it('label collisions ignore case', () =>
    expect(
      buildChooser([proj('A/hushmark/Dump.md', 'Dump'), proj('B/Hushmark/Ideen.md', 'Ideen')], []).map(
        (o) => o.label
      )
    ).toEqual(['Allgemein', 'hushmark / Dump', 'Hushmark / Ideen']))

  it('umlaut folder names are kept as label', () =>
    expect(buildChooser([proj('Über Uni/Dump.md')], []).map((o) => o.label)).toEqual([
      'Allgemein',
      'Über Uni'
    ]))

  it('duplicate labels get " / title"; a project folder named Allgemein too', () =>
    expect(
      buildChooser(
        [
          glob('Inbox/Allgemein.md'),
          proj('A/Hushmark/Dump.md', 'Dump'),
          proj('B/Hushmark/Ideen.md', 'Ideen'),
          proj('Allgemein/Dump.md', 'Dump')
        ],
        []
      ).map((o) => o.label)
    ).toEqual(['Allgemein', 'Hushmark / Dump', 'Allgemein / Dump', 'Hushmark / Ideen']))

  it('recent first, then path order', () =>
    expect(
      buildChooser(
        [proj('A/Dump.md'), proj('B/Dump.md'), proj('C/Dump.md')],
        ['C/Dump.md', 'gone.md']
      ).map((o) => o.key)
    ).toEqual(['', 'C/Dump.md', 'A/Dump.md', 'B/Dump.md']))
})
