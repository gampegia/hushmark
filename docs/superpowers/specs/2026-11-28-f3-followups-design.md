# F3 follow-ups – design

Status: manager call 2026-11-28 (the user delegated all decisions) · Branch: `fix/f3-followups` · Backlog: "Follow-ups from F3"

Built on this branch: decisions 1 to 3, plus the heading line join from decision 8 (save side only).
Not built (weekly budget): 4 to 7 and the paste side of 8; they stay in the backlog.

## Intent

F3 left a list of save quirks in `docs/BACKLOG.md`. The user pastes ChatGPT and Claude answers,
writes German notes with brackets and Gendersternchen (`Lehrer*innen`), and uses lists and
checklists a lot. Fix the quirks they are likely to hit, in that order. Never trade a
normalisation for a lost character.

## Probe on main (`25fd875`), three saves each

| Input | First save | Later saves | Kind |
|---|---|---|---|
| `Text [1] und a[i] und [Option]` | `\[1\]`, `a\[i\]`, `\[Option\]` | stable | noise on every save |
| `- # H` | `- H` | stable | `#` lost |
| `- ## H\n  text` | `- H\n  text` | `- H\ntext` | `##` lost |
| `- a\n  ---` (setext heading in an item) | `- a` | stable | `---` lost |
| `- a\n\n  ---`, `1. a\n\n   ---` | `- a\n  ---` | `- a` | `---` lost on save 2 |
| `[r]: https://x.ch` (unused definition) | `` (empty) | | line lost |
| `Quelle [1]\n\n[1]: https://x.ch` | `Quelle [1](https://x.ch)` | stable | definition dropped (meaning kept) |
| `hans@example.com`, `www.example.com` | `[hans@example.com](mailto:…)`, `[www…](http://www…)` | stable | text rewritten |
| `- #tag\n  weiter`, `- #tag  \n  b` | `- #tag\nweiter` | `- #tag\n\nweiter` | line leaves the item on save 2 |
| `- item\n  [^1]: x\n  \| a \|…` | blank lines added | one more blank line per save | grows |
| `0. a\n1. b` | `1. a\n2. b` | stable | start number changed |
| `1) a` | `1. a` | stable | delimiter changed |
| Code pasted into a heading | `# Tq\nw` | heading plus paragraph | structure changed |

`- ---` saves as `---`: CommonMark reads `- ---` as one thematic break, so this is no loss.

## Decisions (manager calls)

### Fixed

1. **Brackets stay bare unless a link could form.** `[` and `]` in text get a backslash only where
   bare brackets would read back as something else:
   - `]` right before `(` or `[`, or before output whose first character is not known (link,
     image, reference).
   - `[` right before `^` (footnote reference).
   - `[` at a line start when the line reads as a link definition (`[a]: b`).
   - `[` at the start of a bullet item's first line when it reads as a checkbox (`[ ] a`, `[x] a`).
   - Inside link text brackets stay escaped (as now). Callout markers and `[[…]]` keep the F3 rules.
   - Shortcut and collapsed references (`[a]`, `[a][]`) cannot resolve: saved files hold no link
     definitions that the parser consumes (see 3, definitions are kept as raw text).
   - Bracket escapes the file already has (`\[1\]`, one-line `\[b\]`) are kept as written, like
     `\(` and `\$` today (SPEC: `\[ \]` in a file is kept as written). Only brackets without a
     backslash in the file are written bare. A safety net re-parses the block once when brackets were left bare
     and falls back to escaping if the inline content differs (same pattern as `settleStars`).
2. **A list item that starts with a heading keeps it.** `- # H` loads as the heading inside the
   item (empty first paragraph plus heading, like `- $$` today) and saves as `- # H`. A setext
   heading in an item (`- a\n  ---`) saves as ATX (`- ## a`, accepted setext → ATX normalisation).
   A rule after a paragraph in an item keeps its blank line (`- a\n\n  ---`), so it never turns
   into a setext underline on the next save. Same for ordered and nested items.
3. **Link reference definitions are kept verbatim.** `[r]: url "title"` lines are kept as raw text
   blocks (shown like raw HTML, never rendered), in place, byte for byte. Links that use them still
   save inline (accepted reference → inline normalisation) and the definition stays.
4. **Autolinked e-mails and `www.` addresses stay as typed.** A link whose text is the bare e-mail
   (`mailto:` + text) or the bare `www.` address (`http://` + text) saves as the bare text, like
   bare `https://` URLs today. `<hans@example.com>` saves as `hans@example.com` (same as the
   accepted `<url>` normalisation).
5. **Item text after a line that blocks lazy continuation stays in the item.** When a line of a
   list item paragraph would stop marked's lazy continuation (it starts with `#`, a fence, a rule
   or 4+ spaces), the following lines are written with the item's content indent. Other
   continuation lines keep the current (unindented) form, so no existing round-trip changes.
6. **Footnote definition plus table in an item does not grow.** The extra blank line per save is
   removed; the layout settles after the first save with no character lost.
7. **Ordered list start `0` and the `)` delimiter are kept.** `0. a` saves as `0. a`; `1) a` saves
   as `1) a` (delimiter stored on the list). Letter and roman markers are unchanged.
8. **Paste into a heading joins lines.** Pasted text with line breaks inside a heading becomes one
   line (breaks become spaces), and a heading never serialises a raw newline.

### Left in the backlog (with reason)

- Loose lists become tight, `1. > q` saves as `1. \> q`: no character lost; keeping loose spacing
  needs a list-wide attribute and touches every list path. Not worth the risk now.
- Escaper over-escapes `` x*`c`* `` and `a <!-- b`: rare, no character lost.
- Footnotes: `- item\n  [^1]: x\n  weiter` gains a blank line (stable, no loss); duplicate ids
  not flagged (needs UI).
- Callouts: `>     x` in a callout body is indented code by CommonMark rules (rendered as code,
  saved fenced, accepted normalisation); trailing spaces after deleting a two-space title: rare.
- Paste: a one-word paragraph sharing a `div` with a code block read as its header; bare `<pre>`
  gains a blank line. Needs real chat HTML from the pending user check to tune safely.
- Raw HTML under a task item, quadratic block start scan: rare.
- A refused formula source lost on a shortcut close: needs a window-close flow change.

## Anti-goals

- Any character lost over three saves, in any probed layout.
- A change to any existing `CASES` round-trip. `NORMALISED` entries may only move to `CASES`
  (exact) or keep their expected output.

## Testing

- Each fix starts with failing round-trip tests (`tests/editor-roundtrip.test.ts`, three saves).
- Reviewers probe three saves per layout and "no character lost" (character counts as in the
  ordered list test).
- German text with brackets, Gendersternchen and footnotes together: `Die Lehrer*innen (siehe [1])
  und [Option A]` round-trips exactly.
