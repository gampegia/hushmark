// Pure text escaping on save: escape only where bare text would read back as markup.
import { describe, expect, it } from 'vitest'
import { escapeMarkdownText, starCandidates } from '../src/renderer/src/editor/syntax/escape'

describe('escapeMarkdownText', () => {
  it('note link brackets stay', () => expect(escapeMarkdownText('Siehe [[Projekt Alpha]].')).toBe('Siehe [[Projekt Alpha]].'))
  it('single tilde stays', () => expect(escapeMarkdownText('H~2~O ~5')).toBe('H~2~O ~5'))
  it('double tilde is escaped', () => expect(escapeMarkdownText('a~~b')).toBe('a\\~\\~b'))
  it('lone bracket is still escaped', () => expect(escapeMarkdownText('[x]')).toBe('\\[x\\]'))
  // Fix round 1 ruling: a single intraword `*` cannot form emphasis and stays (Gendersternchen).
  it('stars that can pair are still escaped', () => expect(escapeMarkdownText('a*b*c')).toBe('a\\*b\\*c'))
  it('a single intraword star stays', () => expect(escapeMarkdownText('Mitarbeiter*innen')).toBe('Mitarbeiter*innen'))
  it('a star that can pair with emphasis elsewhere is escaped', () => expect(escapeMarkdownText('a*b', { starAfter: true })).toBe('a\\*b'))

  // Preflight M8: a pair that would form a link or a footnote reference stays escaped.
  it('pair followed by ( stays escaped', () => expect(escapeMarkdownText('[[a]](b)')).toBe('\\[\\[a\\]\\](b)'))
  it('pair followed by [ stays escaped', () => expect(escapeMarkdownText('[[a]][b]')).toBe('\\[\\[a\\]\\]\\[b\\]'))
  it('pair with ^ stays escaped', () => expect(escapeMarkdownText('[[^1]]')).toBe('\\[\\[^1\\]\\]'))
  it('pair inside link text stays escaped', () => expect(escapeMarkdownText('[[a]]', { inLink: true })).toBe('\\[\\[a\\]\\]'))
  it('pair before other output stays escaped', () => expect(escapeMarkdownText('[[a]]', { hasNext: true })).toBe('\\[\\[a\\]\\]'))

  // Preflight M1: no damage to everyday text.
  it('arrows, comparisons and ampersands stay', () => expect(escapeMarkdownText('A -> B < C & D')).toBe('A -> B < C & D'))
  it('Windows paths stay', () => expect(escapeMarkdownText('C:\\Users\\glm87')).toBe('C:\\Users\\glm87'))
  it('backslash before punctuation is escaped', () => expect(escapeMarkdownText('a\\*b*')).toBe('a\\\\\\*b\\*'))
  it('backslash before a newline is escaped', () => expect(escapeMarkdownText('a\\\nb')).toBe('a\\\\\nb'))
  it('backslash at the block end stays', () => expect(escapeMarkdownText('C:\\')).toBe('C:\\'))
  it('backslash before other output is escaped', () => expect(escapeMarkdownText('C:\\', { hasNext: true })).toBe('C:\\\\'))
  it('intraword underscores stay', () => expect(escapeMarkdownText('snake_case_name')).toBe('snake_case_name'))
  it('underscores at a word edge are escaped', () => expect(escapeMarkdownText('_a_ __init__')).toBe('\\_a\\_ \\_\\_init\\_\\_'))
  it('spaced star stays', () => expect(escapeMarkdownText('5 * 3 = 15')).toBe('5 * 3 = 15'))
  it('< is escaped only where a tag, comment or autolink starts', () =>
    expect(escapeMarkdownText('a <kbd> </b> <!-- <?x?> <https://x> <a@b.ch> <?x <https://x')).toBe(
      'a \\<kbd> \\</b> \\<!-- \\<?x?> \\<https://x> \\<a@b.ch> <?x <https://x'
    ))
  it('comparisons stay', () => expect(escapeMarkdownText('x<y, i<n, a<b && c>d, <x')).toBe('x<y, i<n, a<b && c>d, <x'))
  it('a cut-off tag before unknown output is escaped', () => expect(escapeMarkdownText('<kbd', { hasNext: true })).toBe('\\<kbd'))
  it('an HTML block start at a line start is escaped', () => expect(escapeMarkdownText('<div x')).toBe('\\<div x'))
  it('known neighbours decide', () => {
    expect(escapeMarkdownText('_b', { lineStart: false, prevChar: '*' })).toBe('_b')
    expect(escapeMarkdownText('[[a]]', { hasNext: true, nextChar: '*' })).toBe('[[a]]')
    expect(escapeMarkdownText('[[a]]', { hasNext: true, nextChar: '[' })).toBe('\\[\\[a\\]\\]')
  })
  it('decodable entities are escaped', () => expect(escapeMarkdownText('&amp; &lt; &#65; &#x41; &copy;')).toBe('\\&amp; \\&lt; \\&#65; \\&#x41; &copy;'))
  it('highlight-forming == is escaped', () => expect(escapeMarkdownText('==x== a == b')).toBe('\\=\\=x== a == b'))
  it('three tildes are escaped', () => expect(escapeMarkdownText('~~~')).toBe('\\~\\~\\~'))

  // Block markers at a line start.
  it('hashtag stays', () => expect(escapeMarkdownText('#hashtag mitten #tag')).toBe('#hashtag mitten #tag'))
  it('heading marker is escaped', () => expect(escapeMarkdownText('# Titel\n## Zwei')).toBe('\\# Titel\n\\## Zwei'))
  it('number at a later line start is escaped only for 1', () =>
    expect(escapeMarkdownText('Text\n1. eins\n2. zwei')).toBe('Text\n1\\. eins\n2. zwei'))
  it('number on the first line is escaped', () => expect(escapeMarkdownText('2026. Jahr')).toBe('2026\\. Jahr'))
  it('any number is escaped inside a list item', () => expect(escapeMarkdownText('a\n2. b', { inList: true })).toBe('a\n2\\. b'))
  it('quote, bullet, rule and setext markers are escaped', () =>
    expect(escapeMarkdownText('> q\n- b\n+ c\n* d\n---\n===\n- - -')).toBe('\\> q\n\\- b\n\\+ c\n\\* d\n\\---\n\\===\n\\- - -'))
  it('a setext-looking first line stays', () => expect(escapeMarkdownText('===')).toBe('==='))
  it('table delimiter line is escaped', () => expect(escapeMarkdownText('a | b\n--- | ---')).toBe('a | b\n\\--- | ---'))
  it('mid-line markers stay', () => expect(escapeMarkdownText('a > b - c + d 1. e')).toBe('a > b - c + d 1. e'))
  it('no line-start rule when the run starts mid-line', () => expect(escapeMarkdownText('# x', { lineStart: false })).toBe('# x'))
  it('no block markers in headings and cells', () => {
    expect(escapeMarkdownText('- x', { block: 'heading' })).toBe('- x')
    expect(escapeMarkdownText('1. x', { block: 'cell', hasNext: true })).toBe('1. x')
  })
  it('a closing # run in a heading is escaped', () => expect(escapeMarkdownText('C #', { block: 'heading' })).toBe('C \\#'))

  it('intraword stars without a partner in the same text are re-parse candidates', () => {
    expect(starCandidates('Mitarbeiter*innen und b*c')).toEqual([])
    expect(starCandidates('Mitarbeiter*innen und *x')).toEqual([])
    expect(starCandidates('Mitarbeiter*innen und')).toEqual([11])
    expect(starCandidates('a *b')).toEqual([])
  })
  it('a bare run stays bare', () => expect(escapeMarkdownText('a*b', { starAfter: true, bare: new Set([1]) })).toBe('a*b'))
})
