// Folder export pipeline unit tests: HTML path planning, HTML tree export with link rewriting, merged PDF HTML builder.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NoteData } from '../src/shared/api'
import {
  buildMergedFolderPdfHtml,
  exportFolderToHtmlTree,
  isInsideOrSamePath,
  MAX_MERGED_PDF_NOTES,
  planFolderHtmlPaths
} from '../src/main/export-folder'
import type { FolderSnapshot } from '../src/main/vault'

const tempDirs: string[] = []
function makeTempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'hushmark-folder-export-'))
  tempDirs.push(d)
  return d
}

afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function makeNote(over: Partial<NoteData> & { path: string }): NoteData {
  return {
    id: 'id-' + over.path,
    title: '',
    created: '2026-11-06T14:32:00+01:00',
    updated: '2026-11-06T15:10:00+01:00',
    body: '',
    ...over
  }
}

describe('planFolderHtmlPaths', () => {
  it('sanitizes segments, handles Windows reserved names, resolves case-insensitive collisions, and picks _index.html on conflict', () => {
    const plan = planFolderHtmlPaths(
      ['Work/CON.md', 'Work/Note.md', 'Work/note.md', 'Work/Sub/Alpha.md', 'Work/INDEX.md'],
      'Work'
    )
    expect(plan.byNotePath.get('Work/CON.md')).toBe('CON_.html')
    expect(plan.byNotePath.get('Work/Note.md')).toBe('Note.html')
    expect(plan.byNotePath.get('Work/note.md')).toBe('note (2).html')
    expect(plan.byNotePath.get('Work/Sub/Alpha.md')).toBe('Sub/Alpha.html')
    expect(plan.byNotePath.get('Work/INDEX.md')).toBe('INDEX.html')
    expect(plan.indexRel).toBe('_index.html')
  })

  it('uses index.html when no root note claims it (even if a subfolder has index.md)', () => {
    const plan = planFolderHtmlPaths(['Work/Intro.md', 'Work/Sub/index.md'], 'Work')
    expect(plan.indexRel).toBe('index.html')
    expect(plan.byNotePath.get('Work/Sub/index.md')).toBe('Sub/index.html')
  })

  it('loops _index (2).html, _index (3).html when root notes claim index and _index names', () => {
    const plan = planFolderHtmlPaths(['Work/index.md', 'Work/_index.md', 'Work/_INDEX (2).md'], 'Work')
    expect(plan.byNotePath.get('Work/index.md')).toBe('index.html')
    expect(plan.byNotePath.get('Work/_index.md')).toBe('_index.html')
    expect(plan.byNotePath.get('Work/_INDEX (2).md')).toBe('_INDEX (2).html')
    expect(plan.indexRel).toBe('_index (3).html')
  })
})

describe('isInsideOrSamePath', () => {
  it('detects inside, same, outside, non-existent, and symlinked vault paths', () => {
    const root = makeTempDir()
    const vaultDir = join(root, 'vault')
    const subDir = join(vaultDir, 'sub')
    const outsideDir = join(root, 'outside')
    mkdirSync(subDir, { recursive: true })
    mkdirSync(outsideDir, { recursive: true })

    expect(isInsideOrSamePath(vaultDir, vaultDir)).toBe(true)
    expect(isInsideOrSamePath(subDir, vaultDir)).toBe(true)
    expect(isInsideOrSamePath(join(subDir, 'new.pdf'), vaultDir)).toBe(true)
    expect(isInsideOrSamePath(outsideDir, vaultDir)).toBe(false)
    expect(isInsideOrSamePath(join(outsideDir, 'new.pdf'), vaultDir)).toBe(false)
    expect(isInsideOrSamePath(join(root, 'missing-vault', 'a.pdf'), join(root, 'missing-vault'))).toBe(true)

    const linkedVault = join(root, 'vault-link')
    let linked = false
    try {
      symlinkSync(vaultDir, linkedVault, 'junction')
      linked = true
    } catch {
      // Windows sandbox or restricted filesystems may deny creating junctions/symlinks
    }
    if (linked) {
      expect(isInsideOrSamePath(join(linkedVault, 'sub'), vaultDir)).toBe(true)
      expect(isInsideOrSamePath(join(vaultDir, 'sub'), linkedVault)).toBe(true)
      expect(isInsideOrSamePath(outsideDir, linkedVault)).toBe(false)
    }
  })
})

describe('exportFolderToHtmlTree', () => {
  it('creates a unique -export subfolder, rewrites intra-folder links, preserves ambiguous/outside links as .note-link, and loads KaTeX once', () => {
    const parent = makeTempDir()
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    const katexLoader = vi.fn(() => '.katex { color: black; }')

    const n1 = makeNote({
      path: 'Projekt/Start.md',
      title: 'Startseite',
      body: [
        'Siehe [Detail](Sub/Detail.md#sec), [Aussen](../Inbox/Aussen.md), [Dup](Dup.md) und ![Bild](_assets/pic.png).',
        '',
        'Formel: $x^2 + 1$.'
      ].join('\n')
    })
    const n2 = makeNote({
      path: 'Projekt/Sub/Detail.md',
      title: 'Detailansicht',
      body: 'Zurück zu [Start](../Start.md) und noch mehr Mathe: $y^2$.'
    })
    const n3 = makeNote({
      path: 'Projekt/Dup.md',
      title: 'Duplikat im Projekt',
      body: 'Kein Mathe hier.'
    })

    const snapshot: FolderSnapshot = {
      folderRel: 'Projekt',
      folderName: 'Projekt',
      notes: [n1, n2, n3],
      // Full vault contains a second Dup.md outside Projekt -> bare Dup.md must remain ambiguous!
      allNotePaths: ['Projekt/Start.md', 'Projekt/Sub/Detail.md', 'Projekt/Dup.md', 'Inbox/Aussen.md', 'Inbox/Dup.md']
    }

    const res = exportFolderToHtmlTree(snapshot, parent, {
      resolveImage: (notePath, src) => (notePath === 'Projekt/Start.md' && src === '_assets/pic.png' ? { mime: 'image/png', data: png } : null),
      katexCss: katexLoader,
      now: new Date(2026, 10, 6)
    })

    expect(basename(res.exportRootDir)).toBe('Projekt-export')
    expect(res.noteCount).toBe(3)
    expect(existsSync(res.indexPath)).toBe(true)
    expect(basename(res.indexPath)).toBe('index.html')
    expect(katexLoader).toHaveBeenCalledTimes(1)

    const indexHtml = readFileSync(res.indexPath, 'utf8')
    expect(indexHtml).toContain('Projekt')
    expect(indexHtml).toContain('3 Notizen')
    expect(indexHtml).toContain('06.11.2026')
    expect(indexHtml).toContain('href="Start.html"')
    expect(indexHtml).toContain('href="Sub/Detail.html"')

    const startHtml = readFileSync(join(res.exportRootDir, 'Start.html'), 'utf8')
    expect(startHtml).toContain('<a href="Sub/Detail.html#sec">Detail</a>')
    expect(startHtml).not.toContain('href="Sub/Detail.html#sec" target="_blank"')
    expect(startHtml).toContain('<span class="note-link">Aussen</span>')
    // Bare Dup.md is in Projekt/Dup.md directly next to Start.md -> relative match resolves to Projekt/Dup.md!
    expect(startHtml).toContain('<a href="Dup.html">Dup</a>')
    expect(startHtml).toContain(`data:image/png;base64,${png.toString('base64')}`)
    expect(startHtml).toContain('.katex { color: black; }')

    const detailHtml = readFileSync(join(res.exportRootDir, 'Sub', 'Detail.html'), 'utf8')
    expect(detailHtml).toContain('<a href="../Start.html">Start</a>')
    expect(detailHtml).toContain('.katex { color: black; }')

    const dupHtml = readFileSync(join(res.exportRootDir, 'Dup.html'), 'utf8')
    expect(dupHtml).not.toContain('.katex { color: black; }')

    // Second export into same parent creates Projekt-export (2) without overwriting
    const res2 = exportFolderToHtmlTree(snapshot, parent, { katexCss: katexLoader })
    expect(basename(res2.exportRootDir)).toBe('Projekt-export (2)')
  })

  it('keeps ambiguous bare links as .note-link when full-vault NoteIndex has multiple matches', () => {
    const parent = makeTempDir()
    const n1 = makeNote({
      path: 'Projekt/Sub/A.md',
      title: 'A',
      body: 'Link zu [Dup](Dup.md).'
    })
    const n2 = makeNote({
      path: 'Projekt/Other/Dup.md',
      title: 'Dup',
      body: 'Innen.'
    })
    const snapshot: FolderSnapshot = {
      folderRel: 'Projekt',
      folderName: 'Projekt',
      notes: [n1, n2],
      // Dup.md exists in Projekt/Other/Dup.md AND Inbox/Dup.md -> bare link from Projekt/Sub/A.md is ambiguous!
      allNotePaths: ['Projekt/Sub/A.md', 'Projekt/Other/Dup.md', 'Inbox/Dup.md']
    }
    const res = exportFolderToHtmlTree(snapshot, parent, { katexCss: '' })
    const aHtml = readFileSync(join(res.exportRootDir, 'Sub', 'A.html'), 'utf8')
    expect(aHtml).toContain('<span class="note-link">Dup</span>')
    expect(aHtml).not.toContain('href="../Other/Dup.html"')
  })

  it('preserves a root _index.md note alongside a _index (2).html TOC when index.md also exists', () => {
    const parent = makeTempDir()
    const n1 = makeNote({ path: 'Work/index.md', title: 'Index Note', body: 'Index body.' })
    const n2 = makeNote({ path: 'Work/_index.md', title: 'Underscore Index Note', body: 'Underscore body.' })
    const snapshot: FolderSnapshot = {
      folderRel: 'Work',
      folderName: 'Work',
      notes: [n1, n2],
      allNotePaths: ['Work/index.md', 'Work/_index.md']
    }

    const res = exportFolderToHtmlTree(snapshot, parent, { katexCss: '' })
    expect(basename(res.indexPath)).toBe('_index (2).html')
    const tocHtml = readFileSync(res.indexPath, 'utf8')
    expect(tocHtml).toContain('href="index.html"')
    expect(tocHtml).toContain('href="_index.html"')

    const underscoreNoteHtml = readFileSync(join(res.exportRootDir, '_index.html'), 'utf8')
    expect(underscoreNoteHtml).toContain('Underscore body.')
  })
})

describe('buildMergedFolderPdfHtml', () => {
  it('builds cover, clickable TOC, page-broken sections, fallback title, breadcrumbs, unique footnote prefixes, internal #note-i links, and single KaTeX embed', () => {
    const katexLoader = vi.fn(() => '.katex { display: inline; }')
    const n0 = makeNote({
      path: 'Projekt/OhneTitel.md',
      title: '',
      body: 'Erste Notiz mit [Kapitel](Kapitel/Zwei.md) und [Aussen](../Inbox/X.md) und Fussnote[^1].\n\nFormel: $a+b$.\n\n[^1]: Fussnote 0'
    })
    const n1 = makeNote({
      path: 'Projekt/Kapitel/Zwei.md',
      title: 'Kapitel Zwei',
      body: 'Zweite Notiz mit eigener Fussnote[^1] und $c+d$.\n\n[^1]: Fussnote 1'
    })
    const snapshot: FolderSnapshot = {
      folderRel: 'Projekt',
      folderName: 'Projekt',
      notes: [n0, n1],
      allNotePaths: ['Projekt/OhneTitel.md', 'Projekt/Kapitel/Zwei.md', 'Inbox/X.md']
    }

    const html = buildMergedFolderPdfHtml(snapshot, { katexCss: katexLoader, now: new Date(2026, 10, 6) })
    expect(katexLoader).toHaveBeenCalledTimes(1)
    expect(html).toContain('<h1 class="doc-title">Projekt</h1>')
    expect(html).toContain('2 Notizen')
    expect(html).toContain('href="#note-0"')
    expect(html).toContain('href="#note-1"')
    expect(html).toContain('<section id="note-0" class="folder-note">')
    expect(html).toContain('<section id="note-1" class="folder-note">')
    expect(html).toContain('<h1 class="doc-title">OhneTitel</h1>')
    expect(html).toContain('<div class="doc-folder">Kapitel</div>')
    expect(html).toContain('<a href="#note-1">Kapitel</a>')
    expect(html).toContain('<span class="note-link">Aussen</span>')
    expect(html).toContain('href="#fn-n0-1"')
    expect(html).toContain('id="fn-n0-1"')
    expect(html).toContain('href="#fn-n1-1"')
    expect(html).toContain('id="fn-n1-1"')
    expect(html).toContain('break-before: page')
    expect(html.split('.katex { display: inline; }')).toHaveLength(2)
  })

  it('rejects folders exceeding MAX_MERGED_PDF_NOTES with a German message recommending HTML export', () => {
    const notes = Array.from({ length: MAX_MERGED_PDF_NOTES + 1 }, (_, i) =>
      makeNote({ path: `Big/N${i}.md`, title: `N${i}`, body: 'x' })
    )
    const snapshot: FolderSnapshot = {
      folderRel: 'Big',
      folderName: 'Big',
      notes,
      allNotePaths: notes.map((n) => n.path)
    }
    expect(() => buildMergedFolderPdfHtml(snapshot, { katexCss: '' })).toThrow(/HTML exportieren/)
  })
})
