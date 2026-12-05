// Der Notizordner ("Vault"): alle Dateioperationen an einem Ort.
// Bewusst ohne Electron-Abhängigkeit, damit er direkt getestet werden kann.
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Document } from 'yaml'
import {
  ASSET_DIR,
  INBOX_DIR,
  META_DIR,
  TEMPLATE_DIR,
  type CreatedDumpList,
  type CreatedNote,
  type LinkUpdateResult,
  type NoteData,
  type NoteRef,
  type SaveRequest,
  type SaveResult,
  type SearchHit,
  type TidyApplyRequest,
  type TreeNode
} from '../shared/api'
import {
  appendEntry,
  dumpKindOf,
  entryText,
  joinDumpBody,
  normalizeOpenText,
  splitDumpBody,
  type DumpKind
} from '../shared/dump'
import { mapPath, planRewrite, rewriteLinks, type LinkChange } from '../shared/link-rewrite'
import {
  compareSearchScores,
  extractSnippet,
  scoreSearchCandidate,
  tokenizeQuery,
  type SearchScore
} from '../shared/search-match'
import { atomicWrite, withRetry } from './atomic'
import { sanitizeAssetName, sanitizeName, uniqueName } from './filenames'
import {
  extractTitleAndBodyFast,
  frontmatterBlock,
  getStr,
  localIso,
  newId,
  parseNote,
  serializeNote,
  setFields,
  setUpdatedLine,
  splitFrontmatter
} from './frontmatter'

export class VaultError extends Error {}

export interface DumpListFile {
  path: string
  title: string
  kind: DumpKind
}

export interface DumpTidyTarget {
  path: string
  id: string
  title: string
  kind: DumpKind
  body: string
  open: string
  done: string
  baseHash: string
}

export interface FolderSnapshot {
  folderRel: string
  folderName: string
  notes: NoteData[]
  allNotePaths: string[]
}

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp'
}
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const HISTORY_KEEP = 20
const HISTORY_INTERVAL_MS = 5 * 60_000
const SCHEMA_VERSION = 1

const DEFAULT_TEMPLATES: Record<string, string> = {
  Meeting:
    '---\ntitle: "Meeting {{date}}"\n---\n\n**Teilnehmende:** \n\n## Agenda\n\n- {{cursor}}\n\n## Notizen\n\n## Nächste Schritte\n\n- [ ] \n',
  Tagesnotiz: '---\ntitle: "{{date}}"\n---\n\n## Fokus heute\n\n- [ ] {{cursor}}\n\n## Notizen\n'
}

const isMd = (name: string) => name.toLowerCase().endsWith('.md')
const DUMP_PREFIX_BYTES = 8192

/** First `bytes` bytes of a file as text (a cut multi-byte character at the end is harmless here). */
function readPrefix(file: string, bytes: number): { text: string; partial: boolean } {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const n = readSync(fd, buf, 0, bytes, 0)
    return { text: buf.toString('utf8', 0, n), partial: n === bytes }
  } finally {
    closeSync(fd)
  }
}

const isHidden = (name: string) => name.startsWith('.') || name.toLowerCase() === ASSET_DIR
const key = (abs: string) => abs.toLowerCase()
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

function isInsideRealRoot(root: string, file: string): boolean {
  const realRoot = realpathSync(root)
  const realFile = realpathSync(file)
  const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep
  return process.platform === 'win32'
    ? realFile.toLowerCase().startsWith(prefix.toLowerCase())
    : realFile.startsWith(prefix)
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export function fillPlaceholders(text: string, title = '', d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return text
    .replace(/\{\{date\}\}/g, `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`)
    .replace(/\{\{time\}\}/g, `${p(d.getHours())}:${p(d.getMinutes())}`)
    .replace(/\{\{title\}\}/g, title)
}

export class Vault {
  readonly root: string
  /** Letzter Inhalt, den die App gelesen/geschrieben hat – zum Erkennen externer Änderungen. */
  private known = new Map<string, string>()
  private lastSnapshot = new Map<string, number>()

  constructor(
    root: string,
    private trashFn: (abs: string) => Promise<void>,
    opts: { init?: boolean } = {}
  ) {
    this.root = resolve(root)
    if (opts.init ?? true) this.init()
  }

  private init(): void {
    mkdirSync(this.root, { recursive: true })
    mkdirSync(join(this.root, INBOX_DIR), { recursive: true })
    const tpl = join(this.root, TEMPLATE_DIR)
    if (!existsSync(tpl)) {
      mkdirSync(tpl, { recursive: true })
      for (const [name, text] of Object.entries(DEFAULT_TEMPLATES)) atomicWrite(join(tpl, name + '.md'), text)
    }
  }

  // ---------- Pfade ----------

  abs(rel: string): string {
    const p = resolve(this.root, ...rel.split('/').filter(Boolean))
    const r = relative(this.root, p)
    if (r.startsWith('..') || isAbsolute(r)) throw new VaultError('Pfad liegt ausserhalb des Notizordners')
    return p
  }

  rel(abs: string): string {
    return relative(this.root, abs).split(sep).join('/')
  }

  private rekey(oldAbs: string, newAbs: string): void {
    const o = key(oldAbs)
    for (const [k, v] of [...this.known]) {
      if (k === o || k.startsWith(o + sep)) {
        this.known.delete(k)
        this.known.set(key(newAbs) + k.slice(o.length), v)
      }
    }
  }

  // ---------- Baum ----------

  listTree(): TreeNode {
    return this.walk(this.root, '')
  }

  private walk(absDir: string, relDir: string): TreeNode {
    const folders: TreeNode[] = []
    const notes: TreeNode[] = []
    for (const e of readdirSync(absDir, { withFileTypes: true })) {
      if (isHidden(e.name) || e.isSymbolicLink()) continue
      const rel = relDir ? `${relDir}/${e.name}` : e.name
      if (e.isDirectory()) folders.push(this.walk(join(absDir, e.name), rel))
      else if (e.isFile() && isMd(e.name)) notes.push({ type: 'note', name: e.name.slice(0, -3), path: rel })
    }
    folders.sort((a, b) => collator.compare(a.name, b.name))
    notes.sort((a, b) => collator.compare(a.name, b.name))
    return { type: 'folder', name: relDir ? basename(absDir) : 'Notizen', path: relDir, children: [...folders, ...notes] }
  }

  /** Alle Notizdateien (absolut), optional inkl. versteckter Ordner wie .templates */
  private allNotes(dir = this.root, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (isHidden(e.name) || e.isSymbolicLink()) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) this.allNotes(p, out)
      else if (e.isFile() && isMd(e.name)) out.push(p)
    }
    return out
  }

  // ---------- Lesen / Schreiben ----------

  private toNoteData(file: string, rel: string, text: string): { data: NoteData; id: string } {
    const { doc, body } = parseNote(text)
    const id = getStr(doc, 'id')
    const st = statSync(file)
    return {
      id,
      data: {
        path: rel,
        id,
        // Leerer Titel bleibt leer (neue Notiz); ohne Titel-Feld (fremde Datei) gilt der Dateiname
        title: doc.has('title') ? getStr(doc, 'title') : basename(file, extname(file)),
        created: getStr(doc, 'created') || localIso(st.birthtime),
        updated: getStr(doc, 'updated') || localIso(st.mtime),
        body,
        dump: dumpKindOf(doc.get('dump')) ?? undefined
      }
    }
  }

  readNote(rel: string): NoteData {
    const file = this.abs(rel)
    const text = readFileSync(file, 'utf8')
    const { data, id } = this.toNoteData(file, rel, text)
    const prev = this.known.get(key(file))
    if (prev !== undefined && prev !== text) this.snapshot(id, text, rel)
    this.known.set(key(file), text)
    return data
  }

  /** Read-only note snapshot for export. Rejects hidden/template/symlink paths and never mutates `known`. */
  readNoteSnapshot(rel: string): NoteData {
    const file = this.verifiedNotePath(rel)
    const text = readFileSync(file, 'utf8')
    return this.toNoteData(file, this.rel(file), text).data
  }

  /**
   * Read-only folder snapshot for folder export.
   * Deterministic German-collated book order (direct notes before subfolders), omits empty subfolders,
   * excludes hidden/template/symlink entries, and never mutates `known`.
   */
  readFolderSnapshot(folderRel: string): FolderSnapshot {
    const absDir = this.verifiedFolderPath(folderRel)
    const normRel = this.rel(absDir)
    const notes: NoteData[] = []

    const collect = (dir: string, relDir: string): void => {
      const noteEntries: string[] = []
      const folderEntries: string[] = []
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (isHidden(e.name) || e.isSymbolicLink()) continue
        if (e.isFile() && isMd(e.name)) noteEntries.push(e.name)
        else if (e.isDirectory()) folderEntries.push(e.name)
      }
      noteEntries.sort((a, b) => collator.compare(a.slice(0, -3), b.slice(0, -3)))
      folderEntries.sort((a, b) => collator.compare(a, b))
      for (const name of noteEntries) {
        const rel = relDir ? `${relDir}/${name}` : name
        notes.push(this.readNoteSnapshot(rel))
      }
      for (const name of folderEntries) {
        const rel = relDir ? `${relDir}/${name}` : name
        const subAbs = join(dir, name)
        if (!isInsideRealRoot(this.root, subAbs)) continue
        collect(subAbs, rel)
      }
    }

    collect(absDir, normRel)
    return {
      folderRel: normRel,
      folderName: normRel ? basename(absDir) : 'Notizen',
      notes,
      allNotePaths: this.notePaths()
    }
  }

  saveNote(req: SaveRequest): SaveResult {
    let file = this.abs(req.path)
    // Datei extern verschoben? Über die feste ID wiederfinden statt eine Kopie anzulegen.
    if (!existsSync(file) && req.id) {
      const found = this.findById(req.id)
      if (found) file = this.abs(found)
    }

    const existed = existsSync(file)
    const text = existed ? readFileSync(file, 'utf8') : ''
    const parsed = existed ? parseNote(text) : { doc: new Document({}), body: '' }
    const doc = parsed.doc
    const id = getStr(doc, 'id') || req.id || newId()

    if (
      existed &&
      getStr(doc, 'id') &&
      parsed.body.trimEnd() === req.body.trimEnd() &&
      getStr(doc, 'title') === req.title
    ) {
      return { path: this.rel(file), id, updated: getStr(doc, 'updated') }
    }

    if (existed) this.snapshotIfNeeded(file, id, text)

    const now = localIso()
    const fields: Record<string, string | number> = { id, title: req.title }
    if (!getStr(doc, 'created')) fields.created = existed ? localIso(statSync(file).birthtime) : now
    fields.updated = now
    if (!getStr(doc, 'schema')) fields.schema = SCHEMA_VERSION
    setFields(doc, fields)

    const out = serializeNote(doc, req.body)
    atomicWrite(file, out)
    this.known.set(key(file), out)
    return { path: this.rel(file), id, updated: now }
  }

  /**
   * Speichert den Titel, benennt die Datei passend um und schreibt Links in anderen Notizen um.
   * `previousTitle` = Titel, mit dem die Links geschrieben wurden (der Tab kann den neuen schon gespeichert haben).
   */
  setTitle(rel: string, title: string, previousTitle?: string): LinkUpdateResult {
    const note = this.readNote(rel)
    const oldTitle = previousTitle ?? note.title
    const oldPaths = this.allNotes().map((p) => this.rel(p))
    const saved = this.saveNote({ path: rel, id: note.id, title, body: note.body })
    const current = this.abs(saved.path)
    const dir = dirname(current)
    const name = uniqueName(dir, sanitizeName(title), '.md', basename(current))
    let newRel = saved.path
    const moves: LinkChange['moves'] = []
    if (name !== basename(current)) {
      const target = join(dir, name)
      withRetry(() => renameSync(current, target))
      this.rekey(current, target)
      newRel = this.rel(target)
      moves.push({ from: saved.path, to: newRel })
    }
    const change: LinkChange = { moves }
    if (oldTitle !== title) change.title = { path: saved.path, from: oldTitle, to: title }
    return { path: newRel, change, ...this.updateLinks(oldPaths, change) }
  }

  createNote(folderRel: string, template?: string, now = new Date()): CreatedNote {
    const dir = this.abs(folderRel)
    mkdirSync(dir, { recursive: true })
    let title = ''
    let body = ''
    if (template) {
      const tplFile = join(this.root, TEMPLATE_DIR, template + '.md')
      if (existsSync(tplFile)) {
        const tpl = parseNote(readFileSync(tplFile, 'utf8'))
        title = fillPlaceholders(getStr(tpl.doc, 'title'), '', now)
        body = fillPlaceholders(tpl.body, title, now)
      }
    }
    const isoNow = localIso()
    const file = this.writeNewNote(
      dir,
      sanitizeName(title || 'Unbenannt'),
      { id: newId(), title, created: isoNow, updated: isoNow, ...(template ? { template } : {}), schema: SCHEMA_VERSION },
      body
    )
    return { path: this.rel(file), hasCursor: body.includes('{{cursor}}') }
  }

  /** Finds today's note (DD.MM.YYYY or YYYY-MM-DD by filename or title), or creates one in Inbox. */
  findOrCreateToday(now = new Date()): CreatedNote & { created: boolean } {
    const p = (n: number) => String(n).padStart(2, '0')
    const deDate = `${p(now.getDate())}.${p(now.getMonth() + 1)}.${now.getFullYear()}`
    const isoDate = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
    const matchesDate = (v: string): boolean => v === deDate || v === isoDate

    const entries = this.allNotes()
      .map((abs) => ({ abs, rel: this.rel(abs) }))
      .sort((a, b) => collator.compare(a.rel, b.rel))

    const inboxPrefix = `${INBOX_DIR}/`.toLowerCase()
    const prioritized = [
      ...entries.filter((e) => e.rel.toLowerCase().startsWith(inboxPrefix)),
      ...entries.filter((e) => !e.rel.toLowerCase().startsWith(inboxPrefix))
    ]

    for (const e of prioritized) {
      if (matchesDate(basename(e.rel, extname(e.rel)))) {
        return { path: e.rel, hasCursor: false, created: false }
      }
    }
    for (const e of prioritized) {
      try {
        const stem = basename(e.rel, extname(e.rel))
        const { title } = extractTitleAndBodyFast(readFileSync(e.abs, 'utf8'), stem)
        if (matchesDate(title.trim())) {
          return { path: e.rel, hasCursor: false, created: false }
        }
      } catch {
        /* ignore unreadable note */
      }
    }

    const tplFile = join(this.root, TEMPLATE_DIR, 'Tagesnotiz.md')
    if (existsSync(tplFile)) {
      const note = this.createNote(INBOX_DIR, 'Tagesnotiz', now)
      return { ...note, created: true }
    }
    const created = this.createNoteWithContent(INBOX_DIR, deDate, '')
    return { path: created.path, hasCursor: false, created: true }
  }

  /** Creates a note with the given title and body (used by the MCP server). */
  createNoteWithContent(folderRel: string, title: string, body: string): { path: string; id: string } {
    const dir = this.abs(folderRel)
    mkdirSync(dir, { recursive: true })
    const id = newId()
    const now = localIso()
    const file = this.writeNewNote(
      dir,
      sanitizeName(title || 'Unbenannt'),
      { id, title, created: now, updated: now, schema: SCHEMA_VERSION },
      body
    )
    return { path: this.rel(file), id }
  }

  /** Legt eine neue Notiz mit eindeutigem Dateinamen an und merkt sich ihren Inhalt. Gibt den absoluten Pfad zurück. */
  private writeNewNote(dir: string, base: string, fields: Record<string, string | number | boolean>, body: string): string {
    const file = join(dir, uniqueName(dir, base, '.md'))
    const out = serializeNote(new Document(fields), body)
    atomicWrite(file, out)
    this.known.set(key(file), out)
    return file
  }

  /** Sichert den bisherigen Inhalt, wenn er extern geändert wurde oder die Sicherung fällig ist. */
  private snapshotIfNeeded(file: string, id: string, text: string): void {
    const rel = this.rel(file)
    const prev = this.known.get(key(file))
    const changedOutside = prev !== undefined && prev !== text
    if (changedOutside || this.snapshotDue(id || rel.toLowerCase())) this.snapshot(id, text, rel)
  }

  // ---------- Dump-Listen ----------

  /** Relative Pfade aller Notizen (ohne versteckte Ordner). */
  notePaths(): string[] {
    return this.allNotes().map((p) => this.rel(p))
  }

  /** Dump-Infos einer Notiz; null, wenn nicht markiert oder nicht lesbar. YAML wird nur geparst (und die Datei nur dann ganz gelesen), wenn der Block eine `dump:`-Zeile hat. */
  readDumpInfo(rel: string): DumpListFile | null {
    try {
      const file = this.abs(rel)
      // Startup reads every note: look at a bounded prefix first, the whole file only for a dump line
      const prefix = readPrefix(file, DUMP_PREFIX_BYTES)
      let text = prefix.text
      const partial = prefix.partial
      let block = frontmatterBlock(text)
      // The frontmatter may run past the prefix: read on only if it started there
      if (block === null && partial && /^\uFEFF?---\r?\n/.test(text)) {
        text = readFileSync(file, 'utf8')
        block = frontmatterBlock(text)
      } else if (block !== null && partial && /^dump:/m.test(block)) {
        text = readFileSync(file, 'utf8')
      }
      if (block === null || !/^dump:/m.test(block)) return null
      const doc = parseNote(text).doc
      const kind = dumpKindOf(doc.get('dump'))
      if (!kind) return null
      return { path: rel, title: getStr(doc, 'title') || basename(file, extname(file)), kind }
    } catch {
      return null
    }
  }

  /** Hängt `- [ ] text` an eine Dump-Liste an, ohne die Notiz neu zu serialisieren (nur `updated` ändert sich). */
  appendDumpEntry(rel: string, text: string): SaveResult {
    const entry = entryText(text)
    if (!entry) throw new VaultError('Leerer Eintrag')
    const file = this.abs(rel)
    const current = readFileSync(file, 'utf8')
    const id = getStr(parseNote(current).doc, 'id')
    this.snapshotIfNeeded(file, id, current)
    const { head, body } = splitFrontmatter(current)
    const updated = localIso()
    const out = setUpdatedLine(head, updated) + appendEntry(body, entry)
    atomicWrite(file, out)
    this.known.set(key(file), out)
    return { path: this.rel(file), id, updated }
  }

  /** Fast check whether a visible, non-symlink `.md` note has a `dump:` frontmatter flag. */
  isDumpList(rel: string): boolean {
    try {
      this.verifiedNotePath(rel)
      return this.readDumpInfo(rel) !== null
    } catch {
      return false
    }
  }

  /** Reads a dump list for tidy-up preview without mutating `known`. */
  prepareDumpTidy(rel: string): DumpTidyTarget {
    const file = this.verifiedNotePath(rel)
    const current = readFileSync(file, 'utf8')
    const { doc, body } = parseNote(current)
    const kind = dumpKindOf(doc.get('dump'))
    if (!kind) throw new VaultError('Diese Notiz ist keine Dump-Liste.')
    const id = getStr(doc, 'id')
    const title = doc.has('title') ? getStr(doc, 'title') : basename(file, extname(file))
    const { open, done } = splitDumpBody(body)
    const baseHash = createHash('sha256').update(current, 'utf8').digest('hex')
    return {
      path: this.rel(file),
      id,
      title,
      kind,
      body,
      open,
      done,
      baseHash
    }
  }

  /** Applies a previewed open-section tidy-up after verifying `baseHash` and saving an unconditional snapshot. */
  applyDumpTidy(req: TidyApplyRequest): SaveResult {
    const file = this.verifiedNotePath(req.path)
    const current = readFileSync(file, 'utf8')
    const { doc } = parseNote(current)
    if (!dumpKindOf(doc.get('dump'))) throw new VaultError('Diese Notiz ist keine Dump-Liste.')
    const currentHash = createHash('sha256').update(current, 'utf8').digest('hex')
    if (currentHash !== req.baseHash) {
      throw new VaultError('Die Dump-Liste wurde zwischenzeitlich geändert. Bitte erneut aufräumen.')
    }
    const { head, body } = splitFrontmatter(current)
    const { open } = splitDumpBody(body)
    if (open.trim() !== '' && req.tidiedOpen.trim() === '') {
      throw new VaultError('Aufgeräumter Inhalt darf nicht leer sein.')
    }
    if (splitDumpBody(normalizeOpenText(req.tidiedOpen)).done !== '') {
      throw new VaultError('Aufgeräumter Inhalt darf keinen „Erledigt“-Abschnitt enthalten.')
    }
    const id = getStr(doc, 'id')
    const normRel = this.rel(file)
    // Always snapshot before an AI rewrite, bypassing the 5-minute interval.
    this.snapshot(id, current, normRel)
    const updated = localIso()
    const newBody = joinDumpBody(body, req.tidiedOpen)
    const out = setUpdatedLine(head, updated) + newBody
    atomicWrite(file, out)
    this.known.set(key(file), out)
    return { path: normRel, id, updated }
  }

  /** Legt Inbox/Allgemein.md mit `dump: global` an (bei Namenskonflikt mit Suffix). */
  createGlobalDumpList(): string {
    const dir = this.abs(INBOX_DIR)
    mkdirSync(dir, { recursive: true })
    const now = localIso()
    const fields = { id: newId(), title: 'Allgemein', created: now, updated: now, dump: 'global', schema: SCHEMA_VERSION }
    return this.rel(this.writeNewNote(dir, 'Allgemein', fields, ''))
  }

  /** Erste Dump-Liste direkt im Ordner (Reihenfolge wie im Baum) oder eine neue `Dump.md`. */
  findOrCreateDumpList(folderRel: string): CreatedDumpList {
    const dir = this.abs(folderRel)
    const names = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && !isHidden(e.name) && isMd(e.name))
      .map((e) => e.name)
      .sort((a, b) => collator.compare(a, b))
    for (const n of names) {
      const rel = this.rel(join(dir, n))
      if (this.readDumpInfo(rel)?.kind === 'project') return { path: rel, created: false }
    }
    const now = localIso()
    const fields = { id: newId(), title: 'Dump', created: now, updated: now, dump: true, schema: SCHEMA_VERSION }
    return { path: this.rel(this.writeNewNote(dir, 'Dump', fields, '')), created: true }
  }

  // ---------- Ordner / Verschieben / Löschen ----------

  createFolder(parentRel: string, name: string): string {
    const parent = this.abs(parentRel)
    const dirName = uniqueName(parent, sanitizeName(name, 'Neuer Ordner'), '')
    mkdirSync(join(parent, dirName), { recursive: true })
    return this.rel(join(parent, dirName))
  }

  renameFolder(rel: string, name: string): LinkUpdateResult {
    if (!rel) throw new VaultError('Der Hauptordner kann nicht umbenannt werden')
    const current = this.abs(rel)
    const parent = dirname(current)
    const newName = uniqueName(parent, sanitizeName(name, 'Neuer Ordner'), '', basename(current))
    if (newName === basename(current)) return { path: rel, change: { moves: [] }, rewritten: [], failed: [] }
    const target = join(parent, newName)
    const oldPaths = this.allNotes().map((p) => this.rel(p))
    withRetry(() => renameSync(current, target))
    this.rekey(current, target)
    const newRel = this.rel(target)
    const change: LinkChange = { moves: [{ from: rel, to: newRel }] }
    return { path: newRel, change, ...this.updateLinks(oldPaths, change) }
  }

  move(rel: string, targetFolderRel: string): LinkUpdateResult {
    if (!rel) throw new VaultError('Der Hauptordner kann nicht verschoben werden')
    const src = this.abs(rel)
    const targetDir = this.abs(targetFolderRel)
    if (dirname(src) === targetDir) return { path: rel, change: { moves: [] }, rewritten: [], failed: [] }
    const oldPaths = this.allNotes().map((p) => this.rel(p))

    if (statSync(src).isDirectory()) {
      const r = relative(src, targetDir)
      if (r === '' || (!r.startsWith('..') && !isAbsolute(r)))
        throw new VaultError('Ein Ordner kann nicht in sich selbst verschoben werden')
      const target = join(targetDir, uniqueName(targetDir, basename(src), ''))
      withRetry(() => renameSync(src, target))
      this.rekey(src, target)
      return this.moved(rel, this.rel(target), oldPaths)
    }

    // Notiz: zugehörige Bilder zuerst KOPIEREN, dann Notiz verschieben, dann Originale aufräumen.
    // Bricht etwas ab, gibt es höchstens doppelte Bilder – nie fehlende.
    let text = readFileSync(src, 'utf8')
    const srcAssets = join(dirname(src), ASSET_DIR)
    const dstAssets = join(targetDir, ASSET_DIR)
    const toRemove: string[] = []
    const names = new Set([...text.matchAll(/_assets\/([^)\s"'<>]+)/g)].map((m) => m[1]))
    for (const name of names) {
      const from = join(srcAssets, decodeURI(name))
      if (!existsSync(from)) continue
      mkdirSync(dstAssets, { recursive: true })
      const ext = extname(from)
      const newName = uniqueName(dstAssets, basename(from, ext), ext)
      copyFileSync(from, join(dstAssets, newName))
      if (newName !== basename(from)) text = text.split(`_assets/${name}`).join(`_assets/${newName}`)
      if (!this.assetUsedElsewhere(dirname(src), src, name)) toRemove.push(from)
    }
    if (text !== readFileSync(src, 'utf8')) {
      atomicWrite(src, text)
      this.known.set(key(src), text)
    }
    const target = join(targetDir, uniqueName(targetDir, basename(src), ''))
    withRetry(() => renameSync(src, target))
    this.rekey(src, target)
    for (const f of toRemove) rmSync(f, { force: true })
    return this.moved(rel, this.rel(target), oldPaths)
  }

  private moved(from: string, to: string, oldPaths: string[]): LinkUpdateResult {
    const change: LinkChange = { moves: from === to ? [] : [{ from, to }] }
    return { path: to, change, ...this.updateLinks(oldPaths, change) }
  }

  /**
   * Schreibt Links in allen Notizen um (textgenau, ohne `updated`, ohne Frontmatter zu ergänzen).
   * `oldPaths` = alle Notizpfade VOR dem Umbenennen/Verschieben. Wirft nie: Das Umbenennen auf der Platte ist
   * schon passiert, ein Fehler bei einer Notiz (Schreiben oder Sicherung) landet in `failed` und der Rest läuft weiter.
   * Gibt die NEUEN Pfade der umgeschriebenen bzw. fehlgeschlagenen Notizen zurück.
   */
  private updateLinks(oldPaths: string[], change: LinkChange): { rewritten: string[]; failed: string[] } {
    const rewritten: string[] = []
    const failed: string[] = []
    if (!change.moves.length && !change.title) return { rewritten, failed }
    const plan = planRewrite(oldPaths, change)
    for (const old of oldPaths) {
      const newRel = mapPath(old, change.moves)
      const abs = this.abs(newRel)
      let text: string
      try {
        text = readFileSync(abs, 'utf8')
      } catch {
        continue // Datei nicht lesbar: nichts umzuschreiben
      }
      if (!text.includes('](')) continue
      const out = rewriteLinks(text, old, plan)
      if (out === text) continue
      try {
        // Ohne Sicherung wird nicht umgeschrieben
        if (!this.snapshot(getStr(parseNote(text).doc, 'id'), text, newRel)) {
          failed.push(newRel)
          continue
        }
        atomicWrite(abs, out)
        this.known.set(key(abs), out)
        rewritten.push(newRel)
      } catch {
        failed.push(newRel)
      }
    }
    return { rewritten, failed }
  }

  private assetUsedElsewhere(dir: string, except: string, assetName: string): boolean {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (!isMd(f) || p === except) continue
      if (readFileSync(p, 'utf8').includes(`_assets/${assetName}`)) return true
    }
    return false
  }

  async trash(rel: string): Promise<void> {
    if (!rel) throw new VaultError('Der Hauptordner kann nicht gelöscht werden')
    const p = this.abs(rel)
    await this.trashFn(p)
    this.known.delete(key(p))
  }

  countNotes(folderRel: string): number {
    return this.allNotes(this.abs(folderRel)).length
  }

  // ---------- Bilder / Vorlagen ----------

  saveImage(noteRel: string, bytes: Uint8Array, fileName: string): string {
    let ext = extname(fileName).toLowerCase()
    if (!Object.hasOwn(IMAGE_MIME, ext)) ext = '.png'
    const dir = join(dirname(this.abs(noteRel)), ASSET_DIR)
    const base = `${stamp()}-${sanitizeAssetName(basename(fileName, extname(fileName)))}`
    const name = uniqueName(dir, base, ext)
    atomicWrite(join(dir, name), bytes)
    return `${ASSET_DIR}/${name}`
  }

  /** Resolves a safe vault-relative image asset for export; returns null on invalid/missing/escaping/oversized paths. */
  resolveImageAsset(noteRel: string, src: string): { mime: string; data: Buffer } | null {
    const raw = src.trim()
    if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//') || raw.startsWith('/') || raw.startsWith('\\')) {
      return null
    }
    const pathPart = raw.split(/[?#]/, 1)[0]
    if (!pathPart) return null

    const noteDir = dirname(noteRel.replace(/\\/g, '/'))
    const combined: string[] = noteDir === '.' ? [] : noteDir.split('/').filter(Boolean)
    for (const seg of pathPart.replace(/\\/g, '/').split('/')) {
      let decoded = seg
      try {
        decoded = decodeURIComponent(seg)
      } catch {
        /* keep raw segment when percent-encoding is invalid */
      }
      if (decoded.includes('\0')) return null
      for (const part of decoded.replace(/\\/g, '/').split('/')) {
        if (!part || part === '.') continue
        if (part === '..') {
          if (!combined.length) return null
          combined.pop()
        } else {
          combined.push(part)
        }
      }
    }
    if (!combined.length || combined.some((s) => s.startsWith('.'))) return null

    let abs: string
    try {
      abs = this.abs(combined.join('/'))
    } catch {
      return null
    }
    const mime = IMAGE_MIME[extname(abs).toLowerCase()]
    if (!mime) return null

    try {
      if (!isInsideRealRoot(this.root, abs)) return null
      const realFile = realpathSync(abs)
      const st = statSync(realFile)
      if (!st.isFile() || st.size > MAX_IMAGE_BYTES) return null
      return { mime, data: readFileSync(realFile) }
    } catch {
      return null
    }
  }

  listTemplates(): string[] {
    const dir = join(this.root, TEMPLATE_DIR)
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter(isMd)
      .map((f) => f.slice(0, -3))
      .sort((a, b) => collator.compare(a, b))
  }

  createTemplate(name: string): string {
    const dir = join(this.root, TEMPLATE_DIR)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, uniqueName(dir, sanitizeName(name, 'Neue Vorlage'), '.md'))
    atomicWrite(file, '---\ntitle: "{{date}}"\n---\n\n{{cursor}}\n')
    return this.rel(file)
  }

  // ---------- Suche ----------

  search(query: string): SearchHit[] {
    const parsed = tokenizeQuery(query)
    if (parsed.terms.length === 0) return []
    const matched: Array<{ path: string; title: string; body: string; score: SearchScore }> = []
    for (const file of this.allNotes()) {
      let text: string
      try {
        text = readFileSync(file, 'utf8')
      } catch {
        continue
      }
      const rel = this.rel(file)
      const fileStem = basename(file, '.md')
      const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
      const { title, body } = extractTitleAndBodyFast(text, fileStem)
      const score = scoreSearchCandidate({ title, fileStem, folder, body }, parsed)
      if (!score) continue
      matched.push({ path: rel, title, body, score })
    }
    matched.sort((a, b) => compareSearchScores(a.score, b.score, a.title, b.title, a.path, b.path))
    return matched.slice(0, 50).map((m) => ({
      path: m.path,
      title: m.title,
      snippet: extractSnippet(m.body, parsed)
    }))
  }

  findById(id: string): string | null {
    if (!id) return null
    const re = new RegExp(`^id:\\s*["']?${id.replace(/[^A-Za-z0-9_-]/g, '')}["']?\\s*$`, 'm')
    for (const file of [...this.allNotes(), ...this.templateFiles()]) {
      try {
        const head = readFileSync(file, 'utf8').slice(0, 2000)
        if (re.test(head)) return this.rel(file)
      } catch {
        /* Datei gerade nicht lesbar – weiter */
      }
    }
    return null
  }

  private headId(file: string): string | null {
    let fd: number | null = null
    try {
      fd = openSync(file, 'r')
      const buf = Buffer.alloc(2000)
      const n = readSync(fd, buf, 0, 2000, 0)
      // Only the frontmatter block counts: a body line `id: x` is not the note's id
      const head = /^\uFEFF?---\r?\n([\s\S]*?)(?:\r?\n---|$)/.exec(buf.toString('utf8', 0, n))?.[1] ?? ''
      return head.match(/^id:[ \t]*["']?([A-Za-z0-9_-]+)["']?[ \t]*\r?$/m)?.[1] ?? null
    } catch {
      return null
    } finally {
      if (fd !== null) closeSync(fd)
    }
  }

  /** The file for a note path if allNotes() could list it (visible, .md, existing file), else null. */
  private noteFile(rel: string): string | null {
    let file: string
    try {
      file = this.abs(rel)
    } catch {
      return null
    }
    if (!isMd(file) || this.rel(file).split('/').some(isHidden)) return null
    try {
      return statSync(file).isFile() ? file : null
    } catch {
      return null
    }
  }

  /** Refs whose note exists, input order, current paths; missing ids are left out. Does not touch `known`. */
  resolveNotes(refs: NoteRef[]): NoteRef[] {
    const clean = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '')
    const found = new Map<string, string>()
    const open = new Set<string>()
    for (const ref of refs) {
      const id = clean(ref.id)
      if (!id || found.has(id) || open.has(id)) continue
      const file = this.noteFile(ref.path)
      if (file && this.headId(file) === id) found.set(id, this.rel(file))
      else open.add(id)
    }
    if (open.size) {
      for (const file of this.allNotes()) {
        const id = this.headId(file)
        if (id && open.has(id)) {
          found.set(id, this.rel(file))
          open.delete(id)
          if (!open.size) break
        }
      }
    }
    const out: NoteRef[] = []
    const done = new Set<string>()
    for (const ref of refs) {
      const id = clean(ref.id)
      const path = found.get(id)
      if (!id || done.has(id) || path === undefined) continue
      done.add(id)
      out.push({ id: ref.id, path })
    }
    return out
  }

  verifiedFolderPath(rel: string): string {
    const dir = this.abs(rel)
    const normRel = this.rel(dir)
    if (!normRel) {
      let st: ReturnType<typeof statSync>
      try {
        st = statSync(this.root)
      } catch {
        throw new VaultError('Ordner nicht gefunden')
      }
      if (!st.isDirectory()) throw new VaultError('Ordner nicht gefunden')
      return this.root
    }
    const segments = normRel.split('/')
    if (segments.some((s) => s.startsWith('.') || s.toLowerCase() === ASSET_DIR)) {
      throw new VaultError('Versteckte Ordner sind nicht erlaubt')
    }
    let cur = this.root
    for (const seg of segments) {
      cur = join(cur, seg)
      let st: ReturnType<typeof lstatSync>
      try {
        st = lstatSync(cur)
      } catch {
        throw new VaultError('Ordner nicht gefunden')
      }
      if (st.isSymbolicLink()) throw new VaultError('Symbolische Links werden nicht unterstützt')
      if (!st.isDirectory()) throw new VaultError('Ordner nicht gefunden')
    }
    if (!isInsideRealRoot(this.root, dir)) throw new VaultError('Pfad liegt ausserhalb des Notizordners')
    return dir
  }

  private verifiedNotePath(rel: string): string {
    const file = this.abs(rel)
    const normRel = this.rel(file)
    if (!normRel || !isMd(normRel)) throw new VaultError('Ungültiger Notizpfad')
    const segments = normRel.split('/')
    if (segments.some((s) => s.startsWith('.') || s.toLowerCase() === ASSET_DIR)) {
      throw new VaultError('Versteckte Dateien sind nicht erlaubt')
    }
    let cur = this.root
    for (let i = 0; i < segments.length; i++) {
      cur = join(cur, segments[i])
      const st = lstatSync(cur)
      if (st.isSymbolicLink()) throw new VaultError('Symbolische Links werden nicht unterstützt')
      if (i < segments.length - 1 ? !st.isDirectory() : !st.isFile()) {
        throw new VaultError('Notiz nicht gefunden')
      }
    }
    if (!isInsideRealRoot(this.root, file)) throw new VaultError('Pfad liegt ausserhalb des Notizordners')
    return file
  }

  /** Raw UTF-8 text of a visible, non-symlink `.md` note, or null. Never touches `known`. */
  readNoteRaw(rel: string): string | null {
    try {
      return readFileSync(this.verifiedNotePath(rel), 'utf8')
    } catch {
      return null
    }
  }

  /** File metadata (`mtimeMs`, `size`) of a visible, non-symlink `.md` note, or null. Never touches `known`. */
  statNote(rel: string): { mtimeMs: number; size: number } | null {
    try {
      const st = statSync(this.verifiedNotePath(rel))
      return { mtimeMs: st.mtimeMs, size: st.size }
    } catch {
      return null
    }
  }

  /** Id from one note's head; null when none, missing, hidden or outside the folder. */
  noteId(rel: string): string | null {
    const file = this.noteFile(rel)
    return file ? this.headId(file) : null
  }

  private templateFiles(): string[] {
    const dir = join(this.root, TEMPLATE_DIR)
    return existsSync(dir) ? readdirSync(dir).filter(isMd).map((f) => join(dir, f)) : []
  }

  // ---------- Externe Änderungen ----------

  /** true, wenn die Datei sich seit dem letzten Lesen/Schreiben durch die App verändert hat. */
  changedOutside(rel: string): boolean {
    const file = this.abs(rel)
    const prev = this.known.get(key(file))
    if (prev === undefined || !existsSync(file)) return false
    try {
      return readFileSync(file, 'utf8') !== prev
    } catch {
      return false
    }
  }

  // ---------- Versionsverlauf ----------

  private snapshotDue(id: string): boolean {
    return Date.now() - (this.lastSnapshot.get(id) ?? 0) > HISTORY_INTERVAL_MS
  }

  /** Notizen ohne ID bekommen einen eigenen Verlaufsordner pro Pfad (statt eines gemeinsamen). Gibt zurück, ob die Sicherung geschrieben wurde. */
  private snapshot(id: string, text: string, rel = ''): boolean {
    const safeId = id.replace(/[^A-Za-z0-9_-]/g, '')
    const folder = safeId || `ohne-id-${createHash('sha1').update(rel.toLowerCase()).digest('hex').slice(0, 12)}`
    const dir = join(this.root, META_DIR, 'history', folder)
    try {
      atomicWrite(join(dir, uniqueName(dir, stamp(), '.md')), text)
      this.lastSnapshot.set(id || rel.toLowerCase(), Date.now())
    } catch {
      // Verlauf ist eine Zusatz-Sicherung: ein Fehler hier darf das eigentliche Speichern nie verhindern.
      return false
    }
    try {
      const files = readdirSync(dir).filter(isMd).sort()
      for (const f of files.slice(0, Math.max(0, files.length - HISTORY_KEEP))) rmSync(join(dir, f), { force: true })
    } catch {
      // Aufräumen ist optional
    }
    return true
  }
}
