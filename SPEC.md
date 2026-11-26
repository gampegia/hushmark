# Hushmark – Specification

A local, simple notes app for Windows. Notes are plain `.md` files.
Goal: help you keep focus and stay organized without getting chaotic.

---

## 1. Decisions (fixed)

| Topic | Decision |
|---|---|
| Editor | **WYSIWYG** (like Typora): Markdown characters hidden |
| File name | **= title**, renamed automatically when the title changes |
| Timestamps | **Created + modified** below the title, automatic, not editable |
| Links between notes | **Standard Markdown links**, relative, kept valid on rename/move. Web links clickable |
| Highlight | **`==text==`**, yellow only |
| Taskbar | App icon **+ tray icon + global shortcut for quick notes** |
| Storage | **One folder, freely chosen** (OneDrive allowed, no sync logic) |
| Tables | **Display only**, no toolbar button |
| Design | Light mode, modern, 1 accent color |
| Tech | **Electron + TypeScript** (instead of Tauri: Rust/MSVC were missing), editor: TipTap 3 with `@tiptap/markdown` |

---

## 2. File format

```markdown
---
id: 01JC8ZK4M2X7Q9
title: Meeting with Team Alpha
created: 2026-11-06T14:32:00+01:00
updated: 2026-11-06T15:10:00+01:00
template: meeting
schema: 1
---

## Agenda
- [ ] Discuss budget
- **Important:** ==Deadline Friday==

![Sketch](_assets/2026-11-06-143512-sketch.png)
```

- **Frontmatter** = metadata. Not shown as text in the app.
- **`id`** (ULID) never changes. Tabs, history and future links refer to the ID, not the name.
- **Unknown frontmatter fields and Markdown elements are preserved unchanged on save.**

### Folder structure

```
<notes folder>/
├─ Work/
│  ├─ Alpha/
│  │  ├─ Meeting with Team Alpha.md
│  │  └─ _assets/            ← images of the notes in this folder
│  └─ Todo.md
├─ Inbox/                    ← target of quick notes
├─ .templates/               ← templates (plain .md files)
└─ .notes/
   ├─ history/               ← version history
   └─ config.json            ← settings (can always be rebuilt)
```

`_assets`, `.templates` and `.notes` are hidden in the explorer.

### File name rules

1. File name = title, sanitized
2. Forbidden characters `< > : " / \ | ? *` → removed; trailing dot/space → removed
3. Reserved names (`CON`, `NUL`, `COM1`…) → `_` appended
4. Collision in the same folder (case-insensitive) → `Name (2).md`
5. Empty title → `Unbenannt.md`; path > 240 characters → title shortened in the name

---

## 3. Data safety

1. **Autosave** 500 ms after the last keystroke + on tab switch, focus loss, close
2. **Atomic writes**: temp file → `fsync` → rename. Never half-written files
3. **Windows shutdown** (`WM_QUERYENDSESSION`) → save everything immediately
4. **Version history**: last 20 states per note in `.notes/history/<id>/`
5. **Delete** = Windows recycle bin, with a confirmation showing the contents ("Folder X with 12 notes")
6. **Single instance** (via named pipe, not Electron's lock, which can stay stuck after a crash): a second start brings the existing window to the front
7. **File watching**: external change → reload; conflicting change → ask

Target: on crash/power loss at most ~0.5 s of typing lost, never a broken file.

---

## 4. Interface

```
┌──────────────────────────────────────────────────────────────┐
│ B I S │ H1 H2 H3 │ • 1. ☑ │ <> {} │ ❝ 🔗 🖼 ─ │ 🖍              │ Toolbar
├────────────┬─────────────────────────────────────────────────┤
│ 🔍 Search   │ [Meeting Alpha ×] [Groceries ×]                 │ Tabs
│ ▾ Work     ├─────────────────────────────────────────────────┤
│   ▸ Alpha  │   Meeting with Team Alpha                       │
│   • Todo   │   06.11.2026, 14:32 · modified 15:10            │
│ ▸ Inbox    │                                                 │
│ + Note ▾   │   ## Agenda …                           ✓ saved │
└────────────┴─────────────────────────────────────────────────┘
```

### Explorer
- Tree: folders first, then alphabetical
- Drag & drop to move (notes + folders)
- Right-click: New note · From template · New folder · Rename · Delete · Show in Explorer
- Moving a note moves its images and updates image paths

### Tabs
- `Ctrl+Tab` switch · `Ctrl+W` / middle click close
- Open tabs are restored on start

### Toolbar
| Group | Buttons | Shortcuts |
|---|---|---|
| Text | Bold, italic, strikethrough, highlight | `Ctrl+B/I/Shift+X/Shift+H` |
| Headings | H1, H2, H3 | `Ctrl+1/2/3` |
| Lists | Bullet, numbered, checklist | `Ctrl+Shift+8/7/9` |
| Code | Inline code, code block | `Ctrl+E`, `Ctrl+Shift+E` |
| Insert | Quote, link, image, divider | `Ctrl+K` (link) |

Back and forward arrows sit at the left end of the toolbar. The link button and `Ctrl+K` open the link picker.

Markdown shortcuts while typing: `# ` → H1, `- ` → list, `[] ` → checkbox, `` ` `` → code.

### Links
- URLs detected automatically; plain URLs stay plain in the file
- Link picker: `Ctrl+K`, the link button, or `[[` while typing. Search notes by title, or type a web address
- Written as standard relative Markdown links (`[Todo](../Work/Todo.md)`). Umlauts stay readable in the `href`. Links from other editors are read too (`<Work/My note.md>`, vault-root paths)
- Click opens a note in the same tab (web link: browser). `Ctrl+Click` or middle click opens a note in a new tab. One tab per note: if the note is already open, any click switches to it
- `Alt+←` / `Alt+→` and mouse buttons 4/5 go back / forward within the tab
- Right-click on a link: open, open in new tab, edit, remove, copy address
- Links to missing or ambiguous notes are shown dashed and muted
- Renaming or moving a note or folder rewrites the affected links in other notes (history snapshot first, `updated` unchanged)
- Future: a command palette will use `Ctrl+Shift+P`

### Images
- Insert via `Ctrl+V` (screenshot) or drag & drop
- Stored in `_assets/` in the note's folder, named `YYYY-MM-DD-HHMMSS-<name>.png`

### Templates
- `.md` files in `.templates/`, editable in the app
- Placeholders: `{{date}}` `{{time}}` `{{title}}` `{{cursor}}`
- Picked from the dropdown next to "+ Note"

### Tray & quick note
- Window X → app keeps running in the tray; quit via tray menu
- Global shortcut `Ctrl+Alt+N` → window to front + new note in `Inbox/`
- Tray menu: Open · New note · Quit

### Search
- `Ctrl+P`: open note by title
- `Ctrl+Shift+F`: full-text search

---

## 5. Design

- Background white, explorer `#F7F7F8`, text `#1F2328`
- One accent color (calm blue `#3B6FE0`), highlight yellow `#FFF3A3`
- Font: Inter, fallback Segoe UI; code: JetBrains Mono / Consolas
- Text width max. 760 px, centered; corners 6–8 px; hardly any borders
- All colors as CSS variables (dark mode easy to add later)

---

## 6. Maintainability

1. Files are the only source of truth; index/cache can be deleted anytime
2. Separate modules: `storage` · `explorer` · `tabs` · `editor` · `tray`
3. **Round-trip tests**: load sample notes → save → content must stay identical
4. `schema` in the frontmatter for future migrations
5. Unknown content (fields, Markdown syntax) is never discarded

---

## 7. Scope

### Version 1
1. Choose notes folder, explorer, tabs, WYSIWYG editor with toolbar
2. Full data safety (section 3)
3. Images, templates, title + timestamps, automatic file names
4. Tray, quick-note shortcut, search
5. Windows installer with icon
6. Links between notes (V2 feature F1)

### Later (V2+)
1. Favorites / recently opened
2. Edit tables
3. Dark mode
4. Export (PDF/HTML)
