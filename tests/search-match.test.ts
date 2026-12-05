import { describe, expect, it } from 'vitest'
import {
  compareSearchScores,
  extractSnippet,
  fold,
  foldWithMap,
  highlightMatchesHtml,
  scoreSearchCandidate,
  tokenizeQuery,
  type SearchCandidate
} from '../src/shared/search-match'

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function rank(items: Array<{ path: string; cand: SearchCandidate }>, query: string): string[] {
  const parsed = tokenizeQuery(query)
  const scored = items
    .map((item) => ({ item, score: scoreSearchCandidate(item.cand, parsed) }))
    .filter((x): x is { item: { path: string; cand: SearchCandidate }; score: NonNullable<typeof x.score> } => x.score !== null)
  scored.sort((a, b) =>
    compareSearchScores(a.score, b.score, a.item.cand.title, b.item.cand.title, a.item.path, b.item.path)
  )
  return scored.map((x) => x.item.path)
}

describe('fold and foldWithMap', () => {
  it('folds umlauts, accents, ß and uppercase ẞ consistently', () => {
    expect(fold('Übersicht')).toBe('ubersicht')
    expect(fold('LÖSCHEN')).toBe('loschen')
    expect(fold('Straße')).toBe('strasse')
    expect(fold('GROẞE')).toBe('grosse')
    expect(fold('Café résumé')).toBe('cafe resume')
    expect(fold('u\u0308ber')).toBe('uber')
  })

  it('tracks exact original offsets for ß, precomposed umlauts, decomposed combining marks, and emoji', () => {
    const samples = ['Straße', 'Übersicht', 'u\u0308ber', 'GROẞE Café', '🚀 Maßnahme']
    for (const sample of samples) {
      const { folded, map } = foldWithMap(sample)
      expect(folded).toBe(fold(sample))
      expect(map.length).toBe(folded.length)
    }

    const strasse = foldWithMap('Straße')
    expect(strasse.folded).toBe('strasse')
    expect(strasse.map[4]).toEqual([4, 5])
    expect(strasse.map[5]).toEqual([4, 5])
    expect(strasse.map[6]).toEqual([5, 6])

    const decomposed = foldWithMap('u\u0308ber')
    expect(decomposed.folded).toBe('uber')
    expect(decomposed.map[0]).toEqual([0, 2])
    expect(decomposed.map[1]).toEqual([2, 3])
  })
})

describe('tokenizeQuery', () => {
  it('folds, trims, deduplicates terms and keeps normalized phrase', () => {
    expect(tokenizeQuery('  Übersicht   Straße  ubersicht ')).toEqual({
      terms: ['ubersicht', 'strasse'],
      phrase: 'ubersicht strasse ubersicht'
    })
    expect(tokenizeQuery('   ')).toEqual({ terms: [], phrase: '' })
  })
})

describe('multi-term matching and 5-tier ranking', () => {
  it('ranks Tier 0 > Tier 1 > Tier 2 > Tier 3 > Tier 4', () => {
    const items = [
      { path: 't4.md', cand: { title: 'Sonstiges', folder: 'Archiv', body: 'Budget Planung für Q4' } },
      { path: 't3.md', cand: { title: 'Planung', folder: 'Finanzen', body: 'Hier steht das Budget' } },
      { path: 't2.md', cand: { title: 'Q4 Budget Planung', folder: 'Arbeit', body: '' } },
      { path: 't1.md', cand: { title: 'Budget Planung 2026', folder: 'Arbeit', body: '' } },
      { path: 't0.md', cand: { title: 'Budget Planung', folder: 'Arbeit', body: '' } }
    ]
    expect(rank(items, 'budget planung')).toEqual(['t0.md', 't1.md', 't2.md', 't3.md', 't4.md'])
  })

  it('orders Tier 2 by contiguous phrase > word boundary > earlier position', () => {
    const items = [
      { path: 'late.md', cand: { title: 'Sehr langer Präfix vor Plan und Alpha', body: '' } },
      { path: 'midword.md', cand: { title: 'xplan yalpha', body: '' } },
      { path: 'word.md', cand: { title: 'Projekt Plan für Alpha', body: '' } },
      { path: 'phrase.md', cand: { title: 'Projekt Plan Alpha', body: '' } }
    ]
    expect(rank(items, 'plan alpha')).toEqual(['phrase.md', 'word.md', 'late.md', 'midword.md'])
  })

  it('orders Tier 4 by contiguous phrase > proximity <= 120 chars > far apart > word-start', () => {
    const filler = 'wort '.repeat(40) // 200 chars
    const items = [
      { path: 'far.md', cand: { title: 'A', body: `budget ${filler} freitag` } },
      { path: 'close.md', cand: { title: 'B', body: 'Das budget für das Projekt wird am freitag geprüft.' } },
      { path: 'phrase.md', cand: { title: 'C', body: 'Wir besprechen budget freitag direkt im Termin.' } }
    ]
    expect(rank(items, 'budget freitag')).toEqual(['phrase.md', 'close.md', 'far.md'])

    const wordItems = [
      { path: 'mid.md', cand: { title: 'A', body: 'Gesamtbudgetplanung' } },
      { path: 'start.md', cand: { title: 'B', body: 'Das Budget steht fest' } }
    ]
    expect(rank(wordItems, 'budget')).toEqual(['start.md', 'mid.md'])
  })

  it('tracks full window end for overlapping terms in findTightestSpan', () => {
    // 'planung' [0..7) and 'lan' [1..4) overlap; true span is 7, not 4
    const score = scoreSearchCandidate({ title: 'Notiz', body: 'Die planung steht.' }, tokenizeQuery('planung lan'))
    expect(score).not.toBeNull()
    expect(score!.tier).toBe(4)
    expect(score!.sub3).toBe(7)
  })

  it('matches across folder and body, and rejects when any term is missing', () => {
    const items = [
      { path: 'Finanzen/Notiz.md', cand: { title: 'Notiz', folder: 'Finanzen', body: 'Straße 12' } },
      { path: 'Privat/Notiz.md', cand: { title: 'Notiz', folder: 'Privat', body: 'Straße 12' } }
    ]
    expect(rank(items, 'finanzen strasse')).toEqual(['Finanzen/Notiz.md'])
    expect(rank(items, 'finanzen fehlt')).toEqual([])
  })

  it('breaks ties with German numeric collator', () => {
    const items = [
      { path: 'Kapitel 10.md', cand: { title: 'Kapitel 10', body: 'gemeinsam' } },
      { path: 'Kapitel 2.md', cand: { title: 'Kapitel 2', body: 'gemeinsam' } },
      { path: 'Äpfel.md', cand: { title: 'Äpfel', body: 'gemeinsam' } },
      { path: 'Birne.md', cand: { title: 'Birne', body: 'gemeinsam' } }
    ]
    expect(rank(items, 'gemeinsam')).toEqual(['Äpfel.md', 'Birne.md', 'Kapitel 2.md', 'Kapitel 10.md'])
  })
})

describe('extractSnippet', () => {
  it('returns empty string for title-only hits', () => {
    expect(extractSnippet('Ganz anderer Inhalt ohne Treffer.', tokenizeQuery('Übersicht'))).toBe('')
  })

  it('strips Markdown markers and unwraps links and images', () => {
    const body = '## Agenda\n- [ ] **Wichtig:** ==Budget== prüfen in [Bericht Q4](../Work/Bericht.md) und ![Skizze](_assets/a.png).'
    const snippet = extractSnippet(body, tokenizeQuery('budget bericht'))
    expect(snippet).toContain('Budget')
    expect(snippet).toContain('Bericht Q4')
    expect(snippet).not.toContain('**')
    expect(snippet).not.toContain('==')
    expect(snippet).not.toContain('../Work/Bericht.md')
    expect(snippet).not.toContain('_assets/a.png')
  })

  it('anchors on the tightest multi-term cluster in a long note and adds ellipsis', () => {
    const intro = 'Einleitung '.repeat(40)
    const outro = 'Abschluss '.repeat(40)
    const body = `${intro}Hier stehen Straße und Übersicht direkt nebeneinander.${outro}`
    const snippet = extractSnippet(body, tokenizeQuery('strasse ubersicht'))
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
    expect(snippet).toContain('Straße')
    expect(snippet).toContain('Übersicht')
    expect(snippet.length).toBeLessThanOrEqual(155)
  })

  it('does not discard context when an unbreakable token (>24 chars) spans the snippet window boundary', () => {
    const longPrefix = 'A'.repeat(120)
    const longSuffix = 'Z'.repeat(120)
    const body = `${longPrefix}TREFFER${longSuffix}`
    const snippet = extractSnippet(body, tokenizeQuery('treffer'))
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
    expect(snippet).toContain('TREFFER')
    // Without discarding 24 chars on either end, snippet keeps full ~140-char window
    expect(snippet.length).toBeGreaterThanOrEqual(140)
  })
})

describe('highlightMatchesHtml', () => {
  it('highlights accents, ß expansions, decomposed marks, and merges overlapping spans', () => {
    expect(highlightMatchesHtml('Übersicht Straße', 'ubersicht strasse', escapeHtml)).toBe(
      '<mark>Übersicht</mark> <mark>Straße</mark>'
    )
    expect(highlightMatchesHtml('Straße', 'stras', escapeHtml)).toBe('<mark>Straß</mark>e')
    expect(highlightMatchesHtml('u\u0308ber', 'uber', escapeHtml)).toBe('<mark>u\u0308ber</mark>')
    expect(highlightMatchesHtml('foobar', 'foo oob', escapeHtml)).toBe('<mark>foob</mark>ar')
  })

  it('escapes all HTML characters to prevent XSS in both matched and unmatched slices', () => {
    const raw = '<script>alert("xss")</script> & <b>Budget</b>'
    const html = highlightMatchesHtml(raw, 'script budget', escapeHtml)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b>')
    expect(html).toBe(
      '&lt;<mark>script</mark>&gt;alert(&quot;xss&quot;)&lt;/<mark>script</mark>&gt; &amp; &lt;b&gt;<mark>Budget</mark>&lt;/b&gt;'
    )
  })

  it('returns escaped plain text when query is empty', () => {
    expect(highlightMatchesHtml('A & B < C', '   ', escapeHtml)).toBe('A &amp; B &lt; C')
  })
})
