import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sanitizeName, uniqueName } from '../src/main/filenames'
import { parseNote, serializeNote } from '../src/main/frontmatter'
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault
const trashed: string[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-test-'))
  vault = new Vault(dir, async (p) => {
    trashed.push(p)
    rmSync(p, { recursive: true, force: true })
  })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('Dateinamen', () => {
  it('entfernt verbotene Zeichen und Windows-Fallen', () => {
    expect(sanitizeName('Meeting: Q4?')).toBe('Meeting Q4')
    expect(sanitizeName('Ende. ')).toBe('Ende')
    expect(sanitizeName('CON')).toBe('CON_')
    expect(sanitizeName('   ')).toBe('Unbenannt')
    expect(sanitizeName('a/b\\c')).toBe('a b c')
  })

  it('nummeriert bei Kollision, ohne Gross/Klein-Unterschied', () => {
    writeFileSync(join(dir, 'Todo.md'), '')
    expect(uniqueName(dir, 'todo', '.md')).toBe('todo (2).md')
    expect(uniqueName(dir, 'Todo', '.md', 'Todo.md')).toBe('Todo.md')
  })
})

describe('Frontmatter', () => {
  it('behält unbekannte Felder und Kommentare', () => {
    const src = '---\nid: X\n# Kommentar\nfremd: wert\ntitle: Alt\n---\n\nInhalt\n'
    const p = parseNote(src)
    p.doc.set('title', 'Neu')
    const out = serializeNote(p.doc, p.body)
    expect(out).toContain('fremd: wert')
    expect(out).toContain('# Kommentar')
    expect(out).toContain('title: Neu')
    expect(out.endsWith('Inhalt\n')).toBe(true)
  })

  it('verliert nichts bei kaputtem Frontmatter', () => {
    const src = '---\n: : kaputt [\n---\nText'
    expect(parseNote(src).body).toBe(src)
  })
})

describe('Vault', () => {
  it('legt Inbox und Vorlagen an', () => {
    expect(existsSync(join(dir, 'Inbox'))).toBe(true)
    expect(vault.listTemplates()).toEqual(['Meeting', 'Tagesnotiz'])
  })

  it('erstellt, speichert und benennt Notizen nach Titel', () => {
    const { path } = vault.createNote('Inbox')
    expect(path).toBe('Inbox/Unbenannt.md')
    const n = vault.readNote(path)
    vault.saveNote({ path, id: n.id, title: '', body: 'Hallo **Welt**' })
    const newPath = vault.setTitle(path, 'Meeting: Q4?').path
    expect(newPath).toBe('Inbox/Meeting Q4.md')
    const again = vault.readNote(newPath)
    expect(again.title).toBe('Meeting: Q4?')
    expect(again.id).toBe(n.id)
    expect(again.body.trim()).toBe('Hallo **Welt**')
  })

  it('gleiche Namen in verschiedenen Ordnern sind kein Problem', () => {
    vault.createFolder('', 'A')
    vault.createFolder('', 'B')
    const a = vault.createNote('A').path
    const b = vault.createNote('B').path
    expect(vault.setTitle(a, 'Todo').path).toBe('A/Todo.md')
    expect(vault.setTitle(b, 'Todo').path).toBe('B/Todo.md')
    const c = vault.createNote('A').path
    expect(vault.setTitle(c, 'todo').path).toBe('A/todo (2).md')
  })

  it('Vorlagen füllen Titel und markieren Cursor', () => {
    const r = vault.createNote('Inbox', 'Meeting')
    expect(r.hasCursor).toBe(true)
    const n = vault.readNote(r.path)
    expect(n.title).toMatch(/^Meeting \d\d\.\d\d\.\d{4}$/)
    expect(r.path).toBe(`Inbox/${n.title}.md`)
  })

  it('verschiebt Notizen mitsamt Bildern', () => {
    vault.createFolder('', 'Ziel')
    const { path } = vault.createNote('Inbox')
    const img = vault.saveImage(path, new Uint8Array([1, 2, 3]), 'Skizze.png')
    const n = vault.readNote(path)
    vault.saveNote({ path, id: n.id, title: 'Bild', body: `![x](${img})` })
    const moved = vault.move(path, 'Ziel').path
    expect(moved).toBe('Ziel/Unbenannt.md')
    expect(existsSync(join(dir, 'Ziel', img))).toBe(true)
    expect(existsSync(join(dir, 'Inbox', img))).toBe(false)
  })

  it('verhindert Ordner in sich selbst', () => {
    const a = vault.createFolder('', 'A')
    const sub = vault.createFolder(a, 'Sub')
    expect(() => vault.move(a, sub)).toThrow()
  })

  it('findet extern verschobene Notiz über die ID', () => {
    const { path } = vault.createNote('Inbox')
    const n = vault.readNote(path)
    vault.createFolder('', 'Woanders')
    writeFileSync(join(dir, 'Woanders', 'x.md'), readFileSync(join(dir, path)))
    rmSync(join(dir, path))
    const r = vault.saveNote({ path, id: n.id, title: 'T', body: 'neu' })
    expect(r.path).toBe('Woanders/x.md')
    expect(existsSync(join(dir, path))).toBe(false)
  })

  it('sichert die externe Version im Verlauf, bevor sie überschrieben wird', () => {
    const { path } = vault.createNote('Inbox')
    const n = vault.readNote(path)
    vault.saveNote({ path, id: n.id, title: '', body: 'v1' })
    writeFileSync(join(dir, path), readFileSync(join(dir, path), 'utf8').replace('v1', 'extern'))
    expect(vault.changedOutside(path)).toBe(true)
    vault.saveNote({ path, id: n.id, title: '', body: 'v2' })
    const hist = join(dir, '.notes', 'history', n.id)
    const contents = readdirSync(hist).map((f) => readFileSync(join(hist, f), 'utf8'))
    expect(contents.some((c) => c.includes('extern'))).toBe(true)
  })

  it('preserves external version in history when readNote runs during an aborted reload within 5 minutes of a snapshot', () => {
    const { path } = vault.createNote('Inbox')
    const n = vault.readNote(path)
    // First save creates a snapshot and sets lastSnapshot to now
    vault.saveNote({ path, id: n.id, title: '', body: 'v1' })
    // External modification happens right after (within HISTORY_INTERVAL_MS)
    writeFileSync(join(dir, path), readFileSync(join(dir, path), 'utf8').replace('v1', 'extern-version'))
    // Simulated reloadIfOpen reads the file, then user edits abort the reload and save local changes
    vault.readNote(path)
    vault.saveNote({ path, id: n.id, title: '', body: 'local-edit' })
    const hist = join(dir, '.notes', 'history', n.id)
    const contents = readdirSync(hist).map((f) => readFileSync(join(hist, f), 'utf8'))
    expect(contents.some((c) => c.includes('extern-version'))).toBe(true)
    expect(readFileSync(join(dir, path), 'utf8')).toContain('local-edit')
  })

  it('Suche findet Titel und Inhalt, Baum versteckt Systemordner', async () => {
    const { path } = vault.createNote('Inbox')
    const n = vault.readNote(path)
    vault.saveNote({ path, id: n.id, title: 'Einkauf', body: 'Milch und Brot' })
    expect(vault.search('brot')[0].path).toBe(path)
    const names = vault.listTree().children!.map((c) => c.name)
    expect(names).toEqual(['Inbox'])
    await vault.trash(path)
    expect(existsSync(join(dir, path))).toBe(false)
  })
})
