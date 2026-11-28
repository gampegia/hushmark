---
name: hushmark
description: Work with Hushmark notes in the user's notes folder (vault), including dump lists, the general list Allgemein and quick capture of thoughts, following the file conventions so edits never damage a note.
---

# Hushmark vault conventions

Hushmark is a Markdown notes app. Notes are plain `.md` files in one folder, the vault.

## Prefer the MCP tools

If the Hushmark MCP tools are available (`list_folder`, `search_notes`, `read_note`, `list_dump_lists`, `append_to_dump_list`, `create_note`), use them. They follow every rule below. The rest of this file is for direct file edits.

## Find the vault

Read `%APPDATA%\Hushmark\config.json` and use `vaultPath`. Older installs may have `%APPDATA%\Notizen\config.json` instead. Default folder: `Documents\Hushmark`.

## Frontmatter

Every note starts with a YAML block:

- `id`: never change it, never reuse it.
- `title`: the note title.
- `created`, `updated`: local ISO time with offset, for example `2026-11-06T14:32:00+01:00`.
- `schema: 1`.
- Optional `dump: true` (project dump list) or `dump: global` (the general list, shown as `Allgemein`) and `template`.
- Unknown fields stay as they are. Never add `dump` to an existing note.

New note example:

```markdown
---
id: 01JC8ZK4M2X7Q9
title: Meeting with Team Alpha
created: 2026-11-06T14:32:00+01:00
updated: 2026-11-06T14:32:00+01:00
schema: 1
---
Notes start here.
```

## File names

- File name = title, sanitized like the app: replace each of `< > : " / \ | ? *` and control characters with a space, collapse repeated whitespace, trim, remove trailing dots and spaces and leading dots, cap at 120 characters. So `A:B` becomes `A B.md`.
- Append `_` to reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9`).
- If the name exists in the folder (case-insensitive), use `Name (2).md`.
- Empty title: `Unbenannt.md`.
- Do not rename notes. Renaming breaks links unless every link is rewritten.

## Links and images

- Links are relative Markdown links with `.md`: `[Todo](../Work/Todo.md)`. Spaces as `%20` or inside `<...>` are both read.
- Images live in `_assets/` next to the note.

## Do not touch

- `.notes/` (version history, never edit).
- `.templates/` (note templates).
- `_assets/` (images).

## Dump lists

A dump list is a note with `dump: true` or `dump: global`.

- Entry format: `- [ ] <text>`, one line.
- Insert a new entry after the last open entry, before `## Erledigt` if present, otherwise at the end.
- Done entries live under `## Erledigt` at the end of the note.

Example:

```markdown
---
id: 01JC9A1B2C3D4E
title: Allgemein
created: 2026-11-06T09:00:00+01:00
updated: 2026-11-06T09:00:00+01:00
dump: global
schema: 1
---
- [ ] Call the dentist
- [ ] Buy stamps

## Erledigt
- [x] Send invoice
```

## Edit rule

- Change only the lines you mean to change.
- Never re-serialize, reformat or tidy Markdown or YAML you did not touch.
- Keep the file's line endings (LF or CRLF) and a BOM if present.
- Bump `updated:` by replacing only its value.
