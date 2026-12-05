import { describe, expect, it } from 'vitest'
import {
  buildDerivedSemanticIndex,
  buildSemanticNoteRecord,
  chunkMarkdownPassages,
  createEmptySemanticIndexData,
  highlightSemanticMatchesHtml,
  isValidSemanticIndexData,
  normalizeSemanticToken,
  parseSemanticQuery,
  searchSemanticIndex,
  stemToken,
  tokenizeSemanticText
} from '../src/shared/semantic-search'

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

describe('semantic tokenization, normalization, and stemming', () => {
  it('folds diacritics, ß, and ae/oe/ue digraphs consistently', () => {
    expect(normalizeSemanticToken('Büro')).toBe(normalizeSemanticToken('Buero'))
    expect(normalizeSemanticToken('Geschäft')).toBe(normalizeSemanticToken('Geschaeft'))
    expect(normalizeSemanticToken('Größe')).toBe(normalizeSemanticToken('Groesse'))
    expect(normalizeSemanticToken('Überblick')).toBe(normalizeSemanticToken('Ueberblick'))
    expect(normalizeSemanticToken('Häuser')).toBe(normalizeSemanticToken('Haeuser'))
    expect(normalizeSemanticToken('Straße')).toBe('strasse')
    // Preserves qu and eu sequences
    expect(normalizeSemanticToken('Quelle')).toBe('quelle')
    expect(normalizeSemanticToken('Steuern')).toBe('steuern')
  })

  it('stems German and English inflections while avoiding short-word collisions', () => {
    expect(stemToken(normalizeSemanticToken('Rechnung'))).toBe(stemToken(normalizeSemanticToken('Rechnungen')))
    expect(stemToken(normalizeSemanticToken('Projekt'))).toBe(stemToken(normalizeSemanticToken('Projekte')))
    expect(stemToken(normalizeSemanticToken('Projekten'))).toBe(stemToken(normalizeSemanticToken('Projekt')))
    expect(stemToken(normalizeSemanticToken('Aufgabe'))).toBe(stemToken(normalizeSemanticToken('Aufgaben')))
    expect(stemToken(normalizeSemanticToken('Besprechung'))).toBe(stemToken(normalizeSemanticToken('Besprechungen')))
    expect(stemToken(normalizeSemanticToken('Pläne'))).toBe(stemToken(normalizeSemanticToken('Planung')))
    expect(stemToken(normalizeSemanticToken('Notiz'))).toBe(stemToken(normalizeSemanticToken('Notizen')))

    expect(stemToken(normalizeSemanticToken('budget'))).toBe(stemToken(normalizeSemanticToken('budgets')))
    expect(stemToken(normalizeSemanticToken('planning'))).toBe(stemToken(normalizeSemanticToken('planned')))
    expect(stemToken(normalizeSemanticToken('strategy'))).toBe(stemToken(normalizeSemanticToken('strategies')))
    expect(stemToken(normalizeSemanticToken('update'))).toBe(stemToken(normalizeSemanticToken('updated')))
    expect(stemToken(normalizeSemanticToken('notes'))).toBe(stemToken(normalizeSemanticToken('note')))
    expect(stemToken(normalizeSemanticToken('notes'))).not.toBe(stemToken(normalizeSemanticToken('not')))
  })

  it('filters DE/EN stopwords on queries and falls back when all terms are stopwords', () => {
    const q = parseSemanticQuery('Was habe ich über das Budget gedacht?')
    expect(q.originalStems).toContain('budget')
    expect(q.originalStems).not.toContain('was')
    expect(q.originalStems).not.toContain('habe')
    expect(q.originalStems).not.toContain('ich')
    expect(q.originalStems).not.toContain('uber')
    expect(q.originalStems).not.toContain('das')

    const allStop = parseSemanticQuery('und der die')
    expect(allStop.originalStems.length).toBeGreaterThanOrEqual(3)
    expect(tokenizeSemanticText('Q4-Budget im Büro')).toEqual(['q4', 'budget', 'im', 'buro'])
  })

  it('expands curated DE/EN synonym clusters with weight 1.0 for original stems and 0.45 for synonyms', () => {
    const q = parseSemanticQuery('budget')
    expect(q.weightedTerms.get('budget')).toBe(1.0)
    expect(q.weightedTerms.get(stemToken('kosten'))).toBe(0.45)
    expect(q.weightedTerms.get(stemToken('geld'))).toBe(0.45)
    expect(q.weightedTerms.get(stemToken('finanzen'))).toBe(0.45)

    const meetQ = parseSemanticQuery('meeting')
    expect(meetQ.weightedTerms.get(stemToken('meeting'))).toBe(1.0)
    expect(meetQ.weightedTerms.get(stemToken('termin'))).toBe(0.45)
    expect(meetQ.weightedTerms.get(stemToken('besprechung'))).toBe(0.45)

    const taskQ = parseSemanticQuery('aufgabe')
    expect(taskQ.weightedTerms.get(stemToken('aufgabe'))).toBe(1.0)
    expect(taskQ.weightedTerms.get('task')).toBe(0.45)
    expect(taskQ.weightedTerms.get('todo')).toBe(0.45)

    const ideaQ = parseSemanticQuery('gedanke')
    expect(ideaQ.weightedTerms.get(stemToken('gedanke'))).toBe(1.0)
    expect(ideaQ.weightedTerms.get('idea')).toBe(0.45)
    expect(ideaQ.weightedTerms.get('idee')).toBe(0.45)
  })
})

describe('chunkMarkdownPassages', () => {
  it('ignores frontmatter, preserves nearest heading breadcrumbs, and cleans Markdown syntax', () => {
    const md = [
      '---',
      'id: 01TESTID',
      'title: Quartalsbericht',
      'schema: 1',
      'secretfrontmattertoken: xyzzyskip',
      '---',
      '',
      '# Finanzen',
      '',
      '## Cloud-Kosten',
      '',
      '- [ ] **Hosting** prüfen in [Rechnung](Rechnung.md)',
      '- [x] ==Reserve== für Q4 einplanen',
      '',
      '## Team',
      '',
      '> [!NOTE] Hinweis',
      '> Abstimmung am Freitag mit ![Plan](_assets/plan.png) im Büro.'
    ].join('\n')

    const passages = chunkMarkdownPassages(md)
    expect(passages.some((p) => p.text.includes('xyzzyskip'))).toBe(false)
    expect(passages).toEqual([
      {
        heading: 'Finanzen › Cloud-Kosten',
        text: 'Hosting prüfen in Rechnung Reserve für Q4 einplanen'
      },
      {
        heading: 'Finanzen › Team',
        text: 'Hinweis Abstimmung am Freitag mit Plan im Büro.'
      }
    ])
  })

  it('merges short blocks under the same heading and splits oversized blocks below 500 chars', () => {
    const sentence = 'Dies ist ein längerer Satz über Ausgaben, Kosten und monatliche Rücklagen für das kommende Quartal.'
    const longParagraph = Array.from({ length: 8 }, () => sentence).join(' ')
    const md = [
      '# Übersicht',
      '',
      'Kurzer Punkt eins.',
      '',
      'Kurzer Punkt zwei.',
      '',
      '## Details',
      '',
      longParagraph
    ].join('\n')

    const passages = chunkMarkdownPassages(md)
    expect(passages[0]).toEqual({
      heading: 'Übersicht',
      text: 'Kurzer Punkt eins. Kurzer Punkt zwei.'
    })
    const detailChunks = passages.filter((p) => p.heading === 'Übersicht › Details')
    expect(detailChunks.length).toBeGreaterThanOrEqual(2)
    for (const c of detailChunks) {
      expect(c.text.length).toBeLessThanOrEqual(500)
      expect(c.text.length).toBeGreaterThanOrEqual(40)
    }
  })

  it('retains brief standalone notes rather than dropping them', () => {
    const passages = chunkMarkdownPassages('Kurze Idee.')
    expect(passages).toEqual([{ heading: '', text: 'Kurze Idee.' }])
  })
})

describe('SemanticIndexData, ranking, and highlighting', () => {
  function buildSampleVault() {
    const data = createEmptySemanticIndexData()
    const notes = [
      {
        path: 'Finanzen/Budget Q4.md',
        title: 'Budget Q4',
        folder: 'Finanzen',
        body: '# Planung\n\nUnser Budget für das vierte Quartal umfasst Cloud-Kosten und Lizenzen.\n\n## Ideen\n\nNeue Ideen zur Kostensenkung sammeln.',
        mtimeMs: 1000,
        size: 120
      },
      {
        path: 'Arbeit/Cloud Ausgaben.md',
        title: 'Cloud Ausgaben',
        folder: 'Arbeit',
        body: '# Infrastruktur\n\nDie monatlichen Kosten für Server und Speicher sind gestiegen. Wir brauchen eine neue Überlegung zu den Ausgaben.',
        mtimeMs: 1001,
        size: 140
      },
      {
        path: 'Arbeit/Wochenmeeting.md',
        title: 'Wochenmeeting',
        folder: 'Arbeit',
        body: '# Agenda\n\nBesprechung der offenen Aufgaben mit dem Team am Montag.',
        mtimeMs: 1002,
        size: 80
      },
      {
        path: 'Privat/Rezept Pasta.md',
        title: 'Rezept Pasta',
        folder: 'Privat',
        body: 'Tomaten, Knoblauch und Olivenöl kurz anbraten.',
        mtimeMs: 1003,
        size: 50
      }
    ]
    for (const n of notes) {
      data.notes[n.path.toLowerCase()] = buildSemanticNoteRecord(n)
    }
    return JSON.parse(JSON.stringify(data)) as typeof data
  }

  it('serializes cleanly with version 1 and validates schema', () => {
    const data = buildSampleVault()
    expect(data.version).toBe(1)
    expect(isValidSemanticIndexData(data)).toBe(true)
    expect(isValidSemanticIndexData({ version: 2, notes: {} })).toBe(false)
    expect(isValidSemanticIndexData(null)).toBe(false)
  })

  it('answers conversational DE/EN queries via synonyms, selects best passage, and ranks direct matches higher', () => {
    const data = buildSampleVault()
    const derived = buildDerivedSemanticIndex(data)

    const hits = searchSemanticIndex(data, derived, 'what did I think about budget?')
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits[0].path).toBe('Finanzen/Budget Q4.md')
    expect(hits[0].score).toBeGreaterThan(hits[1].score)
    expect(hits[0].score).toBeGreaterThanOrEqual(1)
    expect(hits[0].score).toBeLessThanOrEqual(100)
    expect(hits.some((h) => h.path === 'Arbeit/Cloud Ausgaben.md')).toBe(true)
    expect(hits.some((h) => h.path === 'Privat/Rezept Pasta.md')).toBe(false)

    const cloudHit = hits.find((h) => h.path === 'Arbeit/Cloud Ausgaben.md')!
    expect(cloudHit.heading).toBe('Infrastruktur')
    expect(cloudHit.snippet).toContain('Kosten')
    expect(cloudHit.matchedTerms.length).toBeGreaterThan(0)
  })

  it('matches German compounds and umlaut/digraph variants and ignores empty queries', () => {
    const data = createEmptySemanticIndexData()
    data.notes['arbeit/buro.md'] = buildSemanticNoteRecord({
      path: 'Arbeit/Büro.md',
      title: 'Büro',
      folder: 'Arbeit',
      body: '## Ausstattung\n\nBudgetplanung für neue Schreibtische und Stühle.',
      mtimeMs: 1,
      size: 60
    })
    const derived = buildDerivedSemanticIndex(data)

    expect(searchSemanticIndex(data, derived, '   ')).toEqual([])

    const hits = searchSemanticIndex(data, derived, 'buero budget')
    expect(hits).toHaveLength(1)
    expect(hits[0].path).toBe('Arbeit/Büro.md')
    expect(hits[0].heading).toBe('Ausstattung')
    expect(hits[0].score).toBeGreaterThan(0)
    expect(Number.isNaN(hits[0].score)).toBe(false)
  })

  it('highlights matched stems and synonyms safely without XSS', () => {
    const html = highlightSemanticMatchesHtml(
      'Die Kosten für <script>alert(1)</script> im Büro & Budgetplanung',
      ['kost', 'buro', 'budgetplanung'],
      escapeHtml
    )
    expect(html).toContain('<mark>Kosten</mark>')
    expect(html).toContain('<mark>Büro</mark>')
    expect(html).toContain('<mark>Budgetplanung</mark>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&amp;')
    expect(html).not.toContain('<script>')
  })

  it('ignores Object.prototype keys like constructor/toString on JSON-parsed index data and validates tf entries', () => {
    const raw = buildSampleVault()
    raw.notes['tech/js.md'] = buildSemanticNoteRecord({
      path: 'Tech/JS.md',
      title: 'JavaScript',
      folder: 'Tech',
      body: 'Calling constructor inside a class.',
      mtimeMs: 2000,
      size: 60
    })
    // Round-trip via JSON.parse so titleTf, folderTf, headingTf, and p.tf inherit Object.prototype
    const parsed = JSON.parse(JSON.stringify(raw))
    expect(isValidSemanticIndexData(parsed)).toBe(true)

    const derived = buildDerivedSemanticIndex(parsed)
    const ctorHits = searchSemanticIndex(parsed, derived, 'constructor')
    expect(ctorHits).toHaveLength(1)
    expect(ctorHits[0].path).toBe('Tech/JS.md')
    expect(Number.isFinite(ctorHits[0].score)).toBe(true)

    expect(searchSemanticIndex(parsed, derived, 'toString valueOf hasOwnProperty')).toEqual([])

    const badTf = JSON.parse(JSON.stringify(raw))
    badTf.notes['finanzen/budget q4.md'].titleTf.budget = -1
    expect(isValidSemanticIndexData(badTf)).toBe(false)

    const badPassageTf = JSON.parse(JSON.stringify(raw))
    badPassageTf.notes['finanzen/budget q4.md'].passages[0].tf.budget = 'nope'
    expect(isValidSemanticIndexData(badPassageTf)).toBe(false)
  })
})
