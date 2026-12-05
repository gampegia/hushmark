import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sanitizeName, uniqueName } from '../src/main/filenames'
import { extractTitleAndBodyFast, parseNote, serializeNote } from '../src/main/frontmatter'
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

  it('extractTitleAndBodyFast handles CRLF, BOM, YAML comments/colons/scalars, no frontmatter, and horizontal rules', () => {
    // CRLF and UTF-8 BOM
    expect(extractTitleAndBodyFast('\uFEFF---\r\ntitle: Hallo Welt\r\n---\r\n\r\nBody\r\n', 'Fallback')).toEqual({
      title: 'Hallo Welt',
      body: 'Body\r\n'
    })
    // Leading comment as title value -> empty in YAML -> fallbackTitle
    expect(extractTitleAndBodyFast('---\ntitle: # nur kommentar\n---\n\nText\n', 'Fallback')).toEqual({
      title: 'Fallback',
      body: 'Text\n'
    })
    // Inline comment after title -> stripped by YAML parser
    expect(extractTitleAndBodyFast('---\ntitle: Foo # kommentar\n---\n\nText\n', 'Fallback')).toEqual({
      title: 'Foo',
      body: 'Text\n'
    })
    // Unquoted colon-space in title is invalid YAML -> matches parseNote() by keeping full text as body
    const colonSrc = '---\ntitle: Foo: Bar\n---\n\nText\n'
    expect(extractTitleAndBodyFast(colonSrc, 'Fallback')).toEqual({
      title: 'Fallback',
      body: parseNote(colonSrc).body
    })
    // Block scalars | and >
    expect(extractTitleAndBodyFast('---\ntitle: |-\n  Zeile 1\n---\n\nBody\n', 'Fallback')).toEqual({
      title: 'Zeile 1',
      body: 'Body\n'
    })
    expect(extractTitleAndBodyFast('---\ntitle: >-\n  Gefaltet\n---\n\nBody\n', 'Fallback')).toEqual({
      title: 'Gefaltet',
      body: 'Body\n'
    })
    // File without frontmatter
    expect(extractTitleAndBodyFast('Nur Text ohne Kopf.\n', 'Fallback')).toEqual({
      title: 'Fallback',
      body: 'Nur Text ohne Kopf.\n'
    })
    // Plain Markdown starting with horizontal rule --- and another --- later:
    // content between the two rules is NOT a valid YAML map, so body stays intact like parseNote()
    const hrSrc = '---\nErster Absatz mit Suchwort\n---\nZweiter Absatz\n'
    expect(extractTitleAndBodyFast(hrSrc, 'Fallback')).toEqual({
      title: 'Fallback',
      body: parseNote(hrSrc).body
    })
    expect(extractTitleAndBodyFast(hrSrc, 'Fallback').body).toContain('Suchwort')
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

  it('readNoteSnapshot reads without mutating known and rejects hidden/non-md/symlink/escaping paths', () => {
    const { path } = vault.createNote('Inbox')
    const n = vault.readNote(path)
    vault.saveNote({ path, id: n.id, title: 'Snapshot Test', body: 'Initial' })
    writeFileSync(join(dir, path), readFileSync(join(dir, path), 'utf8').replace('Initial', 'Extern'))

    const snap = vault.readNoteSnapshot(path)
    expect(snap.title).toBe('Snapshot Test')
    expect(snap.body.trim()).toBe('Extern')
    expect(vault.changedOutside(path)).toBe(true)

    expect(() => vault.readNoteSnapshot('.templates/Meeting.md')).toThrow()
    expect(() => vault.readNoteSnapshot('../outside.md')).toThrow()
    expect(() => vault.readNoteSnapshot('Inbox/not-md.txt')).toThrow()

    const outside = mkdtempSync(join(tmpdir(), 'hushmark-outside-'))
    try {
      writeFileSync(join(outside, 'secret.md'), '---\ntitle: Secret\n---\n\ngeheim\n')
      let linked = false
      try {
        symlinkSync(outside, join(dir, 'Linked'), 'junction')
        linked = true
      } catch {
        // Windows sandbox or restricted filesystems may deny creating junctions/symlinks
      }
      if (linked) expect(() => vault.readNoteSnapshot('Linked/secret.md')).toThrow()
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('resolveImageAsset embeds safe vault images and blocks traversal, schemes, symlinks, and oversized files', () => {
    vault.createFolder('', 'Work')
    const { path } = vault.createNote('Work')
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const relImg = vault.saveImage(path, png, 'diagram.png')
    const assetDir = join(dir, 'Work', '_assets')
    writeFileSync(join(assetDir, 'my pic.png'), png)
    writeFileSync(join(assetDir, 'hash#1.jpg'), Buffer.from([0xff, 0xd8, 0xff]))
    writeFileSync(join(assetDir, 'note.txt'), 'not an image')
    mkdirSync(join(dir, '.notes'), { recursive: true })
    writeFileSync(join(dir, '.notes', 'hidden.png'), png)

    const ok = vault.resolveImageAsset(path, relImg)
    expect(ok?.mime).toBe('image/png')
    expect(Buffer.compare(ok!.data, Buffer.from(png))).toBe(0)

    expect(vault.resolveImageAsset(path, '_assets/my%20pic.png?w=100#frag')?.mime).toBe('image/png')
    expect(vault.resolveImageAsset(path, '_assets/hash%231.jpg?v=2#frag')?.mime).toBe('image/jpeg')
    expect(vault.resolveImageAsset(path, '_assets/bad%3F.png')).toBeNull()
    expect(vault.resolveImageAsset(path, '_assets/missing.png')).toBeNull()
    expect(vault.resolveImageAsset(path, '_assets/note.txt')).toBeNull()
    expect(vault.resolveImageAsset(path, '../.notes/hidden.png')).toBeNull()
    expect(vault.resolveImageAsset(path, '../../outside.png')).toBeNull()
    expect(vault.resolveImageAsset(path, 'https://example.com/a.png')).toBeNull()
    expect(vault.resolveImageAsset(path, 'data:image/png;base64,AAAA')).toBeNull()
    expect(vault.resolveImageAsset(path, 'file:///C:/secret.png')).toBeNull()
    expect(vault.resolveImageAsset(path, '//evil.example/a.png')).toBeNull()
    expect(vault.resolveImageAsset(path, '/Work/_assets/my%20pic.png')).toBeNull()
    expect(vault.resolveImageAsset(path, '\\Work\\_assets\\my%20pic.png')).toBeNull()

    const huge = join(assetDir, 'huge.png')
    writeFileSync(huge, '')
    truncateSync(huge, 25 * 1024 * 1024 + 1)
    expect(vault.resolveImageAsset(path, '_assets/huge.png')).toBeNull()

    const outside = mkdtempSync(join(tmpdir(), 'hushmark-outside-img-'))
    try {
      writeFileSync(join(outside, 'escape.png'), png)
      let linked = false
      try {
        symlinkSync(outside, join(assetDir, 'escaped'), 'junction')
        linked = true
      } catch {
        // Windows sandbox or restricted filesystems may deny creating junctions/symlinks
      }
      if (linked) expect(vault.resolveImageAsset(path, '_assets/escaped/escape.png')).toBeNull()
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('readFolderSnapshot returns deterministic book order, omits empty/hidden/symlinks, and never mutates known', () => {
    vault.createFolder('', 'Projekt')
    vault.createFolder('Projekt', 'Kapitel 2')
    vault.createFolder('Projekt', 'Kapitel 10')
    vault.createFolder('Projekt', 'Leer')
    mkdirSync(join(dir, 'Projekt', '.hidden'), { recursive: true })
    writeFileSync(join(dir, 'Projekt', '.hidden', 'Secret.md'), '---\ntitle: Secret\n---\n\nHidden\n')
    mkdirSync(join(dir, 'Projekt', '_assets'), { recursive: true })
    writeFileSync(join(dir, 'Projekt', '_assets', 'Fake.md'), '---\ntitle: Fake\n---\n\nAsset\n')

    const cRoot = vault.createNoteWithContent('Projekt', 'Übersicht', 'Intro')
    const cRootA = vault.createNoteWithContent('Projekt', 'Alpha', 'A')
    vault.createNoteWithContent('Projekt/Kapitel 2', 'Teil A', '2A')
    vault.createNoteWithContent('Projekt/Kapitel 10', 'Teil B', '10B')
    vault.createNoteWithContent('Inbox', 'Draussen', 'Outside')

    // Track known state on one note and modify externally to prove readFolderSnapshot never mutates known
    vault.readNote(cRoot.path)
    writeFileSync(join(dir, cRoot.path), readFileSync(join(dir, cRoot.path), 'utf8').replace('Intro', 'Extern'))

    const snap = vault.readFolderSnapshot('Projekt')
    expect(snap.folderRel).toBe('Projekt')
    expect(snap.folderName).toBe('Projekt')
    expect(snap.notes.map((n) => n.path)).toEqual([
      cRootA.path,
      cRoot.path,
      'Projekt/Kapitel 2/Teil A.md',
      'Projekt/Kapitel 10/Teil B.md'
    ])
    expect(snap.notes.find((n) => n.path === cRoot.path)?.body.trim()).toBe('Extern')
    expect(vault.changedOutside(cRoot.path)).toBe(true)
    expect(snap.allNotePaths).toContain('Inbox/Draussen.md')
    expect(snap.allNotePaths).not.toContain('.templates/Meeting.md')

    // Vault root snapshot includes Inbox and Projekt, excludes .templates and hidden folders
    const rootSnap = vault.readFolderSnapshot('')
    expect(rootSnap.folderRel).toBe('')
    expect(rootSnap.folderName).toBe('Notizen')
    expect(rootSnap.notes.map((n) => n.path)).toContain('Inbox/Draussen.md')
    expect(rootSnap.notes.some((n) => n.path.startsWith('.templates/'))).toBe(false)

    // Empty folder snapshot returns empty notes array
    const emptySnap = vault.readFolderSnapshot('Projekt/Leer')
    expect(emptySnap.notes).toEqual([])

    // Rejects hidden, _assets, templates, non-existent, note file, escaping, and symlinks
    expect(() => vault.readFolderSnapshot('.templates')).toThrow()
    expect(() => vault.readFolderSnapshot('.notes')).toThrow()
    expect(() => vault.readFolderSnapshot('Projekt/_assets')).toThrow()
    expect(() => vault.readFolderSnapshot('Projekt/Fehlt')).toThrow()
    expect(() => vault.readFolderSnapshot(cRoot.path)).toThrow()
    expect(() => vault.readFolderSnapshot('../outside')).toThrow()

    const outside = mkdtempSync(join(tmpdir(), 'hushmark-outside-dir-'))
    try {
      writeFileSync(join(outside, 'secret.md'), '---\ntitle: Secret\n---\n\ngeheim\n')
      let linked = false
      try {
        symlinkSync(outside, join(dir, 'Projekt', 'LinkedSub'), 'junction')
        linked = true
      } catch {
        // Windows sandbox or restricted filesystems may deny creating junctions/symlinks
      }
      if (linked) {
        expect(() => vault.readFolderSnapshot('Projekt/LinkedSub')).toThrow()
        const afterLink = vault.readFolderSnapshot('Projekt')
        expect(afterLink.notes.some((n) => n.path.includes('LinkedSub'))).toBe(false)
      }
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('Suche: mehrbegriffig, Akzent-/ß-Faltung, 5-Stufen-Ranking, Ordner+Text und YAML-Zitat-Titel', () => {
    vault.createFolder('', 'Finanzen')
    vault.createFolder('', 'Archiv')
    vault.createNoteWithContent('Finanzen', 'Übersicht', 'Kein Treffer im Text.')
    vault.createNoteWithContent('Finanzen', 'Übersicht Straße', 'Kurzfassung.')
    vault.createNoteWithContent('Finanzen', 'Plan', 'Siehe **Straße** in der [Übersicht](Übersicht.md).')
    vault.createNoteWithContent('Archiv', 'Sonstiges', 'Die Straße und die Übersicht stehen hier zusammen.')
    // Quoted YAML title with colon/escape exercises parseDocument fallback
    writeFileSync(
      join(dir, 'Archiv', 'Zitiert.md'),
      '---\nid: 01JQUOTEDTITLE00001\ntitle: "Übersicht: \\"Straße\\""\n---\n\nText ohne Treffer.\n'
    )

    // Accent + ß folding and 5-tier ranking (Sonstiges has a tighter body span than Plan)
    const hits = vault.search('ubersicht strasse')
    expect(hits.map((h) => h.path)).toEqual([
      'Finanzen/Übersicht Straße.md',
      'Archiv/Zitiert.md',
      'Archiv/Sonstiges.md',
      'Finanzen/Plan.md'
    ])
    // Title-only hit has empty snippet; body hit has cleaned snippet without Markdown syntax
    expect(hits[0].snippet).toBe('')
    expect(hits[1].title).toBe('Übersicht: "Straße"')
    expect(hits[1].snippet).toBe('')
    expect(hits[3].snippet).toContain('Straße')
    expect(hits[3].snippet).toContain('Übersicht')
    expect(hits[3].snippet).not.toContain('**')
    expect(hits[3].snippet).not.toContain('(Übersicht.md)')

    // Folder + body multi-term match (Tier 3)
    const folderHits = vault.search('finanzen strasse')
    expect(folderHits.map((h) => h.path)).toEqual(['Finanzen/Übersicht Straße.md', 'Finanzen/Plan.md'])

    // Exact title (Tier 0) beats prefix (Tier 1) beats body-only (Tier 4)
    const singleHits = vault.search('ubersicht')
    expect(singleHits[0].path).toBe('Finanzen/Übersicht.md')
    expect(singleHits[1].path).toBe('Finanzen/Übersicht Straße.md')

    // Empty / whitespace query returns empty
    expect(vault.search('   ')).toEqual([])
  })

  it('ignores mixed-case _Assets directories in listTree, notePaths, and readFolderSnapshot', () => {
    vault.createFolder('', 'Projekt')
    vault.createNoteWithContent('Projekt', 'Echt', 'Hallo')
    mkdirSync(join(dir, 'Projekt', '_Assets'), { recursive: true })
    writeFileSync(join(dir, 'Projekt', '_Assets', 'Fake.md'), '---\ntitle: Fake\n---\n\nAsset\n')

    expect(vault.notePaths().some((p) => p.toLowerCase().includes('_assets'))).toBe(false)
    const projektNode = vault.listTree().children?.find((n) => n.path === 'Projekt')
    expect(projektNode?.children?.some((c) => c.name.toLowerCase() === '_assets')).toBe(false)
    expect(vault.readFolderSnapshot('Projekt').notes.map((n) => n.path)).toEqual(['Projekt/Echt.md'])
    expect(() => vault.readFolderSnapshot('Projekt/_Assets')).toThrow()
  })

  it('allows readFolderSnapshot on a symlinked/junctioned vault root while rejecting symlinks inside', () => {
    vault.createNoteWithContent('Inbox', 'Start', 'Inhalt')
    const linkParent = mkdtempSync(join(tmpdir(), 'hushmark-vault-link-'))
    const linkedRoot = join(linkParent, 'vault-junction')
    try {
      let linked = false
      try {
        symlinkSync(dir, linkedRoot, 'junction')
        linked = true
      } catch {
        // Windows sandbox or restricted filesystems may deny creating junctions/symlinks
      }
      if (linked) {
        const linkedVault = new Vault(linkedRoot, async () => {})
        const snap = linkedVault.readFolderSnapshot('')
        expect(snap.folderRel).toBe('')
        expect(snap.notes.map((n) => n.path)).toContain('Inbox/Start.md')
      }
    } finally {
      rmSync(linkParent, { recursive: true, force: true })
    }
  })
})
