import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-refs-'))
  vault = new Vault(dir, async (p) => rmSync(p, { recursive: true, force: true }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const note = (rel: string, id: string) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), `---
id: ${id}
title: T
---

Text
`)
}

describe('resolveNotes / noteId', () => {
  it('reads the id only from the frontmatter block', () => {
    writeFileSync(join(dir, 'Body.md'), 'Kein Frontmatter\nid: FREMD\n')
    writeFileSync(join(dir, 'Crlf.md'), '---\r\nid: ID_C\r\ntitle: T\r\n---\r\n\r\nid: FALSCH\r\n')
    expect(vault.noteId('Body.md')).toBeNull()
    expect(vault.noteId('Crlf.md')).toBe('ID_C')
  })

  it('hint hit', () => {
    note('A.md', 'ID_A')
    expect(vault.resolveNotes([{ id: 'ID_A', path: 'A.md' }])).toEqual([{ id: 'ID_A', path: 'A.md' }])
  })
  it('stale hint after rename and move', () => {
    note('P/Neu.md', 'ID_A'); note('Q/B.md', 'ID_B')
    expect(vault.resolveNotes([{ id: 'ID_A', path: 'Alt.md' }, { id: 'ID_B', path: 'B.md' }]))
      .toEqual([{ id: 'ID_A', path: 'P/Neu.md' }, { id: 'ID_B', path: 'Q/B.md' }])
  })
  it('missing id dropped, order kept', () => {
    note('A.md', 'ID_A'); note('B.md', 'ID_B')
    expect(vault.resolveNotes([{ id: 'ID_B', path: 'B.md' }, { id: 'GONE', path: 'G.md' }, { id: 'ID_A', path: 'x.md' }]).map((r) => r.id))
      .toEqual(['ID_B', 'ID_A'])
  })
  it('template ignored', () => {
    note('.templates/T.md', 'ID_T')
    expect(vault.resolveNotes([{ id: 'ID_T', path: '.templates/T.md' }])).toEqual([])
  })
  it('quoted id and duplicate refs', () => {
    writeFileSync(join(dir, 'Q.md'), '---\nid: "ID_Q"\n---\n')
    expect(vault.resolveNotes([{ id: 'ID_Q', path: 'Q.md' }, { id: 'ID_Q', path: 'other.md' }])).toEqual([{ id: 'ID_Q', path: 'Q.md' }])
  })
  it('bad hint paths are misses, not errors', () => {
    note('Real.md', 'ID_R'); mkdirSync(join(dir, 'Dir.md'))
    for (const path of ['../outside.md', 'Dir.md', '_assets/a.md', 'Real.txt', '']) {
      expect(() => vault.resolveNotes([{ id: 'ID_R', path }])).not.toThrow()
      expect(vault.resolveNotes([{ id: 'ID_R', path }])).toEqual([{ id: 'ID_R', path: 'Real.md' }])
    }
    expect(vault.resolveNotes([{ id: '../..', path: 'Real.md' }])).toEqual([])
  })
  it('duplicate id on disk', () => {
    note('A.md', 'ID_D'); note('Kopie.md', 'ID_D')
    expect(vault.resolveNotes([{ id: 'ID_D', path: 'Kopie.md' }])).toEqual([{ id: 'ID_D', path: 'Kopie.md' }])
    expect(vault.resolveNotes([{ id: 'ID_D', path: 'gone.md' }])).toHaveLength(1)
  })
  it('noteId', () => {
    note('P/A.md', 'ID_A'); writeFileSync(join(dir, 'Plain.md'), 'Kein Frontmatter\n'); note('.templates/T.md', 'ID_T')
    expect(vault.noteId('P/A.md')).toBe('ID_A'); expect(vault.noteId('Plain.md')).toBeNull()
    expect(vault.noteId('Fehlt.md')).toBeNull(); expect(vault.noteId('.templates/T.md')).toBeNull(); expect(vault.noteId('../x.md')).toBeNull()
  })
  it('never marks notes as known (no external-change bookkeeping)', () => {
    note('A.md', 'ID_A'); vault.resolveNotes([{ id: 'ID_A', path: 'x.md' }]); vault.noteId('A.md')
    writeFileSync(join(dir, 'A.md'), '---\nid: ID_A\n---\n\nAnders\n')
    expect(vault.changedOutside('A.md')).toBe(false)
  })
})
