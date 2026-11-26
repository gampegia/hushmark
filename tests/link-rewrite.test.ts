import { describe, expect, it } from 'vitest'
import { findLinks, mapPath, planRewrite, rewriteLinks } from '../src/shared/link-rewrite'

const PATHS = ['Work/Todo.md', 'Work/Meeting Alpha.md', 'Inbox/Idee.md', 'Root.md']
const rename = planRewrite(PATHS, { moves: [{ from: 'Work/Todo.md', to: 'Work/Aufgaben.md' }], title: { path: 'Work/Todo.md', from: 'Todo', to: 'Aufgaben' } })

describe('link-rewrite', () => {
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
  it('Ordner in andere Tiefe verschieben: Links nach aussen werden angepasst, innere nicht', () => {
    const plan = planRewrite(PATHS, { moves: [{ from: 'Work', to: 'Archiv/Work' }] })
    expect(rewriteLinks('[R](../Root.md) [M](Meeting%20Alpha.md)', 'Work/Todo.md', plan)).toBe('[R](../../Root.md) [M](Meeting%20Alpha.md)')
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

  describe('Fix-Runde 1', () => {
    const mv = planRewrite(PATHS, { moves: [{ from: 'Work/Todo.md', to: 'Work/X.md' }] })
    const keep = (md: string) => expect(rewriteLinks(md, 'Root.md', mv)).toBe(md)
    it('einzelner Backtick verschiebt die Code-Span-Paarung nicht', () => {
      keep('Ein ` Zeichen\n\nText `[c](Work/Todo.md)` hier\n')
      keep('Ein ` Zeichen\n\n```\nx `y\n```\n\n```\n[c](Work/Todo.md)\n```\n')
      expect(rewriteLinks('Ein ` Zeichen [c](Work/Todo.md)\n', 'Root.md', mv)).toBe('Ein ` Zeichen [c](Work/X.md)\n')
    })
    it('Zäune in Zitaten und Listen werden erkannt', () => {
      keep('> ~~~\n> [c](Work/Todo.md)\n> ~~~\n')
      keep('- a\n  - b\n         ~~~\n         [c](Work/Todo.md)\n         ~~~\n')
    })
    it('Frontmatter mit BOM wird übersprungen', () => {
      keep('\uFEFF---\nrel: "[a](Work/Todo.md)"\n---\ntext\n')
    })
    it('Titel mit Klammern wird beim nächsten Umbenennen erkannt', () => {
      const p = planRewrite(PATHS, { moves: [], title: { path: 'Work/Todo.md', from: 'A [b]', to: 'C' } })
      expect(rewriteLinks(String.raw`[A \[b\]](Work/Todo.md)`, 'Root.md', p)).toBe('[C](Work/Todo.md)')
    })
  })
})
