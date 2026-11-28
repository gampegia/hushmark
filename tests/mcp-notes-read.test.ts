import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Vault } from '../src/main/vault'
import {
  GLOBAL_LIST,
  ToolError,
  cleanRel,
  listDumpLists,
  listFolder,
  notePath,
  readNote,
  searchNotes
} from '../src/mcp/notes'

let tmp: string
let v: Vault

function put(rel: string, text: string): void {
  const file = join(v.root, ...rel.split('/'))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hushmark-mcp-notes-'))
  v = new Vault(join(tmp, 'vault'), async () => {})
  put('Work/Todo.md', '---\nid: t1\ntitle: Todo\ncreated: 2026-01-01T10:00:00\nupdated: 2026-01-02T10:00:00\n---\n\nBuy milk and plan the week\n')
  put('Work/Alpha/Plan.md', '---\nid: p1\ntitle: Plan\n---\n\nQ1 goals\n')
  put('Inbox/Allgemein.md', '---\nid: g1\ntitle: Allgemein\ndump: global\n---\n\n- [ ] eins\n')
  put('Projekt/Dump.md', '---\nid: d1\ntitle: Dump\ndump: true\n---\n\n')
  put('.templates/x.md', 'template plan\n')
  put('Work/_assets/a.png', 'png')
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('cleanRel', () => {
  it('normalizes separators and strips leading/trailing slashes', () => {
    expect(cleanRel('Work\\Todo.md')).toBe('Work/Todo.md')
    expect(cleanRel('/Work/Todo.md/')).toBe('Work/Todo.md')
    expect(cleanRel('work//todo.md')).toBe('work/todo.md')
    expect(cleanRel('')).toBe('')
    expect(cleanRel('/')).toBe('')
  })

  it.each([
    '../x.md',
    'a/../../x.md',
    'C:/x.md',
    'C:\\x.md',
    '.notes/history/a.md',
    '.NOTES/x.md',
    'Work/_Assets/a.md',
    'Work/.hidden/x.md',
    'Work/Todo.md:stream'
  ])('rejects %s', (p) => {
    expect(() => cleanRel(p)).toThrow(ToolError)
  })
})

describe('notePath', () => {
  it('returns the on-disk casing', () => {
    expect(notePath(v, 'work/todo.md')).toBe('Work/Todo.md')
    expect(notePath(v, 'WORK\\ALPHA\\PLAN.MD')).toBe('Work/Alpha/Plan.md')
  })

  it('throws for non-md, missing, folders and hidden notes', () => {
    expect(() => notePath(v, 'Work/Todo.txt')).toThrow(ToolError)
    expect(() => notePath(v, 'Work/Missing.md')).toThrow(ToolError)
    expect(() => notePath(v, 'Work/Missing.md')).toThrow('Note not found: Work/Missing.md')
    expect(() => notePath(v, '.templates/x.md')).toThrow(ToolError)
    expect(() => notePath(v, '')).toThrow(ToolError)
    mkdirSync(join(v.root, 'Folder.md'))
    expect(() => notePath(v, 'Folder.md')).toThrow(ToolError)
  })
})

describe('listFolder', () => {
  it('lists the vault root without hidden folders', () => {
    const r = listFolder(v, '')
    expect(r.path).toBe('')
    expect(r.folders).toEqual(['Inbox', 'Projekt', 'Work'])
    expect(r.notes).toEqual([])
  })

  it('lists direct children of a folder, hiding _assets', () => {
    put('Work/readme.txt', 'x')
    expect(listFolder(v, 'work/')).toEqual({
      path: 'Work',
      folders: ['Work/Alpha'],
      notes: [{ path: 'Work/Todo.md', title: 'Todo' }]
    })
  })

  it('throws for a missing folder or a file', () => {
    expect(() => listFolder(v, 'Nope')).toThrow('Folder not found: Nope')
    expect(() => listFolder(v, 'Work/Todo.md')).toThrow(ToolError)
    expect(() => listFolder(v, '.templates')).toThrow(ToolError)
  })
})

describe('searchNotes', () => {
  it('puts title matches first', () => {
    const r = searchNotes(v, 'plan')
    expect(r.hits.map((h) => h.path)).toEqual(['Work/Alpha/Plan.md', 'Work/Todo.md'])
    expect(r.hits[1].snippet).toContain('plan the week')
  })

  it('applies and clamps the limit', () => {
    expect(searchNotes(v, 'plan', 1).hits).toHaveLength(1)
    for (let i = 0; i < 60; i++) put(`Many/Note ${i}.md`, 'common word\n')
    expect(searchNotes(v, 'common').hits).toHaveLength(20)
    expect(searchNotes(v, 'common', 500).hits).toHaveLength(50)
    expect(searchNotes(v, 'common', 0).hits).toHaveLength(1)
  }, 30_000) // 60 file writes are slow on Windows

  it('drops hits under hidden folders in any casing', () => {
    // Work/_assets already exists in lower case and the test FS may be case-insensitive: use a fresh folder.
    // A title hit sorts first, so the limit check proves the filter runs before the limit.
    put('Other/_Assets/Plan B.md', 'plan inside assets\n')
    expect(v.search('plan').map((h) => h.path)).toContain('Other/_Assets/Plan B.md')
    const expected = ['Work/Alpha/Plan.md', 'Work/Todo.md']
    expect(searchNotes(v, 'plan').hits.map((h) => h.path)).toEqual(expected)
    expect(searchNotes(v, 'plan', 2).hits.map((h) => h.path)).toEqual(expected)
  })

  it('rejects an empty query', () => {
    expect(() => searchNotes(v, '')).toThrow(ToolError)
    expect(() => searchNotes(v, '   ')).toThrow(ToolError)
  })
})

describe('readNote', () => {
  it('returns metadata and body without frontmatter', () => {
    const n = readNote(v, 'work/todo.md')
    expect(n).toEqual({
      path: 'Work/Todo.md',
      id: 't1',
      title: 'Todo',
      created: '2026-01-01T10:00:00',
      updated: '2026-01-02T10:00:00',
      body: 'Buy milk and plan the week\n'
    })
    expect('dump' in n).toBe(false)
  })

  it('reports the dump kind', () => {
    expect(readNote(v, 'Inbox/Allgemein.md').dump).toBe('global')
    expect(readNote(v, 'Projekt/Dump.md').dump).toBe('project')
  })

  it('applies the path rules', () => {
    expect(() => readNote(v, '.templates/x.md')).toThrow(ToolError)
    expect(() => readNote(v, '../outside.md')).toThrow(ToolError)
  })
})

describe('listDumpLists', () => {
  it('lists Allgemein first, then project lists', () => {
    expect(listDumpLists(v).lists).toEqual([
      { key: GLOBAL_LIST, label: 'Allgemein', kind: 'global', path: 'Inbox/Allgemein.md', title: 'Allgemein' },
      { key: 'Projekt/Dump.md', label: 'Projekt', kind: 'project', path: 'Projekt/Dump.md', title: 'Dump' }
    ])
  })

  it('has path null for Allgemein when the global note is missing', () => {
    rmSync(join(v.root, 'Inbox', 'Allgemein.md'))
    const lists = listDumpLists(v).lists
    expect(lists[0]).toEqual({ key: 'Allgemein', label: 'Allgemein', kind: 'global', path: null, title: 'Allgemein' })
    expect(lists).toHaveLength(2)
  })
})
