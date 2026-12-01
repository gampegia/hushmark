import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BacklinkIndex, type BacklinkSource } from '../src/main/backlink-index'
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-bl-'))
  vault = new Vault(dir, async (p) => {
    rmSync(p, { recursive: true, force: true })
  })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('BacklinkIndex lazy init and fast path', () => {
  it('does not scan on construction and treats update() before init as a no-op', () => {
    const source: BacklinkSource = {
      notePaths: vi.fn(() => ['A.md', 'B.md']),
      readNoteRaw: vi.fn((rel) => (rel === 'A.md' ? '---\ntitle: Alpha\n---\n\nSiehe [B](B.md) hier.' : 'Ziel'))
    }
    const idx = new BacklinkIndex(source)
    expect(source.notePaths).not.toHaveBeenCalled()
    expect(source.readNoteRaw).not.toHaveBeenCalled()

    // Updates before first forTarget must not trigger a scan or partially populate cache
    idx.update(['A.md', 'Work'])
    expect(source.notePaths).not.toHaveBeenCalled()
    expect(source.readNoteRaw).not.toHaveBeenCalled()

    // First forTarget triggers one full scan
    expect(idx.forTarget('B.md')).toEqual([{ path: 'A.md', title: 'Alpha', snippet: 'Siehe B hier.' }])
    expect(source.notePaths).toHaveBeenCalledTimes(1)
    expect(source.readNoteRaw).toHaveBeenCalledTimes(2)

    // Second forTarget uses cached reverse map with 0 extra reads
    expect(idx.forTarget('B.md')).toEqual([{ path: 'A.md', title: 'Alpha', snippet: 'Siehe B hier.' }])
    expect(source.readNoteRaw).toHaveBeenCalledTimes(2)
  })

  it('uses filename fallback when frontmatter title is empty or missing', () => {
    const source: BacklinkSource = {
      notePaths: () => ['Leer.md', 'OhneFM.md', 'Ziel.md'],
      readNoteRaw: (rel) => {
        if (rel === 'Leer.md') return '---\ntitle: "   "\n---\n\nSiehe [Ziel](Ziel.md) eins.'
        if (rel === 'OhneFM.md') return 'Siehe [Ziel](Ziel.md) zwei.'
        return 'Ziel'
      }
    }
    const idx = new BacklinkIndex(source)
    expect(idx.forTarget('Ziel.md')).toEqual([
      { path: 'Leer.md', title: 'Leer', snippet: 'Siehe Ziel eins.' },
      { path: 'OhneFM.md', title: 'OhneFM', snippet: 'Siehe Ziel zwei.' }
    ])
  })
})

describe('BacklinkIndex with real Vault', () => {
  it('tracks incremental create, save, setTitle, move, renameFolder, trash, and external edits', async () => {
    const idx = new BacklinkIndex(vault)

    const targetCreated = vault.createNote('Inbox')
    const targetData = vault.readNote(targetCreated.path)
    vault.saveNote({ path: targetCreated.path, id: targetData.id, title: 'Ziel', body: 'Zielinhalt' })
    const targetRenamed = vault.setTitle(targetCreated.path, 'Ziel')
    const targetPath = targetRenamed.path // Inbox/Ziel.md

    const srcCreated = vault.createNote('Inbox')
    const srcData = vault.readNote(srcCreated.path)
    vault.saveNote({
      path: srcCreated.path,
      id: srcData.id,
      title: 'Quelle',
      body: 'Besprochen in [Ziel](Ziel.md) heute.'
    })
    const srcRenamed = vault.setTitle(srcCreated.path, 'Quelle')
    const srcPath = srcRenamed.path // Inbox/Quelle.md

    // Initial lazy query
    expect(idx.forTarget(targetPath)).toEqual([
      { path: srcPath, title: 'Quelle', snippet: 'Besprochen in Ziel heute.' }
    ])

    // Edit source note: change snippet
    const srcNow = vault.readNote(srcPath)
    const saved = vault.saveNote({
      path: srcPath,
      id: srcNow.id,
      title: 'Quelle',
      body: 'Aktualisiert für [Ziel](Ziel.md) morgen.'
    })
    idx.update([srcPath, saved.path])
    expect(idx.forTarget(targetPath)).toEqual([
      { path: srcPath, title: 'Quelle', snippet: 'Aktualisiert für Ziel morgen.' }
    ])

    // Rename target note via setTitle -> links in Quelle rewritten
    const rTitle = vault.setTitle(targetPath, 'Neues Ziel', 'Ziel')
    idx.update([targetPath, rTitle.path, ...rTitle.rewritten])
    expect(idx.forTarget(targetPath)).toEqual([])
    expect(idx.forTarget(rTitle.path)).toEqual([
      { path: srcPath, title: 'Quelle', snippet: 'Aktualisiert für Neues Ziel morgen.' }
    ])

    // Move target into a new folder
    const work = vault.createFolder('', 'Arbeit')
    const rMove = vault.move(rTitle.path, work)
    idx.update([rTitle.path, rMove.path, ...rMove.rewritten])
    expect(idx.forTarget(rMove.path)).toEqual([
      { path: srcPath, title: 'Quelle', snippet: 'Aktualisiert für Neues Ziel morgen.' }
    ])

    // Rename folder Arbeit -> Projekte
    const rFolder = vault.renameFolder('Arbeit', 'Projekte')
    idx.update(['Arbeit', rFolder.path, ...rFolder.rewritten])
    const movedTarget = 'Projekte/Neues Ziel.md'
    expect(idx.forTarget('Arbeit/Neues Ziel.md')).toEqual([])
    expect(idx.forTarget(movedTarget)).toEqual([
      { path: srcPath, title: 'Quelle', snippet: 'Aktualisiert für Neues Ziel morgen.' }
    ])

    // External edit on source removes link
    writeFileSync(join(dir, srcPath), '---\nid: ext\ntitle: Quelle\n---\n\nKein Link mehr.\n')
    idx.update([srcPath])
    expect(idx.forTarget(movedTarget)).toEqual([])

    // External edit restores link, then trash source removes backlink
    writeFileSync(join(dir, srcPath), '---\nid: ext\ntitle: Quelle\n---\n\nWieder [Neues Ziel](../Projekte/Neues%20Ziel.md) drin.\n')
    idx.update([srcPath])
    expect(idx.forTarget(movedTarget)).toHaveLength(1)

    await vault.trash(srcPath)
    idx.update([srcPath])
    expect(idx.forTarget(movedTarget)).toEqual([])
  })

  it('resolves a previously broken link automatically once the target note is created', () => {
    const idx = new BacklinkIndex(vault)
    const src = vault.createNote('Inbox')
    const n = vault.readNote(src.path)
    vault.saveNote({ path: src.path, id: n.id, title: 'Plan', body: 'Später in [Zukunft](Zukunft.md) klären.' })
    const renamed = vault.setTitle(src.path, 'Plan')

    // Prime index before Zukunft.md exists
    expect(idx.forTarget('Inbox/Zukunft.md')).toEqual([])

    // Create Zukunft.md
    const future = vault.createNote('Inbox')
    const fn = vault.readNote(future.path)
    vault.saveNote({ path: future.path, id: fn.id, title: 'Zukunft', body: 'Hallo' })
    const fRenamed = vault.setTitle(future.path, 'Zukunft')
    idx.update([future.path, fRenamed.path, ...fRenamed.rewritten])

    expect(idx.forTarget(fRenamed.path)).toEqual([
      { path: renamed.path, title: 'Plan', snippet: 'Später in Zukunft klären.' }
    ])
  })

  it('excludes .templates as both source and target', () => {
    const idx = new BacklinkIndex(vault)
    const target = vault.createNote('Inbox')
    const tn = vault.readNote(target.path)
    vault.saveNote({ path: target.path, id: tn.id, title: 'Ziel', body: 'Link zu [Meeting](../.templates/Meeting.md).' })
    const tr = vault.setTitle(target.path, 'Ziel')

    writeFileSync(join(dir, '.templates', 'LinkTpl.md'), '---\ntitle: Tpl\n---\n\nSiehe [Ziel](../Inbox/Ziel.md).\n')

    expect(idx.forTarget(tr.path)).toEqual([])
    expect(idx.forTarget('.templates/Meeting.md')).toEqual([])
  })

  it('Vault.readNoteRaw leaves known untouched and rejects hidden, non-.md, outside-vault, and symlinks', () => {
    const created = vault.createNote('Inbox')
    const note = vault.readNote(created.path)
    vault.saveNote({ path: created.path, id: note.id, title: 'Test', body: 'Original' })

    // Externally edit file on disk
    writeFileSync(join(dir, created.path), '---\nid: x\ntitle: Test\n---\n\nExtern geändert\n')

    // Reading via readNoteRaw must NOT update Vault.known -> changedOutside stays true
    const raw = vault.readNoteRaw(created.path)
    expect(raw).toContain('Extern geändert')
    expect(vault.changedOutside(created.path)).toBe(true)

    // Reject hidden, non-.md, outside vault
    expect(vault.readNoteRaw('.templates/Meeting.md')).toBeNull()
    expect(vault.readNoteRaw('../outside.md')).toBeNull()
    writeFileSync(join(dir, 'Inbox', 'plain.txt'), 'text')
    expect(vault.readNoteRaw('Inbox/plain.txt')).toBeNull()

    // Reject symlinks (directory junction on Windows does not require admin privileges)
    const outsideDir = mkdtempSync(join(tmpdir(), 'hushmark-outside-'))
    try {
      writeFileSync(join(outsideDir, 'Secret.md'), 'Geheim')
      const linkDir = join(dir, 'LinkedDir')
      let linked = false
      try {
        symlinkSync(outsideDir, linkDir, 'junction')
        linked = true
      } catch {
        // Fallback if filesystem denies symlink/junction creation
      }
      if (linked) {
        expect(vault.readNoteRaw('LinkedDir/Secret.md')).toBeNull()
      }
    } finally {
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })
})
