# Command palette – design

Status: approved 2026-11-28 (the user delegated all design decisions to the manager session) ·
Branch: `feature/command-palette` · Backlog: L3

## Intent

The user should be able to run every Hushmark action from the keyboard without remembering where
it lives or what its shortcut is. Today actions are spread over the toolbar, the explorer context
menu, the vault menu and shortcuts in `main.ts`; several (rename, delete, show in Explorer, new
template, autostart, switch vault) are mouse-only. One search box that finds everything removes
the "where was that again?" moment, which breaks focus (the app's main goal, SPEC.md).

Manager call on the why (the user did not state it): forgotten shortcuts, mouse-only actions and
not having to think about where something lives, in that order. The palette also teaches the
shortcuts: every row shows its shortcut, so next time the user can skip the palette.

## Goals

1. **`Ctrl+Shift+P` opens the palette** from anywhere in the main window (editor focused or not).
   It does nothing while another overlay (search, link picker, dialog) is open. Pressing it again
   while the palette is open closes it.
   ```
   ┌──────────────────────────────────────────────────────┐
   │ ›  fett_                                             │
   ├──────────────────────────────────────────────────────┤
   │ B  Fett                       Format       Ctrl+B    │  ← focused
   │ H  Markieren                  Format  Ctrl+Shift+H   │
   │    Alles speichern            Notiz        Ctrl+S    │
   └──────────────────────────────────────────────────────┘
   ```
2. **Keys:** typing filters, `↑` / `↓` move the focus (wrapping), `Enter` runs the focused
   command and closes the palette, `Esc` closes without running. Mouse click on a row runs it.
   `Tab` does nothing (no mode chips like the search box).
3. **Matching:** case-insensitive and accent-insensitive (`loschen` finds "Löschen", `uberschrift`
   finds "Überschrift"). Every space-separated term must match the title or one of the command's
   keywords. A term matches as a substring, or as a subsequence of word starts (`nn` → "**N**eue
   **N**otiz"). Keywords cover English and obvious synonyms (`bold`, `delete`, `entfernen`,
   `h1`, `checkbox`, `todo` …).
4. **Order:**
   - Empty query: the last 5 used commands first (most recent first, still available ones only),
     then all available commands grouped in the fixed group order below, in registry order.
   - With a query: by match quality (title starts with the query > a title word starts with it >
     substring in title > keyword match > word-start subsequence), ties broken by recent use,
     then registry order.
   - Recent use is stored in the UI state (`UiState`, `.notes`-independent app state that already
     holds tabs and sidebar width) as a list of command ids, at most 20.
5. **Rows** show an icon (where one exists in `icons.ts`), the German title, the group name
   (muted) and the shortcut (if any) right-aligned in `kbd` style. No descriptions.
   An empty result shows "Kein Befehl gefunden".
6. **Availability:** commands that cannot run now are hidden, not greyed out. Editor commands
   (format, insert) need an active tab; note commands (rename, delete, show in Explorer, close
   tab) need an active note; "Zurück" / "Vorwärts" need history in that direction; "Mit Windows
   starten" is hidden when autostart is unsupported (`getAutostart()` returns `null`).
7. **Editor commands run on the editor as it was** when the palette opened: the palette remembers
   the active tab and its selection, and on run restores focus and selection, then calls the same
   TipTap chain the toolbar uses. Toggling bold on a selection via the palette gives exactly the
   same document as `Ctrl+B`.
8. **Commands at launch** (title · group · shortcut). Every one reuses existing code; no new
   behaviour except the palette itself:

   | Group | Commands |
   |---|---|
   | Notiz | Neue Notiz `Ctrl+N` · Neue Notiz aus Vorlage … · Neuer Ordner · Notiz umbenennen · Notiz löschen · Im Explorer zeigen · Dump-Liste im Ordner der Notiz anlegen · Alles speichern `Ctrl+S` |
   | Navigation | Notiz öffnen … `Ctrl+P` · Volltextsuche `Ctrl+Shift+F` · Zurück `Alt+←` · Vorwärts `Alt+→` · Nächster Tab `Ctrl+Tab` · Vorheriger Tab `Ctrl+Shift+Tab` · Tab schliessen `Ctrl+W` |
   | Format | Fett · Kursiv · Durchgestrichen · Markieren · Code · Überschrift 1/2/3 · Aufzählung · Nummerierte Liste · Checkliste · Zitat · Codeblock (shortcuts as in `ribbon.ts`) |
   | Einfügen | Link … `Ctrl+K` · Bild … · Trennlinie |
   | App | Schnell erfassen `Ctrl+Alt+N` · Notizordner im Explorer öffnen · Anderen Notizordner wählen … · Mit Windows starten (title shows the current state: "Mit Windows starten: an/aus") · Neue Vorlage … |

   Commands that end in "…" open the existing picker, dialog or menu (template menu, rename
   input, link picker, file chooser). Delete keeps its recycle-bin confirmation.
   "Schnell erfassen" asks the main process to open the capture window (new small IPC call if
   none exists; the main window stays as it is).
9. **One source of truth for titles and shortcut labels.** A command registry module lists every
   command once. The palette and the toolbar tooltips read titles and shortcut labels from it, so
   they cannot drift apart. Key handling itself stays where it is (`main.ts`, `ribbon.ts`,
   TipTap keymaps); the registry only describes and runs.

## Non-goals

- Rebinding shortcuts or a shortcut settings screen.
- Searching notes inside the palette (that is `Ctrl+P`; the palette offers "Notiz öffnen …").
  No `>` prefix mode in `Ctrl+P`.
- Slash commands (L4). The registry is shaped so L4 can reuse the editor commands later, but L4
  is not built here.
- Commands from context menus that need a target other than the active note (link menu, a folder
  in the tree). Folder actions use the active note's folder.
- Palette in the quick capture window.

## Anti-goals

- The palette must never change a note by itself. Opening and closing it (including `Esc`) leaves
  the document, selection and undo history untouched, and no autosave is triggered.
- No lag while typing: filtering ~40 commands is synchronous and immediate.
- It must not feel like a second app inside the app: same look as the `Ctrl+P` search box.

## Constraints

- Electron + TypeScript renderer, plain DOM (no framework), like `search.ts` and `link-picker.ts`.
- Colors only through the design tokens in `styles.css`; reduced motion respected.
- UI text German; repo docs English.
- Markdown round-trip guarantee unchanged; editor commands reuse the existing chains, so the
  round-trip tests must still pass. Add one round-trip test that runs a format command through
  the registry and compares with the toolbar result.
- Quality gates as in `CLAUDE.md`. The palette flow gets an e2e step: open with `Ctrl+Shift+P`,
  type `fett`, `Enter` on a selection, wait for the saved file to contain `**…**`.

## Approaches

1. **Command registry + palette overlay (chosen).** A `commands.ts` module with
   `{ id, title, group, keywords, shortcut?, icon?, available(ctx), run(ctx) }`, a pure
   `matchCommands(commands, query, recent)` function (unit-testable), and `palette.ts` that builds
   the overlay with the search box's markup and classes. Toolbar tooltips read from the registry.
   Trade-off: touches `ribbon.ts` and `main.ts` to pull shared bits out, but gives L4 a base.
2. **Palette that collects actions from existing menus at open time.** Less refactoring, but the
   menus are built on demand with closures, have no ids or keywords, and editor commands are not
   menus at all. Fragile; rejected.
3. **`>` prefix inside `Ctrl+P` (VS Code style).** One box for notes and commands. Adds a mode the
   user must remember, against the intent; the backlog already fixes `Ctrl+Shift+P`. Rejected.

## Builder check rulings (manager calls)

1. **Target folder.** "Neue Notiz", "Neuer Ordner" and "Neue Notiz aus Vorlage …" use
   `explorer.targetFolder`, exactly like `Ctrl+N`, so a command and its shortcut never differ.
   "Dump-Liste im Ordner der Notiz anlegen" uses the active note's folder and is hidden without an
   active note. The non-goal line "folder actions use the active note's folder" applies only to it.
2. **Templates.** "Neue Notiz aus Vorlage …" turns the palette into a second step: the same box
   lists the templates (plus "Neue Vorlage …"), filtered by typing, `Enter` creates the note,
   `Esc` closes. No context menu at the last mouse position.
3. **Palette closes before a command runs.** It is removed from the DOM, the editor focus and
   selection are restored, then the command runs. Dialogs (rename prompt, delete confirmation,
   file chooser) therefore open on a clean screen; cancelling them leaves the editor focused as
   today.
4. **Keys while open.** The palette handles its own keys and swallows every other app shortcut
   (`Ctrl+P`, `Ctrl+N`, `Ctrl+Shift+F`, …) except `Ctrl+Shift+P`, which closes it. "Notiz öffnen …"
   and "Volltextsuche" close the palette first, then open the search overlay.
5. **Recent commands** are an optional `recent?: string[]` in `UiState`, added to `DEFAULT_UI`
   and the `saveState` payload; unknown or duplicate ids are dropped on load.
6. **Facts from the check:** there is no renderer-to-main call to open quick capture yet; add
   `openCapture()` to `NotesApi`, the preload and a main handler. `renameNote`, `remove` and
   `renameFolder` in `explorer.ts` are private and take a `TreeNode`; add public wrappers for the
   active note. The back/forward titles are "Zurück" and "Vorwärts" (use the toolbar's words, not
   "Vor"). The registry has an optional `hint` for tooltip text beyond the shortcut (image button:
   "oder einfach Ctrl+V / hineinziehen").

## Left to the builder

- Exact scoring numbers, as long as the order rules in goal 4 hold.
- How the context object (`ctx`: editor, active tab, explorer, tabs, api) is passed.
- Whether the shortcut labels are stored as strings or built from a small key spec.
- File and CSS class names (reuse `.overlay`, `.search-box` styles where possible).
- Visual polish per `CLAUDE.md` (impeccable, emil-design-eng, unslop-ui `--surface`).

## Docs to update

- `SPEC.md`: replace "Future: a command palette will use `Ctrl+Shift+P`" with a short "Command
  palette" subsection; fix the toolbar shortcut table where it disagrees with `ribbon.ts`
  (strikethrough is `Ctrl+Shift+S`, code block `Ctrl+Alt+C` in the code).
- `README.md`: add `Ctrl+Shift+P` to the shortcut list.
- `docs/BACKLOG.md`: L3 status.
