import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Vault } from '../src/main/vault'
import { ToolError, appendToDumpList, createNote, readNote } from '../src/mcp/notes'

let tmp: string
let vault: Vault

const abs = (rel: string): string => join(vault.root, ...rel.split('/'))
function put(rel: string, text: string): void {
  mkdirSync(dirname(abs(rel)), { recursive: true })
  writeFileSync(abs(rel), text)
}
const read = (rel: string): string => readFileSync(abs(rel), 'utf8')

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hushmark-mcp-write-'))
  vault = new Vault(join(tmp, 'vault'), async () => {})
  put('Work/Todo.md', '---\nid: t1\ntitle: Todo\n---\n\nKein Dump\n')
  put('Projekt/Dump.md', '---\nid: d1\ntitle: Dump\ndump: true\n---\n\n')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const updatedOf = (text: string): string => /updated: "?([^"\r\n]+?)"?(?:\s|$)/.exec(text)![1]

describe('appendToDumpList', () => {
  it('append changes only the entry line and the updated value', () => {
    const before =
      '﻿---\r\nid: 01ABC\r\ntitle: "Dump"\r\n# keep me\r\nupdated: "2026-01-01T00:00:00+01:00" # c\r\ndump: true\r\nfoo: [1, 2]\r\n---\r\n\r\n' +
      '- [ ] eins\r\n- [ ] zwei\r\n  - unter\r\n\r\n## Erledigt\r\n\r\n- [x] alt\r\nEnde ohne Umbruch'
    writeFileSync(abs('Projekt/Dump.md'), before)
    const r = appendToDumpList(vault, 'Projekt/Dump.md', 'drei')
    const after = readFileSync(abs('Projekt/Dump.md'), 'utf8')
    const updated = /updated: "([^"]+)"/.exec(after)![1]
    expect(updated).not.toBe('2026-01-01T00:00:00+01:00')
    expect(after).toBe(
      before
        .replace('"2026-01-01T00:00:00+01:00"', `"${updated}"`)
        .replace('  - unter\r\n', '  - unter\r\n- [ ] drei\r\n')
    )
    expect(r).toEqual({ path: 'Projekt/Dump.md', entry: '- [ ] drei' })
  })

  it('appends after a trailing paragraph without a final newline (LF, no Erledigt)', () => {
    const head = '---\nid: lf1\nupdated: 2026-01-01T00:00:00\ndump: true\nzzz: unknown\n---\n\n'
    const before = head + '- [ ] eins\n\nEin Absatz am Ende'
    put('Projekt/Dump.md', before)
    appendToDumpList(vault, 'Projekt/Dump.md', 'zwei')
    const after = read('Projekt/Dump.md')
    const updated = updatedOf(after)
    expect(after).toBe(
      head.replace('2026-01-01T00:00:00', updated) + '- [ ] eins\n\nEin Absatz am Ende\n\n- [ ] zwei\n'
    )
  })

  it('appends after a last entry without a final newline (LF)', () => {
    const head = '---\nid: lf2\nupdated: 2026-01-01T00:00:00\ndump: true\n---\n\n'
    put('Projekt/Dump.md', head + '- [ ] eins')
    appendToDumpList(vault, 'Projekt/Dump.md', 'zwei')
    const after = read('Projekt/Dump.md')
    expect(after).toBe(head.replace('2026-01-01T00:00:00', updatedOf(after)) + '- [ ] eins\n- [ ] zwei\n')
  })

  it('writes a history snapshot of the previous bytes', () => {
    const before = '---\nid: 01ABC\ntitle: Dump\ndump: true\n---\n\n- [ ] eins\n'
    put('Projekt/Dump.md', before)
    appendToDumpList(vault, 'Projekt/Dump.md', 'zwei')
    const dir = join(vault.root, '.notes', 'history', '01ABC')
    const files = readdirSync(dir).filter((n) => n.endsWith('.md'))
    expect(files).toHaveLength(1)
    expect(readFileSync(join(dir, files[0]), 'utf8')).toBe(before)
  })

  it('joins multi-line text and rejects blank text without touching the file', () => {
    expect(appendToDumpList(vault, 'Projekt/Dump.md', 'a\n  b').entry).toBe('- [ ] a b')
    expect(read('Projekt/Dump.md')).toContain('- [ ] a b\n')
    const bytes = read('Projekt/Dump.md')
    expect(() => appendToDumpList(vault, 'Projekt/Dump.md', '  \n ')).toThrow(ToolError)
    expect(() => appendToDumpList(vault, 'Projekt/Dump.md', '  \n ')).toThrow('The entry is empty.')
    expect(read('Projekt/Dump.md')).toBe(bytes)
  })

  it('creates the global list on demand and reuses it', () => {
    const r1 = appendToDumpList(vault, 'Allgemein', 'eins')
    expect(r1).toEqual({ path: 'Inbox/Allgemein.md', entry: '- [ ] eins' })
    const text = read('Inbox/Allgemein.md')
    expect(text).toMatch(/^dump: global$/m)
    expect(text).toContain('- [ ] eins\n')
    expect(appendToDumpList(vault, 'allgemein', 'zwei').path).toBe('Inbox/Allgemein.md')
    expect(appendToDumpList(vault, '', 'drei').path).toBe('Inbox/Allgemein.md')
    expect(appendToDumpList(vault, '  ALLGEMEIN ', 'vier').path).toBe('Inbox/Allgemein.md')
    expect(readdirSync(abs('Inbox'))).toEqual(['Allgemein.md'])
    expect(read('Inbox/Allgemein.md')).toMatch(/- \[ \] eins\n- \[ \] zwei\n- \[ \] drei\n- \[ \] vier\n$/)
  })

  it('uses an existing global list wherever it lives', () => {
    put('Elsewhere/Global.md', '---\nid: g1\ntitle: Global\ndump: global\n---\n\n')
    expect(appendToDumpList(vault, 'Allgemein', 'eins').path).toBe('Elsewhere/Global.md')
    expect(readdirSync(abs('Inbox'))).toEqual([])
  })

  it('accepts the global list by explicit path', () => {
    put('Inbox/Allgemein.md', '---\nid: g1\ntitle: Allgemein\ndump: global\n---\n\n')
    expect(appendToDumpList(vault, 'inbox/allgemein.md', 'eins').path).toBe('Inbox/Allgemein.md')
  })

  it('refuses notes that are not dump lists and hidden or escaping paths', () => {
    const bytes = read('Work/Todo.md')
    expect(() => appendToDumpList(vault, 'Work/Todo.md', 'x')).toThrow(
      'Work/Todo.md is not a dump list. Use list_dump_lists.'
    )
    expect(read('Work/Todo.md')).toBe(bytes)
    put('.notes/x.md', '---\ndump: true\n---\n\n')
    expect(() => appendToDumpList(vault, '.notes/x.md', 'x')).toThrow(ToolError)
    expect(() => appendToDumpList(vault, '../x.md', 'x')).toThrow(ToolError)
    expect(() => appendToDumpList(vault, 'Missing.md', 'x')).toThrow(ToolError)
  })
})

describe('createNote', () => {
  it('creates missing folders and keeps the raw title in the frontmatter', () => {
    const r = createNote(vault, 'Neu/Tief', 'a/b:c?', 'Text')
    expect(r.path).toBe('Neu/Tief/a b c.md')
    expect(r.id).toBeTruthy()
    const n = readNote(vault, r.path)
    expect(n.title).toBe('a/b:c?')
    expect(n.id).toBe(r.id)
    expect(n.body.trim()).toBe('Text')
  })

  it('keeps the title on one line', () => {
    const r = createNote(vault, '', 'Plan\nQ4\t2026')
    expect(r.path).toBe('Plan Q4 2026.md')
    expect(readNote(vault, r.path).title).toBe('Plan Q4 2026')
  })

  it('sanitizes reserved names and avoids collisions', () => {
    expect(createNote(vault, '', 'CON').path).toBe('CON_.md')
    expect(createNote(vault, 'Work', 'Todo').path).toBe('Work/Todo (2).md')
    expect(createNote(vault, 'work', 'Todo').path).toBe('Work/Todo (3).md')
    expect(createNote(vault, 'work/Neu', 'X').path).toBe('Work/Neu/X.md')
    expect(createNote(vault, 'Work', '  Spaced  ').path).toBe('Work/Spaced.md')
  })

  it('rejects an empty title', () => {
    expect(() => createNote(vault, 'Work', '  ')).toThrow('The title is empty.')
  })

  it('refuses hidden folders and writes nothing there', () => {
    const templates = readdirSync(abs('.templates'))
    expect(() => createNote(vault, '.templates', 'x')).toThrow(ToolError)
    expect(readdirSync(abs('.templates'))).toEqual(templates)
    expect(() => createNote(vault, '../out', 'x')).toThrow(ToolError)
    expect(existsSync(join(tmp, 'out'))).toBe(false)
  })

  it('refuses a folder argument that is an existing file', () => {
    const before = readdirSync(abs('Work'))
    expect(() => createNote(vault, 'Work/Todo.md', 'x')).toThrow('Work/Todo.md is a file, not a folder.')
    expect(readdirSync(abs('Work'))).toEqual(before)
    expect(() => createNote(vault, 'Work/Todo.md/sub', 'x')).toThrow('Work/Todo.md/sub is a file, not a folder.')
    expect(readdirSync(abs('Work'))).toEqual(before)
  })

  it('refuses missing folder names that break the Windows name rules and creates nothing', () => {
    const bad = ['Misc.', 'CON', 'Ideen?', 'a  b', 'Neu/CON', 'Work/Misc.']
    const rootBefore = readdirSync(vault.root).sort()
    try {
      for (const folder of bad) {
        const seg = folder.split('/').pop()!
        expect(() => createNote(vault, folder, 'x'), folder).toThrow(ToolError)
        expect(() => createNote(vault, folder, 'x'), folder).toThrow(`Invalid folder name: ${seg}`)
      }
      expect(readdirSync(vault.root).sort()).toEqual(rootBefore)
      expect(readdirSync(abs('Work'))).toEqual(['Todo.md'])
    } finally {
      // Names like "CON" or "Misc." can only be removed through the long-path prefix.
      for (const name of ['Misc.', 'CON', 'Neu', 'Work/Misc.']) {
        rmSync(`\\\\?\\${abs(name)}`, { recursive: true, force: true, maxRetries: 3 })
      }
    }
  })

  it('still writes into an existing folder whose name would not survive sanitizing', () => {
    mkdirSync(abs('a  b'))
    expect(createNote(vault, 'a  b', 'x').path).toBe('a  b/x.md')
    expect(createNote(vault, 'A  B/Sub', 'y').path).toBe('a  b/Sub/y.md')
  })

  it('refuses a folder path through a junction or symlink', () => {
    const outside = join(tmp, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, abs('Linked'), 'junction')
    expect(() => createNote(vault, 'Linked', 'x')).toThrow(ToolError)
    expect(() => createNote(vault, 'linked/Sub', 'x')).toThrow(ToolError)
    expect(readdirSync(outside)).toEqual([])
  })
})
