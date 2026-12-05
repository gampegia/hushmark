import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { META_DIR } from '../src/shared/api'
import { SemanticIndex, type SemanticIndexSource } from '../src/main/semantic-index'
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault
const trackedIndexes: SemanticIndex[] = []
const track = (idx: SemanticIndex): SemanticIndex => {
  trackedIndexes.push(idx)
  return idx
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-sem-'))
  vault = new Vault(dir, async (p) => {
    rmSync(p, { recursive: true, force: true })
  })
})

afterEach(() => {
  for (const idx of trackedIndexes.splice(0)) idx.flushSync()
  rmSync(dir, { recursive: true, force: true })
})

describe('SemanticIndex lazy init and incremental diff', () => {
  it('does not scan or write on construction and treats update() before init as a no-op', () => {
    const source: SemanticIndexSource = {
      notePaths: vi.fn(() => ['A.md', 'B.md']),
      statNote: vi.fn(() => ({ mtimeMs: 100, size: 42 })),
      readNoteRaw: vi.fn((rel) =>
        rel === 'A.md' ? '---\ntitle: Budget\n---\n\nKosten und Ausgaben für das Büro.' : 'Rezept für Suppe.'
      )
    }
    const cacheFile = join(dir, META_DIR, 'semantic-index.json')
    const idx = track(new SemanticIndex(source, { cacheFile, persistDelayMs: 0 }))

    expect(source.notePaths).not.toHaveBeenCalled()
    expect(source.statNote).not.toHaveBeenCalled()
    expect(source.readNoteRaw).not.toHaveBeenCalled()
    expect(existsSync(cacheFile)).toBe(false)

    // Updates before first search must not trigger scan
    idx.update(['A.md', 'Work'])
    expect(source.notePaths).not.toHaveBeenCalled()
    expect(source.readNoteRaw).not.toHaveBeenCalled()

    const hits = idx.search('budget')
    expect(hits).toHaveLength(1)
    expect(hits[0].path).toBe('A.md')
    expect(source.notePaths).toHaveBeenCalledTimes(1)
    expect(source.readNoteRaw).toHaveBeenCalledTimes(2)

    // Second search reuses memory index with 0 extra reads
    expect(idx.search('kosten')).toHaveLength(1)
    expect(source.readNoteRaw).toHaveBeenCalledTimes(2)

    idx.flushSync()
    expect(existsSync(cacheFile)).toBe(true)
  })

  it('skips re-reading unchanged files on warm reload by diffing mtimeMs and size', () => {
    const a = vault.createNote('Arbeit')
    const aData = vault.readNote(a.path)
    vault.saveNote({ path: a.path, id: aData.id, title: 'Projekt Budget', body: 'Kosten im Büro und Finanzen.' })
    const aPath = vault.setTitle(a.path, 'Projekt Budget').path

    const b = vault.createNote('Privat')
    const bData = vault.readNote(b.path)
    vault.saveNote({ path: b.path, id: bData.id, title: 'Urlaub', body: 'Flug und Hotel buchen.' })
    const bPath = vault.setTitle(b.path, 'Urlaub').path

    // Warm up and persist cache
    const first = track(new SemanticIndex(vault))
    expect(first.search('budget')[0].path).toBe(aPath)
    first.flushSync()

    const cacheFile = join(dir, META_DIR, 'semantic-index.json')
    expect(existsSync(cacheFile)).toBe(true)

    // Second instance over same vault should stat notes but read 0 unchanged files
    const readSpy = vi.spyOn(vault, 'readNoteRaw')
    const statSpy = vi.spyOn(vault, 'statNote')
    const warm = track(new SemanticIndex(vault))
    const warmHits = warm.search('finanzen')
    expect(warmHits[0].path).toBe(aPath)
    expect(statSpy).toHaveBeenCalledTimes(2)
    expect(readSpy).toHaveBeenCalledTimes(0)

    // Modify only bPath on disk -> warm reload reads ONLY bPath
    const oldMtime = statSync(join(dir, bPath)).mtimeMs
    writeFileSync(
      join(dir, bPath),
      '---\nid: x\ntitle: Urlaub\n---\n\nFlug, Hotel und Reisekosten budgetieren.\n'
    )
    // Ensure mtimeMs or size differs
    expect(statSync(join(dir, bPath)).size).not.toBe(0)
    expect(statSync(join(dir, bPath)).mtimeMs >= oldMtime).toBe(true)

    readSpy.mockClear()
    const warm2 = track(new SemanticIndex(vault))
    const hits2 = warm2.search('budget')
    expect(hits2.some((h) => h.path === bPath)).toBe(true)
    expect(readSpy).toHaveBeenCalledTimes(1)
    expect(readSpy).toHaveBeenCalledWith(bPath)
    warm2.flushSync()
  })

  it('silently rebuilds when cache JSON is missing, corrupt, or incompatible and never edits .md files', () => {
    const note = vault.createNote('Inbox')
    const nData = vault.readNote(note.path)
    vault.saveNote({ path: note.path, id: nData.id, title: 'Kostenplan', body: 'Ausgaben prüfen.' })
    const notePath = vault.setTitle(note.path, 'Kostenplan').path

    const absMd = join(dir, notePath)
    const beforeContent = readFileSync(absMd, 'utf8')
    const beforeMtime = statSync(absMd).mtimeMs

    const cacheFile = join(dir, META_DIR, 'semantic-index.json')
    writeFileSync(cacheFile, '{not valid json', 'utf8')
    const idxCorrupt = track(new SemanticIndex(vault))
    expect(idxCorrupt.search('budget')[0].path).toBe(notePath)
    idxCorrupt.flushSync()

    writeFileSync(cacheFile, JSON.stringify({ version: 99, notes: { bad: {} } }), 'utf8')
    const idxOldVer = track(new SemanticIndex(vault))
    expect(idxOldVer.search('budget')[0].path).toBe(notePath)
    idxOldVer.flushSync()

    // .md file on disk untouched
    expect(readFileSync(absMd, 'utf8')).toBe(beforeContent)
    expect(statSync(absMd).mtimeMs).toBe(beforeMtime)
  })
})

describe('SemanticIndex full Vault mutations and Vault.statNote', () => {
  it('tracks create, save, setTitle, move, renameFolder, external edits, and trash', async () => {
    const idx = track(new SemanticIndex(vault))

    const created = vault.createNote('Inbox')
    const data = vault.readNote(created.path)
    vault.saveNote({ path: created.path, id: data.id, title: 'Idee', body: 'Gedanke zum Team.' })
    const renamed = vault.setTitle(created.path, 'Idee')
    expect(idx.search('gedanke')[0].path).toBe(renamed.path)

    // Save note update
    const cur = vault.readNote(renamed.path)
    const saved = vault.saveNote({
      path: renamed.path,
      id: cur.id,
      title: 'Idee',
      body: 'Neues Budget für Software.'
    })
    idx.update([renamed.path, saved.path])
    expect(idx.search('budget')[0].path).toBe(saved.path)
    expect(idx.search('team')).toEqual([])

    // Title rename
    const rTitle = vault.setTitle(saved.path, 'Finanzplan', 'Idee')
    idx.update([saved.path, rTitle.path, ...rTitle.rewritten])
    expect(idx.search('finanzplan')[0].path).toBe(rTitle.path)

    // Move to folder
    const work = vault.createFolder('', 'Arbeit')
    const rMove = vault.move(rTitle.path, work)
    idx.update([rTitle.path, rMove.path, ...rMove.rewritten])
    expect(idx.search('budget')[0].path).toBe(rMove.path)

    // Rename folder
    const rFolder = vault.renameFolder('Arbeit', 'Projekte')
    idx.update(['Arbeit', rFolder.path, ...rFolder.rewritten])
    const movedPath = 'Projekte/Finanzplan.md'
    expect(idx.search('budget')[0].path).toBe(movedPath)

    // External edit replaces body ("Neues Budget für Software." -> "Urlaub in Italien.")
    writeFileSync(join(dir, movedPath), '---\nid: ext\ntitle: Finanzplan\n---\n\nUrlaub in Italien.\n')
    idx.update([movedPath])
    expect(idx.search('software')).toEqual([])
    expect(idx.search('reise')[0].path).toBe(movedPath)

    // Trash removes note from index
    await vault.trash(movedPath)
    idx.update([movedPath])
    expect(idx.search('reise')).toEqual([])
  })

  it('Vault.statNote leaves known untouched and rejects hidden, non-.md, outside-vault, and symlinks', () => {
    const created = vault.createNote('Inbox')
    const note = vault.readNote(created.path)
    vault.saveNote({ path: created.path, id: note.id, title: 'Stat', body: 'Original' })

    writeFileSync(join(dir, created.path), '---\nid: x\ntitle: Stat\n---\n\nExtern geändert\n')
    const st = vault.statNote(created.path)
    expect(st).not.toBeNull()
    expect(st!.size).toBeGreaterThan(0)
    expect(vault.changedOutside(created.path)).toBe(true)

    expect(vault.statNote('.templates/Meeting.md')).toBeNull()
    expect(vault.statNote('../outside.md')).toBeNull()
    writeFileSync(join(dir, 'Inbox', 'plain.txt'), 'text')
    expect(vault.statNote('Inbox/plain.txt')).toBeNull()

    const outsideDir = mkdtempSync(join(tmpdir(), 'hushmark-sem-out-'))
    try {
      writeFileSync(join(outsideDir, 'Secret.md'), 'Geheim')
      const linkDir = join(dir, 'LinkedDir')
      let linked = false
      try {
        symlinkSync(outsideDir, linkDir, 'junction')
        linked = true
      } catch {
        // Filesystem may disallow junctions
      }
      if (linked) expect(vault.statNote('LinkedDir/Secret.md')).toBeNull()
    } finally {
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })
})
