import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseNote, setUpdatedLine, splitFrontmatter } from '../src/main/frontmatter'
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-dump-'))
  vault = new Vault(dir, async (p) => rmSync(p, { recursive: true, force: true }))
  mkdirSync(join(dir, 'P'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const historyFiles = (id: string) => {
  const d = join(dir, '.notes', 'history', id)
  return existsSync(d) ? readdirSync(d) : []
}

describe('frontmatter text helpers', () => {
  it('splitFrontmatter is lossless', () => {
    for (const t of [
      '---\nid: X\n---\n\nText\n',
      '---\r\nid: X\r\n---\r\n\r\n- [ ] a\r\n',
      '\uFEFF---\nid: X\n---\nBody',
      'kein FM\n',
      '---\n: kaputt\n---\nB'
    ]) {
      const s = splitFrontmatter(t)
      expect(s.head + s.body).toBe(t)
      expect(s.body).toBe(parseNote(t).body)
    }
  })

  it('setUpdatedLine changes only the updated value', () => {
    const h = '---\nid: X\n# Kommentar\nupdated: 2026-01-01T00:00:00+01:00\nmeta:\n  updated: alt\n---\n\n'
    expect(setUpdatedLine(h, 'NEU')).toBe(h.replace('updated: 2026-01-01T00:00:00+01:00', 'updated: NEU'))
    expect(setUpdatedLine("---\nupdated: '2026'\n---\n", 'NEU')).toBe("---\nupdated: 'NEU'\n---\n")
    expect(setUpdatedLine('---\nid: X\n---\n', 'NEU')).toBe('---\nid: X\n---\n')
  })
})

describe('dump lists in the vault', () => {
  it('readNote reports the dump kind', () => {
    writeFileSync(join(dir, 'P', 'a.md'), '---\nid: A\ndump: true\n---\n\nx\n')
    writeFileSync(join(dir, 'P', 'b.md'), '---\nid: B\ndump: global\n---\n\nx\n')
    writeFileSync(join(dir, 'P', 'c.md'), '---\nid: C\n---\n\nx\n')
    expect(vault.readNote('P/a.md').dump).toBe('project')
    expect(vault.readNote('P/b.md').dump).toBe('global')
    expect(vault.readNote('P/c.md').dump).toBeUndefined()
  })

  it('appendDumpEntry keeps frontmatter bytes', () => {
    const src =
      '---\r\nid: X\r\n# Kommentar\r\nfremd: wert\r\nupdated: 2026-01-01T00:00:00+01:00\r\ndump: true\r\n---\r\n\r\n- [ ] a\r\n'
    writeFileSync(join(dir, 'P', 'Dump.md'), src)
    const r = vault.appendDumpEntry('P/Dump.md', ' Neu \n')
    const out = readFileSync(join(dir, 'P', 'Dump.md'), 'utf8')
    expect(out).toBe(
      src.replace('2026-01-01T00:00:00+01:00', r.updated).replace('- [ ] a\r\n', '- [ ] a\r\n- [ ] Neu\r\n')
    )
    expect(r.id).toBe('X')
    expect(vault.changedOutside('P/Dump.md')).toBe(false)
  })

  it('appendDumpEntry snapshots a file changed outside', () => {
    const src = '---\nid: X\ndump: true\n---\n\n- [ ] a\n'
    writeFileSync(join(dir, 'P', 'Dump.md'), src)
    vault.appendDumpEntry('P/Dump.md', 'eins') // first write is always due
    expect(historyFiles('X')).toHaveLength(1)
    writeFileSync(join(dir, 'P', 'Dump.md'), readFileSync(join(dir, 'P', 'Dump.md'), 'utf8') + '- [ ] extern\n')
    vault.appendDumpEntry('P/Dump.md', 'zwei') // not due by time, only by outside change
    expect(historyFiles('X')).toHaveLength(2)
  })

  it('appendDumpEntry does not snapshot again when nothing changed outside', () => {
    writeFileSync(join(dir, 'P', 'Dump.md'), '---\nid: X\ndump: true\n---\n\n- [ ] a\n')
    vault.appendDumpEntry('P/Dump.md', 'eins')
    vault.appendDumpEntry('P/Dump.md', 'zwei')
    expect(historyFiles('X')).toHaveLength(1)
  })

  it('appendDumpEntry rejects blank text', () => {
    writeFileSync(join(dir, 'P', 'Dump.md'), '---\nid: X\ndump: true\n---\n\n')
    expect(() => vault.appendDumpEntry('P/Dump.md', '  ')).toThrow()
  })

  it('createGlobalDumpList', () => {
    writeFileSync(join(dir, 'Inbox', 'Allgemein.md'), 'eigene Notiz\n')
    expect(vault.createGlobalDumpList()).toBe('Inbox/Allgemein (2).md')
    expect(readFileSync(join(dir, 'Inbox', 'Allgemein.md'), 'utf8')).toBe('eigene Notiz\n')
    expect(vault.readDumpInfo('Inbox/Allgemein (2).md')).toEqual({
      path: 'Inbox/Allgemein (2).md',
      title: 'Allgemein',
      kind: 'global'
    })
  })

  it('findOrCreateDumpList creates once, then reuses; umlaut folder', () => {
    mkdirSync(join(dir, 'Projekt Ä'))
    expect(vault.findOrCreateDumpList('Projekt Ä')).toEqual({ path: 'Projekt Ä/Dump.md', created: true })
    expect(vault.findOrCreateDumpList('Projekt Ä')).toEqual({ path: 'Projekt Ä/Dump.md', created: false })
    expect(vault.readDumpInfo('Projekt Ä/Dump.md')).toMatchObject({ title: 'Dump', kind: 'project' })
  })

  it('findOrCreateDumpList returns an existing flagged note of the folder', () => {
    writeFileSync(join(dir, 'P', 'Ideen.md'), '---\nid: I\ndump: true\n---\n\n')
    writeFileSync(join(dir, 'P', 'Normal.md'), 'x\n')
    expect(vault.findOrCreateDumpList('P')).toEqual({ path: 'P/Ideen.md', created: false })
  })

  it('readDumpInfo title falls back to the file name', () => {
    mkdirSync(join(dir, 'Q'))
    writeFileSync(join(dir, 'Q', 'Liste.md'), '---\ndump: true\n---\n')
    expect(vault.readDumpInfo('Q/Liste.md')).toEqual({ path: 'Q/Liste.md', title: 'Liste', kind: 'project' })
    writeFileSync(join(dir, 'Q', 'Nein.md'), '---\nid: N\n---\n')
    expect(vault.readDumpInfo('Q/Nein.md')).toBeNull()
    expect(vault.readDumpInfo('Q/fehlt.md')).toBeNull()
  })

  it('notePaths lists notes without hidden folders', () => {
    writeFileSync(join(dir, 'P', 'a.md'), 'x')
    const paths = vault.notePaths()
    expect(paths).toContain('P/a.md')
    expect(paths.some((p) => p.startsWith('.'))).toBe(false)
  })
})
