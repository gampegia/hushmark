# Quick Capture and Dump Lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `Ctrl+Alt+N` opens a small capture window that appends a thought as `- [ ] <text>` to a dump list (a note flagged `dump: true` or `dump: global`) without showing the main window, and checking an entry in a dump list moves it to a `## Erledigt` section.

**Architecture:** Pure, Electron-free modules carry the logic: `src/shared/dump.ts` (flag parsing, text-level append before `## Erledigt`), `src/main/dump-lists.ts` (cached index of dump lists + chooser labels), `src/main/capture-service.ts` (draft, recent lists, submit order that never loses a thought) and `src/renderer/src/editor/dump-move.ts` (the "Erledigt" move as a ProseMirror `appendTransaction`). The main process appends to files at text level (frontmatter bytes untouched except the `updated` line); if the list is open in a tab, main asks the main-window renderer to insert the entry into that tab and save it through the tab's queue instead, so no "changed outside" conflict arises. A second renderer entry (`capture.html` + `src/preload/capture.ts`) is the capture window, created hidden at startup.

**Tech Stack:** Electron 45, TypeScript 5.9 (strict, `noUnusedLocals/Parameters`), TipTap 3 + `@tiptap/markdown`, electron-vite 6 (multi-entry renderer/preload), vitest 5 (+ happy-dom for DOM/editor tests), playwright-core e2e in `scripts/e2e.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-28-quick-capture-design.md`

## Global Constraints

- Shortcut `Ctrl+Alt+N` (Electron accelerator `Control+Alt+N`) opens the capture window, also when the main window is hidden in the tray. The main window never appears and never takes focus on capture.
- Capture keys: single-line input; `Enter` appends and closes; `Enter` on empty input closes without saving; `Esc` closes without saving; `Tab`/`ArrowDown` next list, `Shift+Tab`/`ArrowUp` previous list; `ArrowLeft`/`ArrowRight` stay text-cursor keys.
- After closing, focus returns to the program the user was in before.
- Blur hides the window and keeps text + selected list as a draft, persisted in the app config (debounced while typing and immediately on blur). Saving an entry uses `atomicWrite`.
- Chooser lists only notes with `dump: true` (project) or `dump: global` anywhere in the vault. The global list is first and preselected, always labelled `Allgemein`; others follow, most recently used first. Only a restored draft preselects another list.
- Global list = the note with `dump: global`, wherever it lives. None: first capture creates `Inbox/Allgemein.md` with `dump: global` (with the usual ` (2)` suffix). Never add the flag to an existing note. Several flagged: first by path order.
- Explorer folder context menu: `Dump-Liste hier anlegen` creates note `Dump` with `dump: true` in that folder and opens it; if the folder already has a dump list, that one opens instead.
- Chooser label = name of the folder containing the list; duplicates get ` / <note title>` (`Hushmark / Ideen`).
- Entry format `- [ ] <text>`, inserted after the last open entry: before the `## Erledigt` heading if present, otherwise at the end. Text written as typed (Markdown), line breaks impossible.
- In dump lists only: checking an open entry moves it (with nested items) to the end of the `## Erledigt` section at the bottom (heading created if missing); unchecking an entry inside "Erledigt" moves it back to the end of the open entries; the move is one undo step.
- Tray menu: `Schnell erfassen (Ctrl+Alt+N)`; `Neue Notiz in Inbox` stays available there.
- Capture window visible and typeable within about 150 ms of the shortcut (window created hidden at startup).
- Round-trip guarantee: saving a list never changes Markdown or frontmatter the user did not touch. Unknown frontmatter and Markdown survive. History snapshots keep working.
- A list open in a tab, clean or dirty, shows the new entry and keeps the user's edits; no "changed outside" conflict.
- Windows paths, spaces and umlauts in folder names work.
- UI copy German; repo docs English, plain, no em dashes; new code comments may be English. Colors only via the design tokens in `src/renderer/src/styles.css`.
- Non-goals: showing existing entries in the capture field, multi-line entries, formatting, removing lists via UI, auto-sorting, dictation/mobile/sync, capture while fully quit.
- Quality gates: `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`.

## Review Focus

1. **Entry text with pasted line breaks, surrounding spaces or only spaces**: becomes one trimmed line; blank after trimming behaves like empty `Enter` (closes, nothing written). Pinned in Task 1 (`entryText`) and Task 4 (`blank submit writes nothing`).
2. **A dump list edited in Notepad (CRLF, BOM, no trailing newline, comments in frontmatter)**: the entry uses the file's line ending, the frontmatter bytes stay identical except the `updated` value. Pinned in Task 1 (`keeps CRLF`) and Task 2 (`appendDumpEntry keeps frontmatter bytes`).
3. **`## Erledigt` inside a fenced code block, or a list with nested items / a paragraph as last content**: the code block is not the section; the entry lands at top level and parses as a new task item. Pinned in Task 1 (`ignores heading in code fence`, `after nested items`, `after paragraph`).
4. **The draft's list was renamed, moved or deleted before the next open**: the text comes back, the selection falls back to `Allgemein`; submitting to a list that vanished keeps the draft and shows a message. Pinned in Task 4 (`draft falls back to Allgemein`, `missing list keeps draft`).
5. **Global list renamed or moved while the app runs, or two notes flagged `dump: global`**: it stays `Allgemein` (found by flag, not path); with two flags the first by path order wins and the other is not listed as a project list. Pinned in Task 3 (`global by flag after rename`, `two global flags`).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/shared/dump.ts` (new) | Pure: `DumpKind`, `dumpKindOf`, `entryText`, `appendEntry`, `GLOBAL_KEY`, `GLOBAL_LABEL`, `ERLEDIGT`. No `node:` imports (used by main and renderer). |
| `src/main/frontmatter.ts` | Add `splitFrontmatter`, `setUpdatedLine` (text-level, no re-serialize). |
| `src/main/vault.ts` | `readNote` returns `dump`; `notePaths`, `readDumpInfo`, `appendDumpEntry`, `createGlobalDumpList`, `findOrCreateDumpList`. |
| `src/main/dump-lists.ts` (new) | `DumpIndex` (cached scan, incremental update) and `buildChooser` (order + labels). |
| `src/main/config.ts` | `capture: { draft, recent }` in `Config`. |
| `src/main/capture-service.ts` (new) | Electron-free capture logic: state, draft, submit order, routing to open tab. |
| `src/main/capture-window.ts` (new) | Electron glue: hidden window, show/position/hide, focus return, capture IPC. |
| `src/main/index.ts` | Wire index, service, window, shortcut, tray, test trigger, `dump-append` round trip, `createDumpList` IPC. |
| `src/shared/api.ts` | `NoteData.dump`, `CreatedDumpList`, capture types, `NotesApi.createDumpList`, `NotesApi.onDumpAppend`. |
| `src/preload/index.ts` | `createDumpList`, `onDumpAppend`. |
| `src/preload/capture.ts` (new) | `window.capture: CaptureApi`. |
| `electron.vite.config.ts` | Second preload and renderer entry (`capture`). |
| `src/renderer/capture.html`, `src/renderer/src/capture/capture.ts`, `capture-view.ts`, `capture.css` (new) | Capture window UI. |
| `src/renderer/src/tabs.ts` | `Tab.dump`, `appendToOpen`. |
| `src/renderer/src/main.ts` | `api.onDumpAppend` wiring. |
| `src/renderer/src/editor/dump-move.ts` (new), `extensions.ts`, `note-editor.ts` | Erledigt move extension, `isDumpList` option. |
| `src/renderer/src/explorer.ts` | Folder menu entry `Dump-Liste hier anlegen`. |
| `src/renderer/index.html` | Empty-state shortcut copy. |
| `tests/dump-entry.test.ts`, `tests/vault-dump.test.ts`, `tests/dump-lists.test.ts`, `tests/capture-service.test.ts`, `tests/tabs-dump.test.ts`, `tests/editor-dump-move.test.ts`, `tests/capture-view.test.ts` (new); `tests/config.test.ts`, `tests/editor-roundtrip.test.ts` | Unit tests. |
| `README.md`, `SPEC.md`, `scripts/e2e.mjs` | Docs + e2e. |

Editor facts verified on this repo (use them in expectations): the editor serializes a heading followed by a list as `## Erledigt\n\n- [x] c` (blank line after the heading), a paragraph followed by a list with a blank line between, and nested task items with two-space indent. The TaskItem checkbox toggles via `tr.setNodeMarkup(pos, undefined, { ...attrs, checked })` (one `ReplaceAroundStep`).

---

### Task 1: Dump flag and text-level append (`src/shared/dump.ts`)

**Files:**
- Create: `src/shared/dump.ts`
- Test: `tests/dump-entry.test.ts` (`// @vitest-environment happy-dom`, for the editor round-trip case)
- Modify: `tests/editor-roundtrip.test.ts` (one new case)

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export type DumpKind = 'global' | 'project'
  export const GLOBAL_KEY = ''            // chooser key of the global list (exists or not)
  export const GLOBAL_LABEL = 'Allgemein'
  export const ERLEDIGT = 'Erledigt'
  export function dumpKindOf(value: unknown): DumpKind | null   // true | 'true' → 'project'; 'global' → 'global'; else null
  export function entryText(raw: string): string                // line breaks → one space, trimmed
  export function appendEntry(body: string, text: string): string  // body = note text after frontmatter
  ```

- [ ] **Step 1: Write the failing tests** in `tests/dump-entry.test.ts`:

```ts
it('dumpKindOf', () => {
  expect(dumpKindOf(true)).toBe('project'); expect(dumpKindOf('true')).toBe('project')
  expect(dumpKindOf('global')).toBe('global')
  for (const v of [false, 'false', undefined, null, 1, 'Global ', 'yes']) expect(dumpKindOf(v)).toBeNull()
})
it('entryText', () => {
  expect(entryText('  Idee\r\nzwei\ndrei  ')).toBe('Idee zwei drei')
  expect(entryText(' \n ')).toBe('')
})
const add = (body: string) => appendEntry(body, 'Neu')
it('empty body', () => { expect(add('')).toBe('- [ ] Neu\n'); expect(add('\n')).toBe('- [ ] Neu\n') })
it('at the end of the open list', () => expect(add('- [ ] a\n- [ ] b\n')).toBe('- [ ] a\n- [ ] b\n- [ ] Neu\n'))
it('no trailing newline', () => expect(add('- [ ] a')).toBe('- [ ] a\n- [ ] Neu\n'))
it('before ## Erledigt', () =>
  expect(add('- [ ] a\n\n## Erledigt\n\n- [x] c\n')).toBe('- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c\n'))
it('spec example form (no blank line after heading)', () =>
  expect(add('- [ ] a\n- [ ] b\n\n## Erledigt\n- [x] c\n')).toBe('- [ ] a\n- [ ] b\n- [ ] Neu\n\n## Erledigt\n- [x] c\n'))
it('only Erledigt section', () => expect(add('## Erledigt\n\n- [x] c\n')).toBe('- [ ] Neu\n\n## Erledigt\n\n- [x] c\n'))
it('after nested items, at top level', () =>
  expect(add('- [ ] a\n  - [ ] sub\n')).toBe('- [ ] a\n  - [ ] sub\n- [ ] Neu\n'))
it('after paragraph: blank line first', () => expect(add('Notiz\n')).toBe('Notiz\n\n- [ ] Neu\n'))
it('keeps trailing blank lines and CRLF', () => {
  expect(add('- [ ] a\n\n\n')).toBe('- [ ] a\n- [ ] Neu\n\n\n')
  expect(add('- [ ] a\r\n\r\n## Erledigt\r\n')).toBe('- [ ] a\r\n- [ ] Neu\r\n\r\n## Erledigt\r\n')
})
it('ignores heading in code fence; uses the last real heading', () => {
  const b = '```\n## Erledigt\n```\n\n- [ ] a\n\n## Erledigt\n\n- [x] c\n'
  expect(add(b)).toBe('```\n## Erledigt\n```\n\n- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c\n')
})
it('appended canonical list survives the editor round-trip', () => {
  const md = add('- [ ] a\n\n## Erledigt\n\n- [x] c\n')
  expect(roundTrip(md).trim()).toBe(md.trim()) // roundTrip as in editor-roundtrip.test.ts
})
```

And in `tests/editor-roundtrip.test.ts` add to `CASES`: `dumpList: '- [ ] Idee für Fokus-Modus\n- [ ] Prof wegen Abgabe fragen\n\n## Erledigt\n\n- [x] Icon neu machen'`.

- [ ] **Step 2: Run** `npx vitest run tests/dump-entry.test.ts tests/editor-roundtrip.test.ts`. Expected: FAIL (module `src/shared/dump` not found); the new round-trip case passes already.

- [ ] **Step 3: Implement `src/shared/dump.ts`.** `appendEntry` rules (the tests pin the outputs):
  - `eol` = `'\r\n'` if `body` contains `\r\n`, else `'\n'`. Split into lines on `/\r?\n/` (a trailing newline gives a final empty element; drop it and re-add one `eol` at the end).
  - Track fenced code (lines starting with ` ``` ` or `~~~`, matching opener). The section heading is the **last** line outside fences matching `/^##[ \t]+Erledigt[ \t]*#*[ \t]*$/`.
  - Region = lines before that heading (all lines if none). `k` = last non-blank line of the region. Entry line = `- [ ] ${text}`.
  - `k` missing (region empty or blank): result = entry line + `eol`; if a heading exists, followed by one blank line and the lines from the heading on (blank lines that preceded the heading are dropped).
  - Line `k` is a list line (`/^\s*([-*+]|\d+[.)])\s/`) or an indented continuation (`/^\s+\S/`): insert the entry directly after `k`. Otherwise insert a blank line and then the entry after `k`. Everything after the insertion point stays as it was.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `git add src/shared/dump.ts tests/dump-entry.test.ts tests/editor-roundtrip.test.ts && git commit -m "feat: add dump list flag parsing and text-level entry append"`

---

### Task 2: Vault support for dump lists (`src/main/frontmatter.ts`, `src/main/vault.ts`)

**Files:**
- Modify: `src/main/frontmatter.ts`, `src/main/vault.ts`, `src/shared/api.ts` (`NoteData.dump`, `CreatedDumpList`)
- Test: `tests/vault-dump.test.ts`

**Interfaces:**
- Consumes: `dumpKindOf`, `entryText`, `appendEntry`, `DumpKind` (Task 1).
- Produces:
  ```ts
  // frontmatter.ts
  export function splitFrontmatter(text: string): { head: string; body: string } // head + body === text; body === parseNote(text).body
  export function setUpdatedLine(head: string, iso: string): string               // replaces the value of a top-level `updated:` line only
  // api.ts
  interface NoteData { /* existing */ dump?: DumpKind }
  export interface CreatedDumpList { path: string; created: boolean }
  // vault.ts (class Vault)
  export interface DumpListFile { path: string; title: string; kind: DumpKind }
  notePaths(): string[]                                  // relative paths of all notes (no hidden folders)
  readDumpInfo(rel: string): DumpListFile | null         // null when not flagged or unreadable
  appendDumpEntry(rel: string, text: string): SaveResult // throws VaultError on blank text, fs errors propagate
  createGlobalDumpList(): string                         // relative path of the new Inbox/Allgemein[ (n)].md
  findOrCreateDumpList(folderRel: string): CreatedDumpList
  ```

- [ ] **Step 1: Write the failing tests** in `tests/vault-dump.test.ts` (temp dir + `new Vault(dir, ...)` as in `tests/vault.test.ts`):

```ts
it('splitFrontmatter is lossless', () => {
  for (const t of ['---\nid: X\n---\n\nText\n', '---\r\nid: X\r\n---\r\n\r\n- [ ] a\r\n', '﻿---\nid: X\n---\nBody', 'kein FM\n', '---\n: kaputt\n---\nB'])
    { const s = splitFrontmatter(t); expect(s.head + s.body).toBe(t); expect(s.body).toBe(parseNote(t).body) }
})
it('setUpdatedLine changes only the updated value', () => {
  const h = '---\nid: X\n# Kommentar\nupdated: 2026-01-01T00:00:00+01:00\nmeta:\n  updated: alt\n---\n\n'
  expect(setUpdatedLine(h, 'NEU')).toBe(h.replace('updated: 2026-01-01T00:00:00+01:00', 'updated: NEU'))
  expect(setUpdatedLine("---\nupdated: '2026'\n---\n", 'NEU')).toBe("---\nupdated: 'NEU'\n---\n")
  expect(setUpdatedLine('---\nid: X\n---\n', 'NEU')).toBe('---\nid: X\n---\n')
})
it('readNote reports the dump kind', () => { /* write dump: true / dump: global / none; expect .dump 'project' / 'global' / undefined */ })
it('appendDumpEntry keeps frontmatter bytes', () => {
  const src = '---\r\nid: X\r\n# Kommentar\r\nfremd: wert\r\nupdated: 2026-01-01T00:00:00+01:00\r\ndump: true\r\n---\r\n\r\n- [ ] a\r\n'
  writeFileSync(join(dir, 'P', 'Dump.md'), src)   // mkdir P first
  const r = vault.appendDumpEntry('P/Dump.md', ' Neu \n')
  const out = readFileSync(join(dir, 'P', 'Dump.md'), 'utf8')
  expect(out).toBe(src.replace('2026-01-01T00:00:00+01:00', r.updated).replace('- [ ] a\r\n', '- [ ] a\r\n- [ ] Neu\r\n'))
  expect(vault.changedOutside('P/Dump.md')).toBe(false)
})
it('appendDumpEntry snapshots a file changed outside', () => { /* readNote, then writeFileSync new text, append → .notes/history/X has one file */ })
it('appendDumpEntry rejects blank text', () => expect(() => vault.appendDumpEntry('P/Dump.md', '  ')).toThrow())
it('createGlobalDumpList', () => {
  writeFileSync(join(dir, 'Inbox', 'Allgemein.md'), 'eigene Notiz\n')
  expect(vault.createGlobalDumpList()).toBe('Inbox/Allgemein (2).md')
  expect(readFileSync(join(dir, 'Inbox', 'Allgemein.md'), 'utf8')).toBe('eigene Notiz\n')  // never flagged
  expect(vault.readDumpInfo('Inbox/Allgemein (2).md')).toEqual({ path: 'Inbox/Allgemein (2).md', title: 'Allgemein', kind: 'global' })
})
it('findOrCreateDumpList creates once, then reuses; umlaut folder', () => {
  mkdirSync(join(dir, 'Projekt Ä'))
  expect(vault.findOrCreateDumpList('Projekt Ä')).toEqual({ path: 'Projekt Ä/Dump.md', created: true })
  expect(vault.findOrCreateDumpList('Projekt Ä')).toEqual({ path: 'Projekt Ä/Dump.md', created: false })
  expect(vault.readDumpInfo('Projekt Ä/Dump.md')).toMatchObject({ title: 'Dump', kind: 'project' })
})
it('findOrCreateDumpList returns an existing flagged note of the folder', () => { /* P/Ideen.md with dump: true → { path: 'P/Ideen.md', created: false } */ })
it('readDumpInfo title falls back to the file name', () => { /* '---\ndump: true\n---\n' in Q/Liste.md → title 'Liste' */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/vault-dump.test.ts`. Expected: FAIL (functions not defined).

- [ ] **Step 3: Implement.**
  - `splitFrontmatter`: same `FM` regex and validity check as `parseNote`; the head also takes the one blank line that `parseNote` strips. Invalid or missing frontmatter: `head` = BOM if present, else `''`.
  - `setUpdatedLine`: regex `/^updated:([ \t]*)(['"]?)[^\r\n]*?\2([ \t]*)$/m` style; keep the quote character of the old value; no top-level `updated:` line → unchanged.
  - `readNote` sets `dump: dumpKindOf(doc.get('dump')) ?? undefined`.
  - `appendDumpEntry`: `t = entryText(text)`, blank → `VaultError('Leerer Eintrag')`. Read file, same snapshot rule as `saveNote` (changed outside or `snapshotDue`), `out = setUpdatedLine(head, localIso()) + appendEntry(body, t)`, `atomicWrite`, `known.set`. Return `{ path, id, updated }` (`id` via `getStr(parseNote(text).doc, 'id')`).
  - `createGlobalDumpList`: like `createNote` in `INBOX_DIR`, name via `uniqueName(dir, 'Allgemein', '.md')`, frontmatter `{ id, title: 'Allgemein', created, updated, dump: 'global', schema }`, empty body.
  - `findOrCreateDumpList`: direct `.md` children of the folder sorted with the vault collator; first with `readDumpInfo` non-null wins; else create `Dump.md` (`uniqueName`) with `{ id, title: 'Dump', created, updated, dump: true, schema }`.

- [ ] **Step 4: Run** `npx vitest run tests/vault-dump.test.ts tests/vault.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** `git add src/main/frontmatter.ts src/main/vault.ts src/shared/api.ts tests/vault-dump.test.ts && git commit -m "feat: vault operations for dump lists with text-level append"`

---

### Task 3: Dump list index and chooser (`src/main/dump-lists.ts`)

**Files:**
- Create: `src/main/dump-lists.ts`
- Modify: `src/shared/api.ts` (`DumpListOption`)
- Test: `tests/dump-lists.test.ts`

**Interfaces:**
- Consumes: `DumpListFile`, `Vault.notePaths`, `Vault.readDumpInfo` (Task 2); `GLOBAL_KEY`, `GLOBAL_LABEL` (Task 1).
- Produces:
  ```ts
  // api.ts
  export interface DumpListOption { key: string; label: string }  // key = GLOBAL_KEY or the list's relative path
  // dump-lists.ts
  export interface DumpSource { notePaths(): string[]; readDumpInfo(rel: string): DumpListFile | null }
  export function comparePaths(a: string, b: string): number  // Intl.Collator('de', { numeric: true, sensitivity: 'base' })
  export class DumpIndex {
    constructor(source: DumpSource)
    rescan(): void
    update(changed: string[]): void      // .md → re-read that file; path whose last segment has no '.' → rescan; others ignored
    lists(): DumpListFile[]              // sorted by comparePaths
    global(): DumpListFile | null        // first kind 'global' in lists()
  }
  export function buildChooser(lists: DumpListFile[], recent: string[]): DumpListOption[]
  ```

- [ ] **Step 1: Write the failing tests** in `tests/dump-lists.test.ts` (fake `DumpSource` over a `Map<string, DumpListFile | null>`; count `readDumpInfo` calls):

```ts
it('finds flagged notes anywhere, ignores others', () => { /* lists().map(l => l.path) equals flagged paths in path order */ })
it('global by flag after rename', () => {
  // A/Allg.md global; index.rescan(); rename in source to Z/Neu.md; index.update(['A/Allg.md', 'Z/Neu.md'])
  expect(index.global()?.path).toBe('Z/Neu.md')
})
it('two global flags: first by path order wins and the other is not a project list', () => {
  // 'B/g.md' and 'A/g.md' global, 'C/Dump.md' project
  expect(index.global()?.path).toBe('A/g.md')
  expect(buildChooser(index.lists(), []).map((o) => o.key)).toEqual(['', 'C/Dump.md'])
})
it('update re-reads only changed notes, rescans on folder events', () => {
  index.rescan(); reads = 0
  index.update(['P/Dump.md', '_assets/x.png']); expect(reads).toBe(1)
  index.update(['Projekte']); expect(reads).toBeGreaterThan(1)
})
it('removed file disappears', () => { /* source returns null → update([path]) → not in lists() */ })
it('buildChooser: Allgemein first even without a global file', () =>
  expect(buildChooser([], [])).toEqual([{ key: '', label: 'Allgemein' }]))
it('labels are folder names; root is "Notizen"; umlauts kept', () =>
  expect(buildChooser([proj('Über Uni/Bachelor/Dump.md'), proj('Root.md')], []).map((o) => o.label))
    .toEqual(['Allgemein', 'Bachelor', 'Notizen']))
it('duplicate labels get " / title"; a project folder named Allgemein too', () =>
  expect(buildChooser([glob('Inbox/Allgemein.md'), proj('A/Hushmark/Dump.md', 'Dump'), proj('B/Hushmark/Ideen.md', 'Ideen'), proj('Allgemein/Dump.md', 'Dump')], []).map((o) => o.label))
    .toEqual(['Allgemein', 'Allgemein / Dump', 'Hushmark / Dump', 'Hushmark / Ideen']))
it('recent first, then path order', () =>
  expect(buildChooser([proj('A/Dump.md'), proj('B/Dump.md'), proj('C/Dump.md')], ['C/Dump.md', 'gone.md']).map((o) => o.key))
    .toEqual(['', 'C/Dump.md', 'A/Dump.md', 'B/Dump.md']))
```

- [ ] **Step 2: Run** `npx vitest run tests/dump-lists.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `src/main/dump-lists.ts`.** Cache is a `Map<string, DumpListFile>` keyed by lower-cased path. `buildChooser`: the global option is `{ key: GLOBAL_KEY, label: GLOBAL_LABEL }`; other global-flagged files are dropped; project base label = last folder segment of the path (`'Notizen'` for the vault root); count base labels including `Allgemein`; project options whose base label occurs more than once get `${base} / ${title}`. Sort projects by index in `recent` (missing = after all recent), ties by `comparePaths`.

- [ ] **Step 4: Run** `npx vitest run tests/dump-lists.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** `git add src/main/dump-lists.ts src/shared/api.ts tests/dump-lists.test.ts && git commit -m "feat: dump list index and chooser labels"`

---

### Task 4: Capture service and config (`src/main/capture-service.ts`, `src/main/config.ts`)

**Files:**
- Create: `src/main/capture-service.ts`
- Modify: `src/main/config.ts`, `src/shared/api.ts` (capture state types)
- Test: `tests/capture-service.test.ts`, `tests/config.test.ts`

**Interfaces:**
- Consumes: `Vault.appendDumpEntry`, `Vault.createGlobalDumpList` (Task 2); `DumpIndex`, `buildChooser` (Task 3); `entryText`, `GLOBAL_KEY` (Task 1).
- Produces:
  ```ts
  // api.ts
  export interface CaptureState { lists: DumpListOption[]; selected: number; text: string }
  export type SubmitResult = { ok: true } | { ok: false; error: string }
  // config.ts
  export interface CaptureDraft { text: string; list: string }   // list = DumpListOption.key
  export interface CaptureConfig { draft: CaptureDraft | null; recent: string[] }
  interface Config { /* existing */ capture: CaptureConfig }       // default { draft: null, recent: [] }
  // capture-service.ts
  export interface CaptureDeps {
    config: { data: Config; save(): void }
    vault(): Vault
    index(): DumpIndex
    appendInOpenTab(path: string, text: string): Promise<boolean>  // true = an open tab took the entry and saved it
  }
  export const RECENT_MAX = 20
  export class CaptureService {
    constructor(deps: CaptureDeps)
    state(): CaptureState                       // selected = index of draft.list, else 0
    saveDraft(text: string, list: string): void // blank text → draft null; always config.save()
    discard(): void                             // draft null + save
    submit(text: string, list: string): Promise<SubmitResult>
  }
  ```

- [ ] **Step 1: Write the failing tests.** `tests/config.test.ts`: `it('adds capture defaults to an old config')` (old file without `capture` → `{ draft: null, recent: [] }`; a stored draft is loaded). `tests/capture-service.test.ts` (real `Vault` + `DumpIndex` on a temp dir, `config = { data: { capture: { draft: null, recent: [] } } as Config, save: vi.fn() }`, `appendInOpenTab = vi.fn(async () => false)`):

```ts
it('first capture creates Inbox/Allgemein.md with the entry', async () => {
  expect(await svc.submit('Erste Idee', '')).toEqual({ ok: true })
  const t = readFileSync(join(dir, 'Inbox', 'Allgemein.md'), 'utf8')
  expect(t).toContain('dump: global'); expect(t.trimEnd().endsWith('- [ ] Erste Idee')).toBe(true)
  expect(svc.state().lists[0]).toEqual({ key: '', label: 'Allgemein' })
})
it('persists the draft before writing (crash right after Enter)', async () => {
  appendInOpenTab.mockImplementation(async () => {
    expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' }); expect(config.save).toHaveBeenCalled(); return false })
  await svc.submit('Idee', 'P/Dump.md')
  expect(config.data.capture.draft).toBeNull()
})
it('routes to an open tab and leaves the file alone', async () => {
  appendInOpenTab.mockResolvedValue(true)
  await svc.submit(' Idee ', 'P/Dump.md')
  expect(appendInOpenTab).toHaveBeenCalledWith('P/Dump.md', 'Idee')
  expect(readFileSync(join(dir, 'P', 'Dump.md'), 'utf8')).toBe(before)
})
it('write error keeps the draft', async () => {
  rmSync(join(dir, 'P', 'Dump.md'))   // still in the index
  const r = await svc.submit('Idee', 'P/Dump.md')
  expect(r.ok).toBe(false); expect(config.data.capture.draft).toEqual({ text: 'Idee', list: 'P/Dump.md' })
})
it('missing list keeps draft', async () => {
  const r = await svc.submit('Idee', 'Weg/Dump.md')
  expect(r).toEqual({ ok: false, error: 'Diese Liste gibt es nicht mehr. Wähle eine andere.' })
  expect(config.data.capture.draft?.text).toBe('Idee')
})
it('blank submit writes nothing', async () => { await svc.submit('  \n', ''); expect(existsSync(join(dir, 'Inbox', 'Allgemein.md'))).toBe(false) })
it('state restores draft text and list', () => { svc.saveDraft('Halb', 'P/Dump.md'); expect(svc.state()).toMatchObject({ text: 'Halb', selected: 1 }) })
it('draft falls back to Allgemein', () => { svc.saveDraft('Halb', 'Weg/Dump.md'); expect(svc.state()).toMatchObject({ text: 'Halb', selected: 0 }) })
it('last used project list comes right after Allgemein', async () => { /* lists A, B; submit to B → state().lists[1].key === 'B/Dump.md'; recent capped at RECENT_MAX */ })
it('discard and blank saveDraft clear the draft', () => { /* both → draft null */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/capture-service.test.ts tests/config.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** `ConfigStore` merges `capture: { draft: null, recent: [], ...(loaded.capture ?? {}) }`. `submit` order (this order is the "never lost" guarantee):
  1. `t = entryText(text)`; blank → `discard()`, return `{ ok: true }`.
  2. `saveDraft(text, list)` (synchronous `config.save()`).
  3. Resolve path: `GLOBAL_KEY` → `index().global()?.path`, else `vault().createGlobalDumpList()` followed by `index().update([path])`; other key → must be in `index().lists()`, else return the "gibt es nicht mehr" error above.
  4. `if (!(await appendInOpenTab(path, t))) vault().appendDumpEntry(path, t)`.
  5. Any throw → `{ ok: false, error: 'Nicht gespeichert: ' + message }`, draft stays.
  6. Project list → move its path to the front of `recent` (dedupe, cap `RECENT_MAX`). Draft `null`, `config.save()`, `{ ok: true }`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `git add src/main/capture-service.ts src/main/config.ts src/shared/api.ts tests/capture-service.test.ts tests/config.test.ts && git commit -m "feat: capture service with persisted draft and recent lists"`

---

### Task 5: Entry into an open tab (`src/renderer/src/tabs.ts`)

**Files:**
- Modify: `src/renderer/src/tabs.ts`, `src/shared/api.ts` (`NotesApi.onDumpAppend`), `src/preload/index.ts`, `src/renderer/src/main.ts`
- Test: `tests/tabs-dump.test.ts` (happy-dom, fake `window.api` like `tests/tabs-links.test.ts`)

**Interfaces:**
- Consumes: `appendEntry`, `DumpKind` (Task 1); `NoteData.dump` (Task 2).
- Produces:
  ```ts
  // api.ts (NotesApi)
  onDumpAppend(cb: (path: string, text: string) => Promise<boolean>): void
  // preload: ipcRenderer.on('dump-append', (_e, id: number, path: string, text: string) => …)
  //          replies ipcRenderer.send('dump-append-done', id, ok: boolean); a throwing cb replies false
  // tabs.ts
  interface Tab { /* existing */ dump: DumpKind | null }   // from NoteData in loadInto and reloadTab
  appendToOpen(path: string, text: string): Promise<boolean>
  ```

- [ ] **Step 1: Write the failing tests** in `tests/tabs-dump.test.ts`:

```ts
it('clean tab: shows the entry and saves it once', async () => {
  note('P/Dump.md', '- [ ] a\n\n## Erledigt\n\n- [x] c', { dump: 'project' })
  const tab = (await tabs.open('P/Dump.md'))!
  expect(tab.dump).toBe('project')
  expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe(true)
  expect(tab.editor.getMarkdown().trim()).toBe('- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c')
  expect(fakeApi.saveNote).toHaveBeenCalledTimes(1)
  expect(fakeApi.saveNote.mock.calls[0][0].body).toContain('- [ ] Neu')
  expect(tab.dirty).toBe(false)
})
it('dirty tab keeps unsaved edits and gets the entry', async () => {
  const tab = (await tabs.open('P/Dump.md'))!
  tab.editor.chain().focus('end').insertContent('x').run()   // unsaved edit in "a"
  await tabs.appendToOpen('P/Dump.md', 'Neu')
  const body = fakeApi.saveNote.mock.calls.at(-1)![0].body
  expect(body).toContain('- [ ] ax'); expect(body).toContain('- [ ] Neu')
})
it('not open → false, nothing saved', async () => {
  expect(await tabs.appendToOpen('P/Dump.md', 'Neu')).toBe(false); expect(fakeApi.saveNote).not.toHaveBeenCalled()
})
it('entry is not undoable (Ctrl+Z does not drop a captured thought)', async () => { /* after append, editor.commands.undo() → markdown still contains '- [ ] Neu' */ })
it('save failure keeps the entry dirty in the tab and still reports true', async () => { /* saveNote rejects once → true, tab.dirty true, markdown contains entry */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/tabs-dump.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** `appendToOpen`: no tab or `tab.missing` → `false`. Otherwise `enqueue(tab, …)`: tab closed meanwhile → `false`; `replaceContent(tab, appendEntry(tab.editor.getMarkdown(), text))` (not in undo history), `tab.dirty = true`, `await saveInQueue(tab)`; a save error → `markDirty(tab)` (normal retry) and still `true`. Preload adds `createDumpList` later (Task 7); here only `onDumpAppend`. `main.ts`: `api.onDumpAppend((p, t) => tabs.appendToOpen(p, t))`.

- [ ] **Step 4: Run** `npx vitest run tests/tabs-dump.test.ts tests/tabs-links.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** `git add src/renderer/src/tabs.ts src/renderer/src/main.ts src/preload/index.ts src/shared/api.ts tests/tabs-dump.test.ts && git commit -m "feat: deliver captured entries into an open tab through its save queue"`

---

### Task 6: "Erledigt" move in the editor (`src/renderer/src/editor/dump-move.ts`)

**Files:**
- Create: `src/renderer/src/editor/dump-move.ts`
- Modify: `src/renderer/src/editor/extensions.ts` (`ExtensionOptions.isDumpList`, add extension), `src/renderer/src/editor/note-editor.ts` (`NoteEditorHost.isDumpList`), `src/renderer/src/tabs.ts` (pass `isDumpList: () => tab.dump !== null`)
- Test: `tests/editor-dump-move.test.ts` (happy-dom)

**Interfaces:**
- Consumes: `ERLEDIGT` (Task 1); `Tab.dump` (Task 5).
- Produces:
  ```ts
  export function findToggledTaskItem(before: PMNode, after: PMNode): { pos: number; checked: boolean } | null
  export function moveTaskItemTr(state: EditorState, pos: number): Transaction | null  // null = nothing to move
  export function dumpListMove(isDumpList: () => boolean): AnyExtension                // name 'dumpListMove'
  // ExtensionOptions: isDumpList?: () => boolean   (default: never a dump list)
  // NoteEditorHost:   isDumpList?(): boolean
  ```

- [ ] **Step 1: Write the failing tests** in `tests/editor-dump-move.test.ts`. Helper: editor with `createExtensions({ isDumpList: () => dump })`, `toggle(text)` dispatches `tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs.checked })` on the first taskItem whose own paragraph text equals `text`; compare `getMarkdown().trim()`.

| Test | Input | Toggle | Expected |
|---|---|---|---|
| `creates Erledigt and moves the entry` | `- [ ] a\n- [ ] b` | a | `- [ ] b\n\n## Erledigt\n\n- [x] a` |
| `appends to the end of the Erledigt list` | `- [ ] a\n- [ ] b\n\n## Erledigt\n\n- [x] c` | b | `- [ ] a\n\n## Erledigt\n\n- [x] c\n- [x] b` |
| `moves nested items along` | `- [ ] a\n  - [ ] sub\n- [ ] b` | a | `- [ ] b\n\n## Erledigt\n\n- [x] a\n  - [ ] sub` |
| `last open entry: list goes, heading stays` | `- [ ] a\n\n## Erledigt\n\n- [x] c` | a | `## Erledigt\n\n- [x] c\n- [x] a` |
| `unchecking moves back to the end of open entries` | `- [ ] a\n\n## Erledigt\n\n- [x] c` | c | `- [ ] a\n- [ ] c\n\n## Erledigt` |
| `unchecking without open list` | `## Erledigt\n\n- [x] c` | c | `- [ ] c\n\n## Erledigt` |
| `section ends at the next ## heading` | `- [ ] a\n\n## Erledigt\n\n- [x] c\n\n## Notizen\n\ntext` | a | `## Erledigt\n\n- [x] c\n- [x] a\n\n## Notizen\n\ntext` |
| `nested sub-item does not move` | `- [ ] a\n  - [ ] sub` | sub | `- [ ] a\n  - [x] sub` |
| `not a dump list: no move` (`dump = false`) | `- [ ] a\n- [ ] b` | a | `- [x] a\n- [ ] b` |

Plus:
```ts
it('the move is one undo step', () => { /* toggle a; editor.commands.undo(); markdown === input exactly */ })
it('loading content with checked items does not move them', () => { /* setContent('- [x] a\n- [ ] b') → unchanged */ })
it('typing inside an entry does not move it', () => { /* insertContent in checked item outside Erledigt → no heading added */ })
it('dump list round-trip after a move is stable', () => { /* roundTrip(getMarkdown()) === getMarkdown() */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/editor-dump-move.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `findToggledTaskItem`: `pos = before.content.findDiffStart(after.content)`; both `nodeAt(pos)` must be `taskItem` with different `checked`; and swapping that attr on `before` must give a doc `eq` to `after`. Else `null`.
  - Only taskItems whose parent `taskList` is a direct child of `doc` move. Erledigt heading = last top-level `heading` with `level === 2` and `textContent.trim() === ERLEDIGT`; its section runs to the next top-level heading with `level <= 2` or the doc end.
  - Checked and outside the section: delete the item (delete the whole list if it was its only item); if no heading, append `heading(level 2, 'Erledigt')` at the doc end; at the section end append the item to the preceding top-level `taskList` if the last node of the section is one, else insert a new `taskList` with the item. Unchecked and inside the section: delete it there; append to the last top-level `taskList` before the heading, else insert a new `taskList` directly before the heading. Map positions through `tr.mapping` between steps.
  - Extension: `appendTransaction(trs, oldState, newState)`: skip when `!isDumpList()`, when a transaction has `addToHistory === false` or meta `dumpListMove`, or `!docChanged`; use `findToggledTaskItem(oldState.doc, newState.doc)`; return `moveTaskItemTr(newState, pos)` with meta `dumpListMove: true`. prosemirror-history merges an appended transaction into the same undo event.

- [ ] **Step 4: Run** `npx vitest run tests/editor-dump-move.test.ts tests/editor-roundtrip.test.ts tests/tabs-links.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** `git add src/renderer/src/editor/ src/renderer/src/tabs.ts tests/editor-dump-move.test.ts && git commit -m "feat: move checked dump list entries to Erledigt as one undo step"`

---

### Task 7: Explorer menu "Dump-Liste hier anlegen"

**Files:**
- Modify: `src/shared/api.ts` (`NotesApi.createDumpList`), `src/preload/index.ts`, `src/main/index.ts` (IPC handler), `src/renderer/src/explorer.ts`

**Interfaces:**
- Consumes: `Vault.findOrCreateDumpList`, `CreatedDumpList` (Task 2).
- Produces: `NotesApi.createDumpList(folder: string): Promise<CreatedDumpList>`; IPC `h('createDumpList', (f: string) => vault.findOrCreateDumpList(f))`; `Explorer.createDumpList(folder: string): Promise<void>`.

- [ ] **Step 1: Implement.** `folderMenu`: for non-root folders add `{ label: 'Dump-Liste hier anlegen', icon: 'listChecks', action: () => void this.createDumpList(node.path) }` after "Neuer Unterordner". `createDumpList`: `api.createDumpList(folder)` → `expanded.add(folder)` → `refresh()` → `tabs.open(r.path)`; errors → `toast('Dump-Liste konnte nicht angelegt werden: …', 'error')`. The index picks up the new file through the watcher (Task 9).

- [ ] **Step 2: Design pass on the menu entry.** Run `impeccable` (wording, position in the menu, icon fit), `emil-design-eng` (nothing to animate; confirm the menu behaves like its siblings), then `unslop-ui --surface` on the folder context menu. Apply only changes inside this entry and its copy.

- [ ] **Step 3: Verify.** `npm run typecheck` passes; `npm test` passes. Manual: `npm run dev`, right-click a folder named `Projekt Ä` → entry creates and opens `Dump`; a second click opens the same note (the e2e step in Task 10 automates this).

- [ ] **Step 4: Commit** `git add src/shared/api.ts src/preload/index.ts src/main/index.ts src/renderer/src/explorer.ts && git commit -m "feat: create a dump list from the explorer folder menu"`

---

### Task 8: Capture window UI (renderer, preload, build entry)

**Files:**
- Create: `src/renderer/capture.html`, `src/renderer/src/capture/capture.ts`, `src/renderer/src/capture/capture-view.ts`, `src/renderer/src/capture/capture.css`, `src/preload/capture.ts`
- Modify: `electron.vite.config.ts`, `src/shared/api.ts` (`CaptureApi`)
- Test: `tests/capture-view.test.ts` (happy-dom)

**Interfaces:**
- Consumes: `CaptureState`, `SubmitResult`, `DumpListOption` (Tasks 3 and 4).
- Produces:
  ```ts
  // api.ts
  export interface CaptureApi {
    onShow(cb: (s: CaptureState) => void): void           // 'capture:show'
    saveDraft(text: string, list: string): void           // send 'capture:draft'
    submit(text: string, list: string): Promise<SubmitResult>  // invoke 'capture:submit'
    cancel(): void                                        // send 'capture:cancel'
  }
  // capture-view.ts
  export type KeyAction = 'submit' | 'cancel' | 'next' | 'prev' | null
  export function keyAction(e: { key: string; shiftKey: boolean; isComposing?: boolean }): KeyAction
  export const DRAFT_DELAY = 250
  export class CaptureView { constructor(root: HTMLElement, api: CaptureApi); show(s: CaptureState): void }
  // preload/capture.ts: contextBridge.exposeInMainWorld('capture', api)
  // electron.vite.config.ts: preload input { index, capture: 'src/preload/capture.ts' },
  //                          renderer input { index, capture: 'src/renderer/capture.html' }
  ```

- [ ] **Step 1: Write the failing tests** in `tests/capture-view.test.ts` (fake `CaptureApi` with `vi.fn()`, `vi.useFakeTimers()` where noted):

```ts
it('keyAction', () => {
  expect(keyAction({ key: 'Enter', shiftKey: false })).toBe('submit')
  expect(keyAction({ key: 'Enter', shiftKey: false, isComposing: true })).toBeNull()
  expect(keyAction({ key: 'Escape', shiftKey: false })).toBe('cancel')
  expect(keyAction({ key: 'Tab', shiftKey: false })).toBe('next'); expect(keyAction({ key: 'Tab', shiftKey: true })).toBe('prev')
  expect(keyAction({ key: 'ArrowDown', shiftKey: false })).toBe('next'); expect(keyAction({ key: 'ArrowUp', shiftKey: false })).toBe('prev')
  expect(keyAction({ key: 'ArrowLeft', shiftKey: false })).toBeNull(); expect(keyAction({ key: 'ArrowRight', shiftKey: false })).toBeNull()
})
const state = { lists: [{ key: '', label: 'Allgemein' }, { key: 'H/Dump.md', label: 'Hushmark' }, { key: 'B/Dump.md', label: 'Bachelor' }], selected: 0, text: '' }
it('show restores text and selection and focuses the input', () => {
  view.show({ ...state, text: 'Halb', selected: 2 })
  expect(input.value).toBe('Halb'); expect(selectedLabel()).toBe('Bachelor'); expect(document.activeElement).toBe(input)
})
it('Enter submits text with the selected key, then clears', async () => { /* type 'Idee', Tab, Enter → api.submit('Idee', 'H/Dump.md'); after resolve input '' */ })
it('Enter on empty input and Esc call cancel', () => { /* both → api.cancel called, submit not */ })
it('Tab/Shift+Tab/ArrowUp/Down cycle with wrap; default prevented', () => { /* Shift+Tab from 0 → 'Bachelor' */ })
it('ArrowLeft keeps its default', () => { /* dispatch keydown, defaultPrevented false */ })
it('draft saved 250 ms after typing and at once on window blur', () => {
  /* input 'a' → not yet; advance 250 → saveDraft('a', ''); input 'ab' then window blur → saveDraft('ab', '') without timers */
})
it('changing the list also saves the draft', () => { /* text 'x', Tab → saveDraft('x', 'H/Dump.md') */ })
it('submit error shows the message and keeps the text', async () => { /* submit resolves { ok:false, error:'E' } → [role=alert] text 'E', input 'Idee' */ })
it('second Enter while submitting is ignored', () => { /* pending promise; Enter twice → submit called once */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/capture-view.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `capture.html`: same CSP meta as `index.html`, `<input id="capture-input" autocomplete="off" spellcheck="true" placeholder="Gedanke …">`, a chooser row, an error line (`role="alert"`), `<script type="module" src="./src/capture/capture.ts">`.
  - `capture.ts`: imports `../styles.css` (tokens and base) and `./capture.css`, creates `new CaptureView(document.getElementById('capture')!, window.capture)`, calls `onShow(s => view.show(s))`.
  - `CaptureView`: the input keeps focus at all times (chooser items are `mousedown`-preventDefault buttons that select and refocus); keydown handled via `keyAction`; `submit` trims via the main side (send raw text) but treats `input.value.trim() === ''` as cancel; on `ok` clear input and error; on error show it and keep text; draft: debounce `DRAFT_DELAY` on `input` and list change, immediate on `window` `blur`; selected item scrolled into view.
  - Preload `capture.ts`: wrap the four channels; nothing else exposed.

- [ ] **Step 4: Design pass on the capture window.** Run `impeccable` (layout of the one-line field plus chooser, hierarchy, typography, German copy, placeholder `Gedanke …`, selected-list state, error line), then `emil-design-eng` (show/hide must feel instant: no entrance animation that delays typing; chooser selection change, hover and press states), then `unslop-ui --surface` on the capture window. Colors only from the tokens in `styles.css`. Fix the window size here and record it as `CAPTURE_SIZE` for Task 9 (starting point 560 × 96 px).

- [ ] **Step 5: Run** `npx vitest run tests/capture-view.test.ts && npm run typecheck && npm run build`. Expected: PASS, and `out/renderer/capture.html` plus `out/preload/capture.js` exist.

- [ ] **Step 6: Commit** `git add electron.vite.config.ts src/preload/capture.ts src/renderer/capture.html src/renderer/src/capture src/shared/api.ts tests/capture-view.test.ts && git commit -m "feat: capture window UI as a second renderer entry"`

---

### Task 9: Capture window in the main process (`src/main/capture-window.ts`, `src/main/index.ts`)

**Files:**
- Create: `src/main/capture-window.ts`
- Modify: `src/main/index.ts`, `src/renderer/index.html` (empty-state copy)

**Interfaces:**
- Consumes: `CaptureService` (Task 4), `DumpIndex` (Task 3), capture channels and `CAPTURE_SIZE` (Task 8), `dump-append`/`dump-append-done` (Task 5).
- Produces:
  ```ts
  export const CAPTURE_SIZE: { width: number; height: number }   // value from Task 8
  export interface CaptureWindow { open(): void; destroy(): void }
  export function createCaptureWindow(service: CaptureService): CaptureWindow
  // index.ts: CAPTURE_SHORTCUT = 'Control+Alt+N'; test-only app event 'hushmark-test-capture'
  ```

- [ ] **Step 1: Implement `capture-window.ts`.**
  - At creation: `new BrowserWindow({ show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, ...CAPTURE_SIZE, backgroundColor: '#ffffff', webPreferences: { preload: join(__dirname, '../preload/capture.js'), contextIsolation: true, sandbox: true, spellcheck: true, backgroundThrottling: false } })`; load `${ELECTRON_RENDERER_URL}/capture.html` in dev, else `join(__dirname, '../renderer/capture.html')`; same `will-navigate` / `setWindowOpenHandler` deny rules as the main window.
  - `open()`: visible → `focus()` only. Else send `capture:show` with `service.state()`, center `CAPTURE_SIZE` in `screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea`, `show()`, `focus()`. If the page is still loading, do this on `did-finish-load`.
  - Close with focus return (`Enter` ok, `Esc`, empty `Enter`): `win.blur()` then `win.hide()`; on Windows `blur()` activates the next window in z-order, which is the program the user came from. On the window's own `blur` event (user clicked elsewhere): `hide()` only; the draft is already saved by the renderer.
  - IPC, accepted only when `e.sender === win.webContents`: `capture:draft` → `service.saveDraft`; `capture:cancel` → `service.discard()` + close; `capture:submit` → `await service.submit(...)`, close on `ok`, return the result.

- [ ] **Step 2: Wire `index.ts`.**
  - `let dumpIndex: DumpIndex`; `openVault` creates `new DumpIndex(vault)` and calls `rescan()`; the watcher callback calls `dumpIndex.update(paths)` before the existing `changedOutside` loop.
  - `appendInOpenTab(path, text)`: `false` if `win` is missing, destroyed or still loading; else send `dump-append` with a new id, resolve on `dump-append-done` for that id, resolve `false` after 2000 ms.
  - `const service = new CaptureService({ config, vault: () => vault, index: () => dumpIndex, appendInOpenTab })`; `capture = createCaptureWindow(service)` right after `createWindow()`.
  - `globalShortcut.register(CAPTURE_SHORTCUT, () => capture.open())` (replaces `quickNote`; keep the warning when taken).
  - Tray: `Öffnen` · `Schnell erfassen (Ctrl+Alt+N)` (opens capture) · `Neue Notiz in Inbox` (old `quickNote`, no accelerator) · rest unchanged. Tray balloon: `Schnell erfassen: Ctrl+Alt+N`. `index.html` empty state: `Schnell erfassen (überall)`.
  - Test mode only (`process.env.HUSHMARK_TEST_DIR`): `(app as NodeJS.EventEmitter).on('hushmark-test-capture', () => capture.open())`.
  - `will-quit`: `capture.destroy()`.

- [ ] **Step 3: Verify.** `npm run typecheck && npm test && npm run build`. Expected: PASS. Manual with `npm start`: with the main window hidden in the tray and Notepad focused, `Ctrl+Alt+N` shows the field (typeable at once), `Enter` writes `Inbox/Allgemein.md`, Notepad has focus again, the main window stays hidden; click elsewhere hides the field and the next `Ctrl+Alt+N` shows the draft.

- [ ] **Step 4: Commit** `git add src/main/capture-window.ts src/main/index.ts src/renderer/index.html && git commit -m "feat: open the capture window with Ctrl+Alt+N and from the tray"`

---

### Task 10: E2E step, docs and quality gates

**Files:**
- Modify: `scripts/e2e.mjs`, `README.md`, `SPEC.md`

**Interfaces:**
- Consumes: test trigger `app.emit('hushmark-test-capture')` (Task 9), `#capture-input` (Task 8), explorer entry (Task 7).
- Produces: e2e section "9. Schnell erfassen"; docs.

- [ ] **Step 1: Make `launch()` pick the main window by URL.** Replace `app.firstWindow()` with `findWindow(app, 'index.html')` that polls `app.windows()` every 50 ms (10 s limit) for a page whose `url()` ends with the given file; add `findWindow(app, 'capture.html')` for the capture window. Helpers: `trigger = () => app.evaluate(({ app }) => app.emit('hushmark-test-capture'))`, `winStates = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL(), visible: w.isVisible() })))`.

- [ ] **Step 2: Add section "9. Schnell erfassen" before "8. Löschen"** with these checks:
  1. New folder `Projekt Ä` (as in step 3), right-click its row → `Dump-Liste hier anlegen` → `Projekt Ä/Dump.md` exists, contains `dump: true`, active tab title `Dump`.
  2. Hide the main window via `app.evaluate`; `t0 = Date.now()`; `trigger()`; wait until `#capture-input` is focused in the capture window. Check: main still hidden, capture visible; log the elapsed ms and fail above 500 ms (Playwright overhead included; the 150 ms target rests on the pre-created window and the manual check in Task 9).
  3. Type `Erste Idee`, `Enter`, wait 500 ms → `Inbox/Allgemein.md` contains `dump: global` and `- [ ] Erste Idee`; capture hidden; main still hidden.
  4. Show the main window; click into the `Dump` tab editor and type `Ungespeichert`; immediately `trigger()`, `Tab`, type `Zweite Idee`, `Enter`; wait 900 ms → `Projekt Ä/Dump.md` contains `Ungespeichert` and `- [ ] Zweite Idee`; the tab shows both; no `.toast` contains `ausserhalb`.
  5. `trigger()`, type `Entwurf`, `Tab`, blur the capture window via `app.evaluate` → `testDir/userdata/config.json` has `capture.draft` `{ text: 'Entwurf', list: 'Projekt Ä/Dump.md' }`; `trigger()` → input value `Entwurf`, selected list label `Projekt Ä`; screenshot `7-erfassen.png`; `Escape` → hidden, `capture.draft` is `null`.
  6. In the `Dump` tab click the checkbox of `Zweite Idee`; wait 900 ms → file contains `## Erledigt` and `- [x] Zweite Idee`; `Control+Z` → the tab has no `h2` any more.

- [ ] **Step 3: Update docs** (plain English, no em dashes).
  - `README.md`: `Ctrl+Alt+N` row → quick capture into a dump list, works anywhere in Windows; a short "Dump lists" paragraph (`dump: true` / `dump: global`, `Allgemein`, explorer entry "Dump-Liste hier anlegen", `## Erledigt` move, draft kept on blur); tray menu items; project layout rows for `src/shared/dump.ts`, `src/main/dump-lists.ts`, `src/main/capture-service.ts`, `src/main/capture-window.ts`, `src/renderer/src/capture/`.
  - `SPEC.md`: decisions table "Taskbar" row mentions quick capture; section 2 documents the optional `dump` field; section "Tray & quick note" becomes "Tray & quick capture" with the keys, list order, labels, entry format, Erledigt move and tray menu `Öffnen · Schnell erfassen · Neue Notiz in Inbox · … · Beenden`.

- [ ] **Step 4: Run all quality gates.** `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`. Expected: all pass, e2e prints `ALLE TESTS OK`. Look at `out/e2e/7-erfassen.png`.

- [ ] **Step 5: Commit** `git add scripts/e2e.mjs README.md SPEC.md && git commit -m "test: e2e for quick capture; docs for dump lists"`
