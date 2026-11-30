# Recently opened and favorites – design

Status: approved 2026-11-30 (the user delegated all design decisions to the manager session) ·
Branch: `feature/recent-favorites` · Backlog: L2

## Intent

"Where was I?" in one keystroke or one glance. The user has ADHD: after an interruption the
cost is finding the note they were just in, and the few notes they return to every day. Today
the only ways back are open tabs (which get closed), the tree (needs remembering the folder) and
`Ctrl+P` (needs remembering the title). Nothing remembers what was open yesterday.

Manager call on the why: getting back after an interruption first, reaching the daily notes
second. So recent notes are the keyboard path (`Ctrl+P`, `Enter`), favorites are the glance
path (always visible in the sidebar).

## Goals

1. **`Ctrl+P` with an empty query lists recent notes and favorites** instead of the current
   "Titel eingeben …" placeholder.
   ```
   ┌──────────────────────────────────────────────────────┐
   │ 🔍  _                                 [Titel] Volltext│
   ├──────────────────────────────────────────────────────┤
   │ Zuletzt geöffnet                                      │
   │   Meeting Alpha              Arbeit/Alpha            │ ← focused
   │   Einkauf                    Privat                  │
   │ ★ Wochenplan                 Arbeit                  │
   │ Favoriten                                             │
   │ ★ Ideen                                              │
   └──────────────────────────────────────────────────────┘
   ```
   - First section "Zuletzt geöffnet": up to 8 notes, most recent first, **without the note in
     the active tab** (you are already there). So `Ctrl+P` `Enter` goes back to the previous
     note, like `Alt+Tab` between two notes.
   - Second section "Favoriten": all favorites not already listed above, in the order they were
     added.
   - A favorite in the recent section shows a small star. Section headers are not focusable;
     `↑` / `↓` and `Enter` work over the note rows only. Each row shows title and folder like a
     search hit.
   - No recent notes and no favorites: the placeholder stays "Titel eingeben …".
   - Typing a query gives the existing title search, unchanged. `Volltext` mode is unchanged.
2. **Favorites are visible in the sidebar.** A "Favoriten" block sits between the new-note
   buttons and the tree, only when at least one favorite exists (no empty state, no clutter).
   Rows look like tree note rows with a star icon instead of the file icon. Click opens the
   note (same as a tree click); the active note's row is highlighted like in the tree.
   Right-click: "Öffnen", "Aus Favoriten entfernen". The block has a maximum height (about a
   third of the sidebar) and scrolls inside.
3. **Toggling a favorite:**
   - Explorer note context menu: "Zu Favoriten" or "Aus Favoriten entfernen" (one entry,
     label by state).
   - Command palette: "Zu Favoriten hinzufügen" / "Aus Favoriten entfernen" (one command
     `note.favorite`, dynamic title, group Notiz, needs an active note; keywords `favorit`,
     `favorite`, `star`, `stern`, `pin`, `merken`).
   - Command palette: "Zuletzt geöffnet …" (`nav.recent`, group Navigation, shortcut label
     `Ctrl+P`, keywords `recent`, `zuletzt`, `verlauf`, `history`, `favoriten`, `wo war ich`)
     opens `Ctrl+P` in title mode with an empty query.
   - No new shortcut (manager call: `Ctrl+D` and similar would need their own conflict check
     with the editor; the palette covers the keyboard path).
4. **Recording.** A note counts as opened when it becomes the active tab's note: tab click,
   `Ctrl+Tab`, a link in the same tab, back/forward, a new note, start-up restore of the
   active tab. Background tabs restored at start do not count. Template tabs
   (`.templates/…`) and notes without an id never count. Recording the note already at the
   top changes nothing (no state save).
5. **Survive rename and move.** Entries store the note id (SPEC: ids never change). Renaming,
   moving a note or its folder, in the app or outside it, keeps the entry.
6. **Deleted notes drop out quietly.** An entry whose id is not found in the notes folder is
   hidden everywhere (sidebar, `Ctrl+P`, palette title). No toast, no error. It is not removed
   from the stored list, so a note restored from the recycle bin comes back, and entries from
   another notes folder come back after switching back (manager call, see Storage).
7. **Note files never change.** Nothing is written into a note. Favorites are not frontmatter.

## Non-goals

- Reordering favorites by drag, folders as favorites, a star marker in the tree.
- Boosting recent notes in `Ctrl+P` results for a non-empty query.
- A "recent" section in the sidebar (glance path is favorites only; recent is one keystroke).
- Syncing recent/favorites across machines.

## Storage

**Manager call: app config (`UiState`), not the notes folder.**

- `UiState.recentNotes?: NoteRef[]` most recent first, at most 20 stored.
- `UiState.favorites?: NoteRef[]` in the order added, no cap.
- `NoteRef = { id: string; path: string }`. `id` is the key. `path` is the last known path,
  only a hint that makes resolving cheap.
- `ConfigStore` keeps only entries with a non-empty string `id` and a string `path`, first
  occurrence of an id wins (broken files cannot crash the load).
- Switching the notes folder keeps both lists (like recent commands). Ids are ULIDs and unique
  across folders, so another folder's entries simply do not resolve and stay hidden.

Why not the notes folder (`.notes/`): it would sync favorites across machines via OneDrive,
but it writes app state into the user's folder, two machines would write the same file
(conflict copies), and `UiState` already holds tabs, expanded folders and recent commands with
a tested load and save path. Why not frontmatter: the constraint says no change to note files.

## Resolving ids to paths

The tree holds paths only. Main gets one new call:

`resolveNotes(refs: NoteRef[]): Promise<NoteRef[]>` returns the refs whose note exists, in the
input order, each with its current path. For each ref, main reads the head (first 2000
characters) of the hinted path; if its frontmatter `id` matches, the ref is current. All misses
are looked up in one pass over the notes (same head scan as `findById`, templates excluded),
stopping when all are found. Missing ids are left out.

`noteId(path: string): Promise<string | null>` reads the id from one note's head. Used by the
explorer context menu, where only the path is known. It does not touch the external-change
bookkeeping that `readNote` updates.

The renderer resolves after every tree load (the tree reloads after rename, move, delete,
external changes, at start). The renderer's copy is replaced by id with the resolved paths; the
stored hints are updated on the next state save. A ref recorded from a tab carries that tab's
current path, so it is shown at once, before the next resolve. Display additionally hides any
ref whose path is not in the current tree (deleted since the last resolve). Overlapping
resolves: only the latest result is applied.

## Code shape

- `src/shared/api.ts`: `NoteRef`, the two `UiState` fields, `resolveNotes`, `noteId`.
- `src/main/config.ts`: normalise both lists. `src/main/index.ts`: IPC handlers, keep the lists
  in `chooseVault`. `src/main/vault.ts`: `resolveNotes`, `noteId`, a shared head-id reader.
  `src/preload/index.ts`: the two calls.
- `src/renderer/src/note-memory.ts` (new): pure list functions (`pushNote`, `toggleFavorite`,
  `sanitizeRefs`, `quickList`) plus a small `NoteMemory` class that holds both lists, records
  the active tab, resolves via the api and calls `onChange` (save state, re-render sidebar).
- `src/renderer/src/favorites-panel.ts` (new): the sidebar block.
- `search.ts`: optional quick-list provider for the empty title query.
- `commands.ts`: `note.favorite`, `nav.recent`; `CommandContext` gets `favorite: boolean`
  (active note is a favorite) and `AppActions` gets `toggleFavorite()` and `openRecent()`.
- `explorer.ts`: the context-menu entry (via a callback, explorer does not own the lists).
- `main.ts`: wiring (record on active change and path change, resolve on tree load, state save).
- `index.html` / `styles.css`: the sidebar block, styled with the existing tokens.

## Approaches considered

1. **Ids in app config with path hints and a batch resolve (chosen).** Cheap in the common
   case (one head read per entry), correct after any rename or move, no change to note files.
2. **Add `id` to every `TreeNode`.** The renderer would always have the id map, but every tree
   load (after each external change) would read every note's head. More I/O for a feature that
   needs at most ~30 ids.
3. **Store paths only and patch them on rename/move events.** No main change, but misses
   renames outside the app (Windows Explorer, OneDrive) and breaks the "ids, not paths" rule
   in SPEC.md.
4. **Favorites as frontmatter (`favorite: true`).** Travels with the file, but changes note
   files and makes a toggle a save with history snapshot. Ruled out by the constraints.

## Testing

- Unit: config normalisation; `Vault.resolveNotes` (hint hit, hint stale after rename and
  move, missing id dropped, template ignored, order kept) and `noteId`; `note-memory` list
  functions and `NoteMemory` (record skips templates, empty ids and the current head; resolve
  replaces by id; latest resolve wins); `quickList` (active note excluded, favorites deduped,
  cap 8); search quick rows (sections, focus skips headers, `Enter` opens); commands
  availability and dynamic title.
- e2e (new step): open note A, then note B; `Ctrl+P` shows A first, `Enter` opens A. Make B a
  favorite via the palette; the sidebar shows it; rename B; the sidebar shows the new title;
  delete B; the sidebar block disappears; config holds the id. No note file changed by the
  favorite toggle (mtime unchanged).

## Builder check rulings

1. `saveState` in `main.ts` sends the whole `UiState`; main replaces `config.data.ui`. The payload
   and `chooseVault` carry `recentNotes` and `favorites` (`?? []`). `config.ts` normalises both
   after the `loaded.ui` spread, like `recent`.
2. Recording happens only in `tabs.onActiveChange`, when the tab has an id and is not a template.
   `activate` also fires on closing a tab (the neighbour) and on clicking the active tab; that
   counts, repeats are no-ops. `onPathsChanged` only refreshes the path hint of the active tab's
   entries (rename, move, reconcile change `tab.path` without `onActiveChange`), no reordering.
3. `resolveNotes` and `noteId` use `allNotes()` only (no templates, unlike `findById`), the same
   head regex and id sanitising as `findById`, and never touch `known` (no `readNote`).
4. `NoteMemory` is loaded from `state` right after `loadState`, before the first `tabs.open`
   (background opens already trigger `saveState`).
5. The `Ctrl+P` quick list is built synchronously from the `NoteMemory` cache. Rows whose path is
   not in `explorer.allNotes()` are hidden.
6. In `search.ts`, section headers are a separate row type; `focus` indexes note rows only. The
   "Titel eingeben …" text is the empty-state line, the input placeholder stays "Notiz öffnen …".
7. `tests/commands.test.ts`: `fakeCtx` gets `favorite: false` and mocks for `toggleFavorite` and
   `openRecent`; the command count goes from 36 to 38.
8. A note without an id is never recorded and is not excluded from the recent section. The
   explorer note menu builds after `noteId(path)` resolves (an open tab's `id` is used directly);
   with no id the favorite entry is left out.
