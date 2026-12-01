import { describe, expect, it } from 'vitest'
import {
  buildBacklinks,
  extractBacklinkSnippet,
  extractRawLinks,
  isHiddenPath,
  isMdLinkCandidate,
  type NoteLinkEntry
} from '../src/shared/backlinks'
import { findLinks } from '../src/shared/link-rewrite'

function entry(path: string, title: string, markdown: string): NoteLinkEntry {
  return { path, title, links: extractRawLinks(markdown) }
}

describe('isHiddenPath & isMdLinkCandidate', () => {
  it('detects hidden directories (.templates, .notes, _assets, dot segments)', () => {
    expect(isHiddenPath('.templates/Meeting.md')).toBe(true)
    expect(isHiddenPath('.notes/history/a.md')).toBe(true)
    expect(isHiddenPath('Work/_assets/img.md')).toBe(true)
    expect(isHiddenPath('Work/_ASSETS/img.md')).toBe(true)
    expect(isHiddenPath('Work/.hidden/a.md')).toBe(true)
    expect(isHiddenPath('Work/Todo.md')).toBe(false)
    expect(isHiddenPath('Notiz.md')).toBe(false)
  })

  it('pre-filters .md link candidates matching F1 rules', () => {
    expect(isMdLinkCandidate('Todo.md')).toBe(true)
    expect(isMdLinkCandidate('../Work/Todo.MD#Abschnitt')).toBe(true)
    expect(isMdLinkCandidate('<Work/My Note.md>')).toBe(true)
    expect(isMdLinkCandidate('  /Work/Plan.md#top  ')).toBe(true)
    expect(isMdLinkCandidate('Meeting%20%C3%9Cberblick.md')).toBe(true)
    expect(isMdLinkCandidate('https://example.com/a.md')).toBe(false)
    expect(isMdLinkCandidate('http://example.com/a.md')).toBe(false)
    expect(isMdLinkCandidate('www.example.com/a.md')).toBe(false)
    expect(isMdLinkCandidate('mailto:a@b.md')).toBe(false)
    expect(isMdLinkCandidate('obsidian://open?file=a.md')).toBe(false)
    expect(isMdLinkCandidate('#heading-only')).toBe(false)
    expect(isMdLinkCandidate('image.png')).toBe(false)
    expect(isMdLinkCandidate('')).toBe(false)
  })
})

describe('extractRawLinks & F1 parity', () => {
  it('ignores frontmatter, fenced/indented code, inline code, images, and escaped brackets', () => {
    const md = [
      '---',
      'title: Quelle',
      'see: "[Ziel](Ziel.md)"',
      '---',
      '',
      '```md',
      '[Fence](Ziel.md)',
      '```',
      '',
      '    [Indented](Ziel.md)',
      '',
      'Inline `[Code](Ziel.md)` und Bild ![Alt](Ziel.md) und maskiert \\[Esc](Ziel.md).',
      '',
      'Echter Link zu [Ziel](Ziel.md) im Satz.'
    ].join('\n')

    const raw = extractRawLinks(md)
    expect(raw).toHaveLength(1)
    expect(raw[0].href).toBe('Ziel.md')
    expect(raw[0].snippet).toBe('Echter Link zu Ziel im Satz.')
  })

  it('handles nested brackets and parentheses in URLs', () => {
    const md = 'Siehe [Projekt [Q4]](Plan_(2026).md) für Details.'
    const raw = extractRawLinks(md)
    expect(raw).toHaveLength(1)
    expect(raw[0].href).toBe('Plan_(2026).md')
    expect(raw[0].snippet).toBe('Siehe Projekt [Q4] für Details.')
  })

  it('resolves relative, ../, angle-bracket, vault-root, umlauts, %20, #fragment, case-insensitive, and unique basename', () => {
    const target = entry('Work/Alpha/Übersicht Q4.md', 'Übersicht Q4', '# Übersicht')
    const entries: NoteLinkEntry[] = [
      target,
      entry('Work/Alpha/A.md', 'A Relativ', 'Siehe [U](Übersicht%20Q4.md#ziele).'),
      entry('Inbox/B.md', 'B Parent', 'Siehe [U](../Work/Alpha/Übersicht%20Q4.md).'),
      entry('Inbox/C.md', 'C Angle', 'Siehe [U](<../Work/Alpha/Übersicht Q4.md>).'),
      entry('Inbox/D.md', 'D Root', 'Siehe [U](/Work/Alpha/Übersicht%20Q4.md).'),
      entry('Inbox/E.md', 'E Case', 'Siehe [U](../work/alpha/übersicht%20q4.md).'),
      entry('Other/F.md', 'F Basename', 'Siehe [U](Übersicht%20Q4.md).'),
      entry('Other/G.md', 'G Broken', 'Siehe [X](Fehlt.md).')
    ]
    const map = buildBacklinks(entries)
    const list = map.get(target.path.toLowerCase())!
    expect(list.map((b) => b.title)).toEqual([
      'A Relativ',
      'B Parent',
      'C Angle',
      'D Root',
      'E Case',
      'F Basename'
    ])
  })

  it('does not resolve ambiguous unique-basename fallback when two notes share a filename', () => {
    const entries: NoteLinkEntry[] = [
      entry('A/Todo.md', 'Todo A', ''),
      entry('B/Todo.md', 'Todo B', ''),
      entry('Inbox/Ref.md', 'Ref', 'Siehe [Todo](Todo.md).')
    ]
    const map = buildBacklinks(entries)
    expect(map.get('a/todo.md')).toBeUndefined()
    expect(map.get('b/todo.md')).toBeUndefined()
  })

  it('excludes self-links and hidden/template notes', () => {
    const entries: NoteLinkEntry[] = [
      entry('Work/Alpha.md', 'Alpha', 'Selbst [Alpha](Alpha.md) und [Beta](Beta.md).'),
      entry('Work/Beta.md', 'Beta', 'Text'),
      entry('.templates/Tpl.md', 'Tpl', 'Vorlage [Alpha](Alpha.md) und [Beta](Beta.md).')
    ]
    const map = buildBacklinks(entries)
    expect(map.get('work/alpha.md')).toBeUndefined()
    expect(map.get('work/beta.md')).toEqual([
      { path: 'Work/Alpha.md', title: 'Alpha', snippet: 'Selbst Alpha und Beta.' }
    ])
  })

  it('deduplicates multiple links from the same note using the first link snippet', () => {
    const entries: NoteLinkEntry[] = [
      entry('Ziel.md', 'Ziel', ''),
      entry('Quelle.md', 'Quelle', 'Erste Erwähnung von [Ziel](Ziel.md) hier.\n\nZweite Erwähnung von [Ziel](Ziel.md) dort.')
    ]
    const map = buildBacklinks(entries)
    expect(map.get('ziel.md')).toEqual([
      { path: 'Quelle.md', title: 'Quelle', snippet: 'Erste Erwähnung von Ziel hier.' }
    ])
  })

  it('sorts deterministically in German locale by title then path', () => {
    const entries: NoteLinkEntry[] = [
      entry('Ziel.md', 'Ziel', ''),
      entry('Z/Notiz 10.md', 'Notiz 10', 'Zu [Ziel](../Ziel.md) 10'),
      entry('A/Notiz 2.md', 'Notiz 2', 'Zu [Ziel](../Ziel.md) 2'),
      entry('B/Ärger.md', 'Ärger', 'Zu [Ziel](../Ziel.md) ä'),
      entry('B/Gleich.md', 'Gleich', 'Zu [Ziel](../Ziel.md) b'),
      entry('A/Gleich.md', 'Gleich', 'Zu [Ziel](../Ziel.md) a')
    ]
    const map = buildBacklinks(entries)
    expect(map.get('ziel.md')!.map((b) => `${b.title} (${b.path})`)).toEqual([
      'Ärger (B/Ärger.md)',
      'Gleich (A/Gleich.md)',
      'Gleich (B/Gleich.md)',
      'Notiz 2 (A/Notiz 2.md)',
      'Notiz 10 (Z/Notiz 10.md)'
    ])
  })
})

describe('extractBacklinkSnippet', () => {
  const firstSnippet = (md: string) => {
    const links = findLinks(md)
    expect(links.length).toBeGreaterThan(0)
    return extractBacklinkSnippet(md, links[0])
  }

  it('strips bullet, numbered, checkbox, quote, heading, and inline formatting markers', () => {
    expect(firstSnippet('- [x] Besprechen: **[Meeting Alpha](Alpha.md)** ==wichtig== `code` ~~alt~~')).toBe(
      'Besprechen: Meeting Alpha wichtig code alt'
    )
    expect(firstSnippet('> ### Thema [Alpha](Alpha.md) ##')).toBe('Thema Alpha')
    expect(firstSnippet('1. Punkt mit _kursiv_ und snake_case bei [Alpha](Alpha.md)')).toBe(
      'Punkt mit kursiv und snake_case bei Alpha'
    )
  })

  it('handles nested list indentation without losing inline link stripping', () => {
    const md = '- Oberpunkt\n    - Unterpunkt mit [Alpha](Alpha.md) und [Beta](Beta.md) Ende'
    expect(firstSnippet(md)).toBe('Unterpunkt mit Alpha und Beta Ende')
  })

  it('returns empty string when line contains only the bare link (including formatted label)', () => {
    expect(firstSnippet('- [Meeting Alpha](Alpha.md)')).toBe('')
    expect(firstSnippet('- [**Meeting Alpha**](Alpha.md)')).toBe('')
    expect(firstSnippet('- [ ] [`Alpha`](Alpha.md)')).toBe('')
    expect(firstSnippet('## [Meeting Alpha](Alpha.md)')).toBe('')
  })

  it('collapses table pipes to middle dots', () => {
    expect(firstSnippet('| [Alpha](Alpha.md) | Offen | Team 1 |')).toBe('Alpha · Offen · Team 1')
    expect(firstSnippet('| [Alpha](Alpha.md) |')).toBe('')
  })

  it('replaces inline images and multiple links on the same line', () => {
    const md = 'Siehe ![Skizze](_assets/a.png) neben [Alpha](Alpha_(1).md) und [Web](https://example.com/a_(b)).'
    expect(firstSnippet(md)).toBe('Siehe Skizze neben Alpha und Web.')
  })

  it('handles multiline links and multiline link titles cleanly without leaking raw syntax', () => {
    const md = 'Vorher [Meeting\nAlpha](Alpha.md) nachher\nNächste Zeile'
    expect(firstSnippet(md)).toBe('Vorher Meeting Alpha nachher')

    const withTitle = 'Siehe [Alpha](Alpha.md\n"Titel") im Detail\nNächste Zeile'
    expect(firstSnippet(withTitle)).toBe('Siehe Alpha im Detail')
  })

  it('preserves literal code and prose operators (==, ===, **, __init__, foo__bar) while stripping paired formatting', () => {
    expect(firstSnippet('Prüfe if (a == b) und a === b in [Alpha](Alpha.md)')).toBe(
      'Prüfe if (a == b) und a === b in Alpha'
    )
    expect(firstSnippet('Rechne 2 ** 8 und 2 ** 8 + 3 ** 4 bei [Alpha](Alpha.md)')).toBe(
      'Rechne 2 ** 8 und 2 ** 8 + 3 ** 4 bei Alpha'
    )
    expect(firstSnippet('Methode `__init__` und foo__bar neben __fett__ in [Alpha](Alpha.md)')).toBe(
      'Methode __init__ und foo__bar neben fett in Alpha'
    )
  })

  it('windows long lines around the link with leading ellipsis when link lies deep', () => {
    const before = 'A'.repeat(120) + ' '
    const after = ' ' + 'B'.repeat(140)
    const md = `${before}[Ziel](Ziel.md)${after}`
    const snippet = firstSnippet(md)
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet).toContain('Ziel')
    expect(snippet.length).toBeLessThan(180)
  })
})
