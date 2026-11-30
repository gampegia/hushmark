# Recently opened and favorites Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `Ctrl+P` with an empty query lists recently opened notes and favorites, favorites sit in a sidebar block, and both survive rename and move because they store note ids.

**Architecture:** Main gets two read-only calls on `Vault` (`resolveNotes`, `noteId`) built on one head-id reader, and `UiState` gets two `NoteRef[]` lists with load hygiene in `ConfigStore`. The renderer keeps the lists in a `NoteMemory` class (`note-memory.ts`, pure list functions plus a small stateful wrapper with an injected resolver). `search.ts` renders a quick list from a provider, `favorites-panel.ts` renders the sidebar block, and `main.ts` wires recording, resolving, saving, the explorer menu entry and two palette commands.

**Tech Stack:** Electron 45, TypeScript 5.9 (strict, `noUnusedLocals/Parameters`), plain DOM renderer, electron-vite 6, vitest 5 (+ happy-dom for DOM tests), playwright-core e2e in `scripts/e2e.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-30-recent-favorites-design.md` (its "Builder check rulings" section overrides earlier lines)

## Global Constraints

- `NoteRef = { id: string; path: string }`. `id` is the key, `path` is only the last known path (a hint).
- `UiState.recentNotes?: NoteRef[]` most recent first, at most 20 stored. `UiState.favorites?: NoteRef[]` in the order added, no cap.
- `ConfigStore` keeps only entries with a non-empty string `id` and a string `path`; first occurrence of an id wins.
- Switching the notes folder keeps both lists. Entries of another folder do not resolve and stay hidden.
- Note files never change: nothing is written into a note, favorites are not frontmatter. A favorite toggle leaves the note's text and mtime untouched.
- A note counts as opened when it becomes the active tab's note (`tabs.onActiveChange`). Background tabs restored at start, template tabs (`.templates/…`) and notes without an id never count. Recording the note already at the top changes nothing (no state save).
- An entry whose id is not found is hidden everywhere (sidebar, `Ctrl+P`, palette title), with no toast and no error, and is not removed from the stored list.
- `Ctrl+P` quick list: section "Zuletzt geöffnet" (up to 8, most recent first, without the active tab's note), then section "Favoriten" (all favorites not already listed above, in the order added). Favorites show a small star. Headers are not focusable; `↑` / `↓` / `Enter` work over note rows only. No recent and no favorites: empty-state line `Titel eingeben …`. Input placeholder stays `Notiz öffnen …`. A typed query gives the unchanged title search; `Volltext` is unchanged.
- Sidebar block "Favoriten" between the new-note buttons and the tree, only when at least one visible favorite exists. Rows look like tree note rows with a star icon. Click opens; the active note's row is highlighted; right-click: `Öffnen`, `Aus Favoriten entfernen`. Max height about a third of the sidebar, scrolls inside.
- Explorer note context menu: one entry `Zu Favoriten` / `Aus Favoriten entfernen` by state; left out when the note has no id.
- Palette: `note.favorite` (`Zu Favoriten hinzufügen` / `Aus Favoriten entfernen`, group Notiz, needs an active note, keywords `favorit`, `favorite`, `star`, `stern`, `pin`, `merken`); `nav.recent` (`Zuletzt geöffnet …`, group Navigation, shortcut label `Ctrl+P`, keywords `recent`, `zuletzt`, `verlauf`, `history`, `favoriten`, `wo war ich`). No new keyboard shortcut.
- Non-goals: drag reordering, folders as favorites, a star in the tree, boosting recent notes for a non-empty query, a recent section in the sidebar, sync across machines.
- Colors only via the design tokens at the top of `src/renderer/src/styles.css`. UI text German; repo docs English, plain, no em dashes, sentence-case headings; new code comments may be English.
- Quality gates per task: `npm test`, `npm run typecheck`; Task 5 and later also `npm run build && node scripts/e2e.mjs`.
- Commit messages in English, ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A deleted note's path is taken by a new note** (the user deletes "Ideen" and creates a new "Ideen" at the same path): the old favorite must stay hidden, not show and open the new note. Pinned in Task 2 (`resolve hides a missing id even when its path exists`).
2. **The user opens a note while a resolve is still running** (slow disk, big folder): the new recent entry survives when the resolve result lands, and is not marked missing. Pinned in Task 2 (`record during an in-flight resolve survives`).
3. **A hand-edited or stale hint path** (`../outside.md`, a folder, `.templates/X.md`, `_assets/a.md`, a non-`.md` file): `resolveNotes` and `noteId` treat it as a miss or `null`, never throw. Pinned in Task 1 (`bad hint paths are misses, not errors`).
4. **Two files carry the same id** (a note copied in Windows Explorer): one entry, one row, no crash; a valid hint wins, otherwise the first file in scan order. Pinned in Task 1 (`duplicate id on disk`).
5. **`Ctrl+P` right after start when the only recent note is the active one and there are no favorites**: the box shows `Titel eingeben …`, `Enter` does nothing, no error. Pinned in Task 2 (`quickList: only the active note gives empty sections`) and Task 3 (`no rows: placeholder text and Enter does nothing`).

---

## File structure

| File | Responsibility |
|---|---|
| `src/shared/api.ts` | `NoteRef`, `UiState.recentNotes` / `favorites`, `NotesApi.resolveNotes` / `noteId`. |
| `src/main/config.ts` | `DEFAULT_UI` lists, `noteRefs` load hygiene, `uiForNewVault`. |
| `src/main/vault.ts` | `headId` (private), `resolveNotes`, `noteId`. |
| `src/main/index.ts`, `src/preload/index.ts` | IPC for the two calls; `chooseVault` uses `uiForNewVault`. |
| `src/renderer/src/note-memory.ts` (new) | Pure list functions and `NoteMemory`. No `window.api`, no DOM. |
| `src/renderer/src/search.ts` | Quick list for the empty title query. |
| `src/renderer/src/favorites-panel.ts` (new) | Sidebar block. |
| `src/renderer/src/explorer.ts` | Favorite entry in the note menu via a callback. |
| `src/renderer/src/commands.ts` | `note.favorite`, `nav.recent`, `CommandContext.favorite`, `AppActions.toggleFavorite` / `openRecent`. |
| `src/renderer/src/icons.ts` | `star`. |
| `src/renderer/src/main.ts`, `src/renderer/index.html`, `src/renderer/src/styles.css` | Wiring, slot, styles. |
| `tests/config.test.ts`, `tests/vault-note-refs.test.ts` (new), `tests/note-memory.test.ts` (new), `tests/search-quick.test.ts` (new), `tests/favorites-panel.test.ts` (new), `tests/explorer-active.test.ts`, `tests/commands.test.ts`, `tests/palette.test.ts` | Unit tests. |
| `scripts/e2e.mjs`, `SPEC.md`, `README.md`, `docs/BACKLOG.md` | E2E and docs. |

Code facts verified on this branch (use them):
- `Vault.allNotes()` is private, returns absolute paths, and skips hidden names (`isHidden`: starts with `.` or is `_assets`), so `.templates` is excluded. `findById` scans `allNotes()` plus `templateFiles()` with a per-id regex on the first 2000 characters. `readNote` writes `known`; the new calls must not.
- `config.ts` builds `ui: { ...DEFAULT_UI, ...(loaded.ui ?? {}), recent: strings(loaded.ui?.recent) }`. `chooseVault` in `src/main/index.ts` sets `config.data.ui = { ...DEFAULT_UI, recent: config.data.ui.recent ?? [] }`. `saveState` replaces `config.data.ui` with the renderer's payload.
- `Tab.id` is `''` until the note is loaded and for notes without an id. `isTemplatePath(path)` lives in `tabs.ts` (which imports the editor; do not import it from `note-memory.ts`, use `TEMPLATE_DIR` from `shared/api`).
- `Tabs.activate` fires `onActiveChange` then `onPathsChanged`; `open(..., { background: true })` does not activate. `navigate` in the active tab fires `onActiveChange`. Rename, move and reconcile change `tab.path` and fire only `onPathsChanged`.
- `explorer.onTreeLoaded` is a single callback, today `() => links.refreshIndex()`. `Explorer.noteMenu(node)` is private and sync; the row `contextmenu` handler calls `showMenu(e.clientX, e.clientY, …)`.
- `openSearch(explorer, tabs, mode)` is called from the search button, `Ctrl+P`, `Ctrl+Shift+F` and the palette's `openSearch` action. It returns early while a `.search-box` exists.
- `tests/palette.test.ts` and `tests/commands.test.ts` each have a typed `fakeCtx`; both break on a new required `CommandContext` field.
- e2e: `.tree-row:has-text(…)` selectors are used for right-clicks, so favorites rows must not carry the `tree-row` class.

---

### Task 1: Main side (types, config, vault, IPC)

**Files:**
- Modify: `src/shared/api.ts`, `src/main/config.ts`, `src/main/vault.ts`, `src/main/index.ts`, `src/preload/index.ts`
- Test: `tests/config.test.ts`, `tests/vault-note-refs.test.ts` (new, node environment, same `beforeEach` vault setup as `tests/vault.test.ts`)

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  // api.ts
  export interface NoteRef { id: string; path: string }
  interface UiState { /* existing */ recentNotes?: NoteRef[]; favorites?: NoteRef[] }
  interface NotesApi { /* existing */
    /** Refs whose note exists, input order, current paths; missing ids left out */
    resolveNotes(refs: NoteRef[]): Promise<NoteRef[]>
    /** Id from one note's head; null when none, missing, hidden or outside the folder */
    noteId(path: string): Promise<string | null>
  }
  // config.ts
  export const DEFAULT_UI: UiState            // adds recentNotes: [], favorites: []
  export function noteRefs(raw: unknown): NoteRef[]
  export function uiForNewVault(ui: UiState): UiState   // DEFAULT_UI + kept recent, recentNotes, favorites
  // vault.ts (class Vault)
  resolveNotes(refs: NoteRef[]): NoteRef[]
  noteId(rel: string): string | null
  ```

Ruling: `ConfigStore` does not cap `recentNotes`; the renderer caps at 20 (`sanitizeRefs` on load, `pushNote` on record, Task 2). Why: same split as command `recent`; main only guarantees types so a broken file cannot crash the load.

Ruling: `chooseVault` calls `uiForNewVault(config.data.ui)` instead of the inline object. Why: the keep-the-lists rule becomes a unit test; `index.ts` has none.

Ruling: one private `headId(file: string): string | null` reads the first 2000 characters and returns the match of `/^id:\s*["']?([A-Za-z0-9_-]+)["']?\s*$/m`, or `null` (also on read errors). Ref ids are compared after the `findById` sanitising (`id.replace(/[^A-Za-z0-9_-]/g, '')`); a ref whose sanitised id is empty is dropped. `findById` stays unchanged. Why: builder ruling 3 asks for the same regex and sanitising; `findById` also scans templates and serves link resolution, so rewiring it adds risk for no gain here.

Ruling: a path (hint or `noteId` argument) is usable only when it is what `allNotes()` could return: `abs()` does not throw, no segment is hidden (`isHidden`), it ends in `.md`, and it is an existing file. Anything else is a miss (`resolveNotes`) or `null` (`noteId`). Why: keeps templates and `_assets` out and makes hand-edited hints harmless.

`resolveNotes` algorithm: dedupe input by id (first wins). For each ref, if the hint is usable and `headId(hint) === id`, it is found at the hint. Collect the rest as a `Set` of ids; if non-empty, scan `allNotes()` once, record the first file per wanted id, stop when the set is empty. Return found refs in input order as `{ id: ref.id, path }`. Never touch `known`.

- [ ] **Step 1: Write the failing tests.** `tests/config.test.ts`:

```ts
it('ui note lists default to [] and keep only well-formed refs', () => {
  const ui = new ConfigStore(join(dir, 'new'), 'D:/v').data.ui
  expect(ui.recentNotes).toEqual([]); expect(ui.favorites).toEqual([])
  writeConfig('a', { ui: { recentNotes: [{ id: 'A', path: 'a.md' }, { id: '', path: 'x.md' }, { id: 'B' }, 'kaputt', null,
    { id: 7, path: 'y.md' }, { id: 'A', path: 'dup.md' }, { id: 'C', path: 'c.md', extra: 1 }], favorites: 'kaputt' } })
  const a = new ConfigStore(join(dir, 'a'), 'D:/v').data.ui
  expect(a.recentNotes).toEqual([{ id: 'A', path: 'a.md' }, { id: 'C', path: 'c.md' }]); expect(a.favorites).toEqual([])
})
it('uiForNewVault keeps recent, recentNotes and favorites, resets the rest', () => {
  const ui = { tabs: ['a.md'], active: 'a.md', expanded: ['P'], sidebarWidth: 300, recent: ['nav.open'],
    recentNotes: [{ id: 'A', path: 'a.md' }], favorites: [{ id: 'B', path: 'b.md' }] }
  expect(uiForNewVault(ui)).toEqual({ ...DEFAULT_UI, recent: ['nav.open'], recentNotes: [{ id: 'A', path: 'a.md' }], favorites: [{ id: 'B', path: 'b.md' }] })
  expect(uiForNewVault({ tabs: [], active: null, expanded: [], sidebarWidth: 260 })).toEqual(DEFAULT_UI)
})
```

`tests/vault-note-refs.test.ts` (write notes with a helper `note(rel, id)` that creates folders and writes `---\nid: ${id}\ntitle: T\n---\n\nText\n`):

```ts
it('hint hit', () => { note('A.md', 'ID_A'); expect(vault.resolveNotes([{ id: 'ID_A', path: 'A.md' }])).toEqual([{ id: 'ID_A', path: 'A.md' }]) })
it('stale hint after rename and move', () => {
  note('P/Neu.md', 'ID_A'); note('Q/B.md', 'ID_B')
  expect(vault.resolveNotes([{ id: 'ID_A', path: 'Alt.md' }, { id: 'ID_B', path: 'B.md' }]))
    .toEqual([{ id: 'ID_A', path: 'P/Neu.md' }, { id: 'ID_B', path: 'Q/B.md' }])
})
it('missing id dropped, order kept', () => {
  note('A.md', 'ID_A'); note('B.md', 'ID_B')
  expect(vault.resolveNotes([{ id: 'ID_B', path: 'B.md' }, { id: 'GONE', path: 'G.md' }, { id: 'ID_A', path: 'x.md' }]).map((r) => r.id)).toEqual(['ID_B', 'ID_A'])
})
it('template ignored', () => { note('.templates/T.md', 'ID_T'); expect(vault.resolveNotes([{ id: 'ID_T', path: '.templates/T.md' }])).toEqual([]) })
it('quoted id and duplicate refs', () => {
  writeFileSync(join(dir, 'Q.md'), '---\nid: "ID_Q"\n---\n')
  expect(vault.resolveNotes([{ id: 'ID_Q', path: 'Q.md' }, { id: 'ID_Q', path: 'other.md' }])).toEqual([{ id: 'ID_Q', path: 'Q.md' }])
})
it('bad hint paths are misses, not errors', () => {
  note('Real.md', 'ID_R'); mkdirSync(join(dir, 'Dir.md'))
  for (const path of ['../outside.md', 'Dir.md', '_assets/a.md', 'Real.txt', '']) {
    expect(() => vault.resolveNotes([{ id: 'ID_R', path }])).not.toThrow()
    expect(vault.resolveNotes([{ id: 'ID_R', path }])).toEqual([{ id: 'ID_R', path: 'Real.md' }])
  }
  expect(vault.resolveNotes([{ id: '../..', path: 'Real.md' }])).toEqual([])
})
it('duplicate id on disk', () => {
  note('A.md', 'ID_D'); note('Kopie.md', 'ID_D')
  expect(vault.resolveNotes([{ id: 'ID_D', path: 'Kopie.md' }])).toEqual([{ id: 'ID_D', path: 'Kopie.md' }])
  expect(vault.resolveNotes([{ id: 'ID_D', path: 'gone.md' }])).toHaveLength(1)
})
it('noteId', () => {
  note('P/A.md', 'ID_A'); writeFileSync(join(dir, 'Plain.md'), 'Kein Frontmatter\n'); note('.templates/T.md', 'ID_T')
  expect(vault.noteId('P/A.md')).toBe('ID_A'); expect(vault.noteId('Plain.md')).toBeNull()
  expect(vault.noteId('Fehlt.md')).toBeNull(); expect(vault.noteId('.templates/T.md')).toBeNull(); expect(vault.noteId('../x.md')).toBeNull()
})
it('never marks notes as known (no external-change bookkeeping)', () => {
  note('A.md', 'ID_A'); vault.resolveNotes([{ id: 'ID_A', path: 'x.md' }]); vault.noteId('A.md')
  writeFileSync(join(dir, 'A.md'), '---\nid: ID_A\n---\n\nAnders\n')
  expect(vault.changedOutside('A.md')).toBe(false)   // only notes the app read count
})
```

- [ ] **Step 2: Run** `npx vitest run tests/config.test.ts tests/vault-note-refs.test.ts`. Expected: FAIL (`uiForNewVault` / `resolveNotes` not defined).
- [ ] **Step 3: Implement** types in `api.ts`; `noteRefs`, `uiForNewVault`, `DEFAULT_UI` and the load line (`recentNotes: noteRefs(loaded.ui?.recentNotes), favorites: noteRefs(loaded.ui?.favorites)` after the spread) in `config.ts`; `headId`, `resolveNotes`, `noteId` in `vault.ts` per the rulings.
- [ ] **Step 4: Wire IPC.** `src/main/index.ts`: `h('resolveNotes', (refs: NoteRef[]) => vault.resolveNotes(refs))`, `h('noteId', (p: string) => vault.noteId(p))` next to `findById`; `chooseVault` uses `uiForNewVault`. `src/preload/index.ts`: `resolveNotes: invoke('resolveNotes') as NotesApi['resolveNotes']`, `noteId: invoke('noteId') as NotesApi['noteId']`.
- [ ] **Step 5: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add src/shared/api.ts src/main/config.ts src/main/vault.ts src/main/index.ts src/preload/index.ts tests/config.test.ts tests/vault-note-refs.test.ts && git commit` with message `feat: note refs in the UI state and id resolving in main` plus the trailer.

---

### Task 2: Note memory (`src/renderer/src/note-memory.ts`)

**Files:**
- Create: `src/renderer/src/note-memory.ts`
- Test: `tests/note-memory.test.ts` (node environment; no `window.api`)

**Interfaces:**
- Consumes: `NoteRef`, `UiState`, `TEMPLATE_DIR` (Task 1, from `shared/api`).
- Produces:
  ```ts
  export const RECENT_NOTES_MAX = 20
  export const QUICK_RECENT_SHOWN = 8
  export interface QuickNote extends NoteRef { star: boolean }
  export interface QuickRows { recent: QuickNote[]; favorites: QuickNote[] }
  /** Well-formed refs only (non-empty string id, string path), first id wins, at most max */
  export function sanitizeRefs(raw: unknown, max?: number): NoteRef[]
  /** ref first, earlier copy (same id) removed, at most RECENT_NOTES_MAX */
  export function pushNote(list: readonly NoteRef[], ref: NoteRef): NoteRef[]
  /** removes the id when present, else appends ref at the end */
  export function toggleFavorite(list: readonly NoteRef[], ref: NoteRef): NoteRef[]
  /** Ctrl+P sections; visible() filters both lists before anything else */
  export function quickList(recent: readonly NoteRef[], favorites: readonly NoteRef[], activeId: string | null,
    visible: (r: NoteRef) => boolean): QuickRows
  export class NoteMemory {
    recent: NoteRef[]
    favorites: NoteRef[]
    onChange: () => void
    constructor(resolver: (refs: NoteRef[]) => Promise<NoteRef[]>)
    load(state: Pick<UiState, 'recentNotes' | 'favorites'>): void   // sanitize, recent capped at 20; no onChange
    record(tab: { id: string; path: string } | null): void
    refreshPath(tab: { id: string; path: string } | null): void
    isFavorite(id: string): boolean
    toggleFavorite(ref: NoteRef): void                              // always onChange
    isMissing(id: string): boolean
    resolve(): Promise<void>
    quick(activeId: string | null, treePaths: ReadonlySet<string>): QuickRows
    shownFavorites(treePaths: ReadonlySet<string>): NoteRef[]
  }
  ```

`quickList`: `recent' = recent.filter(visible).filter((r) => r.id !== activeId).slice(0, 8)`; `favorites' = favorites.filter(visible).filter((f) => !recent'.some((r) => r.id === f.id))`; star is `true` on every favorites row and on recent rows whose id is in `favorites`. `activeId` `null` excludes nothing (builder ruling 8).

Ruling: `NoteMemory` keeps a `missing: Set<string>` of ids the latest resolve asked for and did not get back. `quick` and `shownFavorites` show a ref only when `!missing.has(id) && treePaths.has(path)`. Why: the spec hides refs whose path is not in the tree, but a deleted note's path can be reused by a new note (Review Focus 1); the id check closes that. A restored note comes back on the next resolve.

Ruling: `record(tab)` does nothing for `null`, an empty `id`, or a path under `TEMPLATE_DIR + '/'`; also nothing when `recent[0]?.id === tab.id` (no `onChange`). Otherwise `recent = pushNote(recent, { id, path })`, `missing.delete(id)`, `onChange()`.

Ruling: `refreshPath(tab)` sets `path = tab.path` on entries with `tab.id` in both lists, no reordering; `onChange()` only when a path changed. Same `null` / empty-id / template guards as `record`.

Ruling: `resolve()` sends the union of both lists (deduped by id) to the resolver; an empty union resolves nothing. Each call takes `const my = ++seq` and drops its result when `my !== seq`. Applying replaces paths by id in the current lists (not the snapshot), sets `missing` to the requested ids absent from the result, and calls `onChange()` only when a path or the missing set changed. A rejected resolver leaves the state as it was. Why: latest wins (spec), and entries recorded while a resolve was in flight are untouched (Review Focus 2).

- [ ] **Step 1: Write the failing tests** in `tests/note-memory.test.ts` (`const r = (id: string, path = id + '.md') => ({ id, path })`; a deferred-resolver helper `deferred()` returning `{ resolver, calls: { refs, resolve(result) }[] }`):

```ts
it('sanitizeRefs', () => {
  expect(sanitizeRefs([r('A'), { id: '', path: 'x' }, { id: 'B' }, 3, r('A', 'dup.md'), r('C')])).toEqual([r('A'), r('C')])
  expect(sanitizeRefs('kaputt')).toEqual([]); expect(sanitizeRefs(undefined)).toEqual([])
  const many = Array.from({ length: 30 }, (_, i) => r(`N${i}`)); expect(sanitizeRefs(many, 20)).toEqual(many.slice(0, 20))
})
it('pushNote', () => {
  expect(pushNote([r('A'), r('B'), r('C')], r('C', 'neu.md'))).toEqual([r('C', 'neu.md'), r('A'), r('B')])
  const full = Array.from({ length: 20 }, (_, i) => r(`N${i}`)); expect(pushNote(full, r('X'))).toEqual([r('X'), ...full.slice(0, 19)])
})
it('toggleFavorite appends, removes by id', () => {
  expect(toggleFavorite([r('A')], r('B'))).toEqual([r('A'), r('B')]); expect(toggleFavorite([r('A'), r('B')], r('A', 'other.md'))).toEqual([r('B')])
})
it('quickList: active excluded, favorites deduped, cap 8, stars', () => {
  const recent = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((x) => r(x))
  const q = quickList(recent, [r('J'), r('C'), r('Z')], 'A', () => true)
  expect(q.recent.map((x) => x.id)).toEqual(['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'])
  expect(q.recent.find((x) => x.id === 'C')!.star).toBe(true); expect(q.recent.find((x) => x.id === 'B')!.star).toBe(false)
  expect(q.favorites.map((x) => [x.id, x.star])).toEqual([['J', true], ['Z', true]])
})
it('quickList: no active id excludes nothing; invisible refs dropped first', () => {
  expect(quickList([r('A'), r('B')], [], null, (x) => x.id !== 'A').recent.map((x) => x.id)).toEqual(['B'])
})
it('quickList: only the active note gives empty sections', () => {
  expect(quickList([r('A')], [], 'A', () => true)).toEqual({ recent: [], favorites: [] })
})
it('record skips templates, empty ids, null and the current head', () => {
  const m = new NoteMemory(async () => []); const change = vi.fn(); m.onChange = change
  m.record(null); m.record({ id: '', path: 'X.md' }); m.record({ id: 'T', path: '.templates/T.md' }); expect(change).not.toHaveBeenCalled()
  m.record(r('A')); m.record(r('A')); expect(change).toHaveBeenCalledTimes(1); expect(m.recent).toEqual([r('A')])
})
it('load caps recent at 20 and does not call onChange', () => { /* 25 recentNotes, 25 favorites → 20 / 25, onChange not called */ })
it('refreshPath updates both lists without reordering', () => {
  const m = new NoteMemory(async () => []); m.load({ recentNotes: [r('A'), r('B')], favorites: [r('B')] })
  const change = vi.fn(); m.onChange = change
  m.refreshPath({ id: 'B', path: 'P/B2.md' })
  expect(m.recent).toEqual([r('A'), r('B', 'P/B2.md')]); expect(m.favorites).toEqual([r('B', 'P/B2.md')])
  m.refreshPath({ id: 'B', path: 'P/B2.md' }); expect(change).toHaveBeenCalledTimes(1)
})
it('resolve replaces paths by id and hides missing ids, keeping them stored', async () => {
  const m = new NoteMemory(async () => [r('A', 'neu/A.md')]); m.load({ recentNotes: [r('A'), r('B')], favorites: [r('B')] })
  await m.resolve()
  expect(m.recent).toEqual([r('A', 'neu/A.md'), r('B')]); expect(m.isMissing('B')).toBe(true)
  expect(m.shownFavorites(new Set(['B.md', 'neu/A.md']))).toEqual([])
})
it('resolve hides a missing id even when its path exists', async () => {
  const m = new NoteMemory(async () => []); m.load({ recentNotes: [], favorites: [r('OLD', 'Ideen.md')] })
  await m.resolve(); expect(m.shownFavorites(new Set(['Ideen.md']))).toEqual([])
  expect(m.quick(null, new Set(['Ideen.md']))).toEqual({ recent: [], favorites: [] })
})
it('latest resolve wins', async () => {
  const d = deferred(); const m = new NoteMemory(d.resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  const p1 = m.resolve(), p2 = m.resolve()
  d.calls[1].resolve([r('A', 'zwei.md')]); d.calls[0].resolve([r('A', 'eins.md')]); await Promise.all([p1, p2])
  expect(m.recent).toEqual([r('A', 'zwei.md')])
})
it('record during an in-flight resolve survives', async () => {
  const d = deferred(); const m = new NoteMemory(d.resolver); m.load({ recentNotes: [r('A')], favorites: [] })
  const p = m.resolve(); m.record(r('N')); d.calls[0].resolve([r('A')]); await p
  expect(m.recent.map((x) => x.id)).toEqual(['N', 'A']); expect(m.isMissing('N')).toBe(false)
})
it('a recorded note is no longer missing', async () => { /* resolve marks B missing; record(r('B')) → isMissing('B') false */ })
it('rejected resolve keeps state', async () => { /* resolver rejects → no throw from resolve(), lists unchanged, onChange not called */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/note-memory.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `note-memory.ts` per the interfaces and rulings. Only imports: types and `TEMPLATE_DIR` from `../../shared/api`.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/note-memory.ts tests/note-memory.test.ts && git commit` with message `feat: recent notes and favorites memory with id resolving` plus the trailer.

---

### Task 3: `Ctrl+P` quick list (`src/renderer/src/search.ts`)

**Files:**
- Modify: `src/renderer/src/search.ts`, `src/renderer/src/icons.ts` (`star`), `src/renderer/src/styles.css` (functional rules only; polish in Task 6)
- Test: `tests/search-quick.test.ts` (new, `// @vitest-environment happy-dom`)

**Interfaces:**
- Consumes: `QuickRows`, `QuickNote` (Task 2).
- Produces:
  ```ts
  // search.ts
  export interface SearchOptions { /** rows for the empty title query; omitted = old behaviour */ quick?: () => QuickRows }
  export function openSearch(explorer: Explorer, tabs: Tabs, mode?: Mode, opts?: SearchOptions): void
  // icons.ts
  star  // Lucide "star" path: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>'
  ```

Markup: section header `div.search-section` (text `Zuletzt geöffnet` / `Favoriten`, only for a non-empty section, no click handler); note rows reuse `div.search-hit` with `data-path`, title = file name without `.md` (like the title search), folder in `.hit-path`; a starred row has `<span class="hit-star">${icon('star', 12)}</span>` before `.hit-title`. The empty-state line stays `.search-empty`.

Ruling: the provider is an optional fourth argument, not module state. `main.ts` (Task 4) passes it at every call site through one local `search(mode)` helper. Why: `search.ts` stays free of `NoteMemory`, and the existing callers keep working without it.

Ruling: the provider is called on every `run()` with an empty title query (open, clearing the input, switching back from `Volltext`). `hits` becomes the flattened note rows (recent then favorites), so `focus`, `↑` / `↓` clamping, `Enter` and click keep their current code paths; headers are rendered between rows from the section lengths. Why: builder ruling 6 (headers are a separate row type, `focus` indexes note rows only) with no second navigation model.

- [ ] **Step 1: Write the failing tests** in `tests/search-quick.test.ts`. Setup: `(window as any).api = { search: vi.fn(async () => []) }`, `Element.prototype.scrollIntoView ??= () => {}`, dynamic import of `search`; fake explorer `{ allNotes: () => [{ type: 'note', name: 'Alpha', path: 'Arbeit/Alpha.md' }] }`; fake tabs `{ active: null, open: vi.fn() }`; `afterEach(() => { document.body.innerHTML = '' })`; `rows = { recent: [{ id: 'A', path: 'Arbeit/Meeting Alpha.md', star: false }, { id: 'W', path: 'Arbeit/Wochenplan.md', star: true }], favorites: [{ id: 'I', path: 'Ideen.md', star: true }] }`; `key(k)` dispatches a cancelable `keydown` on `.search-input`; `type(v)` sets the value and dispatches `input`.

```ts
it('empty title query shows sections and rows', () => {
  openSearch(explorer, tabs, 'title', { quick: () => rows })
  expect([...document.querySelectorAll('.search-section')].map((h) => h.textContent)).toEqual(['Zuletzt geöffnet', 'Favoriten'])
  expect([...document.querySelectorAll('.search-hit .hit-title')].map((t) => t.textContent)).toEqual(['Meeting Alpha', 'Wochenplan', 'Ideen'])
  expect(document.querySelector('.search-hit .hit-path')!.textContent).toBe('Arbeit')
  expect(document.querySelectorAll('.search-hit .hit-star')).toHaveLength(2)
  expect(document.querySelector<HTMLInputElement>('.search-input')!.placeholder).toBe('Notiz öffnen …')
})
it('focus skips headers; Enter opens the focused note', () => {
  openSearch(explorer, tabs, 'title', { quick: () => rows })
  expect(document.querySelector<HTMLElement>('.search-hit.focus')!.dataset.path).toBe('Arbeit/Meeting Alpha.md')
  key('ArrowDown'); key('ArrowDown'); key('ArrowDown')
  expect(document.querySelector<HTMLElement>('.search-hit.focus')!.dataset.path).toBe('Ideen.md')
  expect(document.querySelector('.search-section.focus')).toBeNull()
  key('Enter'); expect(tabs.open).toHaveBeenCalledWith('Ideen.md'); expect(document.querySelector('.overlay')).toBeNull()
})
it('header click does nothing; row click opens', () => { /* click .search-section → overlay stays, open not called; click 2nd .search-hit → open('Arbeit/Wochenplan.md') */ })
it('only favorites: no recent header', () => { /* quick → { recent: [], favorites: [...] } → headers ['Favoriten'] */ })
it('no rows: placeholder text and Enter does nothing', () => {
  openSearch(explorer, tabs, 'title', { quick: () => ({ recent: [], favorites: [] }) })
  expect(document.querySelector('.search-empty')!.textContent).toBe('Titel eingeben …')
  key('ArrowDown'); key('Enter'); expect(tabs.open).not.toHaveBeenCalled()
})
it('typing gives the title search; clearing brings the quick list back', () => {
  openSearch(explorer, tabs, 'title', { quick: () => rows })
  type('alp'); expect(document.querySelector('.search-section')).toBeNull()
  expect([...document.querySelectorAll('.search-hit .hit-title')].map((t) => t.textContent)).toEqual(['Alpha'])
  type(''); expect(document.querySelectorAll('.search-section')).toHaveLength(2)
})
it('Volltext with an empty query is unchanged', () => {
  openSearch(explorer, tabs, 'text', { quick: () => rows })
  expect(document.querySelector('.search-section')).toBeNull()
  expect(document.querySelector('.search-empty')!.textContent).toBe('Suchbegriff eingeben …')
})
it('without a provider the empty title query shows the placeholder', () => { /* openSearch(explorer, tabs, 'title') → 'Titel eingeben …' */ })
```

- [ ] **Step 2: Run** `npx vitest run tests/search-quick.test.ts`. Expected: FAIL (no `.search-section`).
- [ ] **Step 3: Implement** per the rulings. Add `star` to `icons.ts`. CSS: `.search-section { padding: 8px 10px 2px; font-size: 12px; color: var(--text-faint); cursor: default }` (no uppercase, unlike `.menu-label`), `.search-hit .hit-star { color: var(--text-faint); display: inline-flex; margin-right: 6px; vertical-align: -1px }`.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/renderer/src/search.ts src/renderer/src/icons.ts src/renderer/src/styles.css tests/search-quick.test.ts && git commit` with message `feat: recent notes and favorites in Ctrl+P for an empty query` plus the trailer.

---

### Task 4: Sidebar block, explorer entry, palette commands, wiring

**Files:**
- Create: `src/renderer/src/favorites-panel.ts`
- Modify: `src/renderer/index.html`, `src/renderer/src/styles.css`, `src/renderer/src/explorer.ts`, `src/renderer/src/commands.ts`, `src/renderer/src/main.ts`
- Test: `tests/favorites-panel.test.ts` (new, happy-dom), `tests/explorer-active.test.ts`, `tests/commands.test.ts`, `tests/palette.test.ts` (`fakeCtx` only)

**Interfaces:**
- Consumes: `NoteMemory`, `NoteRef` (Tasks 1, 2); `openSearch(…, { quick })` (Task 3); `icon('star')`; `showMenu`, `MenuEntry`, `el`, `escapeHtml` from `ui.ts`; `api.noteId`, `api.resolveNotes`.
- Produces:
  ```ts
  // favorites-panel.ts
  export interface FavoritesPanelDeps { open(path: string): void; remove(ref: NoteRef): void }
  export class FavoritesPanel {
    constructor(root: HTMLElement, deps: FavoritesPanelDeps)
    /** root.hidden = favs.length === 0; rows in the given order */
    render(favs: readonly NoteRef[], activePath: string | null): void
  }
  // explorer.ts (class Explorer)
  /** Set by main.ts; null = no entry (note without id) */
  favoriteEntry: (node: TreeNode) => Promise<MenuEntry | null>   // default async () => null
  // commands.ts
  interface CommandContext { /* existing */ favorite: boolean }           // active note is a favorite
  interface AppActions { /* existing */ toggleFavorite(): void; openRecent(): void }
  // registry: 'note.favorite' right after 'note.reveal'; 'nav.recent' right after 'nav.open'
  ```

Panel markup in `index.html` between `.sidebar-actions` and `#tree`: `<section id="favorites" class="favorites" hidden aria-label="Favoriten"><div class="fav-head">Favoriten</div><div class="fav-list"></div></section>`. Rows: `div.fav-row` (`.active` when `path === activePath`, `title` = path, `data-path`) with `<span class="ico">${icon('star', 15)}</span><span class="label">name</span>`, name = file name without `.md`. Click → `deps.open(path)`. Right-click → `showMenu(x, y, [{ label: 'Öffnen', icon: 'file', action: open }, { label: 'Aus Favoriten entfernen', action: () => deps.remove(ref) }])`.

Ruling: favorites rows use their own class `fav-row` and share the tree row rules through selector lists (`.tree-row, .fav-row { … }`). Why: e2e right-clicks `.tree-row:has-text(…)`; a favorite with the same name would make those selectors match twice.

Ruling: `.fav-list { max-height: 33vh; overflow-y: auto }`. Why: the spec says "about a third of the sidebar"; the sidebar is full height, so `33vh` is that third without a resize observer.

Ruling: the explorer note row's `contextmenu` handler becomes `void this.noteMenu(node).then((entries) => showMenu(x, y, entries))` with `x`, `y` captured first; `noteMenu` is `async` and inserts the favorite entry right after `Öffnen`. A rejected `favoriteEntry` counts as `null`. Why: builder ruling 8 (menu builds after `noteId` resolves); a failed id read must not lose the whole menu.

Ruling: `note.favorite` is available when `ctx.activeNote !== null && !!ctx.tab?.id`. Title `(ctx) => ctx.favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'`, icon `star`. `nav.recent` has no icon and runs `ctx.app.openRecent()`. Why: "needs an active note"; a note without an id cannot be stored, so the command hides instead of doing nothing.

Ruling: `tests/palette.test.ts` `fakeCtx` gets the same three additions as `tests/commands.test.ts` (`favorite: false`, `toggleFavorite`, `openRecent`). Why: its `fakeCtx` is typed as `CommandContext`; typecheck fails otherwise. No palette test changes behaviour.

`main.ts` wiring (exact points):
- `const memory = new NoteMemory((refs) => api.resolveNotes(refs))`; `const favorites = new FavoritesPanel($('favorites'), { open: (p) => void tabs.open(p), remove: (ref) => memory.toggleFavorite(ref) })`.
- `const treePaths = () => new Set(explorer.allNotes().map((n) => n.path))`; `renderFavorites = () => favorites.render(memory.shownFavorites(treePaths()), tabs.active?.path ?? null)`.
- `memory.onChange = () => { renderFavorites(); saveState() }`.
- `tabs.onActiveChange`: add `memory.record(t)` and `renderFavorites()`. `tabs.onPathsChanged`: add `memory.refreshPath(tabs.active)`.
- `explorer.onTreeLoaded = () => { links.refreshIndex(); renderFavorites(); void memory.resolve() }`.
- `saveState` payload adds `recentNotes: memory.recent, favorites: memory.favorites`.
- `const search = (mode: 'title' | 'text') => openSearch(explorer, tabs, mode, { quick: () => memory.quick(tabs.active?.id || null, treePaths()) })`; replace all four `openSearch(explorer, tabs, …)` calls with `search(…)`.
- `paletteContext()`: `favorite: !!tabs.active?.id && memory.isFavorite(tabs.active.id)`; `toggleFavorite: () => { const t = tabs.active; if (t?.id && !isTemplatePath(t.path)) memory.toggleFavorite({ id: t.id, path: t.path }) }`; `openRecent: () => search('title')`.
- `explorer.favoriteEntry = async (node) => { const id = tabs.find(node.path)?.id || (await api.noteId(node.path)); if (!id) return null; return { label: memory.isFavorite(id) ? 'Aus Favoriten entfernen' : 'Zu Favoriten', icon: 'star', action: () => memory.toggleFavorite({ id, path: node.path }) } }`.
- `start()`: `memory.load(state)` right after `loadState`, before `explorer.refresh()` and the first `tabs.open` (builder ruling 4).

- [ ] **Step 1: Write the failing tests.** `tests/favorites-panel.test.ts` (`(window as any).api = {}` before a dynamic import; `root = document.body.appendChild(document.createElement('section'))`; `deps = { open: vi.fn(), remove: vi.fn() }`):

```ts
it('hidden without favorites, shown with rows in order', () => {
  const p = new FavoritesPanel(root, deps); p.render([], null); expect(root.hidden).toBe(true)
  p.render([{ id: 'B', path: 'P/Beta.md' }, { id: 'A', path: 'Alpha.md' }], 'Alpha.md')
  expect(root.hidden).toBe(false)
  expect([...root.querySelectorAll('.fav-row .label')].map((l) => l.textContent)).toEqual(['Beta', 'Alpha'])
  expect(root.querySelector<HTMLElement>('.fav-row.active')!.dataset.path).toBe('Alpha.md')
  expect(root.querySelectorAll('.tree-row')).toHaveLength(0)
})
it('click opens; context menu offers Öffnen and Aus Favoriten entfernen', () => {
  const p = new FavoritesPanel(root, deps); p.render([{ id: 'B', path: 'P/Beta.md' }], null)
  root.querySelector<HTMLElement>('.fav-row')!.click(); expect(deps.open).toHaveBeenCalledWith('P/Beta.md')
  root.querySelector('.fav-row')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  expect([...document.querySelectorAll('.menu-item')].map((b) => b.textContent)).toEqual(['Öffnen', 'Aus Favoriten entfernen'])
  document.querySelectorAll<HTMLElement>('.menu-item')[1].click(); expect(deps.remove).toHaveBeenCalledWith({ id: 'B', path: 'P/Beta.md' })
})
it('escapes names', () => { /* path '<b>.md' → label textContent '<b>', no <b> element */ })
```

`tests/explorer-active.test.ts` (new `describe('favorite entry')`; `rightClick(name)` dispatches `contextmenu` on the `.tree-row` whose `.label` is `name`):

```ts
it('note menu shows the favorite entry after Öffnen and runs it', async () => {
  const action = vi.fn(); explorer.favoriteEntry = vi.fn(async () => ({ label: 'Zu Favoriten', action }))
  await explorer.refresh(); explorer.setActive('P/A.md'); rightClick('A')
  await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull())
  const labels = [...document.querySelectorAll('.menu-item')].map((b) => b.textContent)
  expect(labels.slice(0, 2)).toEqual(['Öffnen', 'Zu Favoriten'])
  ;[...document.querySelectorAll<HTMLElement>('.menu-item')][1].click(); expect(action).toHaveBeenCalled()
})
it('no id leaves the entry out', async () => { /* favoriteEntry = async () => null → labels start ['Öffnen', 'Umbenennen'] */ })
it('a failing lookup still shows the menu', async () => { /* favoriteEntry rejects → .menu appears, labels start ['Öffnen', 'Umbenennen'] */ })
```

`tests/commands.test.ts`: `fakeCtx` adds `favorite: false`, `toggleFavorite: vi.fn()`, `openRecent: vi.fn()`; change `toHaveLength(36)` to `toHaveLength(38)`; add:

```ts
it('favorite command: needs a note with an id, title by state', () => {
  const fav = commandById('note.favorite')
  expect(fav.available(fakeCtx())).toBe(false)
  expect(fav.available(fakeCtx({ tab: { ...tab, id: '' } as Tab, activeNote: 'P/A.md' }))).toBe(false)
  expect(fav.available(fakeCtx({ tab: { ...tab, id: 'X' } as Tab, activeNote: null }))).toBe(false)   // template tab
  const ctx = fakeCtx({ tab: { ...tab, id: 'X' } as Tab, activeNote: 'P/A.md' })
  expect(fav.available(ctx)).toBe(true); expect(commandTitle(fav, ctx)).toBe('Zu Favoriten hinzufügen')
  expect(commandTitle(fav, { ...ctx, favorite: true })).toBe('Aus Favoriten entfernen')
  fav.run(ctx); expect(ctx.app.toggleFavorite).toHaveBeenCalled()
  expect([fav.group, fav.icon]).toEqual(['Notiz', 'star'])
})
it('recent command', () => {
  const c = commandById('nav.recent'); const ctx = fakeCtx()
  expect([c.title, c.group, c.shortcut]).toEqual(['Zuletzt geöffnet …', 'Navigation', 'Ctrl+P'])
  expect(c.keywords).toEqual(['recent', 'zuletzt', 'verlauf', 'history', 'favoriten', 'wo war ich'])
  expect(c.available(ctx)).toBe(true); c.run(ctx); expect(ctx.app.openRecent).toHaveBeenCalled()
})
```

- [ ] **Step 2: Run** `npx vitest run tests/favorites-panel.test.ts tests/explorer-active.test.ts tests/commands.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `favorites-panel.ts`, the `index.html` slot, CSS (`.favorites { padding: 0 6px 6px; border-bottom: 1px solid var(--border) }`, `.fav-head` muted 12 px label, `.fav-list` per the ruling, `.fav-row` added to every `.tree-row` rule that applies to note rows: base, `:hover`, `.active`, `.ico`, `.active .ico`, `.label`), the explorer callback and async `noteMenu`, the two commands and context fields.
- [ ] **Step 4: Wire `main.ts`** exactly as listed above; update `tests/palette.test.ts` `fakeCtx` per the ruling.
- [ ] **Step 5: Verify.** `npm test && npm run typecheck && npm run build`. Expected: PASS. Manual with `npm start`: open two notes, `Ctrl+P` lists the first; `Ctrl+Shift+P` "favorit" adds the active note and the block appears; right-click in the tree shows "Aus Favoriten entfernen"; restart keeps both lists.
- [ ] **Step 6: Commit** `git add src/renderer/src/favorites-panel.ts src/renderer/index.html src/renderer/src/styles.css src/renderer/src/explorer.ts src/renderer/src/commands.ts src/renderer/src/main.ts tests/favorites-panel.test.ts tests/explorer-active.test.ts tests/commands.test.ts tests/palette.test.ts && git commit` with message `feat: favorites in the sidebar, explorer menu and command palette` plus the trailer.

---

### Task 5: E2E step (`scripts/e2e.mjs`)

**Files:**
- Modify: `scripts/e2e.mjs`

**Interfaces:**
- Consumes: `.search-section`, `.search-hit[data-path]`, `.hit-title` (Task 3); `#favorites`, `.fav-row` (Task 4); `ui.recentNotes` / `ui.favorites` in `config.json` (Task 1); palette selectors from the existing step 9b.
- Produces: e2e section "9c. Zuletzt geöffnet und Favoriten", screenshots `10-zuletzt.png`, `10b-favoriten.png`.

Ruling: the section goes right after "9b. Befehlspalette" and before "8. Löschen". Why: it needs a running window with notes and must not delete "Meeting Q4" (step 8 does that).

Ruling: the note id is read from the file (`/^id:\s*["']?([A-Za-z0-9_-]+)/m`) for the config check. Why: the spec's "config holds the id" needs the real id, which only the file knows.

- [ ] **Step 1: Add section "9c. Zuletzt geöffnet und Favoriten"** with these checks:
  1. `#new-note` click, `sleep(300)`, type `Verlauf A`, `Enter`, type `Text A`. Same for `Verlauf B` (`Text B`). `waitForFile(() => findMd('Verlauf B.md'), (t) => t.includes('Text B'))`.
  2. `Control+P` → `.search-section` first text is `Zuletzt geöffnet`; `.search-hit.focus .hit-title` is `Verlauf A`; screenshot `10-zuletzt.png`; `Enter` → `.tab.active` `title` attribute ends with `Verlauf A.md`.
  3. `Control+P`, `Enter` → `Verlauf B` is active again (`Ctrl+P` `Enter` toggles between two notes).
  4. Record text and `mtimeMs` of `Verlauf B.md`. `Control+Shift+P`, type `favorit`; focused `.palette-title` is `Zu Favoriten hinzufügen`; `Enter`. Wait for `#favorites .fav-row` with text `Verlauf B`; screenshot `10b-favoriten.png`. `sleep(900)` (negative check, as in 9b): text and mtime unchanged. Poll `readConfig().ui.favorites?.[0]?.id` up to 5 s → equals the id read from the file.
  5. Right-click `.tree-row:has-text("Verlauf B")` → `.menu-item:has-text("Aus Favoriten entfernen")` count 1; `Escape`.
  6. Rename via the tree menu (as in 7c): right-click `.tree-row:has-text("Verlauf B")`, `Umbenennen`, `Control+A`, type `Verlauf B2`, `Enter`. Poll up to 5 s: `#favorites .fav-row .label` text is `Verlauf B2`.
  7. Delete via the tree menu: right-click `.tree-row:has-text("Verlauf B2")`, `Löschen`, `.dialog .btn-danger`; wait up to 5 s for the file to be gone (as in step 8). Poll up to 5 s: `#favorites` is hidden (`await win.locator('#favorites').isHidden()`). `readConfig().ui.favorites` still contains the id.
- [ ] **Step 2: Run** `npm run build && node scripts/e2e.mjs`. Expected: all checks `OK`, final line `ALLE TESTS OK`. Look at `out/e2e/10-zuletzt.png` and `out/e2e/10b-favoriten.png`.
- [ ] **Step 3: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 4: Commit** `git add scripts/e2e.mjs && git commit` with message `test: e2e for recent notes and favorites` plus the trailer.

---

### Task 6: UI design pass (sidebar block and `Ctrl+P` quick list)

**Files:**
- Modify: `src/renderer/src/styles.css` (favorites and quick-list rules only); `src/renderer/src/favorites-panel.ts`, `src/renderer/src/search.ts` only for markup or copy the skills ask for

**Interfaces:**
- Consumes: markup from Tasks 3 and 4.
- Produces: final styles; class names, `data-path` and German copy from the spec unchanged (tests and e2e select on them).

- [ ] **Step 1: Run `impeccable`** on the sidebar block (spacing against `.sidebar-actions` and the tree, header weight, divider, star colour on an active row, scroll cue at max height, long names with ellipsis) and on the quick list (section header hierarchy next to `.search-hit`, star size and alignment, header spacing between sections). It must read as part of the sidebar and of the `Ctrl+P` box, not a new widget.
- [ ] **Step 2: Run `emil-design-eng`** for interaction details: hover and press state of `.fav-row` matching `.tree-row`, no animation on show or hide of the block (it changes on every toggle), focus row scroll into view in the quick list.
- [ ] **Step 3: Run `unslop-ui --surface`** on both surfaces. Keep the German copy; no badges, counts or extra chrome.
- [ ] **Step 4: Record rulings.** Append each design decision the skills made as a `Ruling:` line (decision plus one-line why) under a "Design pass rulings" heading at the end of this plan.
- [ ] **Step 5: Check constraints.** `grep -nE "#[0-9a-fA-F]{3,6}|rgb" src/renderer/src/styles.css` shows no hits outside `:root`; any transition sits behind `@media (prefers-reduced-motion: reduce)`.
- [ ] **Step 6: Run** `npm test && npm run typecheck && npm run build && node scripts/e2e.mjs`. Expected: PASS; compare `10-zuletzt.png` with `5-suche.png`.
- [ ] **Step 7: Commit** `git add src/renderer/src/styles.css src/renderer/src/favorites-panel.ts src/renderer/src/search.ts docs/superpowers/plans/2026-11-30-recent-favorites.md && git commit` with message `style: favorites block and quick list polish` plus the trailer.

---

### Task 7: Docs (`SPEC.md`, `README.md`, `docs/BACKLOG.md`)

**Files:**
- Modify: `SPEC.md`, `README.md`, `docs/BACKLOG.md`

**Interfaces:**
- Consumes: final behaviour of Tasks 1 to 6.
- Produces: docs.

- [ ] **Step 1: `SPEC.md`.** Add `### Recently opened and favorites` after `### Search` (section 4, Interface): `Ctrl+P` with an empty query (sections, 8 recent without the active note, favorites in order added, star, headers not focusable, placeholder when empty); what counts as opened (active tab only, no background restores, no templates, no notes without id); favorites block in the sidebar (only when one exists, click, right-click, max height); toggling (explorer note menu, palette `note.favorite`, `nav.recent`, no shortcut); storage (`UiState.recentNotes` max 20 and `favorites`, ids with path hints, kept on folder switch); deleted or foreign notes are hidden, not removed; note files never change. Under `### Search` add one line: `Ctrl+P` with an empty query shows recent notes and favorites.
- [ ] **Step 2: `README.md`.** Shortcut table: the `Ctrl+P` row mentions "empty query: recent notes and favorites". Project layout: rows for `src/renderer/src/note-memory.ts` (recent notes and favorites: lists, recording, id resolving; no DOM) and `src/renderer/src/favorites-panel.ts` (sidebar favorites block).
- [ ] **Step 3: `docs/BACKLOG.md`.** Add to "Now": `| L2 | Recently opened / favorites | review | \`feature/recent-favorites\` | [spec](superpowers/specs/2026-11-30-recent-favorites-design.md) / [plan](superpowers/plans/2026-11-30-recent-favorites.md) |`. Remove the L2 row from "Later". Touch no other row.
- [ ] **Step 4: Check the docs style.** `grep -nP "\x{2014}" SPEC.md README.md docs/BACKLOG.md` shows no new hits; headings sentence case.
- [ ] **Step 5: Run all quality gates.** `npm test`, `npm run typecheck`, `npm run build && node scripts/e2e.mjs`. Expected: all pass, e2e prints `ALLE TESTS OK`.
- [ ] **Step 6: Commit** `git add SPEC.md README.md docs/BACKLOG.md && git commit` with message `docs: recent notes and favorites in SPEC, README and backlog` plus the trailer.

---

## Self-review

- **Spec coverage:** goal 1 (`Ctrl+P` sections, cap, active excluded, stars, headers, placeholder, query and Volltext unchanged) Tasks 2 and 3; goal 2 (sidebar block, click, active highlight, right-click, max height) Task 4; goal 3 (explorer entry, `note.favorite`, `nav.recent`, no shortcut) Task 4; goal 4 (recording rules) Task 2 (`record`) and Task 4 (wiring in `onActiveChange`, background opens never activate); goal 5 (rename and move) Task 1 (`resolveNotes`), Task 2 (`refreshPath`, `resolve`), Task 5 step 6; goal 6 (deleted notes hidden, kept stored) Task 2 (`missing`), Task 5 step 7; goal 7 (no note change) Task 5 step 4; Storage Task 1; Resolving Tasks 1 and 2; Testing section Tasks 1 to 5; builder rulings 1 (Task 1, Task 4 payload), 2 (Task 2 rulings, Task 4 wiring), 3 (Task 1 ruling), 4 (Task 4 `start()`), 5 (Task 4 `search` helper, Task 2 `quick`), 6 (Task 3), 7 (Task 4), 8 (Task 2 `quickList`, Task 4 explorer ruling); design pass Task 6; docs Task 7.
- **Types:** `NoteRef` (Task 1) used unchanged in Tasks 2 and 4; `QuickRows` / `QuickNote` defined in Task 2, consumed by Task 3 and returned by `NoteMemory.quick` in Task 4; `favoriteEntry` returns `MenuEntry | null` from `ui.ts`; `CommandContext.favorite` and `AppActions.toggleFavorite` / `openRecent` match in `commands.ts`, `main.ts` and both test `fakeCtx`s.
- **Review Focus:** each of the five lines has a named test in its owning task.

## Design pass rulings

Task 6 ran `impeccable` (polish, Operate mode, refinement of the incumbent look), `emil-design-eng` and `unslop-ui --surface` on the sidebar "Favoriten" block and the `Ctrl+P` quick list.

- Ruling: `.fav-row` gets `padding-left: 8px`, so the star sits on the header's text line (14px), which is also the tree's chevron column. Why: before, the star sat 8px left of the "Favoriten" header and of every tree edge (unslop U25).
- Ruling: `.fav-row` keeps the `.tree-row` states exactly (hover `--bg-hover`, active `--bg-active` with accent text and accent star, no press state). Why: the block must read as part of the sidebar, and the tree has no press state; a click opens the note at once and the row turns active.
- Ruling: the hairline under the block stays, plus `margin-bottom: 4px` so the gap above and below it is the same. Why: the block and the tree are two scroll areas with identical rows; the line marks where the tree starts. It is the only border added.
- Ruling: the scroll cue at max height (33vh) is the existing thin app scrollbar, no fade mask or count. Why: no extra chrome; a fade would need JS to know when the list overflows.
- Ruling: `.fav-head` stays 12px, regular weight, `--text-muted`, with `cursor: default`. Why: a label, not a control; muted keeps about 5:1 contrast at 12px while staying quieter than the rows.
- Ruling: no transition or animation when the block appears or disappears. Why: it changes on every favorite toggle (emil: frequent actions do not animate).
- Ruling: `.search-section` uses `--text-muted` instead of `--text-faint`, padding `8px 10px 4px`. Why: faint is about 2.6:1 at 12px; same choice as the command palette pass, and the same header style as `.fav-head`.
- Ruling: a section header after a row gets `margin-top: 6px`. Why: more space above a header than below it, so "Favoriten" binds to its own rows and not to the last recent note.
- Ruling: the star moves after the title (`margin-left: 6px`, 12px, `--text-faint`) instead of before it (markup change in `search.ts`, class unchanged). Why: a star before the title pushed starred titles 18px right inside "Zuletzt geöffnet", so titles no longer started on one line (U25).
- Ruling: `.hit-path` uses `--text-muted` instead of `--text-faint`. Why: same contrast reason as the headers; it applies to title search rows too, which are the same `Ctrl+P` box.
- Ruling: `.search-hit` row states follow the command palette: hover `--bg-subtle`, keyboard focus `--bg-hover`, press `--bg-active`, no transition. Why: keyboard focus is the one strong row, a resting mouse does not compete with it.
- Ruling: `.search-hit` gets `scroll-margin-block: 6px`, and the first row of a section gets `scroll-margin-top: 32px`. Why: the focused row keeps padding when scrolled into view, and `↑` onto the first row of a section scrolls its header into view too; pure CSS, the existing `scrollIntoView({ block: 'nearest' })` stays.
- Ruling: the overlay fade is off for the search box (`.overlay:has(.search-box) { animation: none; }`). Why: `Ctrl+P` is a keyboard surface opened many times a day, like the palette and the link picker, which already have no fade.
- Ruling: copy unchanged ("Favoriten", "Zuletzt geöffnet", "Titel eingeben …", "Notiz öffnen …"); no badges, counts or icons added. Why: unslop verdict Light, the copy has no tells.
