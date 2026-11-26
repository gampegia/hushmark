# Note links – design

Status: approved 2026-11-26 · Branch: `feature/note-links`

## Intent

Hushmark should let you jump between related notes with one click instead of searching for them.
Web links should behave the same way. Inserting a link must be quick and keyboard-friendly,
so it does not pull you out of your train of thought.

## Goals

1. **Insert links from the toolbar.** A new toolbar button opens a link picker:
   - search field at the top (filters notes by title, shows the folder path as a hint),
   - the note tree below for browsing (folders expand/collapse),
   - a "Web address" field at the bottom for URLs,
   - keyboard: `↑/↓` select, `Enter` insert, `Esc` cancel.
   ```
   ┌ Insert link ────────────────────────┐
   │ 🔍 [ meet_________________ ]         │
   │ ▾ Work                              │
   │    • Meeting with Team Alpha  ◀     │
   │    • Todo                           │
   │ ▸ Inbox                             │
   │ ──────────────────────────────────  │
   │ 🌐 Web address: [ https://… ]        │
   └─────────────────────────────────────┘
   ```
2. **Shortcut while typing:** typing `[[` opens the same picker at the cursor.
   On insert the `[[` is replaced by the link; on `Esc` the typed `[[` stays as plain text.
3. **Link text:** if text is selected, it becomes the link text. Otherwise the target note's title
   (or, for web links, the URL) is inserted as the text.
4. **Rendering:** links show only their text, styled as links (WYSIWYG, like today's web links).
   Raw paths are never visible in the editor.
5. **Opening links:**
   - click on a note link → opens the note **in the same tab**,
   - `Ctrl+click` (and middle click) → opens it **in a new tab**,
   - click on a web link → opens in the default browser (today this needs `Ctrl+click`; this changes).
   - Right-click on a link: Open · Open in new tab · Edit link · Remove link · Copy address.
6. **Back / forward per tab:** each tab remembers its own navigation history.
   `Alt+←` / `Alt+→` and mouse buttons 4/5 go back/forward; two small arrow buttons at the left of
   the toolbar do the same and are disabled when there is nothing to go back/forward to.
7. **Links stay valid.** When a note is renamed (also implicitly via a title change), moved, or a
   folder is renamed/moved, Hushmark rewrites every link in the vault that points to an affected
   note, and the relative links inside moved notes that point elsewhere.
8. **Broken links** (target missing, e.g. deleted or renamed outside Hushmark) are shown in a
   distinct style (e.g. muted with dashed underline). Clicking one shows a short message instead of
   failing silently.

## Non-goals (this feature)

- "What links here" / backlinks (in the backlog).
- Linking to a heading inside a note (`#section`). Existing anchors in hrefs must be preserved
  and still open the note, but the picker does not offer headings.
- Creating a new note from the picker when nothing matches.
- Link previews on hover, graph view.
- `[[wiki link]]` syntax in the file (see Approaches).

## Anti-goals (would make this a failure even if it works)

- Saving a note changes Markdown the user did not touch (the round-trip guarantee must hold).
- Link rewriting silently corrupts or loses text in other notes, or overwrites unsaved edits in an
  open tab.
- Typing becomes noticeably slower in large vaults.

## Constraints

- Notes are plain Markdown files; the file is the source of truth. Unknown Markdown and frontmatter
  must survive (see README "Rule for changes").
- Writes go through the existing atomic write; history snapshots keep working.
- Windows paths, spaces and umlauts in file and folder names are normal and must work.
- Existing round-trip tests must stay green; new behavior needs unit tests, and the e2e script
  should cover clicking a link and following a rename.

## Approaches

| | In the file | Pros | Cons |
|---|---|---|---|
| **A: standard Markdown links (chosen)** | `[Meeting Alpha](../Work/Meeting%20Alpha.md)` | Works in VS Code, GitHub, Obsidian, any viewer; fits "files are the truth" | Hushmark must rewrite links on rename/move |
| B: wiki links | `[[Meeting Alpha]]` | Short, readable in raw files | Not standard Markdown; ambiguous with equal titles in different folders |
| C: ID links | `[Meeting Alpha](hushmark:01JC8…)` | Never breaks | Useless outside Hushmark |

Chosen by the user: **A**, with links rendered as plain link text in the editor (no visible path).

## Decided details

- Link format: path **relative to the linking note**, with `.md` extension, URL-encoded
  (spaces as `%20`), e.g. `[Todo](../Work/Todo.md)`. Reading must also accept `<Work/My note.md>`
  and unencoded relative paths, and links written by other editors.
- A link counts as a note link when its href resolves to a `.md` file inside the vault;
  `http(s):`, `mailto:` and `www.` are web links; anything else is left alone (opened as today
  or ignored).
- The existing "plain URL" behavior for web links (`https://x.ch` instead of `[https://x.ch](https://x.ch)`)
  stays.
- Navigating within a tab uses the same save rules as switching tabs: pending edits are saved
  before the tab shows another note.
- **One tab per note stays the rule.** If the target note is already open in another tab, any
  click (plain, Ctrl, middle) switches to that tab instead of opening it twice.
- **Resolving links written by other editors**, in this order: relative to the linking note;
  relative to the vault root (also with a leading `/`); a file name without folder that matches
  exactly one note anywhere in the vault (Obsidian "shortest path"). `<…>` and `%20` forms are both
  accepted. If nothing matches (or the name is ambiguous), the link counts as broken.
- **Rewriting on rename/move** changes only what is needed and writes the new href in the standard form Hushmark uses for new links
  (plain Markdown, note-relative, `%20`-encoded). Links that do not point to an affected note are not
  touched, whatever their form.
- **Link text on rename** (decided by the user): if a link's text equals the target's old title,
  it is changed to the new title; any other link text is left untouched. Only the href changes
  on a pure move.
- **Rewrites in other notes** are text-level replacements via atomic write. They do **not** bump
  `updated`, do not add frontmatter to notes that lack it, and take a history snapshot of each
  rewritten note first (safety net).
- **The existing link button and `Ctrl+K` open the new picker** (it replaces today's URL prompt).
  Right-click → Edit link opens the picker pre-filled with the current target. README, SPEC and
  the e2e script are updated accordingly. (The future command palette therefore needs a different
  shortcut, e.g. `Ctrl+Shift+P`.)

## Left to the builder

- How the picker is built (new component vs. reusing `search.ts` / explorer code), fuzzy vs.
  substring matching, exact styling (use the existing design tokens).
- How link rewriting is implemented (text-level replacement of hrefs is preferred over
  re-serializing notes, to protect the round-trip guarantee) and how open tabs pick up rewritten
  files (e.g. flush before rename, then reload unchanged tabs; never overwrite unsaved edits).
- Where the per-tab history lives and how it is persisted (restoring history after restart is
  optional).
- Whether the `[[` trigger is an editor input rule or a key handler.

## Calls I made (please check)

- If the target is already open in another tab, Hushmark switches to that tab.
- Links from other editors (vault-root paths, Obsidian file-name-only links) are understood; a
  rewrite writes them in the standard relative form Hushmark uses for new links (still plain Markdown).
- Rewrites in other notes don't change their "modified" time, but a history snapshot is taken first.
- `Ctrl+K` and the link button open the new picker; the command palette will get another shortcut.
- Middle click also opens in a new tab.
- Back/forward arrows appear in the toolbar, not in the tab bar.
- Broken links get their own style and a message on click.
- Clicking a web link now opens it directly (no `Ctrl` needed); editing link text works via
  keyboard or right-click → Edit link.
