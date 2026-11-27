# Quick capture and dump lists – design

Status: approved 2026-11-28 · Branch: `feature/quick-capture` · Backlog: F2

## Intent

When a thought comes up, the user wants to write it down in a few seconds and get back to what
they were doing, without Hushmark pulling them in. Dump lists are collection pools: one global
list and one per project, each a plain note in the project's folder. Entries can be checked off,
and checked entries move out of the way so the open ones stay in focus.

## Goals

1. **Global shortcut opens a capture field.** `Ctrl+Alt+N` (replacing today's "new note in Inbox
   with window") shows a small capture window, also when the main window is hidden in the tray.
   The main window does not come to the front.
   ```
   ┌──────────────────────────────────────┐
   │ Gedanke …_                           │
   │ ‹ Allgemein │ Hushmark │ Bachelor ›   │
   └──────────────────────────────────────┘
   ```
2. **Keys in the capture field:**
   - typing goes into a single-line input (no line breaks),
   - `Enter` appends the text as a new entry to the selected list and closes the field,
   - `Enter` on an empty input closes the field without saving,
   - `Esc` closes the field without saving,
   - `Tab` / `Shift+Tab` and `↑` / `↓` select the next / previous list
     (`←` / `→` stay text-cursor keys inside the input).
3. **After closing**, focus returns to the program the user was in before.
4. **A thought is never lost.** If the field loses focus (click elsewhere) it hides and keeps the
   typed text as a draft, together with the selected list; the next open shows both again. The
   draft is persisted to disk (app config, debounced while typing and on blur), so it survives a
   restart or crash. Saving an entry goes through atomic writes.
5. **Which lists appear:** only notes marked as dump lists in their frontmatter (`dump: true` for
   project lists, `dump: global` for the global list), found anywhere in the vault. The global
   list is always first and preselected; the others follow, most recently used first.
6. **Global list:** the note with `dump: global`, always labelled "Allgemein", wherever it lives
   and whatever it is called (renaming or moving it keeps it the global list). If none exists,
   the first capture creates `Inbox/Allgemein.md` with `dump: global` (with the usual
   " (2)" suffix if that file name is taken). Hushmark never adds the flag to an existing note.
   If several notes carry `dump: global`, the first one found by path order is used.
7. **Creating a project list:** right-click a folder in the explorer → "Dump-Liste hier anlegen".
   This creates a note "Dump" with `dump: true` in that folder and opens it. If the folder
   already has a dump list, that one is opened instead.
8. **Labels in the chooser:** the name of the folder that contains the list (e.g. "Hushmark").
   If two lists would get the same label, append the note title ("Hushmark / Ideen").
9. **Entry format:** each entry is a task item `- [ ] <text>`. A new entry goes after the last
   open entry, i.e. before the `## Erledigt` heading if there is one, otherwise at the end.
10. **Checking off in the editor (only in dump lists):**
    - checking an open entry moves it (with any nested items) to the end of the
      `## Erledigt` section at the bottom of the note; the heading is created if missing,
    - unchecking an entry inside "Erledigt" moves it back to the end of the open entries,
    - the move is one undo step (`Ctrl+Z` puts it back).
11. **Tray menu:** gets "Schnell erfassen (Ctrl+Alt+N)"; "Neue Notiz in Inbox" stays available
    there.

File example:
```markdown
---
dump: true
---
- [ ] Idee für Fokus-Modus
- [ ] Prof wegen Abgabe fragen

## Erledigt
- [x] Icon neu machen
```

## Non-goals

- Showing existing entries in the capture field.
- Multi-line entries, formatting toolbar or editing entries from the capture field.
- Removing a dump list through the UI (delete the note or remove `dump: true` by hand).
- Sorting or tidying lists automatically (AI tidy-up is a separate backlog idea).
- Dictation, mobile, sync.
- Capture while Hushmark is fully quit (the shortcut needs the tray app running, as today).

## Anti-goals (would make this a failure even if it works)

- The main Hushmark window appears or takes focus when capturing.
- A typed thought is lost: on blur, on a crash right after `Enter`, or because the target list is
  open in a tab with unsaved edits.
- The capture field takes noticeably long to appear (target: visible and typeable within about
  150 ms of the shortcut).
- Saving a list changes Markdown the user did not touch (round-trip guarantee).

## Constraints

- Notes are plain Markdown files and the source of truth; unknown frontmatter and Markdown survive.
- Writes use the existing atomic write; history snapshots keep working.
- A list that is open in a tab, clean or with unsaved edits, must show the new entry and keep the
  user's edits (no "changed outside" conflict that drops the entry into history).
- Windows paths, spaces and umlauts in folder names work.
- UI copy is German; repo docs English. UI work follows CLAUDE.md (impeccable,
  emil-design-eng, unslop-ui pass).
- Quality gates from CLAUDE.md; the capture flow gets an e2e step (a test-only trigger instead
  of the real global shortcut is fine).

## Approaches

| | How | Verdict |
|---|---|---|
| **A: separate capture window (chosen)** | Small frameless, always-on-top window, created hidden at startup and shown on the shortcut; main process appends to the file | Only option that captures without showing the main window |
| B: main window in a compact mode | Resize/restyle the main window | Rejected: brings Hushmark to the front, the opposite of the goal |
| C: Windows notification from the tray | Toast with input | Rejected: Windows notifications have no text field here |

The user chose: only explicitly created lists in the chooser; checked entries move to "Erledigt".

## Decided details (my calls, please check)

- `Ctrl+Alt+N` is reused for capture; the old behavior stays in the tray menu.
- `↑` / `↓` instead of `←` / `→` for switching lists, because the arrows left/right move the
  text cursor.
- Empty `Enter` closes without saving; blur keeps a draft instead of discarding it.
- "Allgemein" is always preselected (predictable), not the last used list; only a restored draft
  brings back its own list.
- The global list is identified by `dump: global`, not by its path, so renaming it is safe.
- Drafts are stored on disk, not only in memory.
- New entries go at the end of the open entries (thinking order), not at the top.
- A new project list is called "Dump" and opens right away after creation.
- The entry text is written as typed (it is Markdown); only line breaks are impossible.

## Left to the builder

- How the capture window gets its list of dump lists (scan on startup plus watcher updates,
  cached in main) and how "recently used" is persisted (app config is fine).
- How focus is handed back to the previous program on Windows after hiding.
- How an entry reaches a list that is open in a tab (e.g. main asks the renderer to insert it into
  the editor instead of writing the file, or write then merge) as long as the constraint above
  holds.
- Whether `updated` in the list's frontmatter is bumped on capture (follow how normal saves treat
  it, without re-serializing the note).
- Exact window size, position (center of the display with the mouse cursor) and styling, using
  the design tokens.
- How the "Erledigt" move is implemented in the editor (a ProseMirror transaction on checkbox
  toggle is expected) and which nesting cases are covered beyond "item with its children".
