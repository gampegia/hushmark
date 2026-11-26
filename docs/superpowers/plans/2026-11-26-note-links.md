# Note Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Standard Markdown links between notes: insert them from a picker (toolbar, `Ctrl+K`, `[[`), open them with one click, go back/forward per tab, and keep every link valid when notes or folders are renamed or moved.

**Architecture:** All link logic (resolve an href, build a relative href, find links in Markdown text, rewrite them for a set of path moves) lives in two Electron-free, Node-free modules under `src/shared/` that main and renderer both import and that are unit-tested directly. `Vault.setTitle/move/renameFolder` call the rewriter on the raw file text (text-level replace, never re-serialize) and return what changed; the renderer reloads clean tabs and rewrites dirty tabs in memory. The renderer gets a link picker, a per-tab `NavHistory`, editor hooks (click, context menu, `[[`, broken-link decorations) and one `LinkController` that wires them to tabs, explorer and ribbon.

**Tech Stack:** Electron 45, TypeScript 5.9 (strict, `noUnusedLocals/Parameters`), TipTap 3 + `@tiptap/markdown`, electron-vite, vitest 5 (+ happy-dom for editor/DOM tests), playwright-core e2e.

**Spec:** `docs/superpowers/specs/2026-11-26-note-links-design.md`

## Global Constraints

- Link format written by Hushmark: path **relative to the linking note**, with `.md` extension, URL-encoded (spaces as `%20`), e.g. `[Todo](../Work/Todo.md)`.
- Reading also accepts `<Work/My note.md>`, unencoded relative paths and links written by other editors. Resolve order: relative to the linking note; relative to the vault root (also with a leading `/`); a file name without folder that matches exactly one note anywhere in the vault. No match or ambiguous name = broken.
- Note link = href resolves to a `.md` file inside the vault; `http(s):`, `mailto:` and `www.` are web links; anything else is left alone.
- The "plain URL" form for web links (`https://x.ch` instead of `[https://x.ch](https://x.ch)`) stays.
- Round-trip guarantee: saving a note must not change Markdown the user did not touch. Existing round-trip tests stay green.
- Rewrites in other notes: text-level replacement via `atomicWrite`; do **not** bump `updated`; do not add frontmatter to notes that lack it; take a history snapshot of each rewritten note first.
- Rewrites change only what is needed and write the standard form. Link text: if it equals the target's old title it becomes the new title; any other text untouched; only the href changes on a pure move.
- Never overwrite unsaved edits in an open tab. Navigating within a tab uses the same save rules as switching tabs.
- One tab per note: if the target is open in another tab, any click (plain, Ctrl, middle) switches to that tab.
- Windows paths, spaces and umlauts in file and folder names must work.
- Typing must not become noticeably slower in large vaults (no per-keystroke vault work).
- The existing link button and `Ctrl+K` open the new picker (today's URL prompt goes away).
- UI copy stays German like the rest of the app UI; code comments German like the existing files; commit messages English.
- Non-goals: backlinks, picking headings, creating notes from the picker, hover previews, `[[wiki]]` syntax in files, persisting nav history across restarts.
- Quality gates (README "Development"; the repo has no CLAUDE.md): `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review Focus

1. **Self-link and same-folder links in a renamed note** (`[Ich](Todo.md)` inside `Todo.md`): after the title commit, the note must link to its new file name and the open tab must show it, even if the user kept typing during the rename. Pinned in Task 3 (`rewrites a self link`) and Task 5 (`applyLinkUpdate rewrites a dirty tab in memory`).
2. **Folder rename with links between notes inside the folder**: they still resolve and must stay byte-identical (only links from outside change). Pinned in Task 2 and Task 3.
3. **Names with `#`, `%`, `(`, `)`, `[`, `]`, spaces and umlauts**: the written href must resolve back to the same note and survive the editor round-trip. Pinned in Task 1 (`noteHref round-trips odd names`) and Task 4 (round-trip cases).
4. **Code blocks, inline code, images and frontmatter that contain `[x](y.md)`**: never rewritten. Pinned in Task 2 (`findLinks` cases).
5. **Back to a note that was deleted meanwhile**: shows a message, drops that history entry, the tab stays where it is. Pinned in Task 5 (`NavHistory.drop`) and in Task 5's `navigate` failure step.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/shared/links.ts` (new) | Pure: `NoteIndex`, `resolveLink`, `noteHref`, `encodeHrefPath`. No `node:` imports. |
| `src/shared/link-rewrite.ts` (new) | Pure: `findLinks` (Markdown scanner), `mapPath`, `planRewrite`, `rewriteLinks`, change types. |
| `src/shared/api.ts` | `LinkUpdateResult`; new return types / param for `setTitle`, `move`, `renameFolder`. |
| `src/main/vault.ts` | Calls the rewriter after rename/move; snapshots + atomic writes rewritten notes. |
| `src/main/index.ts`, `src/preload/index.ts` | `setTitle` gets the optional `previousTitle` arg. |
| `src/renderer/src/editor/extensions.ts` | Link `<…>` wrapping on save, broken-link decorations, `[[` trigger. |
| `src/renderer/src/editor/link-commands.ts` (new) | Editor ops: `applyLink`, `removeLink`, `linkAt`. |
| `src/renderer/src/editor/note-editor.ts` | Click / middle click / context menu on links → `EditorLinkHost`. |
| `src/renderer/src/nav-history.ts` (new) | Pure per-tab back/forward stacks. |
| `src/renderer/src/tabs.ts` | `navigate`, `back`, `forward`, `applyLinkUpdate`, history remap, `runExclusive` over all tabs. |
| `src/renderer/src/link-picker.ts` (new) | The "Insert link" dialog. |
| `src/renderer/src/link-controller.ts` (new) | Glue: index, open, edit (picker → insert), context menu, broken message. |
| `src/renderer/src/ribbon.ts`, `main.ts`, `explorer.ts`, `icons.ts`, `styles.css` | Wiring, nav arrows, keys, mouse buttons, styles. |
| `tests/links.test.ts`, `tests/link-rewrite.test.ts`, `tests/vault-links.test.ts`, `tests/editor-links.test.ts`, `tests/nav-history.test.ts`, `tests/link-picker.test.ts` (new) | Unit tests. |
| `README.md`, `SPEC.md`, `scripts/e2e.mjs` | Docs + e2e. |

---

### Task 1: Href resolution and standard hrefs (`src/shared/links.ts`)

**Files:**
- Create: `src/shared/links.ts`
- Test: `tests/links.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export interface NoteIndex { byPath: Map<string, string>; byName: Map<string, string[]> } // keys lower-case, values = real vault-relative paths
  export function createNoteIndex(paths: Iterable<string>): NoteIndex
  export type LinkTarget =
    | { kind: 'web'; url: string }                          // www. → "https://" prefixed
    | { kind: 'note'; path: string; fragment: string }      // fragment incl. "#", or ''
    | { kind: 'broken'; path: string }                      // decoded .md path that did not resolve
    | { kind: 'other' }
  export type LinkKind = LinkTarget['kind']
  export function resolveLink(href: string, fromNote: string, index: NoteIndex): LinkTarget
  export function encodeHrefPath(path: string): string
  export function noteHref(fromNote: string, target: string, fragment?: string): string
  ```

- [ ] **Step 1: Write the failing tests** in `tests/links.test.ts` (node environment):

```ts
const idx = createNoteIndex(['Work/Todo.md', 'Work/Meeting Alpha.md', 'Inbox/Idee.md', 'Über/Ärger.md', 'A/Dup.md', 'B/Dup.md', 'Root.md', '100%.md'])
const note = (href: string, from = 'Inbox/Idee.md') => resolveLink(href, from, idx)

it('löst relative, kodierte und <…>-Pfade auf', () => {
  expect(note('../Work/Todo.md')).toEqual({ kind: 'note', path: 'Work/Todo.md', fragment: '' })
  expect(note('../Work/Meeting%20Alpha.md#agenda')).toEqual({ kind: 'note', path: 'Work/Meeting Alpha.md', fragment: '#agenda' })
  expect(note('<../Work/Meeting Alpha.md>')).toMatchObject({ kind: 'note', path: 'Work/Meeting Alpha.md' })
  expect(note('../%C3%9Cber/%C3%84rger.md')).toMatchObject({ kind: 'note', path: 'Über/Ärger.md' })
  expect(note('../Über/Ärger.md')).toMatchObject({ kind: 'note', path: 'Über/Ärger.md' })
  expect(note('work/todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' }) // Gross/klein egal
  expect(note('100%.md', 'Root.md')).toMatchObject({ kind: 'note', path: '100%.md' }) // ungültige Kodierung = roh
})
it('Fremd-Editoren: Vault-Wurzel und eindeutiger Dateiname', () => {
  expect(note('Work/Todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' })
  expect(note('/Work/Todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' })
  expect(note('Todo.md')).toMatchObject({ kind: 'note', path: 'Work/Todo.md' })
  expect(note('Dup.md', 'A/x.md')).toMatchObject({ kind: 'note', path: 'A/Dup.md' }) // relativ zuerst
  expect(note('Dup.md')).toEqual({ kind: 'broken', path: 'Dup.md' })                // mehrdeutig
})
it('kaputt, Web und Sonstiges', () => {
  expect(note('../Work/Gone.md').kind).toBe('broken')
  expect(note('../../outside.md').kind).toBe('broken')
  expect(note('https://x.ch')).toEqual({ kind: 'web', url: 'https://x.ch' })
  expect(note('www.x.ch')).toEqual({ kind: 'web', url: 'https://www.x.ch' })
  expect(note('mailto:a@b.ch').kind).toBe('web')
  for (const h of ['doc.pdf', '#kapitel', 'file:///C:/x.md', '']) expect(note(h).kind).toBe('other')
})
it('noteHref schreibt die Standardform', () => {
  expect(noteHref('Inbox/Idee.md', 'Work/Todo.md')).toBe('../Work/Todo.md')
  expect(noteHref('Work/Todo.md', 'Work/Meeting Alpha.md')).toBe('Meeting%20Alpha.md')
  expect(noteHref('Root.md', 'Work/Todo.md', '#x')).toBe('Work/Todo.md#x')
  expect(noteHref('A/B/c.md', 'A/d.md')).toBe('../d.md')
  expect(noteHref('Inbox/Idee.md', 'Über/Ärger.md')).toBe('../Über/Ärger.md') // Umlaute bleiben lesbar
  expect(noteHref('x.md', 'Notes (alt)/[1] #2 100%.md')).toBe('Notes%20%28alt%29/%5B1%5D%20%232%20100%25.md')
})
it('noteHref round-trips odd names', () => {
  const paths = ['Notes (alt)/[1] #2 100%.md', 'Über Arbeit/Ärger mit Ö.md', 'a/b/c.md']
  const i = createNoteIndex(paths)
  for (const from of paths) for (const to of paths)
    expect(resolveLink(noteHref(from, to), from, i)).toMatchObject({ kind: 'note', path: to })
})
```

- [ ] **Step 2: Run** `npx vitest run tests/links.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/shared/links.ts`.** Rules the tests do not fully pin:
  - Parse: trim; strip surrounding `<…>`; split at the first `#` into path + fragment; `decodeURIComponent` the path in try/catch (fallback: raw); `\` → `/`.
  - Web: `/^(https?:|mailto:)/i` → as-is; `/^www\./i` → `'https://' + href`. Any other `/^[a-z][a-z0-9+.-]*:/i` scheme, an empty path, or a path not ending in `.md` (case-insensitive) → `other`.
  - Normalize `.`/`..` segments; a path that climbs above the vault root resolves to nothing (→ broken if no other rule matches).
  - Leading `/` → vault-root lookup only. Otherwise relative → vault root → (only if the path has no `/`) unique `byName` match.
  - `encodeHrefPath` encodes exactly `%`, space, `(`, `)`, `[`, `]`, `#`, `<`, `>`, `?` per segment (`%` first); everything else (umlauts) stays literal.
  - `noteHref`: strip the common leading folder segments (compare case-insensitively), then `'../'.repeat(up)` + remaining target segments, each through `encodeHrefPath`, + fragment.

- [ ] **Step 4: Run** `npx vitest run tests/links.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/links.ts tests/links.test.ts
git commit -m "feat(links): resolve note hrefs and build standard relative hrefs"
```

---

### Task 2: Text-level link scanner and rewriter (`src/shared/link-rewrite.ts`)

**Files:**
- Create: `src/shared/link-rewrite.ts`
- Test: `tests/link-rewrite.test.ts`

**Interfaces:**
- Consumes: `createNoteIndex`, `resolveLink`, `noteHref`, `NoteIndex` from Task 1.
- Produces:
  ```ts
  export interface MdLink { text: string; textStart: number; textEnd: number; href: string; hrefStart: number; hrefEnd: number } // href = raw destination token incl. <…>
  export function findLinks(markdown: string): MdLink[]
  export interface PathMove { from: string; to: string }               // a note path or a folder prefix
  export interface TitleChange { path: string; from: string; to: string } // path = OLD path of the renamed note
  export interface LinkChange { moves: PathMove[]; title?: TitleChange }
  export interface RewritePlan { oldIndex: NoteIndex; newIndex: NoteIndex; change: LinkChange }
  export function mapPath(path: string, moves: PathMove[]): string
  export function planRewrite(oldPaths: string[], change: LinkChange): RewritePlan
  export function rewriteLinks(markdown: string, oldNotePath: string, plan: RewritePlan): string
  ```

- [ ] **Step 1: Write the failing tests** in `tests/link-rewrite.test.ts`:

```ts
const PATHS = ['Work/Todo.md', 'Work/Meeting Alpha.md', 'Inbox/Idee.md', 'Root.md']
const rename = planRewrite(PATHS, { moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }], title: { path: 'Work/Todo.md', from: 'Todo', to: 'Aufgaben' } })

it('findLinks überspringt Code, Bilder und Frontmatter', () => {
  const md = '---\nx: "[f](f.md)"\n---\n[a](x.md) `[b](y.md)` ![i](z.png)\n```\n[c](w.md)\n```\n[d](<v w.md> "T") [e [f] g](k(1).md)'
  const l = findLinks(md)
  expect(l.map((x) => x.href)).toEqual(['x.md', '<v w.md>', 'k(1).md'])
  expect(l.map((x) => x.text)).toEqual(['a', 'd', 'e [f] g'])
  expect(md.slice(l[1].hrefStart, l[1].hrefEnd)).toBe('<v w.md>')
})
it('mapPath: Notiz und Ordnerpräfix', () => {
  expect(mapPath('Work/Todo.md', [{ from: 'Work', to: 'Job' }])).toBe('Job/Todo.md')
  expect(mapPath('Workshop/x.md', [{ from: 'Work', to: 'Job' }])).toBe('Workshop/x.md')
})
it('Umbenennen: href + Linktext nur wenn gleich altem Titel', () => {
  const md = '[Todo](../Work/Todo.md) und [meine Liste](../Work/Todo.md#offen)'
  expect(rewriteLinks(md, 'Inbox/Idee.md', rename)).toBe('[Aufgaben](../Work/Aufgaben.md) und [meine Liste](../Work/Aufgaben.md#offen)')
})
it('nicht betroffene Links bleiben byte-gleich', () => {
  const md = 'A [x](<../Work/Meeting Alpha.md>) [y](https://a.ch) [z](../Work/Gone.md)\n'
  expect(rewriteLinks(md, 'Inbox/Idee.md', rename)).toBe(md)
})
it('Fremdformen zum Ziel werden in Standardform geschrieben', () => {
  const md = '[t](/Work/Todo.md) [t2](Todo.md) [t3](<../Work/Todo.md>)'
  expect(rewriteLinks(md, 'Inbox/Idee.md', rename)).toBe('[t](../Work/Aufgaben.md) [t2](../Work/Aufgaben.md) [t3](../Work/Aufgaben.md)')
})
it('verschobene Notiz: eigene relative Links werden angepasst', () => {
  const plan = planRewrite(PATHS, { moves: [{ from: 'Inbox/Idee.md', to: 'Work/Sub/Idee.md' }] })
  expect(rewriteLinks('[T](../Work/Todo.md) [R](../Root.md)', 'Inbox/Idee.md', plan)).toBe('[T](../Todo.md) [R](../../Root.md)')
})
it('Ordner umbenennen: Links von aussen ändern sich, Links innerhalb nicht', () => {
  const plan = planRewrite(PATHS, { moves: [{ from: 'Work', to: 'Job' }] })
  expect(rewriteLinks('[T](Work/Todo.md)', 'Root.md', plan)).toBe('[T](Job/Todo.md)')
  expect(rewriteLinks('[M](Meeting%20Alpha.md)', 'Work/Todo.md', plan)).toBe('[M](Meeting%20Alpha.md)')
})
it('rewrites a self link', () => {
  expect(rewriteLinks('[Todo](Todo.md)', 'Work/Todo.md', rename)).toBe('[Aufgaben](Aufgaben.md)')
})
it('noch gültiger Dateiname-Link bleibt nach Verschieben', () => {
  const plan = planRewrite(PATHS, { moves: [{ from: 'Work/Todo.md', to: 'Inbox/Todo.md' }] })
  expect(rewriteLinks('[T](Todo.md)', 'Root.md', plan)).toBe('[T](Todo.md)')
})
it('neuer Titel mit Klammern wird maskiert', () => {
  const p = planRewrite(PATHS, { moves: [], title: { path: 'Work/Todo.md', from: 'Todo', to: 'A [b]' } })
  expect(rewriteLinks('[Todo](../Work/Todo.md)', 'Inbox/Idee.md', p)).toBe('[A \\[b\\]](../Work/Todo.md)')
})
```

- [ ] **Step 2: Run** `npx vitest run tests/link-rewrite.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/shared/link-rewrite.ts`.**
  - `findLinks`: inline links only (`[text](dest "title")`). Skip a leading frontmatter block (`---` … `---`), fenced code blocks (lines starting with ``` or `~~~` up to the matching fence), inline code spans (matching backtick runs), images (`![`) and backslash-escaped `\[`. Link text = balanced `[`…`]` (escapes respected). Destination = `<…>` or a run with balanced parentheses up to whitespace or `)`; optional title; closing `)`. Anything that does not complete is not a link.
  - `planRewrite`: `oldIndex = createNoteIndex(oldPaths)`, `newIndex = createNoteIndex(oldPaths.map(p => mapPath(p, moves)))`.
  - `rewriteLinks`, per link, invariant "every link that resolved to note T still resolves to `mapPath(T)`":
    1. `t0 = resolveLink(href, oldNotePath, oldIndex)`; skip unless `kind === 'note'`.
    2. `newNote = mapPath(oldNotePath)`, `t1 = mapPath(t0.path)`. If `resolveLink(href, newNote, newIndex)` is a note with path `t1` → keep href; else replace the href token with `noteHref(newNote, t1, t0.fragment)`.
    3. If `title` and `t0.path === title.path` and `text === title.from` → replace the text range with `title.to` escaped (`\` → `\\`, `[` → `\[`, `]` → `\]`).
    4. Apply replacements from the end; return the original string object when nothing changed.

- [ ] **Step 4: Run** `npx vitest run tests/link-rewrite.test.ts tests/links.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/link-rewrite.ts tests/link-rewrite.test.ts
git commit -m "feat(links): text-level Markdown link scanner and rewriter"
```

---

### Task 3: Vault rewrites links on rename and move

**Files:**
- Modify: `src/shared/api.ts` (types + `NotesApi.setTitle/move/renameFolder`)
- Modify: `src/main/vault.ts:202-309` (`setTitle`, `renameFolder`, `move`; new private `updateLinks`)
- Modify: `src/main/index.ts:268-272`, `src/preload/index.ts` (no change needed besides types; `setTitle` passes 3rd arg through `invoke`)
- Modify (compile only): `src/renderer/src/tabs.ts:297`, `src/renderer/src/explorer.ts:262,274,285` — use `.path` of the result (full behavior comes in Task 5)
- Test: `tests/vault-links.test.ts`

**Interfaces:**
- Consumes: `LinkChange`, `planRewrite`, `rewriteLinks`, `mapPath` (Task 2).
- Produces (in `src/shared/api.ts`):
  ```ts
  export interface LinkUpdateResult {
    path: string          // new path of the renamed/moved item (note or folder)
    change: LinkChange    // what moved / which title changed
    rewritten: string[]   // NEW vault-relative paths of notes whose file text was rewritten
  }
  // NotesApi
  setTitle(path: string, title: string, previousTitle?: string): Promise<LinkUpdateResult>
  renameFolder(path: string, name: string): Promise<LinkUpdateResult>
  move(path: string, targetFolder: string): Promise<LinkUpdateResult>
  ```
  `Vault.setTitle(rel, title, previousTitle?)`, `Vault.renameFolder(rel, name)`, `Vault.move(rel, target)` return `LinkUpdateResult`. `previousTitle` = title the links were written with (the renderer may already have saved the new title); default = title read from disk before saving.

- [ ] **Step 1: Write the failing tests** in `tests/vault-links.test.ts` (same `beforeEach` temp-vault setup as `tests/vault.test.ts`; write fixture files with `writeFileSync`, creating folders with `mkdirSync`; `const read = (rel: string) => readFileSync(join(dir, rel), "utf8")`):

```ts
const TODO = '---\nid: T1\ntitle: Todo\nupdated: 2026-01-01T00:00:00+01:00\n---\n\nListe [Ich](Todo.md)\n'
const IDEE = '---\nid: I1\ntitle: Idee\nupdated: 2026-01-01T00:00:00+01:00\nfremd: x\n---\n\nSiehe [Todo](../Work/Todo.md).\n'
const PLAIN = 'Link: [Todo](Work/Todo.md)\n'           // ohne Frontmatter
const OTHER = 'Nichts hier [x](https://a.ch)\n'
// Work/Todo.md, Inbox/Idee.md, Plain.md, Other.md

it('setTitle schreibt Links in anderen Notizen um, textgenau', () => {
  const r = vault.setTitle('Work/Todo.md', 'Aufgaben')
  expect(r.path).toBe('Work/Aufgaben.md')
  expect(r.change).toEqual({ moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }], title: { path: 'Work/Todo.md', from: 'Todo', to: 'Aufgaben' } })
  expect([...r.rewritten].sort()).toEqual(['Inbox/Idee.md', 'Plain.md', 'Work/Aufgaben.md'])
  expect(read('Inbox/Idee.md')).toBe(IDEE.replace('[Todo](../Work/Todo.md)', '[Aufgaben](../Work/Aufgaben.md)')) // updated + fremd unverändert
  expect(read('Plain.md')).toBe('Link: [Aufgaben](Work/Aufgaben.md)\n')                                       // kein Frontmatter dazu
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
it('keine Änderung = keine Datei angefasst', () => {
  const r = vault.move('Other.md', '')     // gleicher Ordner
  expect(r).toEqual({ path: 'Other.md', change: { moves: [] }, rewritten: [] })
})
```

- [ ] **Step 2: Run** `npx vitest run tests/vault-links.test.ts` — Expected: FAIL (return values are strings).

- [ ] **Step 3: Add `LinkUpdateResult` to `src/shared/api.ts`** (import type `LinkChange` from `./link-rewrite`) and change the three `NotesApi` signatures as in Interfaces.

- [ ] **Step 4: Implement in `src/main/vault.ts`:**
  - `private updateLinks(oldPaths: string[], change: LinkChange): string[]` — returns `[]` if `change.moves` is empty and there is no `title`. Else `plan = planRewrite(oldPaths, change)`; for each old path: `newRel = mapPath(old, change.moves)`; read the file (skip on read error, skip if text has no `](`); `out = rewriteLinks(text, old, plan)`; if `out !== text`: `this.snapshot(getStr(parseNote(text).doc, 'id'), text)` (always, not `snapshotDue`), `atomicWrite`, `this.known.set(key(abs), out)`, collect `newRel`.
  - `oldPaths` = `this.allNotes().map(p => this.rel(p))`, captured **before** the rename/move on disk.
  - `setTitle(rel, title, previousTitle?)`: old title = `previousTitle ?? note.title` (from the `readNote` already there); `title` part of the change only when old title !== new title; `moves` only when the file name changed. Self-link case: the renamed note is rewritten at its new path.
  - `renameFolder` / `move` (note and folder branch): `moves = [{ from: rel, to: newRel }]` when the path changed; `move` keeps its asset copying unchanged (asset rewrite happens before the link rewrite). Early returns become `{ path: rel, change: { moves: [] }, rewritten: [] }`.
- [ ] **Step 5: Update `src/main/index.ts:268`** to `h('setTitle', (p: string, t: string, prev?: string) => vault.setTitle(p, t, prev))`. Fix renderer call sites to compile: `tabs.ts:297` → `tab.path = (await api.setTitle(tab.path, title, tab.savedTitle)).path`; `explorer.ts` `renameFolder`/`move` → `(await …).path`.

- [ ] **Step 6: Run** `npm test && npm run typecheck` — Expected: all PASS (old `vault.test.ts` cases: adapt `setTitle(...)` / `move(...)` expectations to `.path`).

- [ ] **Step 7: Commit**

```bash
git add src/shared/api.ts src/main/vault.ts src/main/index.ts src/renderer/src/tabs.ts src/renderer/src/explorer.ts tests/vault-links.test.ts tests/vault.test.ts
git commit -m "feat(vault): rewrite note links on rename and move, text-level with history snapshot"
```

---

### Task 4: Editor: link round-trip, broken-link style, `[[` trigger, link commands

**Files:**
- Modify: `src/renderer/src/editor/extensions.ts`
- Create: `src/renderer/src/editor/link-commands.ts`
- Modify: `tests/editor-roundtrip.test.ts` (new CASES)
- Test: `tests/editor-links.test.ts` (`// @vitest-environment happy-dom`)

**Interfaces:**
- Consumes: `LinkKind` (Task 1).
- Produces:
  ```ts
  // extensions.ts — ExtensionOptions gains:
  linkKind?: (href: string) => LinkKind                         // drives decorations
  onLinkTrigger?: (range: { from: number; to: number }) => void // range covers the typed "[["
  export function refreshLinkStyles(editor: Editor): void      // re-run decorations (index changed)
  // link-commands.ts
  export function linkAt(editor: Editor, pos?: number): { from: number; to: number; href: string } | null
  export function applyLink(editor: Editor, link: { href: string; text: string }, replace?: { from: number; to: number }): void
  export function removeLink(editor: Editor, pos?: number): void
  ```
  CSS classes on decorated `<a>`: `link-note`, `link-web`, `link-broken`.

- [ ] **Step 1: Write the failing tests.** Add to `CASES` in `tests/editor-roundtrip.test.ts`:

```ts
noteLink: '[Todo](../Work/Todo.md)',
noteLinkAnchor: '[Meeting](../Work/Meeting%20Alpha.md#agenda)',
angleLink: 'Siehe [x](<Work/My note.md>) hier.',
umlautLink: '[Ärger](../Über/Ärger.md)',
```

In `tests/editor-links.test.ts`:

```ts
const make = (md: string, opts: ExtensionOptions = {}) => { const el = document.createElement('div'); const e = new Editor({ element: el, extensions: createExtensions(opts) }); e.commands.setContent(md, { contentType: 'markdown' }); return { e, el } }
const type = (e: Editor, ch: string) => { const { from, to } = e.state.selection; const v = e.view
  if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to)))) v.dispatch(v.state.tr.insertText(ch, from, to)) }

it('kaputte Links bekommen eine eigene Klasse, Markdown bleibt gleich', () => {
  let gone = 'gone.md'
  const { e, el } = make('[a](ok.md) [b](gone.md)', { linkKind: (h) => (h === gone ? 'broken' : 'note') })
  expect([...el.querySelectorAll('a.link-broken')].map((a) => a.textContent)).toEqual(['b'])
  gone = 'ok.md'; refreshLinkStyles(e)
  expect([...el.querySelectorAll('a.link-broken')].map((a) => a.textContent)).toEqual(['a'])
  expect(e.getMarkdown().trim()).toBe('[a](ok.md) [b](gone.md)')
})
it('[[ löst den Picker aus, nicht im Code', () => {
  const calls: { from: number; to: number }[] = []
  const { e } = make('Hi', { onLinkTrigger: (r) => calls.push(r) })
  e.commands.setTextSelection(3); type(e, '['); type(e, '[')
  expect(calls).toHaveLength(1)
  expect(e.state.doc.textBetween(calls[0].from, calls[0].to)).toBe('[[')
  e.commands.setContent('```\nx\n```', { contentType: 'markdown' }); e.commands.setTextSelection(2); type(e, '['); type(e, '[')
  expect(calls).toHaveLength(1)
})
it('applyLink: leere Auswahl fügt Titel ein, danach wird nicht weiterverlinkt', () => {
  const { e } = make('Hallo'); e.commands.setTextSelection(6); e.commands.insertContent(' ')
  applyLink(e, { href: 'Todo.md', text: 'Todo' }); e.commands.insertContent(' weiter')
  expect(e.getMarkdown().trim()).toBe('Hallo [Todo](Todo.md) weiter')
})
it('applyLink: Auswahl wird Linktext', () => {
  const { e } = make('siehe hier'); e.commands.setTextSelection({ from: 7, to: 11 })
  applyLink(e, { href: 'Todo.md', text: 'Todo' })
  expect(e.getMarkdown().trim()).toBe('siehe [hier](Todo.md)')
})
it('applyLink: ersetzt [[ und ändert bestehende Links', () => {
  const { e } = make('A [[')
  applyLink(e, { href: 'Todo.md', text: 'Todo' }, { from: 3, to: 5 })
  expect(e.getMarkdown().trim()).toBe('A [Todo](Todo.md)')
  const b = make('[alt](a.md)').e; b.commands.setTextSelection(2)
  applyLink(b, { href: 'b.md', text: 'B' })
  expect(b.getMarkdown().trim()).toBe('[alt](b.md)')
})
it('removeLink behält den Text; linkAt findet den Bereich', () => {
  const { e } = make('[alt](a.md) x')
  expect(linkAt(e, 2)).toEqual({ from: 1, to: 4, href: 'a.md' })
  removeLink(e, 2)
  expect(e.getMarkdown().trim()).toBe('alt x')
})
```

- [ ] **Step 2: Run** `npx vitest run tests/editor-roundtrip.test.ts tests/editor-links.test.ts` — Expected: FAIL (`angleLink` round-trips to `[x](Work/My note.md)` today; new exports missing).

- [ ] **Step 3: Implement in `extensions.ts`:**
  - `PlainUrlLink.renderMarkdown`: wrap the href in `<…>` when it contains whitespace, `<`, `>` or unbalanced parentheses (fixes `angleLink`; plain-URL rule unchanged).
  - A ProseMirror plugin (only when `linkKind` is given) that decorates each link-mark text range with `Decoration.inline(from, to, { class: 'link-' + kind })`. On `docChanged`, map the old decorations and schedule a full rescan 250 ms after the last change (plugin view timer dispatching a meta transaction); a meta from `refreshLinkStyles` rescans immediately. No rescan inside a keystroke transaction.
  - `onLinkTrigger`: `handleTextInput` — when the input is `[`, the char before the cursor is `[`, and the cursor is not in a `code` mark or `codeBlock`: insert the `[` with a transaction, dispatch, call `onLinkTrigger({ from: pos - 1, to: pos + 1 })`, return true.
- [ ] **Step 4: Implement `link-commands.ts`** (`linkAt` via the link mark range at `pos`, default = selection head; `applyLink`: replace range → delete + insert linked text; cursor in a link → `extendMarkRange('link').setLink`; non-empty selection → `setLink`; else insert linked text; after inserting, clear the stored link mark so typing continues unlinked).

- [ ] **Step 5: Run** `npm test` — Expected: PASS, including all old round-trip cases.

- [ ] **Step 6: Commit**

```bash
git add src/renderer/src/editor/extensions.ts src/renderer/src/editor/link-commands.ts tests/editor-roundtrip.test.ts tests/editor-links.test.ts
git commit -m "feat(editor): broken-link styling, [[ trigger, link commands, keep <...> hrefs on save"
```

---

### Task 5: Per-tab navigation history and link updates in tabs

**Files:**
- Create: `src/renderer/src/nav-history.ts`
- Modify: `src/renderer/src/tabs.ts` (Tab gains `history`; new `navigate/back/forward/applyLinkUpdate`; `renamePath` remaps history; `runExclusive` waits for all tabs; `commitTitle` flushes other tabs and applies the update)
- Modify: `src/renderer/src/explorer.ts` (`renameNote`, `renameFolder`, `move` use `runExclusive` + `applyLinkUpdate`)
- Test: `tests/nav-history.test.ts`, `tests/tabs-links.test.ts`

**Interfaces:**
- Consumes: `LinkUpdateResult` (Task 3), `planRewrite`, `rewriteLinks` (Task 2), `NoteIndex` (Task 1).
- Produces:
  ```ts
  // nav-history.ts
  export class NavHistory {
    readonly back: string[]; readonly forward: string[]
    get canBack(): boolean; get canForward(): boolean
    peekBack(): string | null; peekForward(): string | null
    push(current: string): void              // current → back (no consecutive duplicate), clears forward
    goBack(current: string): void            // pops back, pushes current to forward
    goForward(current: string): void         // pops forward, pushes current to back
    rename(oldPath: string, newPath: string): void // exact or folder-prefix remap of all entries
    drop(path: string): void                 // remove all entries equal to path
  }
  // tabs.ts
  interface Tab { …; history: NavHistory }
  noteIndex: () => NoteIndex                 // set by main.ts (LinkController.index)
  linkHost: ((getPath: () => string) => EditorLinkHost) | null  // set by main.ts, used in open() (Task 6)
  navigate(tab: Tab, path: string, mode?: 'push' | 'back' | 'forward'): Promise<void>
  back(): Promise<void>; forward(): Promise<void>        // act on this.active
  applyLinkUpdate(r: LinkUpdateResult): void             // fire-and-forget; enqueues per tab
  runExclusive<T>(fn: () => Promise<T>): Promise<T>      // param `paths` removed; waits for ALL tabs
  ```

- [ ] **Step 1: Write the failing tests** in `tests/nav-history.test.ts`:

```ts
it('push / zurück / vor', () => {
  const h = new NavHistory()
  h.push('a.md'); h.push('b.md')                // jetzt auf c.md
  expect(h.peekBack()).toBe('b.md'); h.goBack('c.md')
  expect(h.peekForward()).toBe('c.md'); expect(h.canBack).toBe(true)
  h.goForward('b.md'); expect(h.back).toEqual(['a.md', 'b.md']); expect(h.canForward).toBe(false)
  h.goBack('c.md'); h.push('b.md'); expect(h.canForward).toBe(false) // neuer Weg löscht vorwärts
  h.push('b.md'); expect(h.back.filter((p) => p === 'b.md')).toHaveLength(1)
})
it('rename und drop', () => {
  const h = new NavHistory(); h.push('Work/a.md'); h.push('Workshop/b.md'); h.push('x.md')
  h.rename('Work', 'Job'); expect(h.back).toEqual(['Job/a.md', 'Workshop/b.md', 'x.md'])
  h.drop('x.md'); expect(h.back).toEqual(['Job/a.md', 'Workshop/b.md'])
})
```

- [ ] **Step 2: Run** `npx vitest run tests/nav-history.test.ts` — Expected: FAIL. Then implement `nav-history.ts`; Expected: PASS.

- [ ] **Step 3: Implement `navigate` in `tabs.ts`.** Extract the note-specific part of `open()` (title input value, `savedTitle`, `id/created/updated`, `missing=false`, `setContent(body, { contentType: 'markdown', emitUpdate: false })`, label, meta) into `private loadInto(tab: Tab, note: NoteData): void` and use it in both. `navigate` flow:
  1. `path === tab.path` → return. Another tab has `path` → `activate(that)`; return (history unchanged).
  2. Enqueue on `tab.queue`: `saveInQueue(tab)`; `readNote(path)`; on error toast `Notiz nicht gefunden: <path>`, `tab.history.drop(path)`, call `onPathsChanged()`, return.
  3. History: `push` → `history.push(tab.path)`; `back` → `goBack(tab.path)`; `forward` → `goForward(tab.path)`. Then `loadInto`, scroll `tab.view` to top, focus editor, `onActiveChange(tab)`, `onPathsChanged()`.
  - `back()/forward()` use `active.history.peekBack()/peekForward()` and `navigate(active, p, 'back'|'forward')`.
- [ ] **Step 4: Implement `applyLinkUpdate(r)`:** remember each tab's path before anything changes; `renamePath(m.from, m.to)` for each move (now also remaps every tab's `history`); build one `plan = planRewrite([...this.noteIndex().byPath.values()], r.change)`; then per tab, enqueued on its queue: if `tab.dirty` → `md = rewriteLinks(tab.editor.getMarkdown(), oldPathOfTab, plan)`, and if changed `setContent(md, { contentType: 'markdown', emitUpdate: false })` + `markDirty(tab)` (unsaved edits kept, links fixed); else if `r.rewritten` includes the tab's new path → reload like `reloadIfOpen` (keeps the selection; never touches a dirty tab).
- [ ] **Step 5: Change callers:**
  - `runExclusive(fn)` saves and awaits all tabs (rename can rewrite any note). Update the call in `explorer.remove`.
  - `commitTitle`: before `api.setTitle`, `await Promise.all(this.tabs.filter((t) => t !== tab).map((t) => this.save(t)))` (never `runExclusive` here: it would wait on this tab's own running queue); call `api.setTitle(tab.path, title, tab.savedTitle)`; then `this.applyLinkUpdate(r)` without awaiting.
  - `explorer.renameNote` (tab not open): `const r = await this.tabs.runExclusive(() => api.setTitle(node.path, title.trim()))`; `this.tabs.applyLinkUpdate(r)`. `renameFolder` / `move`: `runExclusive(() => api.…)`, then `applyLinkUpdate(r)` instead of `renamePath`, `remapExpanded(src, r.path)`.
- [ ] **Step 6: Write test `applyLinkUpdate rewrites a dirty tab in memory`** in a new `tests/tabs-links.test.ts` (`// @vitest-environment happy-dom`). Set `(window as any).api = fakeApi` **before** `const { Tabs } = await import('../src/renderer/src/tabs')` (`ui.ts` reads `window.api` at load). `fakeApi.readNote` resolves `{ path, id: 'T1', title: 'Todo', created: '', updated: '', body: '[Ich](Todo.md)' }`; `fakeApi.saveNote` resolves `{ path: req.path, id: 'T1', updated: '' }`. Create `new Tabs(div, div2, div3)`, set `tabs.noteIndex = () => createNoteIndex(['Work/Todo.md'])`, `const tab = await tabs.open('Work/Todo.md')`, make it dirty with `tab.editor.commands.insertContent('x')`, call `tabs.applyLinkUpdate({ path: 'Work/Aufgaben.md', change: { moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }] }, rewritten: [] })`, `await tab.queue`. Expect `tab.path === 'Work/Aufgaben.md'`, `tab.dirty === true`, `tab.editor.getMarkdown()` contains `[Ich](Aufgaben.md)`.

- [ ] **Step 7: Run** `npm test && npm run typecheck` — Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/renderer/src/nav-history.ts src/renderer/src/tabs.ts src/renderer/src/explorer.ts tests/nav-history.test.ts tests/tabs-links.test.ts
git commit -m "feat(tabs): per-tab back/forward and live link updates after rename/move"
```

---

### Task 6: Link picker dialog

**Files:**
- Create: `src/renderer/src/link-picker.ts`
- Modify: `src/renderer/src/search.ts` (export the title filter so both use it)
- Modify: `src/renderer/src/icons.ts` (add `globe`, `arrowLeft`, `arrowRight`)
- Modify: `src/renderer/src/styles.css` (picker styles, reuse `.overlay`, `.search-box`, `.search-hit`, tokens)
- Test: `tests/link-picker.test.ts` (`// @vitest-environment happy-dom`)

**Interfaces:**
- Consumes: `TreeNode` (`shared/api.ts`).
- Produces:
  ```ts
  // search.ts
  export function matchNotes(notes: TreeNode[], query: string, limit?: number): TreeNode[] // all whitespace terms in path, case-insensitive (today's Ctrl+P logic)
  // link-picker.ts
  export type LinkPick = { kind: 'note'; path: string } | { kind: 'web'; url: string }
  export interface LinkPickerOptions { tree: TreeNode; current?: LinkPick; at?: { x: number; y: number } }
  export function openLinkPicker(opts: LinkPickerOptions): Promise<LinkPick | null>
  ```
  DOM: overlay `.overlay` > `.link-picker` with `input.lp-search`, list `.lp-list` of `.lp-row` (`.lp-row.folder` / `.lp-row.note`, `.focus` on the selected row, `.lp-hint` = folder path), `input.lp-web`. Title "Link einfügen", web label "Webadresse".

- [ ] **Step 1: Write the failing tests:**

```ts
const tree: TreeNode = { type: 'folder', name: 'Notizen', path: '', children: [
  { type: 'folder', name: 'Work', path: 'Work', children: [
    { type: 'note', name: 'Meeting with Team Alpha', path: 'Work/Meeting with Team Alpha.md' },
    { type: 'note', name: 'Todo', path: 'Work/Todo.md' } ] },
  { type: 'folder', name: 'Inbox', path: 'Inbox', children: [] } ] }
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
const q = <T extends Element>(s: string) => document.querySelector<T>(s)!

it('Suche filtert, zeigt Ordner als Hinweis, Enter fügt ein', async () => {
  const p = openLinkPicker({ tree }); const s = q<HTMLInputElement>('.lp-search')
  s.value = 'meet'; s.dispatchEvent(new Event('input'))
  expect(document.querySelectorAll('.lp-row.note')).toHaveLength(1)
  expect(q('.lp-row.note .lp-hint').textContent).toBe('Work')
  key(s, 'Enter')
  expect(await p).toEqual({ kind: 'note', path: 'Work/Meeting with Team Alpha.md' })
  expect(document.querySelector('.overlay')).toBeNull()
})
it('Baum: Pfeiltasten, Enter auf Ordner klappt auf', async () => {
  const p = openLinkPicker({ tree }); const s = q<HTMLInputElement>('.lp-search')
  expect([...document.querySelectorAll('.lp-row')].map((r) => r.textContent?.trim())).toEqual(['Work', 'Inbox'])
  key(s, 'Enter')                                   // Work aufklappen
  key(s, 'ArrowDown'); key(s, 'ArrowDown'); key(s, 'ArrowUp'); key(s, 'ArrowDown'); key(s, 'Enter')
  expect(await p).toEqual({ kind: 'note', path: 'Work/Todo.md' })
})
it('Esc bricht ab', async () => {
  const p = openLinkPicker({ tree }); key(q('.lp-search'), 'Escape')
  expect(await p).toBeNull()
})
it('Webadresse', async () => {
  const p = openLinkPicker({ tree }); const w = q<HTMLInputElement>('.lp-web')
  w.value = 'example.com'; key(w, 'Enter')
  expect(await p).toEqual({ kind: 'web', url: 'https://example.com' })
})
it('Bearbeiten: aktuelles Ziel ist vorausgewählt', async () => {
  const p = openLinkPicker({ tree, current: { kind: 'note', path: 'Work/Todo.md' } })
  expect(q('.lp-row.focus').textContent).toContain('Todo')
  key(q('.lp-search'), 'Enter'); expect(await p).toEqual({ kind: 'note', path: 'Work/Todo.md' })
  const w = openLinkPicker({ tree, current: { kind: 'web', url: 'https://a.ch' } })
  expect(q<HTMLInputElement>('.lp-web').value).toBe('https://a.ch'); key(q('.lp-web'), 'Escape'); await w
})
```

- [ ] **Step 2: Run** `npx vitest run tests/link-picker.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement.** Empty query → tree (folders collapsed except those on the path of `current`); non-empty → flat `matchNotes(allNotes(tree), query, 50)` list. `↑/↓` move `.focus` over visible rows, `Enter` on a folder toggles it, on a note resolves. `Tab` / `Shift+Tab` switch between the two inputs. Web normalization = today's `editLink` rule: `/^(https?:|mailto:)/i` as-is, else `https://` + value; empty web input + Enter does nothing. Clicking a row = select + Enter. `Esc`, click on the overlay background → `null`. With `at`, position the box below that point (clamped to the window); otherwise centered like `.search-box`. Capture-phase keydown handlers must `stopPropagation` like `ui.ts` `dialog`. Switch `search.ts` title mode to `matchNotes`.

- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/link-picker.ts src/renderer/src/search.ts src/renderer/src/icons.ts src/renderer/src/styles.css tests/link-picker.test.ts
git commit -m "feat(ui): link picker with search, note tree and web address"
```

---

### Task 7: Wire it up: open links, context menu, toolbar, keys

**Files:**
- Create: `src/renderer/src/link-controller.ts`
- Modify: `src/renderer/src/editor/note-editor.ts:84-151` (host interface, replace the Ctrl+click handler)
- Modify: `src/renderer/src/tabs.ts:125` (pass `links: this.linkHost?.(() => tab.path)` and the two new extension options)
- Modify: `src/renderer/src/ribbon.ts` (drop `editLink` + `promptDialog` import; nav arrows; `onLink`)
- Modify: `src/renderer/src/explorer.ts` (`onTreeLoaded` callback at the end of `refresh()`)
- Modify: `src/renderer/src/main.ts` (create controller, keys, mouse buttons)
- Modify: `src/renderer/src/styles.css:229-230`

**Interfaces:**
- Consumes: Task 1 `resolveLink/noteHref/createNoteIndex`; Task 4 `applyLink/removeLink/linkAt/refreshLinkStyles` and options; Task 5 `navigate/back/forward/noteIndex/linkHost`; Task 6 `openLinkPicker`.
- Produces:
  ```ts
  // note-editor.ts
  export interface EditorLinkHost {
    kind(href: string): LinkKind
    open(href: string, newTab: boolean): void
    menu(editor: Editor, href: string, x: number, y: number): void
    trigger(editor: Editor, range: { from: number; to: number }): void
  }
  export interface NoteEditorHost { getPath(): string; onChange(): void; links?: EditorLinkHost }
  // link-controller.ts
  export class LinkController {
    index: NoteIndex
    constructor(tabs: Tabs, explorer: Explorer)
    refreshIndex(): void                                    // from explorer.allNotes(); then refreshLinkStyles on every tab editor
    host(getPath: () => string): EditorLinkHost
    open(href: string, fromPath: string, newTab: boolean): Promise<void>
    edit(editor: Editor, fromPath: string, replace?: { from: number; to: number }, at?: { x: number; y: number }): Promise<void>
  }
  // ribbon.ts
  onLink: (editor: Editor) => void; onBack: () => void; onForward: () => void
  setNav(canBack: boolean, canForward: boolean): void
  // explorer.ts
  onTreeLoaded: () => void
  ```

- [ ] **Step 1: `note-editor.ts`:** remove the Ctrl+click listener. With `host.links`: `click` (button 0) on an `a` while the selection is empty → `preventDefault`, `links.open(href, e.ctrlKey || e.metaKey)`; `mousedown` button 1 on an `a` → `preventDefault` (no autoscroll); `auxclick` button 1 → `links.open(href, true)`; `contextmenu` on an `a` → `preventDefault`, put the cursor at `posAtCoords`, `links.menu(editor, href, x, y)`. Pass `linkKind: links.kind` and `onLinkTrigger: (r) => links.trigger(editor, r)` into `createExtensions`.
- [ ] **Step 2: `link-controller.ts`:**
  - `open`: `resolveLink(href, fromPath, index)`. `web` → `api.openExternal(url)`. `note` → if `tabs.find(path)` → `activate`; else `newTab` ? `tabs.open(path)` (new tab, focused) : `tabs.navigate(tabs.find(fromPath)!, path)`. `broken` → `toast('Verlinkte Notiz nicht gefunden: <path>', 'error')`. `other` → nothing.
  - `edit`: `current` from `linkAt(editor)` (note → `{ kind: 'note', path }`, web → `{ kind: 'web', url: href }`); `openLinkPicker({ tree: explorer.tree, current, at })`; `null` → focus editor (the typed `[[` stays). Note pick → text = `(await api.readNote(path)).title || name`, href = `noteHref(fromPath, path, fragment)` where `fragment` is kept only if the existing link already pointed at the same note. Web pick → text = url, href = url. Then `applyLink(editor, { href, text }, replace)`.
  - `host(getPath).trigger(editor, range)` → `edit(editor, getPath(), range, coordsAtPos(range.to))`.
  - `menu` (via `showMenu` from `ui.ts`): `Öffnen` · `In neuem Tab öffnen` · `Link bearbeiten` · `Link entfernen` · `Adresse kopieren` (`navigator.clipboard.writeText(href)`, toast `Adresse kopiert`).
- [ ] **Step 3: `ribbon.ts`:** the link button and `Ctrl+K` call `this.onLink(editor)`; title `Link (Ctrl+K)`. Prepend `button.rb.nav-back` (`arrowLeft`, title `Zurück (Alt+←)`) and `button.rb.nav-forward` (`arrowRight`, `Vorwärts (Alt+→)`) plus an `rb-sep`; `setNav` sets their `disabled`. CSS: `.rb:disabled { opacity: .35; pointer-events: none; }`.
- [ ] **Step 4: `main.ts`:** `const links = new LinkController(tabs, explorer)`; `tabs.linkHost = (g) => links.host(g)`; `tabs.noteIndex = () => links.index`; `explorer.onTreeLoaded = () => links.refreshIndex()`; `ribbon.onLink = (e) => tabs.active && void links.edit(e, tabs.active.path)`; `ribbon.onBack/onForward = () => void tabs.back()/forward()`; call `ribbon.setNav(!!t?.history.canBack, !!t?.history.canForward)` in `onActiveChange` and `onPathsChanged`. In the keydown handler, before the `if (!ctrl) return`: `Alt+ArrowLeft/ArrowRight` without Ctrl/Shift → `tabs.back()/forward()`, `preventDefault`. `document.addEventListener('mouseup', …)`: button 3 → back, 4 → forward, `preventDefault`. Remove the `ctrl-down` class toggling (only used for links).
- [ ] **Step 5: `styles.css`:** `.tiptap a { cursor: pointer; }`; delete the `body.ctrl-down` rule; `.tiptap a.link-broken { color: var(--text-muted); text-decoration-style: dashed; text-decoration-color: var(--text-faint); }`.
- [ ] **Step 6: Run** `npm test && npm run typecheck && npm run build` — Expected: PASS. Then `npm run dev`, manually: insert via button, `Ctrl+K`, `[[`; click opens in same tab; `Ctrl+click` / middle click opens a new tab; target already open → switches; `Alt+←/→`, mouse 4/5 and the arrows work; right-click menu shows the five entries and **not** the native spelling menu; broken link is dashed and shows the toast; web link opens the browser with a plain click.
- [ ] **Step 6b: Design pass (CLAUDE.md rule).** Invoke `impeccable` on the link picker, the link context menu, the nav arrows and the broken-link style (hierarchy, spacing, focus states, German UI copy), and `emil-design-eng` for the picker open/close and hover/press states (keep motion short; none on keyboard-driven list movement). Then run `unslop-ui` (with `--surface`) on the same files. Only design tokens from `styles.css`. Re-run `npm test && npm run typecheck && npm run build` — Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/renderer/src/link-controller.ts src/renderer/src/editor/note-editor.ts src/renderer/src/tabs.ts src/renderer/src/ribbon.ts src/renderer/src/explorer.ts src/renderer/src/main.ts src/renderer/src/styles.css
git commit -m "feat(links): open, edit and navigate note links from editor, toolbar and keyboard"
```

---

### Task 8: Docs, e2e and quality gates

**Files:**
- Modify: `README.md` (Usage table + project layout)
- Modify: `SPEC.md` (sections 1, 4, 7)
- Modify: `scripts/e2e.mjs` (new step before "8. Löschen")

**Interfaces:**
- Consumes: everything above; e2e selectors `.lp-search`, `.note-view.active .tiptap a`, `.tab.active .tab-title`, `.tree-row`, `.menu-item`, `.dialog input`.
- Produces: nothing.

- [ ] **Step 1: e2e step "7c. Notiz-Links"** in `scripts/e2e.mjs` (add a helper `findMd(name)` that searches `vault` recursively and returns the absolute path or `null`):
  1. `#new-note`, type `Linkziel`, `Enter`, type `Zieltext`; `#new-note`, type `Linkquelle`, `Enter`, type `Siehe `; `Control+K`; type `Linkziel` into `.lp-search`; `Enter`; `sleep(900)`.
  2. `check(readFileSync(findMd('Linkquelle.md'),'utf8').includes('[Linkziel](Linkziel.md)'), 'Link in Standardform gespeichert')`.
  3. Click `.note-view.active .tiptap a:has-text("Linkziel")`; `sleep(400)`; check `.tab.active .tab-title` is `Linkziel` and the tab count did not change (`'Klick auf Link öffnet Notiz im selben Tab'`).
  4. `Alt+ArrowLeft`; `sleep(400)`; check active tab title `Linkquelle` (`'Alt+← geht zurück'`).
  5. Right-click `.tree-row:has-text("Linkziel")` → `.menu-item:has-text("Umbenennen")` → `Control+A`, type `Linkziel Neu`, `Enter`; `sleep(900)`; check the source file contains `[Linkziel Neu](Linkziel%20Neu.md)` (`'Umbenennen aktualisiert Link in anderer Notiz'`) and `.note-view.active .tiptap a` text is `Linkziel Neu` (`'Offener Tab zeigt neuen Linktext'`). Screenshot `5c-links.png`.
- [ ] **Step 2: README.md:** Usage table: `Ctrl+K` → "Insert link (note or web address)", add `[[` "Link picker while typing", "Click a link" → "Open (note in same tab, web link in browser)", `Ctrl+Click` / middle click → "Open note in new tab", `Alt+←` / `Alt+→` (mouse buttons 4/5) → "Back / forward in this tab"; remove "Ctrl+Click → Open link in browser"; one line under the table: links are standard relative Markdown links and are updated automatically when notes or folders are renamed or moved. Project layout: add `src/shared/links.ts` + `src/shared/link-rewrite.ts` ("Link resolving and rewriting, no Electron, fully tested") and `src/renderer/src/link-picker.ts`.
- [ ] **Step 3: SPEC.md:** decisions table row "Links between notes" → "**Standard Markdown links**, relative, kept valid on rename/move"; 4 "Toolbar": back/forward arrows at the left, link button/`Ctrl+K` open the link picker; 4 "Links": replace both bullets with the spec's behavior (picker, `[[`, click/Ctrl/middle click, right-click menu, broken style, one tab per note, back/forward) and note the future command palette shortcut `Ctrl+Shift+P`; 7 "Later": remove item 1 and add it to Version 1 as done ("Links between notes (V2 feature F1)").
- [ ] **Step 4: Run all quality gates:**

Run: `npm test` — Expected: all test files PASS.
Run: `npm run typecheck` — Expected: no errors.
Run: `npm run build && node scripts/e2e.mjs` — Expected: last line `ALLE TESTS OK`, including the five new checks.

- [ ] **Step 5: Commit**

```bash
git add README.md SPEC.md scripts/e2e.mjs
git commit -m "docs: note links in README and SPEC; e2e covers link click, back and rename"
```
