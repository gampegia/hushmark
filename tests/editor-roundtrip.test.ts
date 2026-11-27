// @vitest-environment happy-dom
// Prüft: Markdown laden -> wieder speichern ergibt denselben Text.
// Schutz davor, dass Editor-Änderungen bestehende Notizen verändern.
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { roundTrip } from './helpers/round-trip'

const CASES: Record<string, string> = {
  headings: '# Titel\n\n## Abschnitt\n\n### Unterabschnitt\n\n#### Ebene 4',
  inline: 'Text mit **fett**, *kursiv*, ~~durch~~, `code` und ==markiert==.',
  link: 'Siehe [Doku](https://example.com) hier.',
  bareUrl: 'Doku: https://example.com/pfad?x=1 und mehr',
  bullets: '- eins\n- zwei\n  - verschachtelt\n- drei',
  ordered: '1. erstens\n2. zweitens',
  tasks: '- [ ] offen\n- [x] erledigt',
  quote: '> Zitat\n> zweite Zeile',
  codeblock: '```js\nconst a = 1\n```',
  image: '![Skizze](_assets/2026-11-06-skizze.png)',
  hr: 'oben\n\n---\n\nunten',
  // Tabellen werden auf Spaltenbreite aufgefüllt (Inhalt bleibt gleich) – das ist die Normalform.
  table: '| A   | B   |\n| --- | --- |\n| 1   | 2   |',
  // Notiz-Links: relative Pfade, Anker, <…>-Form und Umlaute bleiben beim Speichern gleich.
  noteLink: '[Todo](../Work/Todo.md)',
  noteLinkAnchor: '[Meeting](../Work/Meeting%20Alpha.md#agenda)',
  angleLink: 'Siehe [x](<Work/My note.md>) hier.',
  umlautLink: '[Ärger](../Über/Ärger.md)',
  oddLink: '[x](Notes%20%28alt%29/%5B1%5D%20%232%20100%25.md)',
  balancedParens: '[x](a(b).md)',
  angleParen: '[x](<a(b.md>)',
  angleBracket: '[x](<a\\<b.md>)',
  // Dump-Liste: offene Einträge, Abschnitt Erledigt mit Leerzeile.
  dumpList: '- [ ] Idee für Fokus-Modus\n- [ ] Prof wegen Abgabe fragen\n\n## Erledigt\n\n- [x] Icon neu machen',
  // Raw HTML bleibt wörtlich erhalten (Blöcke, mehrteiliges <details>, Inline).
  htmlDetails: 'Vorher\n\n<details>\n<summary>Mehr</summary>\n\nVersteckter **Text**\n\n- Punkt\n\n</details>\n\nNachher',
  htmlComment: '<!-- Notiz -->\n\nText',
  inlineHtml: 'Drück <kbd>Ctrl</kbd>+<kbd>S</kbd> zum Speichern.',
  inlineBr: 'Zeile<br>weiter',
  unclosedDetails: '<details>\n<summary>S</summary>\n\nRest bleibt **Markdown**.',
  inlineHtmlAfterLine: 'Text\n<kbd>x</kbd> y',
  inlineHtmlLineStart: '<kbd>Ctrl</kbd>+S speichert.',
  inlineHtmlInCode: 'Code `<kbd>` bleibt Code.',
  loneInlineTag: 'Drück <kbd>Ctrl allein',
  boldAroundInlineHtml: '**<kbd>x</kbd>** y',
  htmlLoneTag: '<p align="center">\n  <img src="a.png">\n</p>\n\nText',
  // HTML block next to another block without a blank line: no blank line is added.
  htmlInterruptsParagraph: 'Text\n<div>\nx\n</div>',
  textAfterHtmlClose: '<div>\na\n</div>\nx',
  textAfterComment: '<!-- c -->\nText',
  headingAroundComment: '# H\n<!-- c -->\n## I',
  // A real blank line before an HTML block stays.
  headingBlankComment: '# H\n\n<!-- c -->',
  twoHtmlBlocks: '<div>a</div>\n\n<div>b</div>',
  twoComments: '<!-- a -->\n\n<!-- b -->',
  htmlThenHtmlTight: '<!-- a -->\n<div>b</div>',
  // Footnotes: references and definitions stay where they are, tight runs stay tight.
  footnotes: 'Text mit Fussnote[^1] und noch einer[^note].\n\n[^1]: Erste Notiz.\n[^note]: Zweite *Notiz*.',
  footnoteLoose: 'A[^a] B[^b]\n\n[^a]: Eins.\n\n[^b]: Zwei.',
  footnoteMidFile: 'Absatz[^x].\n\n[^x]: Mitten im Text.\n\nWeiter unten.',
  footnoteMultiPara: 'A[^m]\n\n[^m]: Erster Absatz.\n\n    Zweiter Absatz.',
  orphanFootnotes: 'Ohne Definition[^fehlt].\n\n[^unbenutzt]: Ohne Verweis.',
  footnoteLazyLine: 'A[^1]\n\n[^1]: Erste Zeile\nzweite Zeile.\n\nWeiter.',
  footnoteMultiParaMid: 'A[^m]\n\n[^m]: Eins.\n\n    Zwei.\n\n    Drei.\n\nWeiter.',
  footnoteRefAfterLink: 'Siehe [Doku](https://example.com)[^d].\n\n[^d]: Mit [Link](https://x.ch) und `code`.',
  footnoteEmptyDef: 'A[^e]\n\n[^e]:',
  footnoteAfterHeading: '# Titel\n[^1]: Direkt unter dem Titel.',
  footnoteAfterFence: '```\ncode\n```\n[^1]: Unter Code.',
  footnoteNextToHtml: 'Text[^h]\n\n<div>\nx\n</div>\n\n[^h]: Notiz mit <kbd>Ctrl</kbd>.\n\n<!-- c -->',
  footnoteAfterComment: '<!-- c -->\n[^h]: Direkt unter dem Kommentar.',
  footnoteMultiParaAfterHeading: '# H\n[^1]: Eins.\n\n    Zwei.',
  footnoteHtmlBlockInside: '[^h]: Eins.\n\n    <div>x</div>\n\nText',
  // A definition-looking line inside a container or paragraph stays what it was.
  footnoteLazyInList: '- a[^1]\n[^1]: x',
  footnoteLazyInOrdered: '1. a[^1]\n2. b\n[^1]: x',
  footnoteLazyInListThenText: '- a[^1]\n[^1]: x\n\nText',
  footnoteFirstInItem: '- [^1]: x',
  footnoteLooseInItem: '- a\n\n  [^1]: x',
  footnoteFirstInItemNested: '- [^1]: x\n  - sub',
  footnoteFirstInItemThenPara: '- [^1]: x\n\n  b',
  footnoteLooseInItemThenPara: '- a\n\n  [^1]: x\n\n  b',
  footnoteLineInParagraph: 'Text\n[^1]: x',
  // Mid-line `[^id]:` is a reference.
  footnoteRefBeforeColon: 'Fussnote[^1]: dort.\n\n[^1]: Notiz.',
  // The separator after `[^id]:` is kept.
  footnoteTabSeparator: 'A[^1]\n\n[^1]:\tMit Tab.\n[^2]:  Zwei Leerzeichen.\n[^3]:Ohne.',
  // Text is escaped only where bare text would read back as markup.
  singleTilde: 'H~2~O und ~ungefähr~ 5, aber ~~durch~~ bleibt.',
  wikiLink: 'Siehe [[Projekt Alpha]] und [[Ordner/Notiz|Alias]].',
  noteLinkAlone: '[[Notiz]]',
  escapedPairLink: '\\[\\[a\\]\\](b)',
  escapedPairFootnote: '\\[\\[^1\\]\\]',
  calloutMarker: '> [!NOTE]\n> Text',
  arrowsAndSigns: 'A -> B < C & D',
  windowsPath: 'Pfad C:\\Users\\glm87',
  snakeCase: 'snake_case_name',
  spacedStar: '5 * 3 = 15',
  hashtags: '#hashtag am Anfang und #tag mitten',
  escapedHeading: '\\# kein Titel',
  escapedListLine: 'Text\n1\\. kein Listenpunkt',
  escapedListStart: '1\\. kein Listenpunkt',
  escapedTildes: 'x \\~\\~y\\~\\~ z',
  escapedStars: '\\*nicht fett\\*',
  escapedTag: 'Kein \\<kbd> hier',
  escapedEntity: 'Wörtlich \\&amp; hier',
  pathBeforeBold: 'C:\\\\**fett**',
  // Preflight m12: a single `~` touching strikethrough stays escaped (no `~~~`).
  tildeBeforeStrike: 'a\\~~~x~~',
  tildeAfterStrike: '~~x~~\\~b',
  tableNoteLink: '| A         | B   |\n| --------- | --- |\n| [[Notiz]] | C:\\ |',
  // Fix round 1: text inside a mark or link is not at a line start.
  boldNumber: '**1.** Schritt',
  boldYear: '**2026.** war gut',
  linkNumber: '[1. Einleitung](#einleitung)',
  itemBoldNumber: '- **1.** x',
  quoteBoldNumber: '> **1.** x',
  markedMarkers: '**# Tag** und *- nicht* und **+ plus** und [> Zitat](x)',
  // Text right before a hard break.
  pairBeforeBreak: '[[Notiz]]  \nx',
  signsBeforeBreak: 'Ende*  \nsnake_  \nC:\\  \nR&  \na<  \nx',
  // `<` only escaped where a tag, autolink or comment would start.
  lessThan: 'x<y, i<n und a<b && c>d, <x',
  // Known output next to inline markup.
  underAfterBold: '**a**_b',
  underBeforeBold: 'foo_**b**',
  underAfterCode: '`code`_suffix',
  starAfterLink: '[x](y)*',
  starAfterCode: '`c`*',
  starAfterImage: '![b](a.png)*',
  underAfterFootnote: 'Text[^1]_x',
  underAfterHtml: '<kbd>Ctrl</kbd>_x',
  pairBeforeBold: 'Siehe [[Notiz]]**fett**',
  // Gendersternchen: a single intraword `*` cannot form emphasis.
  genderStar: 'Mitarbeiter*innen',
  genderStarsEscaped: 'Kolleg\\*innen und Freund\\*innen',
  genderStarsItalic: 'Kolleg*innen und Freund*innen',
  pairedStarsEscaped: 'a\\*b\\*c',
  // Fix round 2: a tag split by a hard break stays text.
  tagSplitHref: '\\<a  \nhref="x">',
  tagSplitSpan: 'x \\<span  \nid="a">t',
  tagSplitAttr: '\\<b  \nc>',
  tagSplitSelfClose: '\\<kbd  \n/>',
  // A single intraword `*` stays bare next to unrelated emphasis.
  genderStarBeforeBold: 'Mitarbeiter*innen und **fett**',
  genderStarAfterBold: '**fett** und Mitarbeiter*innen',
  genderStarBeforeItalic: 'Mitarbeiter*innen *kursiv*',
  starAfterItalic: '*a* b*c',
  starInsideBold: '**x b*c**',
  // ... but stays escaped where it would pair.
  starPairsWithItalic: 'b\\*c*x*',
  starInsideItalic: '*x b\\*c y*',
  starsAcrossBreak: 'a\\*b  \nc\\*d',
  starsAcrossLink: '[a\\*b](u) c\\*d',
  // Fix round 3: a cut-off `<b` before known mark delimiters stays bare.
  tagCutBeforeBold: 'a <b**x**',
  tagCutBeforeCode: 'a <b`c`',
  // Callouts: marker, fold sign and title stay as written; unknown types stay callouts.
  calloutNote: '> [!NOTE]\n> Wichtig zu wissen.',
  calloutTitle: '> [!WARNING] Achtung\n> Nicht löschen.\n>\n> Zweiter Absatz.',
  calloutFold: '> [!tip]- Eingeklappt\n> Inhalt',
  calloutUnknown: '> [!FOO]\n> Unbekannt',
  calloutEmpty: '> [!IMPORTANT]',
  calloutList: '> [!CAUTION]\n> - eins\n> - zwei',
  calloutOpenFold: '> [!Note]+ Offen *kursiv*\n> Text',
  calloutTitleOnly: '> [!TIP] Nur ein Titel',
  calloutCode: '> [!NOTE]\n> ```js\n> const a = 1\n> ```',
  calloutNested: '> [!NOTE] Aussen\n> > [!TIP]\n> > Innen\n>\n> Weiter',
  calloutQuoteInside: '> [!NOTE]\n> > Zitat',
  calloutAfterHeading: '# Titel\n\n> [!NOTE]\n> Text',
  calloutsConsecutive: '> [!NOTE]\n> Eins\n\n> [!TIP]\n> Zwei',
  calloutThenText: '> [!NOTE]\n> Eins\n\nDanach',
  calloutInList: '- Punkt\n  > [!NOTE]\n  > Text',
  calloutTitleSpaces: '> [!NOTE]  Zwei Leerzeichen\n> x',
  // A blank `>` line after the marker line and a trailing one stay.
  calloutGap: '> [!NOTE]\n>\n> x',
  calloutTitleGap: '> [!NOTE] Titel\n>\n> x',
  calloutGapList: '> [!WARNING] Achtung\n>\n> - a\n> - b',
  calloutTrailingBlank: '> [!NOTE]\n>',
  calloutBodyTrailingBlank: '> [!NOTE]\n> x\n>',
  // Trailing whitespace on the marker line stays.
  calloutMarkerTrailingSpace: '> [!NOTE] \n> x',
  calloutTitleTrailingSpaces: '> [!NOTE] Titel  \n> x',
  calloutFoldTrailingTab: '> [!tip]-\t\n> x',
  calloutMarkerInBody: '> [!NOTE]\n> Text\n> [!TIP] bleibt Text',
  calloutFootnote: '> [!NOTE]\n> Text[^1]\n\n[^1]: Notiz.',
  // A plain quote whose marker sits later in the text stays a plain quote.
  quoteMarkerMidText: '> Text\n> [!NOTE] nur Text',
  quoteMarkerNotFirst: '> Text\n>\n> [!NOTE]',
  quoteMarkerNoSpace: '> [!NOTE]x',
  // An escaped marker keeps the quote plain.
  quoteEscapedMarker: '> \\[!NOTE] kein Callout'
}

// Erlaubte Normalisierung: <url> wird zur nackten URL.
const NORMALISED: Record<string, [string, string]> = {
  autolink: ['<https://x.ch>', 'https://x.ch'],
  // Escapes and entities that are not needed are dropped (meaning unchanged): files saved
  // before minimal escaping read back as typed.
  damagedArrow: ['A -&gt; B &lt; C &amp; D', 'A -> B < C & D'],
  damagedPath: ['C:\\\\Users und a\\_b\\_c', 'C:\\Users und a_b_c'],
  unneededEscapes: ['x \\~y\\~ \\[\\[Note\\]\\] 5 \\* 3', 'x ~y~ [[Note]] 5 * 3'],
  namedEntity: ['R&amp;D &copy;', 'R&D &copy;'],
  // Only the opening `==` needs its escapes to stay text.
  escapedHighlight: ['\\=\\=kein\\=\\= Marker', '\\=\\=kein== Marker'],
  // A definition-looking lazy line behaves like any lazy text line (stock behaviour):
  // a quote gets `> ` on it, a task item ends before it.
  footnoteLazyInQuote: ['> a\n[^1]: x', '> a\n> [^1]: x'],
  footnoteLazyInTask: ['- [ ] a[^1]\n[^1]: x', '- [ ] a[^1]\n\n[^1]: x'],
  // Same as stock item text (`- a\n  ```a`b\n  more`, `- a\n\n  - sub`): continuation indent
  // and the blank line before a nested list are dropped, invalid fence ticks get escaped.
  footnoteInItemFenceLike: ['- [^1]: x\n  ```a`b\n  more', '- [^1]: x\n\\`\\`\\`a\\`b\nmore'],
  footnoteInItemBlankSub: ['- [^1]: x\n\n  - sub', '- [^1]: x\n  - sub'],
  footnoteTwoLinesInItem: ['- [^1]: x\n  [^2]: y\n  weiter', '- [^1]: x\n[^2]: y\nweiter'],
  footnoteInItemThenItem: ['- [^1]: x\n- b\n  [^2]: y', '- [^1]: x\n- b\n[^2]: y'],
  // Callouts save like stock blockquotes in these layouts: a lazy line gets `> `, a quote
  // right under a paragraph gets a blank line, `>x` gets its space.
  calloutLazyLine: ['> [!NOTE]\n> a\nlazy', '> [!NOTE]\n> a\n> lazy'],
  calloutUnderParagraph: ['Text\n> [!NOTE]\n> x', 'Text\n\n> [!NOTE]\n> x'],
  calloutNoSpace: ['>[!NOTE]\n>x', '> [!NOTE]\n> x']
}

// Inputs with a footnote line inside a list or quote: no character may get lost.
const CONTAINER_CASES = [...Object.values(CASES), ...Object.values(NORMALISED).map(([md]) => md)].filter(
  (md) => md.includes('[^') && /^\s*(?:[-*+>]|\d+\.)/m.test(md)
)

describe('Markdown Round-Trip', () => {
  for (const [name, md] of Object.entries(CASES)) {
    it(name, () => {
      const once = roundTrip(md)
      expect(once.trim()).toBe(md.trim())
      // Second save compared with the input too, not only with the first save.
      expect(roundTrip(once).trim()).toBe(md.trim())
    })
  }

  for (const [name, [md, expected]] of Object.entries(NORMALISED)) {
    it(name, () => {
      expect(roundTrip(md).trim()).toBe(expected)
      expect(roundTrip(expected).trim()).toBe(expected)
    })
  }

  it('keeps every character of footnote lines inside lists and quotes', () => {
    const counts = (s: string): Map<string, number> => {
      const m = new Map<string, number>()
      for (const c of s.replace(/\s/g, '')) m.set(c, (m.get(c) ?? 0) + 1)
      return m
    }
    expect(CONTAINER_CASES.length).toBeGreaterThan(10)
    for (const md of CONTAINER_CASES) {
      const out = counts(roundTrip(md))
      for (const [c, n] of counts(md)) expect((out.get(c) ?? 0) >= n, `${JSON.stringify(md)} lost ${c}`).toBe(true)
    }
  })

  it('ist stabil (zweiter Durchlauf ändert nichts mehr)', () => {
    const all = Object.values(CASES).join('\n\n')
    // Not compared with the input: a table right after another block gets an extra blank
    // line in the joined document (stock StarterKit behaviour, see the stock test below).
    const once = roundTrip(all)
    expect(roundTrip(once)).toBe(once)
  })

  it('extra blank lines after an HTML block collapse to one, stable from the first save', () => {
    const md = '<div>\nx\n</div>\n\n\n<p>y</p>'
    const once = roundTrip(md)
    expect(once.trim()).toBe('<div>\nx\n</div>\n\n<p>y</p>')
    expect(roundTrip(once)).toBe(once)
  })

  // Reference: the same extensions with StarterKit's own Document instead of TightDocument.
  const stockEditor = (): Editor => {
    const exts = createExtensions().filter((e) => e.name !== 'doc' && e.name !== 'starterKit')
    return new Editor({ extensions: [StarterKit.configure({ underline: false, link: false, strike: false, blockquote: false }), ...exts] })
  }
  const save = (ed: Editor, content: string | object): string => {
    if (typeof content === 'string') ed.commands.setContent(content, { contentType: 'markdown' })
    else ed.commands.setContent(content)
    const out = ed.getMarkdown()
    ed.destroy()
    return out
  }

  it('saves HTML-free, footnote-free documents exactly like the stock StarterKit document', () => {
    // Footnote groups may join tightly after a heading or fence, which the stock document cannot.
    const plain = Object.values(CASES).filter((md) => !md.includes('<') && !md.includes('[^'))
    for (const md of [...plain, plain.join('\n\n'), 'a\n\n&nbsp;\n\n&nbsp;\n\nb']) {
      expect(save(new Editor({ extensions: createExtensions() }), md)).toBe(save(stockEditor(), md))
    }
  })

  it('saves empty paragraphs from the editor like the stock document', () => {
    const p = (text?: string): object => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' })
    for (const n of [1, 2, 3]) {
      const doc = { type: 'doc', content: [p('a'), ...Array.from({ length: n }, () => p()), p('b')] }
      expect(save(new Editor({ extensions: createExtensions() }), doc)).toBe(save(stockEditor(), doc))
    }
  })
})

describe('Text escaping on save', () => {
  type J = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string }[]; content?: J[] }
  const t = (text: string, ...marks: string[]): J => (marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text })
  const p = (...kids: J[]): J => ({ type: 'paragraph', content: kids })
  const LAYOUTS: Record<string, (kids: J[]) => J[]> = {
    paragraph: (kids) => [p(...kids)],
    secondParagraph: (kids) => [p(t('Vorher')), p(...kids)],
    listItem: (kids) => [{ type: 'bulletList', content: [{ type: 'listItem', content: [p(...kids)] }] }],
    orderedItem: (kids) => [{ type: 'orderedList', content: [{ type: 'listItem', content: [p(...kids)] }] }],
    quote: (kids) => [{ type: 'blockquote', content: [p(...kids)] }],
    calloutTitle: (kids) => [{ type: 'callout', attrs: { type: 'NOTE', fold: '' }, content: [{ type: 'calloutTitle', content: kids }] }],
    calloutBody: (kids) => [{ type: 'callout', attrs: { type: 'NOTE', fold: '' }, content: [{ type: 'calloutTitle' }, p(...kids)] }],
    heading: (kids) => [{ type: 'heading', attrs: { level: 2 }, content: kids }],
    cell: (kids) => [
      {
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('H'))] }] },
          { type: 'tableRow', content: [{ type: 'tableCell', content: [p(...kids)] }] }
        ]
      }
    ]
  }
  // Plain text that looks like markup somewhere. Every string must read back as the same text.
  const TEXTS = [
    'A -> B < C & D',
    'C:\\Users\\glm87',
    'snake_case_name',
    '5 * 3 = 15',
    '#hashtag',
    '# kein Titel',
    '1. kein Punkt',
    '2) auch nicht',
    '- nein\n+ nein\n* nein\n> nein',
    'Text\n1. eins\n2. zwei',
    'Text\n---',
    'Text\n===',
    'Text\n- - -',
    'a | b\n--- | ---',
    '~~x~~ und ~~~',
    '*nicht fett* _nicht kursiv_ __a__ **b**',
    '[[Notiz]] [[a]](b) [[a]][b] [[^1]] [x] [x](y) [^1] [^1]: x',
    '[!NOTE] [!NOTE](x) [!NOTE]: y',
    'H~2~O ~5 ~ungefähr~',
    '==x== a == b ===c===',
    // Bare URLs are left out: any URL in text becomes a link on load (stock GFM autolinks).
    '<kbd>x</kbd> <!-- c --> <x> <?p a<b',
    '&amp; &lt; &#65; &#x41; &copy; &',
    'a\\*b a\\ b a\\\nb',
    'Ende\\',
    '`code` ``a``',
    'Text\n[^1]: x',
    'C #',
    '#',
    'a ** b _ c _ d_ _e *',
    '***\n___\n* * *',
    '\\\\ \\ \\',
    '![x](y) [x]: y',
    'Text\n[x]: y',
    '~ ~~ [ ] < & = == > | a|b',
    '10) zehn\n10. zehn',
    'a\n> b\n# c\n```\n~~~',
    'Mitarbeiter*innen',
    'Kolleg*innen und Freund*innen',
    'a*b*c a_b_c *a _a a* a_',
    // Bare e-mail addresses are left out too (GFM autolinks them).
    'x<y i<n a<b && c>d <x <a href="x"> <br/> </b> <x@> <a:b> <?x?> <!X y>',
    '_ _ _\n***\n- - -',
    '1.',
    '_',
    '*',
    '\\'
  ]
  const EDGES: Record<string, (s: string) => J[]> = {
    alone: (s) => [t(s)],
    beforeBold: (s) => [t(s), t('x', 'bold')],
    afterBold: (s) => [t('x', 'bold'), t(s)],
    beforeStrike: (s) => [t(s), t('x', 'strike')],
    afterStrike: (s) => [t('x', 'strike'), t(s)],
    afterBreak: (s) => [t('x'), { type: 'hardBreak' }, t(s)],
    beforeBreak: (s) => [t(s), { type: 'hardBreak' }, t('x')],
    tagSplitByBreak: (s) => [t(s + ' <a'), { type: 'hardBreak' }, t('href="x"> ' + s)],
    starsNearBold: (s) => [t(s + ' a*b '), t('x', 'bold'), t(' c*d')],
    inBold: (s) => [t(s, 'bold'), t(' x')],
    inItalic: (s) => [t(s, 'italic')],
    beforeCode: (s) => [t(s), t('c', 'code')],
    afterCode: (s) => [t('c', 'code'), t(s)],
    afterItalic: (s) => [t('x', 'italic'), t(s)],
    beforeItalicStar: (s) => [t(s), t('x', 'italic'), t('y*z')],
    afterRef: (s) => [t('x'), { type: 'footnoteRef', attrs: { id: '1' } }, t(s)],
    beforeRef: (s) => [t(s), { type: 'footnoteRef', attrs: { id: '1' } }],
    afterImage: (s) => [t('x'), { type: 'image', attrs: { src: 'a.png', alt: 'b' } }, t(s)]
  }

  // Pre-existing (stock list item serializer drops the continuation indent): after a hard break
  // on a `#…` first line, marked ends the item. Not an escaping issue; listed for final review.
  const KNOWN_LIST_LIMIT = new Set([
    'listItem/beforeBreak/#hashtag',
    'orderedItem/beforeBreak/#hashtag',
    'listItem/tagSplitByBreak/#hashtag',
    'orderedItem/tagSplitByBreak/#hashtag'
  ])

  const plain = (ed: Editor): unknown => JSON.parse(JSON.stringify(ed.getJSON()))

  for (const [layout, wrap] of Object.entries(LAYOUTS)) {
    it(`reads back the same text (${layout})`, () => {
      // One editor per layout: every new editor registers its tokenizers on the shared marked instance.
      const ed = new Editor({ extensions: createExtensions() })
      for (const s of TEXTS) {
        for (const [edge, kids] of Object.entries(EDGES)) {
          const isHeading = layout === 'heading' || layout === 'cell' || layout === 'calloutTitle'
          if (isHeading && (s.includes('\n') || edge.endsWith('Break'))) continue
          if (KNOWN_LIST_LIMIT.has(`${layout}/${edge}/${s}`)) continue
          ed.commands.setContent({ type: 'doc', content: wrap(kids(s)) })
          const want = plain(ed)
          const md = ed.getMarkdown()
          ed.commands.setContent(md, { contentType: 'markdown' })
          expect(plain(ed), `${layout}/${edge} ${JSON.stringify(s)} saved as ${JSON.stringify(md)}`).toEqual(want)
        }
      }
      ed.destroy()
    }, 60_000) // large corpus: several thousand save and load runs
  }

  it('installs the custom text escaping right at construction', () => {
    const ed = new Editor({ extensions: createExtensions() })
    const manager = ed.markdown as unknown as { encodeTextForMarkdown: unknown }
    expect(manager.encodeTextForMarkdown).not.toBe(Object.getPrototypeOf(manager).encodeTextForMarkdown)
    ed.destroy()
  })

  it('keeps the escape and still saves when the re-parse check throws', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent('Mitarbeiter*innen und **fett**', { contentType: 'markdown' })
    const manager = ed.markdown as unknown as { parse: () => never }
    manager.parse = () => {
      throw new Error('parse failed')
    }
    expect(ed.getMarkdown().trim()).toBe('Mitarbeiter\\*innen und **fett**')
    ed.destroy()
  })

  it('keeps the escape when going bare would change an attribute', () => {
    // The re-parse signature must see attrs (href, src, alt), not only text and mark types.
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent('Mitarbeiter*innen und **fett**', { contentType: 'markdown' })
    const manager = ed.markdown as unknown as { parse: (md: string) => unknown }
    const parse = manager.parse.bind(manager)
    let calls = 0
    // The escaped render parses normally; the bare render gets a different link href.
    manager.parse = (md: string) => {
      calls++
      const link = { type: 'link', attrs: { href: md.includes('\\*') ? 'a' : 'b' } }
      return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [link] }] }] }
    }
    expect(ed.getMarkdown().trim()).toBe('Mitarbeiter\\*innen und **fett**')
    expect(calls).toBe(2)
    manager.parse = parse
    ed.destroy()
  })

  it('drops escapes that are not needed, keeps the ones that are', () => {
    expect(roundTrip('\\~\\~x\\~\\~').trim()).toBe('\\~\\~x\\~\\~')
    expect(roundTrip('\\*nicht fett\\*').trim()).toBe('\\*nicht fett\\*')
    expect(roundTrip('\\[\\[Notiz\\]\\]').trim()).toBe('[[Notiz]]')
  })
})

describe('Raw HTML im Editor', () => {
  let editor: Editor | null = null
  afterEach(() => {
    editor?.destroy()
    editor = null
  })
  const make = (md: string): Editor =>
    (editor = new Editor({ extensions: createExtensions(), content: md, contentType: 'markdown' }))
  const enter = (ed: Editor): void => {
    ed.view.someProp('handleKeyDown', (f) => f(ed.view, new KeyboardEvent('keydown', { key: 'Enter' })))
  }

  it('shows HTML as text, never as elements', () => {
    const ed = make('<details>\n<summary>S</summary>\n</details>\n\nDrück <kbd>Ctrl</kbd> <br>')
    const dom = ed.view.dom
    expect(dom.querySelector('details, summary, kbd, br')).toBeNull()
    expect(dom.querySelector('pre.raw-block')?.textContent).toBe('<details>\n<summary>S</summary>\n</details>')
    expect(dom.querySelector('pre.raw-block')?.getAttribute('data-kind')).toBe('html')
    expect([...dom.querySelectorAll('span.raw-inline')].map((s) => s.textContent)).toEqual(['<kbd>Ctrl</kbd>', '<br>'])
  })

  it('Enter adds a line, a third Enter at the end leaves the block', () => {
    const ed = make('<div>\nx\n</div>\n\nNachher')
    const end = ed.state.doc.firstChild!.nodeSize - 1
    ed.commands.setTextSelection(end)
    enter(ed)
    expect(ed.state.doc.firstChild!.textContent).toBe('<div>\nx\n</div>\n')
    enter(ed)
    enter(ed)
    expect(ed.state.doc.firstChild!.textContent).toBe('<div>\nx\n</div>')
    expect(ed.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(ed.state.doc.child(1).type.name).toBe('paragraph')
  })

  it('adds the blank line once the edited block would swallow the next line', () => {
    const ed = make('<div>\na\n</div>\nx')
    const raw = ed.state.doc.firstChild!
    // Remove "\n</div>": the block now runs to the next blank line, so "x" needs one.
    ed.commands.deleteRange({ from: 1 + raw.textContent.indexOf('\n</div>'), to: raw.nodeSize - 1 })
    expect(ed.getMarkdown().trim()).toBe('<div>\na\n\nx')
  })
})

describe('Fussnoten im Editor', () => {
  type J = { type?: string; attrs?: Record<string, unknown>; content?: J[]; text?: string; marks?: { type: string }[] }
  const json = (ed: Editor): J => ed.getJSON() as J
  const load = (md: string): Editor => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(md, { contentType: 'markdown' })
    return ed
  }

  it('loads references and a tight definition run as footnote nodes', () => {
    const ed = load('A[^1] B[^note]\n\n[^1]: Eins.\n[^note]: Zwei *x*.')
    const [para, group] = json(ed).content ?? []
    expect(para.content?.filter((n) => n.type === 'footnoteRef').map((n) => n.attrs?.id)).toEqual(['1', 'note'])
    expect(group.type).toBe('footnoteGroup')
    expect(group.content?.map((d) => [d.type, d.attrs?.id])).toEqual([['footnoteDef', '1'], ['footnoteDef', 'note']])
    expect(group.content?.[1].content?.some((n) => n.marks?.some((m) => m.type === 'italic'))).toBe(true)
    const dom = ed.view.dom
    expect(dom.querySelector('sup.footnote-ref')?.getAttribute('data-id')).toBe('1')
    expect(dom.querySelectorAll('div.footnote-def').length).toBe(2)
    ed.destroy()
  })

  it('keeps a multi-paragraph definition as a Markdown raw block', () => {
    const ed = load('A[^m]\n\n[^m]: Eins.\n\n    Zwei.')
    const block = json(ed).content?.[1]
    expect(block?.type).toBe('rawBlock')
    expect(block?.attrs?.kind).toBe('markdown')
    expect(block?.content?.[0].text).toBe('[^m]: Eins.\n\n    Zwei.')
    ed.destroy()
  })

  it('text typed into a kept `[^id]` label stays literal text on reload', () => {
    const ed = load('Text\n[^1]: x')
    let at = -1
    ed.state.doc.descendants((n, pos) => {
      if (at < 0 && n.marks.some((m) => m.type.name === 'footnoteLiteral')) at = pos + 2
    })
    expect(at).toBeGreaterThan(0)
    ed.view.dispatch(ed.state.tr.insertText('] *b* ', at))
    const text = ed.state.doc.textContent
    expect(text).toContain('[^] *b* 1]: x')
    const md = ed.getMarkdown()
    ed.destroy()
    const again = load(md)
    expect(again.state.doc.textContent).toBe(text)
    expect(json(again).content?.[0].content?.some((n) => n.marks?.some((m) => m.type === 'italic'))).toBe(false)
    again.destroy()
  })

  it('reads its own HTML back (copy and paste)', () => {
    const md = 'A[^1] B[^note]\n\n[^1]: Eins.\n[^note]: Zwei *x*.'
    const html = load(md).getHTML()
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(html)
    const [para, group] = json(ed).content ?? []
    expect(para.content?.filter((n) => n.type === 'footnoteRef').map((n) => n.attrs?.id)).toEqual(['1', 'note'])
    expect(group.type).toBe('footnoteGroup')
    expect(group.content?.map((d) => [d.type, d.attrs?.id])).toEqual([['footnoteDef', '1'], ['footnoteDef', 'note']])
    expect(ed.getMarkdown().trim()).toBe(md)
    ed.destroy()
  })

  it('a group built in the editor gets a blank line before it', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'H' }] },
        { type: 'footnoteGroup', content: [{ type: 'footnoteDef', attrs: { id: '1' }, content: [{ type: 'text', text: 'x' }] }] }
      ]
    })
    expect(ed.getMarkdown().trim()).toBe('# H\n\n[^1]: x')
    ed.destroy()
  })

  it('a tight group gets a blank line once a list or paragraph sits right before it', () => {
    const def = { type: 'footnoteDef', attrs: { id: '1' }, content: [{ type: 'text', text: 'x' }] }
    const group = { type: 'footnoteGroup', attrs: { tightBefore: true }, content: [def] }
    const item = { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }
    const before = [
      ['- a', { type: 'bulletList', content: [item] }],
      ['a', { type: 'paragraph', content: [{ type: 'text', text: 'a' }] }]
    ] as [string, object][]
    for (const [md, node] of before) {
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent({ type: 'doc', content: [node, group] } as Parameters<typeof ed.commands.setContent>[0])
      expect(ed.getMarkdown().trim()).toBe(md + '\n\n[^1]: x')
      ed.destroy()
    }
  })
})

describe('Callouts im Editor', () => {
  type J = { type?: string; attrs?: Record<string, unknown>; content?: J[]; text?: string }
  const load = (md: string): Editor => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(md, { contentType: 'markdown' })
    return ed
  }
  const text = (t: string): J => ({ type: 'text', text: t })
  const para = (t: string): J => ({ type: 'paragraph', content: [text(t)] })

  it('loads a marker quote as callout with title and body, a plain quote stays a blockquote', () => {
    const ed = load('> [!tip]- Eingeklappt\n> Inhalt\n\n> Text\n> [!NOTE] nur Text')
    const [callout, quote] = (ed.getJSON() as J).content ?? []
    expect(callout.type).toBe('callout')
    expect(callout.attrs).toMatchObject({ type: 'tip', fold: '-' })
    expect(callout.content?.map((n) => n.type)).toEqual(['calloutTitle', 'paragraph'])
    expect(callout.content?.[0].content?.[0].text).toBe('Eingeklappt')
    expect(quote.type).toBe('blockquote')
    ed.destroy()
  })

  it('renders a div with the callout kind, unknown types as other', () => {
    const ed = load('> [!Warning] T\n> x\n\n> [!FOO]')
    const html = ed.getHTML()
    expect(html).toContain('<div data-callout-type="Warning" class="callout" data-callout="warning"><div class="callout-title">T</div><p>x</p></div>')
    expect(html).toContain('data-callout="other"')
    ed.destroy()
  })

  it('reads its own HTML back (copy and paste)', () => {
    const ed = load('> [!tip]+ Titel\n> Text')
    const html = ed.getHTML()
    ed.commands.setContent(html)
    expect(ed.getMarkdown().trim()).toBe('> [!tip]+ Titel\n> Text')
    ed.destroy()
  })

  it('a quote typed with a marker as its first line saves escaped and stays a quote', () => {
    const ed = new Editor({ extensions: createExtensions() })
    for (const first of ['[!NOTE]', '[!NOTE] Titel', '[!tip]-']) {
      ed.commands.setContent({ type: 'doc', content: [{ type: 'blockquote', content: [para(first), para('x')] }] } as Parameters<typeof ed.commands.setContent>[0])
      const md = ed.getMarkdown().trim()
      expect(md).toBe('> \\' + first + '\n>\n> x')
      ed.commands.setContent(md, { contentType: 'markdown' })
      expect((ed.getJSON() as J).content?.[0].type).toBe('blockquote')
    }
    ed.destroy()
  })

  it('a callout built in the editor saves with marker, fold and title', () => {
    const ed = new Editor({ extensions: createExtensions() })
    const callout = { type: 'callout', attrs: { type: 'NOTE', fold: '+' }, content: [{ type: 'calloutTitle', content: [text('T')] }, para('a'), para('b')] }
    ed.commands.setContent({ type: 'doc', content: [callout] } as Parameters<typeof ed.commands.setContent>[0])
    expect(ed.getMarkdown().trim()).toBe('> [!NOTE]+ T\n> a\n>\n> b')
    ed.destroy()
  })
})
