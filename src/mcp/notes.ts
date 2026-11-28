// Tool logic for the MCP server (read and write), plus the path rules every tool shares.
// Plain functions over the Electron-free Vault; the MCP wiring lives elsewhere.
import { readdirSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { ASSET_DIR } from '../shared/api'
import { GLOBAL_LABEL, entryText } from '../shared/dump'
import { DumpIndex, buildChooser, comparePaths } from '../main/dump-lists'
import { sanitizeName } from '../main/filenames'
import type { Vault } from '../main/vault'
import { ToolError } from './errors'

export { ToolError } from './errors'

/** Key and label of the global dump list (exists or not). */
export const GLOBAL_LIST = GLOBAL_LABEL

const isMd = (name: string): boolean => name.toLowerCase().endsWith('.md')
/** Same hidden rule as the vault's tree walk, but case-insensitive for `_assets`. */
const isHidden = (name: string): boolean => name.startsWith('.') || name.toLowerCase() === ASSET_DIR

/** Vault-relative, '/'-separated, no leading/trailing '/'. Throws ToolError for hidden segments, '..' escapes and absolute paths. */
export function cleanRel(input: string): string {
  if (input.includes('\0')) throw new ToolError(`Invalid path: ${input}`)
  const unified = input.replace(/\\/g, '/')
  if (/^[A-Za-z]:/.test(unified)) throw new ToolError(`Absolute paths are not allowed: ${input}`)
  // ':' anywhere else would address an NTFS alternate data stream.
  if (unified.includes(':')) throw new ToolError(`Invalid path: ${input}`)
  const segments = unified.split('/').filter((s) => s !== '')
  for (const s of segments) {
    if (s === '..') throw new ToolError(`Path must stay inside the vault: ${input}`)
    if (isHidden(s)) throw new ToolError(`Hidden paths are not allowed: ${input}`)
  }
  return segments.join('/')
}

/** Matches each segment against its parent's entries (exact first, then case-insensitive). Null if not found. */
function resolveOnDisk(vault: Vault, rel: string, kind: 'file' | 'folder'): string | null {
  const segments = rel ? rel.split('/') : []
  const found: string[] = []
  let dir = vault.root
  for (let i = 0; i < segments.length; i++) {
    const wantFile = kind === 'file' && i === segments.length - 1
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return null
    }
    const fits = (e: Dirent): boolean => !e.isSymbolicLink() && (wantFile ? e.isFile() : e.isDirectory())
    const seg = segments[i]
    const hit =
      entries.find((e) => e.name === seg && fits(e)) ??
      entries.find((e) => e.name.toLowerCase() === seg.toLowerCase() && fits(e))
    if (!hit) return null
    found.push(hit.name)
    dir = join(dir, hit.name)
  }
  if (kind === 'folder' && segments.length === 0) {
    try {
      readdirSync(dir)
    } catch {
      return null
    }
  }
  return found.join('/')
}

/** cleanRel + must end in .md + existing file; returns the path with the on-disk casing. */
export function notePath(vault: Vault, input: string): string {
  const rel = cleanRel(input)
  if (!rel) throw new ToolError('A note path is required')
  if (!isMd(rel)) throw new ToolError(`Not a Markdown note: ${input}`)
  const onDisk = resolveOnDisk(vault, rel, 'file')
  if (onDisk === null) throw new ToolError(`Note not found: ${input}`)
  return onDisk
}

export interface FolderListing {
  path: string
  folders: string[]
  notes: { path: string; title: string }[]
}

/** Direct children of a folder in tree order; title = file name without .md. */
export function listFolder(vault: Vault, folder: string): FolderListing {
  const rel = resolveOnDisk(vault, cleanRel(folder), 'folder')
  if (rel === null) throw new ToolError(`Folder not found: ${folder}`)
  const child = (name: string): string => (rel ? `${rel}/${name}` : name)
  const folders: string[] = []
  const notes: string[] = [] // file names
  for (const e of readdirSync(join(vault.root, ...(rel ? rel.split('/') : [])), { withFileTypes: true })) {
    if (isHidden(e.name) || e.isSymbolicLink()) continue
    if (e.isDirectory()) folders.push(e.name)
    else if (e.isFile() && isMd(e.name)) notes.push(e.name)
  }
  const title = (name: string): string => name.slice(0, -3)
  folders.sort(comparePaths)
  notes.sort((a, b) => comparePaths(title(a), title(b)))
  return {
    path: rel,
    folders: folders.map(child),
    notes: notes.map((name) => ({ path: child(name), title: title(name) }))
  }
}

export interface SearchResult {
  hits: { path: string; title: string; snippet: string }[]
}

const SEARCH_DEFAULT = 20
const SEARCH_MAX = 50

/** Title matches first, then body matches. limit defaults to 20 and is clamped to 1..50. */
export function searchNotes(vault: Vault, query: string, limit = SEARCH_DEFAULT): SearchResult {
  if (!query.trim()) throw new ToolError('Search query must not be empty')
  const n = Number.isFinite(limit) ? Math.min(SEARCH_MAX, Math.max(1, Math.floor(limit))) : SEARCH_DEFAULT
  // The vault hides `_assets` only in lower case; apply the same rule as cleanRel.
  const visible = vault.search(query).filter((h) => !h.path.split('/').some(isHidden))
  return { hits: visible.slice(0, n) }
}

export interface NoteView {
  path: string
  id: string
  title: string
  created: string
  updated: string
  dump?: 'global' | 'project'
  body: string
}

/** Metadata and body (without frontmatter). Path rules apply before the file is read. */
export function readNote(vault: Vault, path: string): NoteView {
  const n = vault.readNote(notePath(vault, path))
  return {
    path: n.path,
    id: n.id,
    title: n.title,
    created: n.created,
    updated: n.updated,
    ...(n.dump ? { dump: n.dump } : {}),
    body: n.body
  }
}

export interface DumpListView {
  key: string
  label: string
  path: string | null
  title: string
  kind: 'global' | 'project'
}

/** Allgemein first (path null if the note does not exist yet), then project lists in chooser order. */
export function listDumpLists(vault: Vault): { lists: DumpListView[] } {
  const index = new DumpIndex(vault)
  index.rescan()
  const files = index.lists()
  const global = index.global()
  const byPath = new Map(files.map((f) => [f.path, f]))
  const projects: DumpListView[] = []
  for (const option of buildChooser(files, []).slice(1)) {
    const f = byPath.get(option.key)
    if (f) projects.push({ key: option.key, label: option.label, path: f.path, title: f.title, kind: 'project' })
  }
  return {
    lists: [
      { key: GLOBAL_LIST, label: GLOBAL_LABEL, path: global?.path ?? null, title: global?.title ?? GLOBAL_LABEL, kind: 'global' },
      ...projects
    ]
  }
}

/** Appends `- [ ] text` to a dump list. '' or 'Allgemein' (any case) = the global list, created if missing. */
export function appendToDumpList(vault: Vault, list: string, text: string): { path: string; entry: string } {
  const t = entryText(text)
  if (!t) throw new ToolError('The entry is empty.')
  let path: string
  const key = list.trim()
  if (key === '' || key.toLowerCase() === GLOBAL_LIST.toLowerCase()) {
    const index = new DumpIndex(vault)
    index.rescan()
    path = index.global()?.path ?? vault.createGlobalDumpList()
  } else {
    path = notePath(vault, list)
    if (vault.readDumpInfo(path) === null) throw new ToolError(`${path} is not a dump list. Use list_dump_lists.`)
  }
  const saved = vault.appendDumpEntry(path, t)
  return { path: saved.path, entry: `- [ ] ${t}` }
}

/**
 * Walks the existing prefix of a folder path before anything is written. Refuses links (symlinks, junctions)
 * and files on the way; returns the existing part in on-disk casing plus the missing segments as given.
 * Missing segments must survive sanitizeName unchanged, otherwise ToolError.
 */
function writableFolder(vault: Vault, rel: string): string {
  const segments = rel ? rel.split('/') : []
  const out: string[] = []
  let dir = vault.root
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      throw new ToolError(`Folder not readable: ${rel}`)
    }
    const hit =
      entries.find((e) => e.name === seg) ?? entries.find((e) => e.name.toLowerCase() === seg.toLowerCase())
    if (!hit) {
      // New folders must already be valid Windows names: reject, never rename (Explorer cannot open "CON" or "Misc.").
      const missing = segments.slice(i)
      for (const m of missing) if (sanitizeName(m, '') !== m) throw new ToolError(`Invalid folder name: ${m}`)
      return [...out, ...missing].join('/')
    }
    if (hit.isSymbolicLink()) throw new ToolError(`Linked folders are not allowed: ${rel}`)
    if (!hit.isDirectory()) throw new ToolError(`${rel} is a file, not a folder.`)
    out.push(hit.name)
    dir = join(dir, hit.name)
  }
  return out.join('/')
}

/** Creates a note in a folder (created if missing). The title is kept as given; the file name is sanitized. */
export function createNote(vault: Vault, folder: string, title: string, body?: string): { path: string; id: string } {
  // The app's title field is one line: collapse line breaks and tabs like dump entries do.
  const name = title.replace(/\s+/g, ' ').trim()
  if (!name) throw new ToolError('The title is empty.')
  const rel = writableFolder(vault, cleanRel(folder))
  return vault.createNoteWithContent(rel, name, body ?? '')
}
