import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Schreibfehler gezielt auslösen: Dateien, deren Pfad in `failWrite` endet, werfen EPERM.
const failWrite = vi.hoisted(() => ({ suffix: '' }))
vi.mock('../src/main/atomic', async (orig) => {
  const m = await orig<typeof import('../src/main/atomic')>()
  return {
    ...m,
    atomicWrite: (file: string, data: string | Uint8Array) => {
      if (failWrite.suffix && file.split('\\').join('/').endsWith(failWrite.suffix))
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      return m.atomicWrite(file, data)
    }
  }
})
import { Vault } from '../src/main/vault'

const TODO = '---\nid: T1\ntitle: Todo\nupdated: 2026-01-01T00:00:00+01:00\n---\n\nListe [Ich](Todo.md)\n'
const IDEE =
  '---\nid: I1\ntitle: Idee\nupdated: 2026-01-01T00:00:00+01:00\nfremd: x\n---\n\nSiehe [Todo](../Work/Todo.md).\n'
const PLAIN = 'Link: [Todo](Work/Todo.md)\n' // ohne Frontmatter
const OTHER = 'Nichts hier [x](https://a.ch)\n'

let dir: string
let vault: Vault
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-links-'))
  mkdirSync(join(dir, 'Work'))
  mkdirSync(join(dir, 'Inbox'))
  writeFileSync(join(dir, 'Work', 'Todo.md'), TODO)
  writeFileSync(join(dir, 'Inbox', 'Idee.md'), IDEE)
  writeFileSync(join(dir, 'Plain.md'), PLAIN)
  writeFileSync(join(dir, 'Other.md'), OTHER)
  vault = new Vault(dir, async (p) => rmSync(p, { recursive: true, force: true }))
})
afterEach(() => {
  failWrite.suffix = ''
  rmSync(dir, { recursive: true, force: true })
})

describe('Vault schreibt Links um', () => {
  it('setTitle schreibt Links in anderen Notizen um, textgenau', () => {
    const r = vault.setTitle('Work/Todo.md', 'Aufgaben')
    expect(r.path).toBe('Work/Aufgaben.md')
    expect(r.change).toEqual({
      moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }],
      title: { path: 'Work/Todo.md', from: 'Todo', to: 'Aufgaben' }
    })
    expect([...r.rewritten].sort()).toEqual(['Inbox/Idee.md', 'Plain.md', 'Work/Aufgaben.md'])
    expect(read('Inbox/Idee.md')).toBe(IDEE.replace('[Todo](../Work/Todo.md)', '[Aufgaben](../Work/Aufgaben.md)')) // updated + fremd unverändert
    expect(read('Plain.md')).toBe('Link: [Aufgaben](Work/Aufgaben.md)\n') // kein Frontmatter dazu
    expect(read('Other.md')).toBe(OTHER)
  })

  it('rewrites a self link', () => {
    vault.setTitle('Work/Todo.md', 'Aufgaben')
    expect(read('Work/Aufgaben.md')).toContain('Liste [Ich](Aufgaben.md)')
  })

  it('Verlauf sichert die Version vor dem Umschreiben', () => {
    vault.setTitle('Work/Todo.md', 'Aufgaben')
    const hist = join(dir, '.notes', 'history', 'I1')
    expect(readdirSync(hist).map((f) => readFileSync(join(hist, f), 'utf8'))).toContain(IDEE)
  })

  it('Verlauf: zwei umgeschriebene Notizen ohne ID in derselben Sekunde behalten beide eine Sicherung', () => {
    writeFileSync(join(dir, 'Plain2.md'), 'Auch: [Todo](Work/Todo.md)\n')
    const r = vault.setTitle('Work/Todo.md', 'Aufgaben')
    expect(r.rewritten).toEqual(expect.arrayContaining(['Plain.md', 'Plain2.md']))
    const histRoot = join(dir, '.notes', 'history')
    const texts = readdirSync(histRoot).flatMap((d) =>
      readdirSync(join(histRoot, d)).map((f) => readFileSync(join(histRoot, d, f), 'utf8'))
    )
    expect(texts).toContain(PLAIN)
    expect(texts).toContain('Auch: [Todo](Work/Todo.md)\n')
  })

  it('Verlauf: mehrere Sicherungen derselben Notiz in einer Sekunde überschreiben sich nicht', () => {
    vault.setTitle('Work/Todo.md', 'Aufgaben')
    vault.setTitle('Work/Aufgaben.md', 'Pflichten')
    const hist = join(dir, '.notes', 'history', 'I1')
    expect(readdirSync(hist)).toHaveLength(2)
  })

  it('previousTitle zählt für den Linktext', () => {
    // Tab hat den neuen Titel schon gespeichert, Datei heisst noch Todo.md
    vault.saveNote({ path: 'Work/Todo.md', id: 'T1', title: 'Neu', body: 'Liste\n' })
    vault.setTitle('Work/Todo.md', 'Neu', 'Todo')
    expect(read('Inbox/Idee.md')).toContain('[Neu](../Work/Neu.md)')
  })

  it('move: Links zur Notiz und ihre eigenen Links', () => {
    mkdirSync(join(dir, 'Archiv'))
    const r = vault.move('Inbox/Idee.md', 'Archiv')
    expect(r.path).toBe('Archiv/Idee.md')
    expect(read('Archiv/Idee.md')).toContain('[Todo](../Work/Todo.md)') // gleiche Tiefe: unverändert
    expect(r.rewritten).not.toContain('Archiv/Idee.md')
  })

  it('move: Links von aussen zeigen auf den neuen Ort', () => {
    const r = vault.move('Work/Todo.md', 'Inbox')
    expect(r.change.moves).toEqual([{ from: 'Work/Todo.md', to: 'Inbox/Todo.md' }])
    expect(read('Inbox/Idee.md')).toContain('Siehe [Todo](Todo.md).') // Linktext bleibt bei reinem Verschieben
    expect(read('Plain.md')).toBe('Link: [Todo](Inbox/Todo.md)\n')
  })

  it('renameFolder mit Leerzeichen und Umlauten', () => {
    const r = vault.renameFolder('Work', 'Über Arbeit')
    expect(r.path).toBe('Über Arbeit')
    expect(r.change.moves).toEqual([{ from: 'Work', to: 'Über Arbeit' }])
    expect(read('Inbox/Idee.md')).toContain('[Todo](../Über%20Arbeit/Todo.md)')
    expect(read('Über Arbeit/Todo.md')).toContain('[Ich](Todo.md)') // innerhalb unverändert
  })

  it('move: eigene Links der verschobenen Notiz bei Tiefenwechsel', () => {
    const r = vault.move('Inbox/Idee.md', '')
    expect(r.path).toBe('Idee.md')
    expect(read('Idee.md')).toContain('[Todo](Work/Todo.md)')
    expect(r.rewritten).toContain('Idee.md')
  })

  it('Schreibfehler bei einer Notiz bricht den Rest nicht ab und landet in failed', () => {
    failWrite.suffix = 'Inbox/Idee.md'
    const r = vault.setTitle('Work/Todo.md', 'Aufgaben')
    expect(r.path).toBe('Work/Aufgaben.md')
    expect(r.failed).toEqual(['Inbox/Idee.md'])
    expect([...r.rewritten].sort()).toEqual(['Plain.md', 'Work/Aufgaben.md'])
    expect(read('Inbox/Idee.md')).toBe(IDEE) // unverändert
    expect(read('Plain.md')).toBe('Link: [Aufgaben](Work/Aufgaben.md)\n')
  })

  it('fehlgeschlagene Sicherung: Notiz wird nicht umgeschrieben, steht in failed', () => {
    mkdirSync(join(dir, '.notes', 'history'), { recursive: true })
    writeFileSync(join(dir, '.notes', 'history', 'I1'), 'blockiert') // Verlaufsordner nicht anlegbar
    const r = vault.setTitle('Work/Todo.md', 'Aufgaben')
    expect(r.failed).toEqual(['Inbox/Idee.md'])
    expect(read('Inbox/Idee.md')).toBe(IDEE)
    expect(r.rewritten).toContain('Plain.md')
  })

  it('keine Änderung = keine Datei angefasst', () => {
    const r = vault.move('Other.md', '') // gleicher Ordner
    expect(r).toEqual({ path: 'Other.md', change: { moves: [] }, rewritten: [], failed: [] })
  })

  it('setTitle leaves links in indented code blocks untouched while rewriting real links', () => {
    writeFileSync(join(dir, 'Code.md'), '    [Todo](Work/Todo.md)\n\nReal [Todo](Work/Todo.md)\n')
    vault.setTitle('Work/Todo.md', 'Aufgaben')
    expect(read('Code.md')).toBe('    [Todo](Work/Todo.md)\n\nReal [Aufgaben](Work/Aufgaben.md)\n')
  })
})
