// Folder export pipeline: HTML directory tree with link rewriting, and single merged A4 PDF HTML builder.
import { mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { NoteData } from '../shared/api'
import { createNoteIndex, noteHref, resolveLink } from '../shared/links'
import { atomicWrite } from './atomic'
import { BASE_CSS, escapeHtml, exportNoteToHtml, renderNoteBody } from './export-html'
import { sanitizeName, uniqueName } from './filenames'
import { loadKatexCss } from './katex-assets'
import type { FolderSnapshot } from './vault'

export const MAX_MERGED_PDF_NOTES = 250
export const MAX_MERGED_PDF_HTML_BYTES = 128 * 1024 * 1024

export interface FolderHtmlPlan {
  /** Vault-relative note path -> export-relative `.html` path using `/`. */
  byNotePath: Map<string, string>
  /** Root table-of-contents file: `index.html`, or `_index.html` / `_index (2).html` ... on conflict. */
  indexRel: string
}

export interface FolderExportOptions {
  resolveImage?: (notePath: string, src: string) => { mime: string; data: Buffer } | null
  katexCss?: string | (() => string)
  mermaidSvgs?: ReadonlyMap<string, string>
  now?: Date
}

export interface FolderHtmlExportResult {
  exportRootDir: string
  indexPath: string
  noteCount: number
}

const FOLDER_EXTRA_CSS = `
.folder-cover {
  padding-bottom: 20px;
  margin-bottom: 24px;
  border-bottom: 1px solid var(--border);
}
.folder-meta { color: var(--text-muted); font-size: 13px; margin-top: 6px; }
.folder-toc h2 {
  font-family: var(--font-display);
  font-size: 16px;
  font-weight: 650;
  color: var(--text-muted);
  margin: 0 0 12px;
}
.toc-group + .toc-group { margin-top: 14px; }
.toc-folder {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-muted);
  margin: 0 0 4px;
}
.toc-list { list-style: none; margin: 0; padding: 0; }
.toc-list li { margin: 3px 0; }
.toc-list a {
  color: var(--accent);
  text-decoration: underline;
  text-decoration-color: var(--link-underline);
  text-underline-offset: 2px;
}
.doc-folder {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.folder-note {
  margin-top: 48px;
  padding-top: 28px;
  border-top: 1px solid var(--border);
}
@media print {
  @page { size: A4; margin: 20mm 18mm 22mm; }
  .folder-note {
    margin-top: 0;
    padding-top: 0;
    border-top: none;
    break-before: page;
    page-break-before: always;
  }
}
`

function formatGermanDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

function noteCountLabel(n: number): string {
  return n === 1 ? '1 Notiz' : `${n} Notizen`
}

function noteDisplayTitle(note: NoteData): string {
  return note.title.trim() || basename(note.path.replace(/\\/g, '/'), '.md') || 'Unbenannt'
}

function relativeInFolder(notePath: string, folderRel: string): string {
  const norm = notePath.replace(/\\/g, '/')
  const prefix = folderRel ? folderRel.replace(/\\/g, '/').replace(/\/+$/, '') + '/' : ''
  if (prefix && norm.toLowerCase().startsWith(prefix.toLowerCase())) {
    return norm.slice(prefix.length)
  }
  return norm
}

function relativeFolderOf(notePath: string, folderRel: string): string {
  const rel = relativeInFolder(notePath, folderRel)
  const idx = rel.lastIndexOf('/')
  return idx < 0 ? '' : rel.slice(0, idx)
}

function isInsideDir(rootReal: string, candidate: string): boolean {
  const prefix = rootReal.endsWith(sep) ? rootReal : rootReal + sep
  if (process.platform === 'win32') {
    const lowRoot = rootReal.toLowerCase()
    const lowCand = candidate.toLowerCase()
    return lowCand === lowRoot || lowCand.startsWith(prefix.toLowerCase())
  }
  return candidate === rootReal || candidate.startsWith(prefix)
}

export function resolveCanonicalPath(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    try {
      return join(realpathSync(dirname(p)), basename(p))
    } catch {
      return resolve(p)
    }
  }
}

export function isInsideOrSamePath(targetPath: string, vaultRoot: string): boolean {
  const realVault = resolveCanonicalPath(vaultRoot)
  const realTarget = resolveCanonicalPath(targetPath)
  return isInsideDir(realVault, realTarget)
}

/**
 * Pure planner mapping vault-relative note paths to sanitized, collision-free `.html` paths
 * inside the exported folder tree, and choosing a collision-free root TOC filename
 * (`index.html`, or `_index.html`, `_index (2).html`, ...).
 */
export function planFolderHtmlPaths(noteRels: readonly string[], folderRel: string): FolderHtmlPlan {
  const byNotePath = new Map<string, string>()
  const takenByDir = new Map<string, Set<string>>()

  for (const noteRel of noteRels) {
    const relInFolder = relativeInFolder(noteRel, folderRel)
    const segs = relInFolder.split('/').filter(Boolean)
    const dirSegs = segs.slice(0, -1).map((s) => sanitizeName(s, 'Ordner'))
    const rawFile = segs[segs.length - 1] ?? 'Unbenannt.md'
    const stem = rawFile.replace(/\.md$/i, '')
    const base = sanitizeName(stem, 'Unbenannt')

    const dirRel = dirSegs.join('/')
    const dirKey = dirRel.toLowerCase()
    let taken = takenByDir.get(dirKey)
    if (!taken) {
      taken = new Set<string>()
      takenByDir.set(dirKey, taken)
    }

    let fileName = `${base}.html`
    for (let i = 2; taken.has(fileName.toLowerCase()); i++) {
      fileName = `${base} (${i}).html`
    }
    taken.add(fileName.toLowerCase())

    const htmlRel = dirRel ? `${dirRel}/${fileName}` : fileName
    byNotePath.set(noteRel, htmlRel)
  }

  const rootTaken = takenByDir.get('')
  let indexRel = 'index.html'
  if (rootTaken?.has(indexRel.toLowerCase())) {
    indexRel = '_index.html'
    for (let i = 2; rootTaken.has(indexRel.toLowerCase()); i++) {
      indexRel = `_index (${i}).html`
    }
  }
  return { byNotePath, indexRel }
}

function renderTocGroups(entries: { title: string; folder: string; href: string }[]): string {
  const groups: { folder: string; items: { title: string; href: string }[] }[] = []
  for (const entry of entries) {
    const last = groups[groups.length - 1]
    if (last && last.folder === entry.folder) {
      last.items.push({ title: entry.title, href: entry.href })
    } else {
      groups.push({ folder: entry.folder, items: [{ title: entry.title, href: entry.href }] })
    }
  }
  return groups
    .map((g) => {
      const heading = g.folder ? `<div class="toc-folder">${escapeHtml(g.folder)}</div>` : ''
      const items = g.items
        .map((it) => `<li><a href="${escapeHtml(it.href)}">${escapeHtml(it.title)}</a></li>`)
        .join('\n')
      return `<div class="toc-group">${heading}<ul class="toc-list">\n${items}\n</ul></div>`
    })
    .join('\n')
}

export function exportFolderToHtmlTree(
  snapshot: FolderSnapshot,
  parentDir: string,
  options: FolderExportOptions = {}
): FolderHtmlExportResult {
  const exportDirName = uniqueName(parentDir, `${sanitizeName(snapshot.folderName, 'Notizen')}-export`, '')
  const exportRootDir = join(parentDir, exportDirName)
  mkdirSync(exportRootDir, { recursive: true })
  const realExportRoot = realpathSync(exportRootDir)
  const rootPrefix = realExportRoot.endsWith(sep) ? realExportRoot : realExportRoot + sep

  const safeWrite = (relPath: string, content: string): void => {
    const target = resolve(realExportRoot, ...relPath.split('/'))
    const targetOk =
      process.platform === 'win32'
        ? target.toLowerCase().startsWith(rootPrefix.toLowerCase())
        : target.startsWith(rootPrefix)
    if (!targetOk) throw new Error('Ungültiger Export-Zielpfad')
    const targetDir = dirname(target)
    mkdirSync(targetDir, { recursive: true })
    if (!isInsideDir(realExportRoot, realpathSync(targetDir))) {
      throw new Error('Ungültiger Export-Zielpfad')
    }
    atomicWrite(target, content)
  }

  const vaultIndex = createNoteIndex(snapshot.allNotePaths)
  const plan = planFolderHtmlPaths(
    snapshot.notes.map((n) => n.path),
    snapshot.folderRel
  )

  let cachedKatexCss: string | undefined
  const getKatexCss = (): string => {
    if (cachedKatexCss === undefined) {
      cachedKatexCss =
        typeof options.katexCss === 'function' ? options.katexCss() : (options.katexCss ?? loadKatexCss())
    }
    return cachedKatexCss
  }

  const tocEntries: { title: string; folder: string; href: string }[] = []

  for (const note of snapshot.notes) {
    const fromHtmlRel = plan.byNotePath.get(note.path)!
    const html = exportNoteToHtml(note, {
      forPdf: false,
      resolveImage: (src) => options.resolveImage?.(note.path, src) ?? null,
      katexCss: getKatexCss,
      mermaidSvgs: options.mermaidSvgs,
      resolveNoteLink: (href) => {
        const target = resolveLink(href, note.path, vaultIndex)
        if (target.kind !== 'note') return null
        const targetHtmlRel = plan.byNotePath.get(target.path)
        if (!targetHtmlRel) return null
        return noteHref(fromHtmlRel, targetHtmlRel, target.fragment)
      }
    })
    safeWrite(fromHtmlRel, html)
    tocEntries.push({
      title: noteDisplayTitle(note),
      folder: relativeFolderOf(note.path, snapshot.folderRel),
      href: noteHref(plan.indexRel, fromHtmlRel)
    })
  }

  const now = options.now ?? new Date()
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"
  const indexHtml = `<!doctype html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${escapeHtml(snapshot.folderName)}</title>
<style>${BASE_CSS}${FOLDER_EXTRA_CSS}</style>
</head>
<body>
<main class="doc-page">
<header class="folder-cover">
<h1 class="doc-title">${escapeHtml(snapshot.folderName)}</h1>
<div class="folder-meta">${escapeHtml(noteCountLabel(snapshot.notes.length))} · Exportiert am ${escapeHtml(formatGermanDate(now))}</div>
</header>
<nav class="folder-toc">
<h2>Inhalt</h2>
${renderTocGroups(tocEntries)}
</nav>
</main>
</body>
</html>
`
  safeWrite(plan.indexRel, indexHtml)

  return {
    exportRootDir,
    indexPath: join(exportRootDir, plan.indexRel),
    noteCount: snapshot.notes.length
  }
}

export function buildMergedFolderPdfHtml(snapshot: FolderSnapshot, options: FolderExportOptions = {}): string {
  if (snapshot.notes.length > MAX_MERGED_PDF_NOTES) {
    throw new Error(
      `Dieser Ordner enthält ${snapshot.notes.length} Notizen (maximal ${MAX_MERGED_PDF_NOTES} für ein einzelnes PDF). Bitte nutze stattdessen „Als HTML exportieren …“.`
    )
  }

  const vaultIndex = createNoteIndex(snapshot.allNotePaths)
  const anchorByNotePath = new Map<string, string>()
  for (let i = 0; i < snapshot.notes.length; i++) {
    anchorByNotePath.set(snapshot.notes[i].path, `#note-${i}`)
  }

  let anyMath = false
  let runningBytes = 0
  const tocEntries: { title: string; folder: string; href: string }[] = []
  const sections: string[] = []

  for (let i = 0; i < snapshot.notes.length; i++) {
    const note = snapshot.notes[i]
    const rendered = renderNoteBody(note, {
      forPdf: true,
      footnotePrefix: `n${i}-`,
      resolveImage: (src) => options.resolveImage?.(note.path, src) ?? null,
      mermaidSvgs: options.mermaidSvgs,
      resolveNoteLink: (href) => {
        const target = resolveLink(href, note.path, vaultIndex)
        if (target.kind !== 'note') return null
        return anchorByNotePath.get(target.path) ?? null
      }
    })
    if (rendered.hasMath) anyMath = true

    const displayTitle = noteDisplayTitle(note)
    const relFolder = relativeFolderOf(note.path, snapshot.folderRel)
    const folderHtml = relFolder ? `<div class="doc-folder">${escapeHtml(relFolder)}</div>` : ''
    const metaHtml = rendered.meta ? `<div class="doc-meta">${escapeHtml(rendered.meta)}</div>` : ''
    const sectionHtml = `<section id="note-${i}" class="folder-note">
<header class="doc-header">${folderHtml}<h1 class="doc-title">${escapeHtml(displayTitle)}</h1>${metaHtml}</header>
<article class="doc-body">${rendered.bodyHtml}</article>
</section>`

    runningBytes += Buffer.byteLength(sectionHtml, 'utf8')
    if (runningBytes > MAX_MERGED_PDF_HTML_BYTES) {
      throw new Error(
        'Das gemeinsame PDF überschreitet die maximale Grösse (128 MB). Bitte nutze stattdessen „Als HTML exportieren …“.'
      )
    }
    sections.push(sectionHtml)
    tocEntries.push({ title: displayTitle, folder: relFolder, href: `#note-${i}` })
  }

  const katexStyle = anyMath
    ? `<style>${typeof options.katexCss === 'function' ? options.katexCss() : (options.katexCss ?? loadKatexCss())}</style>`
    : ''
  const now = options.now ?? new Date()
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"

  const fullHtml = `<!doctype html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${escapeHtml(snapshot.folderName)}</title>
${katexStyle}
<style>${BASE_CSS}${FOLDER_EXTRA_CSS}</style>
</head>
<body>
<main class="doc-page">
<header class="folder-cover">
<h1 class="doc-title">${escapeHtml(snapshot.folderName)}</h1>
<div class="folder-meta">${escapeHtml(noteCountLabel(snapshot.notes.length))} · Exportiert am ${escapeHtml(formatGermanDate(now))}</div>
</header>
<nav class="folder-toc">
<h2>Inhalt</h2>
${renderTocGroups(tocEntries)}
</nav>
${sections.join('\n')}
</main>
</body>
</html>
`

  if (Buffer.byteLength(fullHtml, 'utf8') > MAX_MERGED_PDF_HTML_BYTES) {
    throw new Error(
      'Das gemeinsame PDF überschreitet die maximale Grösse (128 MB). Bitte nutze stattdessen „Als HTML exportieren …“.'
    )
  }
  return fullHtml
}
