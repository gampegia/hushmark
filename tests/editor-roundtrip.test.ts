// @vitest-environment happy-dom
// Prüft: Markdown laden -> wieder speichern ergibt denselben Text.
// Schutz davor, dass Editor-Änderungen bestehende Notizen verändern.
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { mountEditor, roundTrip } from './helpers/round-trip'
import type { CommandContext } from '../src/renderer/src/commands'
import type { Tab } from '../src/renderer/src/tabs'
;(window as any).api = {} // ribbon/commands import modules that read window.api
const { Ribbon } = await import('../src/renderer/src/ribbon')
const { commandById, tooltip } = await import('../src/renderer/src/commands')

type Json = { type?: string; text?: string; marks?: { type: string }[]; content?: Json[]; [k: string]: unknown }

/** Editor JSON without the keptEscape marks a reload puts on `\$`, `\(` … (same text, kept escape). */
function withoutKeptEscapes(json: object): unknown {
  const walk = (n: Json): Json => {
    const out: Json = { ...n }
    if (n.marks) {
      const marks = n.marks.filter((m) => m.type !== 'keptEscape')
      if (marks.length) out.marks = marks
      else delete out.marks
    }
    if (n.content) {
      const kids: Json[] = []
      for (const kid of n.content.map(walk)) {
        const last = kids[kids.length - 1]
        if (last?.type === 'text' && kid.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(kid.marks)) last.text = (last.text ?? '') + (kid.text ?? '')
        else kids.push(kid)
      }
      out.content = kids
    }
    return out
  }
  return JSON.parse(JSON.stringify(walk(JSON.parse(JSON.stringify(json)) as Json)))
}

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
  // Two Gendersternchen pair as one italic around the user's own italic: both stay as written.
  genderStarsAroundItalic: 'Die Lehrer*innen und *kursiv* und Schüler*innen',
  nestedItalic: '*a *b* c*',
  nestedBold: '**a **b** c**',
  nestedItalicEscapes: '*a *b\\*c* d*',
  // Other marks and inline nodes inside the inner emphasis (one unit, delimiters outside them).
  nestedGenderBold: 'Lehrer*innen und *kursiv **fett*** und Schüler*innen',
  nestedBoldInside: '*a *b **c** d* e*',
  nestedMathInside: '*a *b $x$* c*',
  nestedStrikeInside: '*a *b ~~c~~ d* e*',
  nestedHighlightInside: '*a *b ==c== d* e*',
  nestedCodeInside: '*a *`c`* d*',
  nestedLinkInside: '*a *[b](u)* c*',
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
  calloutTable: '> [!NOTE] T\n> | a   | b   |\n> | --- | --- |\n> | 1   | 2   |',
  calloutTableThenText: '> [!NOTE]\n> x\n>\n> | a   |\n> | --- |\n> | 1   |\n>\n> y',
  quoteTable: '> | a   |\n> | --- |\n> | 1   |',
  calloutMarkerInBody:'> [!NOTE]\n> Text\n> [!TIP] bleibt Text',
  calloutFootnote: '> [!NOTE]\n> Text[^1]\n\n[^1]: Notiz.',
  // A plain quote whose marker sits later in the text stays a plain quote.
  quoteMarkerMidText: '> Text\n> [!NOTE] nur Text',
  quoteMarkerNotFirst: '> Text\n>\n> [!NOTE]',
  quoteMarkerNoSpace: '> [!NOTE]x',
  // An escaped marker keeps the quote plain.
  quoteEscapedMarker: '> \\[!NOTE] kein Callout',
  // Math: `$…$`, `$$…$$` on one line (inline, delim `$$`) and `$$` line blocks save as loaded.
  mathInline: 'Die Formel $E = mc^2$ gilt.',
  mathBlock: 'Davor\n\n$$\n\\int_0^1 x^2\\,dx\n$$\n\nDanach',
  mathBlockMultiLine: '$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$',
  mathBlockSingle: '$$x^2 + y^2 = z^2$$',
  mathInlineDouble: 'Inline $$a+b$$ hier.',
  mathInlineDoubleSpaces: 'Inline $$ a+b $$ hier.',
  mathInvalid: 'Kaputt $\\frac{1}{$ bleibt.',
  mathInCode: 'Code `$x$` und\n\n```tex\n$$\nx\n$$\n```',
  mathInList: '- Punkt $a^2$\n- $$b$$',
  mathAfterLine: 'Text\n$$a$$ und',
  mathAdjacent: 'A $x$$y$ B',
  mathEscapedInside: 'Preis $a\\$b$ hier',
  mathInFootnote: 'A[^1]\n\n[^1]: Formel $x^2$.',
  mathInCallout: '> [!NOTE]\n> Formel $x$\n>\n> $$\n> y\n> $$',
  mathInQuote: '> $$\n> y\n> $$\n>\n> und $z$',
  mathBlockInItem: '- a\n  $$\n  x\n  $$',
  mathBlockFirstInItem: '- $$\nx\n$$\n- b',
  // A task item's first paragraph is inline text: `$$` lines there stay text, unescaped.
  mathLinesInTask: '- [ ] a\n  $$\n  x\n  $$',
  mathFirstInTask: '- [ ] $$\n  x\n  $$',
  mathInTask: '- [x] Formel $x^2$',
  // Ordered items: block formulas and fences keep the marker-width indent on every save.
  olTightMath: '1. Berechne:\n   $$\n   x = 2\n   $$\n2. Weiter',
  olTightFence: '1. Code:\n   ```js\n   const a = 1\n   ```\n2. Weiter',
  olWideMarker: '10. Zehn:\n    $$\n    y\n    $$',
  olNested: '1. a\n   1. b\n      $$\n      c\n      $$',
  olFirstMath: '1. $$\nx\n$$\n2. b',
  // Ordered items that start with a checkbox or a block: kept as before the ordered list fix.
  olTaskLike: '1. \\[ \\] a',
  olTaskLikeChecked: '3. \\[x\\] erledigt\n4. offen',
  olTaskLikeNested: '1. a\n   1. \\[ \\] b',
  olFirstHeadingText: '1. \\# H',
  olFirstRule: '1. \\---',
  olFirstQuote: '1. \\> q',
  olFirstFence: '1. ```\n   x\n   ```',
  olFirstFenceLang: '1. ```js\n   const a = 1\n\n   b()\n   ```\n2. weiter',
  olWideFirstFence: '9. a\n10. ```\n    x\n    ```',
  bulletFirstFence: '- ```\n  x\n  ```',
  olRomanFence: 'i. a\n   ```\n   x\n   ```\nii. b',
  // An item that starts with another block (raw HTML, callout, quote, nested list) keeps it after
  // the marker, continuation lines indented by the marker width, blank lines blank, on every save.
  itemFirstDetails: '- <details>\n  <summary>x</summary>\n\n  text\n  </details>\n- b',
  itemFirstHtmlLine: '- <div>x</div>\n- b',
  itemFirstComment: '- <!-- c -->\n  text',
  itemFirstQuoteThenText: '- > q\n\n  text',
  itemFirstQuoteThenList: '- > q\n  - sub',
  itemFirstCallout: '- > [!NOTE] T\n  > body',
  itemFirstQuote: '- > q',
  itemFirstQuoteThenItem: '- > q\n  > r\n- b',
  itemFirstNestedList: '- - a\n- b',
  itemFirstOrderedDetails: '1. <details>\n   <summary>x</summary>\n\n   text\n   </details>\n2. b',
  itemFirstOrderedHtmlWide: '9. a\n10. <div>x</div>',
  itemFirstStarRule: '- ***\n- b',
  // A mark or link around a formula stays.
  mathBold: 'Fett **$x = 3$** hier',
  mathInBold: '**Formel $x$ gilt**',
  mathInLink: '[$y$](https://x.ch)',
  mathInItalicLink: '*a $x$* und [Text $y$ mehr](https://x.ch)',
  // The same holds for footnote references (was a parked limitation).
  footnoteInBold: '**fett[^1]** und *kursiv [^2]*\n\n[^1]: Eins.\n[^2]: Zwei.',
  footnoteInLink: '[Text[^1]](https://x.ch)\n\n[^1]: Eins.',
  // `\(…\)` / `\[…\]` stay as written (not math on load: that is the paste transform).
  texParens: 'Die Formel \\(E = mc^2\\) gilt.',
  texBrackets: 'Davor\n\n\\[\n\\int_0^1 x\\,dx\n\\]\n\nDanach',
  texInItem: '- Punkt \\(a^2\\)\n- \\[b\\] und\n\n  \\[\n  x\\,y\n  \\]',
  texInCallout: '> [!NOTE]\n> Formel \\(x\\) und\n> \\[\n> y\n> \\]',
  mathInTable: '| A     | B   |\n| ----- | --- |\n| $x^2$ | 5$  |',
  // A `$$` block right next to a paragraph line or a heading keeps its single newline.
  mathBlockTightAfter: '$$\nx\n$$\nweiter',
  mathBlockAfterHeading: '# H\n$$\nx\n$$',
  mathBlocksTight: '$$\na\n$$\n$$\nb\n$$',
  // A whole `$$` block interrupts a paragraph, without a blank line on save; unclosed blocks stay text.
  mathLinesInParagraph: 'Text\n$$\nx\n$$\nweiter',
  mathUnclosedBlock: '$$\nx\n\ntext',
  // Prices and escaped dollars stay text, byte for byte.
  prices: 'Kostet $5 and $10 im Laden.',
  pricesAroundBold: 'Kostet $5, **$10** oder $20.',
  price: 'Nur $5 heute.',
  escapedDollar: 'Nur \\$5 heute.',
  escapedFormula: 'Nur \\$x\\$ heute.',
  escapedOpener: 'Nur \\$x$ heute.',
  escapedDouble: '\\$\\$x\\$\\$',
  dollarSpaces: 'A $x $ B und $ y$ C',
  dollarDigit: 'Der Wert $x$5 bleibt Text.',
  dollarEmptyBlock: '$$\n$$',
  // Task 9: code blocks are CodeBlockLowlight now; fences and languages stay as written.
  codeLangs: '```python\ndef f(x):\n    return x * 2\n```\n\n```ts\nconst a: number = 1\n```',
  codeUnknownLang: '```mermaid\ngraph TD; A-->B\n```',
  codeNoLang: '```\nplain\n```',
  // Brackets stay bare unless a link, footnote reference, definition or checkbox could form.
  bracketsInText: 'Text [1] und a[i] und [Option] hier',
  bracketsGerman: 'Die Lehrer*innen (siehe [1]) und [Option A] und Schüler*innen',
  bracketsFootnote: 'Siehe [1] und Notiz[^2]\n\n[^2]: Zwei.',
  bracketsHeading: '# Kapitel [1]',
  bracketsCell: '| a     |\n| ----- |\n| [x] y |',
  bracketsTask: '- [ ] Kauf [Milch]\n- [x] [Option] erledigt',
  bracketSpaceParen: 'a [b] (c)',
  bracketsTwo: '[a] [b]',
  bracketImageLike: '![x] bild',
  // Bracket escapes the file has are kept as written (keptEscape), needed or not.
  bracketLinkLike: '[a\\](b)',
  bracketLinkLikeMid: 'a[b\\](c)',
  bracketDefinitionLike: '\\[a]: b',
  bracketTaskLike: '- \\[ ] kein Task',
  bracketFootnoteLike: 'Text \\[^1] kein Verweis',
  bracketOldEscapes: '\\[1\\] und a\\[i\\]',
  bracketOldLinkLike: '\\[a\\](b)',
  bracketOldLinkLikeMid: 'a\\[b](c)',
  bracketOldDefinitionLike: '\\[a\\]: b',
  bracketOldTaskLike: '- \\[ \\] kein Task',
  bracketOldFootnoteLike: 'Text \\[^1\\] kein Verweis',
  // A kept escape next to bare text: the bare bracket cannot pair into a link with it.
  bracketKeptNextToBare: '\\[a](b) und [c\\](d) und \\[e\\][f]',
  // A checkbox with nothing after it is a task only when another item follows.
  bracketCheckboxOnly: '- [x]',
  bracketCheckboxOnlyOpen: '- [ ]',
  bracketCheckboxOnlyLast: '- a\n- [x]',
  // A nested last item does not merge with the outer list's next item: no escape.
  bracketCheckboxNestedLast: '- a\n  - [x]\n- b',
  bracketCheckboxNestedLastOrdered: '1. a\n   - [x]\n2. b',
  bracketCheckboxNestedLastMore: '- a\n  - [ ]\n- b\n- c',
  bracketCheckboxNestedDeep: '- a\n  - b\n    - [x]\n- c',
  // A footnote reference after `]` is no link reference (footnote definitions are not link definitions).
  bracketsGermanFootnote: 'Die Lehrer*innen (siehe [1]) und [Option A][^2]\n\n[^2]: Zwei.',
  // A heading that starts an item stays a heading in the item (spec decision 2).
  itemFirstHeading: '- # H',
  itemFirstHeadingText: '- ## H\n  text',
  itemFirstHeadingThenItems: '- # H\n- b\n  - c',
  olFirstHeading: '1. # H',
  olWideFirstHeading: '9. # H\n10. b\n    ```\n    x\n    ```',
  // A rule after a paragraph in an item keeps its blank line (no setext underline on the next save).
  itemRuleAfterPara: '- a\n\n  ---',
  olRuleAfterPara: '1. a\n\n   ---',
  nestedRuleAfterPara: '- a\n  - b\n\n    ---',
  // Link reference definitions are kept verbatim as raw text blocks (spec decision 3).
  linkDefUnused: '[r]: https://x.ch',
  linkDefs: 'a\n\n[1]: https://x.ch "T"\n[2]: https://y.ch',
  linkDefInItem: '- a\n\n  [r]: https://x.ch',
  linkDefInTaskItem: '- [ ] a\n\n  [r]: https://x.ch',
  linkDefTitleNextLine: '[r]: https://x.ch\n  "Titel"',
  linkDefDuplicate: '[r]: https://x.ch\n[R]: https://y.ch',
  linkDefsBlankBetween: '[a]: https://x.ch\n\n[b]: https://y.ch',
  linkDefAfterHeading: '# H\n[r]: https://x.ch',
  linkDefInQuote: '> [r]: https://x.ch',
  // Bare e-mail and www. addresses stay as typed (spec decision 4).
  bareEmail: 'Mail: hans@example.com bitte',
  bareEmailUnderscore: 'Mail: hans_meier@example.com bitte',
  bareEmailFlankUnder: 'hans._a_@example.com',
  bareWww: 'Siehe www.example.com hier',
  bareWwwPath: 'Siehe www.example.com/a/b?x=1 hier',
  bareWwwBracket: 'www.example.com/a[1]',
  bareWwwStar: 'www.example.com/a*b*c',
  bareWwwParens: 'www.example.com/(a)',
  bareUrlBracket: 'https://example.com/a[1]',
  bareUrlParens: 'https://example.com/(a)',
  emailLink: '[Hans](mailto:hans@example.com)',
  wwwHttpsLink: '[www.example.com](https://www.example.com)',
  upperWwwLink: '[WWW.example.com](http://WWW.example.com)',
  unmatchedParenWwwLink: '[www.example.com/a(b](<http://www.example.com/a(b>)',
  emailBeforeDash: '[hans@example.com](mailto:hans@example.com)-',
  emailBeforeUnder: '[hans@example.com](mailto:hans@example.com)_',
  emailAfterWord: 'foo[hans@example.com](mailto:hans@example.com)',
  emailBeforeWord: '[hans@example.com](mailto:hans@example.com)foo',
  bracketAroundWwwLink: '[[www.example.com](http://www.example.com)]',
  wwwLinkBeforeMath: '[www.example.com](http://www.example.com)$x$',
  urlLinkBeforeMath: '[https://example.com](https://example.com)$x$',
  codeEmailLink: '[`hans@example.com`](mailto:hans@example.com)',
  codeWwwLink: '[`www.example.com`](http://www.example.com)',
  boldPartWwwLink: '[www.**example.com**](http://www.example.com)',
  bareEmailTitleLink: '[hans@example.com](mailto:hans@example.com "Mail")',
  bareEmailWithMath: 'Mail: hans@example.com $5 und $x$',
  // Item lines after a line that blocks marked's lazy continuation keep the item indent (spec decision 5).
  itemHashtagCont: '- #tag\n  weiter',
  itemHashtagHardBreak: '- #tag  \n  b',
  olHashtagCont: '1. #tag\n   b',
  nestedHashtagCont: '- a\n  - #tag\n    weiter',
  // Ordered lists keep start 0 and the `)` delimiter on both marked and stock paths (spec decision 7).
  olZero: '0. a\n1. b',
  olParen: '1) a\n2) b',
  olParenNested: '1) a\n   1) b',
  olParenMath: '1) a\n   $$\n   x\n   $$',
  olZeroParen: '0) a\n1) b',
  olParenWide: '9) a\n10) b\n    $$\n    x\n    $$',
  olZeroStockTask: '0. \\[ \\] a\n1. b',
  olParenStockTask: '1) \\[ \\] a\n2) b',
  // Link definition tightly followed by an image (or other inline node that cannot start a title).
  linkDefBeforeImage: '[r]: https://x.ch\n![x](a.png)',
  linkDefBeforeMath: '[r]: https://x.ch\n$x$',
  // Lone &nbsp; paragraph between two lists keeps the lists separate.
  nbspBetweenLists: '- a\n\n&nbsp;\n\n- b',
  nbspBetweenOrderedLists: '1. a\n\n&nbsp;\n\n1. b',
  nbspBetweenCheckboxLists: '- [x]\n\n&nbsp;\n\n- b',
  nbspBetweenOpenCheckboxLists: '- [ ]\n\n&nbsp;\n\n- b',
  // Tabellen-Ausrichtung (:---, :---:, ---:) überlebt Laden und Speichern unverändert.
  tableAligned: '| A   | B   | C   |\n| :--- | :---: | ---: |\n| 1   | 2   | 3   |',
  // Emoji shortcodes render as inline emoji atoms and always save back as `:shortcode:`.
  emojiShortcodes: 'Fertig :white_check_mark: und los :rocket: mit :+1: und :smile::tada:',
  emojiShortcodeMarked: '**Wichtig :warning: bitte** und [:rocket: Start](https://example.com)',
  emojiShortcodeLiterals: 'Zeit 12:30:00, :nope:, std::vector, `:smile:` und https://example.com/:rocket:/ok',
  // Mermaid diagrams render via NodeView in the editor while keeping exact fence casing and source.
  mermaidCapitalLang: '```Mermaid\ngraph TD\n  A --> B\n```',
  mermaidEmpty: '```mermaid\n\n```',
  mermaidInvalid: '```mermaid\nnot valid %%%\n```',
  mermaidInCallout: '> [!NOTE]\n> ```mermaid\n> sequenceDiagram\n>   A->>B: Hallo\n> ```'
}

// Bracket layouts that must also stay exact over three saves.
const BRACKET_CASES = Object.entries(CASES).filter(([name]) => /^bracket/.test(name))

// Erlaubte Normalisierung: <url> wird zur nackten URL.
const NORMALISED: Record<string, [string, string]> = {
  autolink: ['<https://x.ch>', 'https://x.ch'],
  // Escapes and entities that are not needed are dropped (meaning unchanged): files saved
  // before minimal escaping read back as typed.
  damagedArrow: ['A -&gt; B &lt; C &amp; D', 'A -> B < C & D'],
  damagedPath: ['C:\\\\Users und a\\_b\\_c', 'C:\\Users und a_b_c'],
  // Bracket escapes are kept as written (like `\$`, `\(`).
  unneededEscapes: ['x \\~y\\~ \\[\\[Note\\]\\] 5 \\* 3', 'x ~y~ \\[\\[Note\\]\\] 5 * 3'],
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
  // Leading whitespace of continuation lines is dropped on the first save, then stable.
  footnoteItemDeepIndent: ['- [^1]: x\n    weiter', '- [^1]: x\nweiter'],
  footnoteItemTabIndent: ['- [^1]: x\n\tweiter', '- [^1]: x\nweiter'],
  // Callouts save like stock blockquotes in these layouts: a lazy line gets `> `, a quote
  // right under a paragraph gets a blank line, `>x` gets its space.
  calloutLazyLine: ['> [!NOTE]\n> a\nlazy', '> [!NOTE]\n> a\n> lazy'],
  calloutUnderParagraph: ['Text\n> [!NOTE]\n> x', 'Text\n\n> [!NOTE]\n> x'],
  calloutNoSpace: ['>[!NOTE]\n>x', '> [!NOTE]\n> x'],
  // Like plain quotes: a run of blank or whitespace-only `>` lines in a callout becomes one `>`.
  calloutBlankRun: ['> [!NOTE]\n> x\n>\n>\n> y', '> [!NOTE]\n> x\n>\n> y'],
  calloutWhitespaceLine: ['> [!NOTE]\n> x\n>   \n> y', '> [!NOTE]\n> x\n>\n> y'],
  // Stock list item behaviour (like mathBlockLooseInItem): the blank line before the callout goes.
  calloutLooseInItem: ['- a\n\n  > [!TIP] T', '- a\n  > [!TIP] T'],
  // A table in a callout gets the usual table padding, nothing else.
  calloutTablePadding: ['> [!NOTE] T\n> | a | b |\n> | - | - |\n> | 1 | 2 |', '> [!NOTE] T\n> | a   | b   |\n> | --- | --- |\n> | 1   | 2   |'],
  // Same as stock list items and quotes (`- a\n\n  > q`): the blank line before a block formula
  // inside a list item is dropped, a tight one inside a quote gets a `>` line.
  mathBlockLooseInItem: ['- a\n\n  $$\n  x\n  $$', '- a\n  $$\n  x\n  $$'],
  // Same for text after a raw HTML block that starts an item (marked reads the text as item text).
  itemFirstCommentLooseText: ['- <!-- c -->\n\n  text', '- <!-- c -->\n  text'],
  // A table that starts an item stays in it (table padding is an accepted normalisation).
  itemFirstTable: ['- | a |\n  | - |\n  | 1 |', '- | a   |\n  | --- |\n  | 1   |'],
  // Like stock item text (`- a\n  c` → `- a\nc`): the first lines of an item lose their indent.
  mathBlockFirstInItemIndented: ['- $$\n  x\n  $$', '- $$\nx\n$$'],
  // Ordered items behave like bullet items (ruling 5 for loose items), with marker-width indent.
  olLooseMath: ['1. Berechne:\n\n   $$\n   x = 2\n   $$\n\n2. Weiter', '1. Berechne:\n   $$\n   x = 2\n   $$\n2. Weiter'],
  olLooseFence: ['1. Code:\n\n   ```js\n   const a = 1\n   ```\n\n2. Weiter', '1. Code:\n   ```js\n   const a = 1\n   ```\n2. Weiter'],
  olFirstMathIndented: ['1. $$\n   x\n   $$', '1. $$\nx\n$$'],
  // As before the ordered list fix: a checkbox or a block marker that starts an ordered item is text.
  olTask: ['1. [ ] a', '1. \\[ \\] a'],
  olTaskChecked: ['3. [x] erledigt\n4. offen', '3. \\[x\\] erledigt\n4. offen'],
  olTaskNested: ['1. a\n   1. [ ] b', '1. a\n   1. \\[ \\] b'],
  olRuleFirst: ['1. ---', '1. \\---'],
  olStarRuleItem: ['1. a\n2. ***', '1. a\n2. \\*\\*\\*'],
  olQuoteFirst: ['1. > q', '1. \\> q'],
  // Lists that take the stock path for one such item: code and formulas in the other items keep
  // their content (the stock tokenizer strips one space too few from continuation lines).
  olStockPathFence: ['1. [ ] a\n2. b\n   ```js\n   x\n   ```', '1. \\[ \\] a\n2. b\n   ```js\n   x\n   ```'],
  olStockPathMath: ['1. [ ] a\n2. b\n   $$\n   x\n   $$', '1. \\[ \\] a\n2. b\n   $$\n   x\n   $$'],
  // (olStockPathWide moved to CASES as olWideFirstHeading: a heading no longer takes the stock path.)
  olStockPathWideTask: ['9. [ ] a\n10. b\n    ```\n    x\n    ```', '9. \\[ \\] a\n10. b\n    ```\n    x\n    ```'],
  // Item text lines lose their indent like stock item text (mathBlockFirstInItemIndented).
  olStockPathText: ['1. [ ] a\n   weiter\n2. b', '1. \\[ \\] a\nweiter\n2. b'],
  // Blank lines between ordered items: the list stays one list, numbered on.
  olBlankLines: ['1. a\n2. b\n\n\n1. c', '1. a\n2. b\n3. c'],
  mathBlockTightInQuote:['> $$\n> x\n> $$\n> weiter', '> $$\n> x\n> $$\n>\n> weiter'],
  // A lone checkbox ending a nested list right before another one (see MERGING_LISTS).
  bracketCheckboxNestedBeforeList: ['- a\n  - [x]\n\n  * c', '- a\n  - \\[x]\n  - c'],
  // An ordered item's checkbox loads as text; it keeps the escapes `olTaskLike` pins (same JSON).
  bracketsOrderedTask: ['1. [ ] a', '1. \\[ \\] a'],
  // A setext heading in an item saves as ATX (accepted setext → ATX normalisation).
  itemSetext: ['- a\n  ---', '- ## a'],
  itemSetextEq: ['- a\n  ===', '- # a'],
  // A heading never writes a raw newline: the lines of a multi-line setext heading join with a space.
  itemSetextTwoLines: ['- a\n  b\n  ---', '- ## a b'],
  olSetextTwoLines: ['1. a\n   b\n   ===', '1. # a b'],
  setextTwoLines: ['a\nb\n---', '## a b'],
  // Same JSON as the tight form (like itemFirstCommentLooseText): the blank line after the heading goes.
  itemFirstHeadingLooseText: ['- ## H\n\n  text', '- ## H\n  text'],
  // CommonMark reads `- ---` as one thematic break, not as an item (marked does the same).
  itemOnlyRule: ['- ---', '---'],
  // A used reference saves inline (accepted reference → inline normalisation), the definition stays.
  linkDefUsed: ['Quelle [1]\n\n[1]: https://x.ch', 'Quelle [1](https://x.ch)\n\n[1]: https://x.ch'],
  linkDefUsedCollapsed: ['[r][] und [x][R]\n\n[r]: https://x.ch', '[r](https://x.ch) und [x](https://x.ch)\n\n[r]: https://x.ch'],
  // Angle-bracket e-mail normalises to bare e-mail (same as <url>, spec decision 4).
  angleEmail: ['Mail an <hans@example.com>', 'Mail an hans@example.com']
}

// Adjacent bullet lists merge on save (all bullets are written `-`); the blank line between them
// goes on the second save (stock list behaviour). A lone checkbox ending the first list keeps an
// escape, so it never turns into an empty task. [input, form from the second save on].
const MERGING_LISTS: [string, string][] = [
  ['- [x]\n\n* c', '- \\[x]\n- c'],
  ['* a\n* [ ]\n\n- c', '- a\n- \\[ ]\n- c'],
  ['- a\n\n* c', '- a\n- c']
]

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

  it('bracket cases stay exact over three saves', () => {
    expect(BRACKET_CASES.length).toBeGreaterThan(10)
    for (const [name, md] of BRACKET_CASES) {
      let out = md
      for (let i = 0; i < 3; i++) out = roundTrip(out).trim()
      expect(out, name).toBe(md)
    }
  })

  it('typed brackets save bare or with the one escape they need, and read back as the same text', () => {
    const para = (text: string): object => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const item = (list: string, text: string): object => ({ type: list, content: [{ type: 'listItem', content: [para(text)] }] })
    const cases: [object, string][] = [
      [para('[1] und a[i] und [Option]'), '[1] und a[i] und [Option]'],
      [para('[a](b)'), '[a\\](b)'],
      [para('a[b](c)'), 'a[b\\](c)'],
      [para('[a][b] und [c][]'), '[a\\][b] und [c\\][]'],
      [para('[a]: b'), '\\[a]: b'],
      [para('Text [^1] kein Verweis'), 'Text \\[^1] kein Verweis'],
      [item('bulletList', '[ ] kein Task'), '- \\[ ] kein Task'],
      [item('orderedList', '[ ] a'), '1. \\[ \\] a'],
      [item('bulletList', '[x]'), '- [x]'],
      // Followed by another item, a lone checkbox would read as a task.
      [{ type: 'bulletList', content: [{ type: 'listItem', content: [para('[x]')] }, { type: 'listItem', content: [para('b')] }] }, '- \\[x]\n- b']
    ]
    for (const [block, md] of cases) {
      const doc = { type: 'doc', content: [block] }
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent(doc)
      const typed = withoutKeptEscapes(ed.getJSON())
      const saved = ed.getMarkdown().trim()
      expect(saved).toBe(md)
      ed.commands.setContent(saved, { contentType: 'markdown' })
      expect(withoutKeptEscapes(ed.getJSON()), md).toEqual(typed)
      ed.destroy()
    }
  })

  it('an item that starts with a definition loads as a valid document and keeps every character', () => {
    const counts = (s: string): Map<string, number> => {
      const m = new Map<string, number>()
      for (const c of s.replace(/\s/g, '')) m.set(c, (m.get(c) ?? 0) + 1)
      return m
    }
    for (const md of ['- [r]: https://x.ch\n  text', '1. [r]: https://x.ch\n   text', '- [r]: https://x.ch\n  text\n- b', '- [ ] [r]: https://x.ch\n  text']) {
      let out = md
      for (let i = 0; i < 3; i++) {
        const ed = mountEditor(out)
        expect(() => ed.state.doc.check(), out).not.toThrow()
        out = ed.getMarkdown()
        ed.destroy()
      }
      const after = counts(out)
      for (const [c, n] of counts(md)) expect((after.get(c) ?? 0) >= n, `${JSON.stringify(md)} -> ${JSON.stringify(out)} lost ${c}`).toBe(true)
    }
  })

  it('typed brackets that match a kept definition label stay text over three saves', () => {
    const defText = '[r]: https://x.ch\n[Two  Words]: https://y.ch\n[**b**]: https://z.ch'
    const def = { type: 'rawBlock', attrs: { kind: 'definition' }, content: [{ type: 'text', text: defText }] }
    const t = (text: string, mark?: string): object => (mark ? { type: 'text', text, marks: [{ type: mark }] } : { type: 'text', text })
    // [paragraph content, first save of the paragraph]: only the matching pair gets its `[` escaped.
    const paras: [object[], string][] = [
      [[t('Siehe [r] hier')], 'Siehe \\[r] hier'],
      [[t('Siehe [R] hier')], 'Siehe \\[R] hier'],
      [[t('[r] und [Option]')], '\\[r] und [Option]'],
      [[t('[r][] und [x][r]')], '\\[r\\][] und [x\\]\\[r]'],
      [[t('[two words] und [TWO\twords]')], '\\[two words] und \\[TWO\twords]'],
      [[t('[ r ]')], '\\[ r ]'],
      // A label spanning marks (`[**b**]`) is caught by the re-parse safety net (all brackets escaped).
      [[t('a ['), t('b', 'bold'), t('] b')], 'a \\[**b**\\] b']
    ]
    for (const [content, first] of paras) {
      const doc = { type: 'doc', content: [{ type: 'paragraph', content }, def] }
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent(doc)
      const typed = withoutKeptEscapes(ed.getJSON())
      let saved = ''
      for (let i = 0; i < 3; i++) {
        saved = ed.getMarkdown()
        if (i === 0) expect(saved.trim()).toBe(first + '\n\n' + defText)
        ed.commands.setContent(saved, { contentType: 'markdown' })
        expect(withoutKeptEscapes(ed.getJSON()), saved).toEqual(typed)
      }
      expect(saved.trimEnd().endsWith('\n\n' + defText), saved).toBe(true)
      ed.destroy()
    }
  })

  it('a checkbox-like item start before a marked run stays a bullet item over three saves', () => {
    const t = (text: string, mark?: string): object => (mark ? { type: 'text', text, marks: [{ type: mark }] } : { type: 'text', text })
    for (const kids of [
      [t('[ ]'), t(' a', 'bold')],
      [t('[x]'), t(' done', 'italic')],
      [t('[ ]'), t(' a', 'code')]
    ]) {
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: kids }] }] }] })
      const text = ed.getText()
      for (let i = 0; i < 3; i++) {
        const md = ed.getMarkdown()
        ed.commands.setContent(md, { contentType: 'markdown' })
        expect(ed.getJSON().content?.[0]?.type, md).toBe('bulletList')
        expect(ed.getText(), md).toBe(text)
      }
      ed.destroy()
    }
  })

  it('adjacent bullet lists merge into a stable form by the second save', () => {
    for (const [md, stable] of MERGING_LISTS) {
      const once = roundTrip(md)
      const twice = roundTrip(once).trim()
      expect(twice, `${md} -> ${once}`).toBe(stable)
      expect(roundTrip(twice).trim()).toBe(stable)
    }
  })

  it('a lone checkbox ending a list before another list keeps its text over three saves', () => {
    const list = (...texts: string[]): object => ({
      type: 'bulletList',
      content: texts.map((text) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }))
    })
    const nested = { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, list('[x]'), list('c')] }] }
    // One empty paragraph between the lists writes nothing (they still merge); two write `&nbsp;`.
    const empty = { type: 'paragraph' }
    for (const content of [[list('[ ]'), list('c')], [list('a', '[x]'), list('c')], [nested], [list('[x]'), empty, list('c')], [list('[x]'), empty, empty, list('c')]]) {
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent({ type: 'doc', content })
      const text = ed.getText().replace(/\s+/g, '')
      for (let i = 0; i < 3; i++) {
        const md = ed.getMarkdown()
        ed.commands.setContent(md, { contentType: 'markdown' })
        expect(JSON.stringify(ed.getJSON()), md).not.toContain('task')
        expect(ed.getText().replace(/\s+/g, ''), md).toBe(text)
      }
      ed.destroy()
    }
  })

  it('bracket layouts never lose a character over three saves', () => {
    const counts = (s: string): Map<string, number> => {
      const m = new Map<string, number>()
      // `*` / `+` bullets are written `-` (accepted normalisation).
      for (const c of s.replace(/^(\s*)[*+] /gm, '$1- ').replace(/[\s\\]/g, '')) m.set(c, (m.get(c) ?? 0) + 1)
      return m
    }
    const layouts = [
      ...BRACKET_CASES.map(([, md]) => md),
      'Text [a]\n\nmehr [b] [c]',
      '[a]: b\n\nText [a]',
      '[r]: https://x.ch',
      'a\n\n[1]: https://x.ch "T"\n[2]: https://y.ch',
      '- a\n\n  [r]: https://x.ch',
      'Quelle [1]\n\n[1]: https://x.ch',
      '[r]: https://x.ch\n[R]: https://y.ch\n\n[r] und [R]',
      '- [r]: https://x.ch\n- b',
      '> a\n>\n> [r]: https://x.ch\n\n[r]',
      '[r]: https://x.ch\nText',
      '[^1]: x\n[r]: https://x.ch',
      '- [ ] [ ] a',
      '- [x] [x] b',
      '- a\n  - [ ] b [c]',
      '> [a] und [b](c)',
      '[a][] und [b][c]',
      'Text\n[a]: b',
      '- \\[x] a\n  [b]: c',
      '**[a]**: b',
      '\\[*a*]: b',
      '[`a`](b)',
      '[a]\\\nb',
      '1. a [b]\n2. [ ] c',
      '- [x]\n\n* c',
      '* a\n* [ ]\n\n- c',
      '- a\n  - [x]\n\n  * c',
      '- a\n  - [x]\n\n* c',
      '- [ ]\n\n1. c',
      '- [x]\n\nText\n\n* c',
      '- a\n  - [x]\n\n- b',
      '- a\n\n  - [x]\n- b'
    ]
    for (const md of layouts) {
      let out = md
      for (let i = 0; i < 3; i++) out = roundTrip(out)
      const after = counts(out)
      for (const [c, n] of counts(md)) expect((after.get(c) ?? 0) >= n, `${JSON.stringify(md)} -> ${JSON.stringify(out)} lost ${c}`).toBe(true)
    }
  }, 30_000) // many documents, three saves each

  it('ordered lists never lose a character over three saves', () => {
    // Escapes and the numbering may change, `~~~` fences become ````` (stock); every other character stays.
    const counts = (s: string): Map<string, number> => {
      const m = new Map<string, number>()
      for (const c of s.replace(/[\s\\\d]/g, '').replace(/~/g, '`')) m.set(c, (m.get(c) ?? 0) + 1)
      return m
    }
    const layouts = [
      // Setext → ATX turns underline characters into `#`: those inputs are counted against their
      // ATX form in the heading and rule test below.
      ...[...Object.values(CASES), ...Object.entries(NORMALISED).filter(([name]) => !/Setext/.test(name)).map(([, [md]]) => md)].filter((md) => /^ *\d+[.)] /m.test(md)),
      '1. a\n   ```\n   x\n   ```\n2. b',
      '1. ~~~\n   x\n   ~~~',
      '1. - a\n   - b',
      '1. 2. x',
      '1. <div>x</div>',
      '1. ***',
      // A rule after item text keeps its blank line, so it never turns into a setext underline.
      '1. a\n\n   ---',
      '1. a\n   - b\n\n     ---',
      '1. # H\n2. ## I\n   text',
      '1. [x] a\n   b\n2. c',
      '1. # H\n   text',
      '1. a\n\n\n2. b'
    ]
    expect(layouts.length).toBeGreaterThan(20)
    for (const md of layouts) {
      let out = md
      for (let i = 0; i < 3; i++) out = roundTrip(out)
      const after = counts(out)
      for (const [c, n] of counts(md)) expect((after.get(c) ?? 0) >= n, `${JSON.stringify(md)} -> ${JSON.stringify(out)} lost ${c}`).toBe(true)
    }
  }, 30_000) // many documents, three saves each

  it('list items with headings and rules never lose a character over three saves', () => {
    // `*` / `+` bullets are written `-`, `***` rules `---` (stock); escapes may change.
    const counts = (s: string): Map<string, number> => {
      const m = new Map<string, number>()
      for (const c of s.replace(/^(\s*)[*+] /gm, '$1- ').replace(/\*\*\*/g, '---').replace(/[\s\\]/g, '')) m.set(c, (m.get(c) ?? 0) + 1)
      return m
    }
    // [input, the same document with a setext underline written as ATX (accepted normalisation)].
    const layouts: [string, string][] = [
      // An accepted normalisation is the base of its input (`- ---` is a thematic break).
      ...[...Object.values(CASES).map((md): [string, string] => [md, md]), ...Object.values(NORMALISED)].filter(
        ([md]) => /^ *(?:[-*+]|\d+[.)]) /m.test(md) && /#|---|===/.test(md)
      ),
      ['- a\n  ---', '- ## a'],
      ['- a\n  ===', '- # a'],
      ['1. a\n   ---', '1. ## a'],
      ['- a\n  - b\n    ---', '- a\n  - ## b'],
      ['- a\n\n  b\n  ---', '- a\n\n  ## b'],
      ['- a\n  ***', '- a\n  ***'],
      ['- a\n\n  b\n\n  ---', '- a\n\n  b\n\n  ---'],
      ['- # H\n\n  ---', '- # H\n\n  ---'],
      ['- a\n  - # b\n  - c', '- a\n  - # b\n  - c'],
      ['- ## H\n  text\n- ### I', '- ## H\n  text\n- ### I'],
      ['- [ ] a\n\n  ---', '- [ ] a\n\n  ---']
    ]
    expect(layouts.length).toBeGreaterThan(15)
    for (const [md, base] of layouts) {
      let out = md
      for (let i = 0; i < 3; i++) out = roundTrip(out)
      const after = counts(out)
      for (const [c, n] of counts(base)) expect((after.get(c) ?? 0) >= n, `${JSON.stringify(md)} -> ${JSON.stringify(out)} lost ${c}`).toBe(true)
    }
  }, 30_000) // many documents, three saves each

  it('a multi-line setext heading in an item keeps the item and its list together', () => {
    const load = (md: string): unknown => {
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent(md, { contentType: 'markdown' })
      const json = ed.getJSON()
      ed.destroy()
      return json
    }
    const lists = (json: unknown): string[] => ((json as Json).content ?? []).map((n) => n.type ?? '').filter((t) => /List$/.test(t))
    for (const [md, items] of [
      ['- a\n  b\n  ---', 1],
      ['- x\n- a\n  b\n  ---\n- c', 3],
      ['1. a\n   b\n   ---', 1],
      ['- x\n- a\n  b\n  ===\n- c', 3],
      ['1. x\n2. a\n   b\n   ---\n3. c', 3]
    ] as const) {
      const two = roundTrip(roundTrip(md))
      const three = roundTrip(two)
      expect(load(three), md).toEqual(load(two))
      const json = load(three) as Json
      expect(lists(json), md).toHaveLength(1)
      expect(json.content![0].content, md).toHaveLength(items)
      expect(three, md).toContain('a b')
    }
  })

  it('list items with formulas and fences stay the same over three saves', () => {
    const lists = [...Object.entries(CASES), ...Object.entries(NORMALISED).map(([k, [md]]) => [k, md] as const)]
      .filter(([name]) => /^(ol|mathBlock|itemFirst|nested|genderStars)/.test(name))
      .map(([, md]) => md)
    expect(lists.length).toBeGreaterThan(8)
    for (const md of lists) {
      const once = roundTrip(md)
      expect(roundTrip(roundTrip(once)), JSON.stringify(md)).toBe(once)
    }
  }, 30_000) // many documents, three saves each

  it('item lines after a lazy-continuation blocker and footnote+table items settle without losing characters', () => {
    const counts = (s: string): Map<string, number> => {
      const m = new Map<string, number>()
      for (const c of s.replace(/[\s\\]/g, '')) m.set(c, (m.get(c) ?? 0) + 1)
      return m
    }
    const layouts = [
      '- #tag\n  weiter',
      '- #tag  \n  b',
      '1. #tag\n   b',
      '- #tag\n  zwei\n  drei',
      '- ```x\n  b',
      '- ```a`b\n  b',
      '- a\n  xx#tag\n  yy',
      '- item\n  [^1]: x\n  weiter',
      '- item\n  [^1]: x\n  | a |\n  | - |\n  | 1 |',
      '- item\n  [^1]: x\n\n  | a |\n  | - |\n  | 1 |',
      '1. item\n   [^1]: x\n   | a |\n   | - |\n   | 1 |'
    ]
    for (const md of layouts) {
      const s1 = roundTrip(md)
      const s2 = roundTrip(s1)
      const s3 = roundTrip(s2)
      expect(s3, `layout ${JSON.stringify(md)}\ns1=${JSON.stringify(s1)}\ns2=${JSON.stringify(s2)}\ns3=${JSON.stringify(s3)}`).toBe(s2)
      const after = counts(s3)
      for (const [c, n] of counts(md)) expect((after.get(c) ?? 0) >= n, `${JSON.stringify(md)} -> ${JSON.stringify(s3)} lost ${c}`).toBe(true)
    }
  })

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

  it('link definitions before inline nodes and &nbsp; between lists stay exact over three saves', () => {
    for (const md of [
      '[r]: https://x.ch\n![x](a.png)',
      '[r]: https://x.ch\n![x](a.png) text',
      '[r]: https://x.ch\n$x$',
      '- a\n\n&nbsp;\n\n- b',
      '1. a\n\n&nbsp;\n\n1. b'
    ]) {
      let out = md
      for (let i = 0; i < 3; i++) out = roundTrip(out).trim()
      expect(out, md).toBe(md)
    }
  })

  it('bare link edge cases stay stable over three saves with exact href and no backslash growth', () => {
    const firstLink = (ed: Editor): { href?: string; text?: string } | null => {
      let found: { href?: string; text?: string } | null = null
      ed.state.doc.descendants((n) => {
        if (found || !n.isText) return
        const m = n.marks.find((x) => x.type.name === 'link')
        if (m) found = { href: m.attrs.href, text: n.text }
      })
      return found
    }
    const cases: [string, string][] = [
      ['www.example.com/a[1]', 'http://www.example.com/a[1]'],
      ['www.example.com/a*b*c', 'http://www.example.com/a*b*c'],
      ['www.example.com/a==b==c', 'http://www.example.com/a==b==c'],
      ['hans._a_@example.com', 'mailto:hans._a_@example.com'],
      ['[WWW.example.com](http://WWW.example.com)', 'http://WWW.example.com'],
      ['[www.example.com/a(b](<http://www.example.com/a(b>)', 'http://www.example.com/a(b'],
      ['www.example.com/(a)', 'http://www.example.com/(a)'],
      ['[hans@example.com](mailto:hans@example.com)-', 'mailto:hans@example.com'],
      ['[hans@example.com](mailto:hans@example.com)_', 'mailto:hans@example.com'],
      ['foo[hans@example.com](mailto:hans@example.com)', 'mailto:hans@example.com'],
      ['[hans@example.com](mailto:hans@example.com)foo', 'mailto:hans@example.com'],
      ['[[www.example.com](http://www.example.com)]', 'http://www.example.com'],
      ['[www.example.com](http://www.example.com)$x$', 'http://www.example.com'],
      ['[https://example.com](https://example.com)$x$', 'https://example.com'],
      ['[`hans@example.com`](mailto:hans@example.com)', 'mailto:hans@example.com'],
      ['[`www.example.com`](http://www.example.com)', 'http://www.example.com'],
      ['[www.**example.com**](http://www.example.com)', 'http://www.example.com'],
      ['https://example.com/a[1]', 'https://example.com/a[1]'],
      ['https://example.com/(a)', 'https://example.com/(a)'],
      ['www.example.com/a[1]\n\n[1]: https://x.ch', 'http://www.example.com/a[1]'],
      ['https://example.com/a[1]\n\n[1]: https://x.ch', 'https://example.com/a[1]']
    ]
    for (const [md, href] of cases) {
      const s1 = roundTrip(md).trim()
      const s2 = roundTrip(s1).trim()
      const s3 = roundTrip(s2).trim()
      expect(s3, `${md} -> ${s1} -> ${s2} -> ${s3}`).toBe(s2)
      const ed = mountEditor(s3)
      expect(firstLink(ed)?.href, `${md} -> ${s3}`).toBe(href)
      ed.destroy()
    }
  })

  it('a list item paragraph starting with 3 leading spaces keeps the next line inside the item', () => {
    for (const listType of ['bulletList', 'orderedList'] as const) {
      const ed = new Editor({ extensions: createExtensions() })
      ed.commands.setContent({
        type: 'doc',
        content: [
          {
            type: listType,
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '   a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] }]
              }
            ]
          }
        ]
      })
      const saved = ed.getMarkdown()
      ed.commands.setContent(saved, { contentType: 'markdown' })
      expect(ed.state.doc.firstChild!.type.name, saved).toBe(listType)
      expect(ed.state.doc.firstChild!.childCount, saved).toBe(1)
      expect(ed.state.doc.firstChild!.firstChild!.textContent, saved).toContain('b')
      ed.destroy()
    }
  })

  it('a heading JSON with a newline or hard break serialises as one line', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'a\nb' }] }] })
    expect(ed.getMarkdown().trim()).toBe('# a b')
    ed.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'a\r\nb' }] }] })
    expect(ed.getMarkdown().trim()).toBe('# a b')
    ed.commands.setContent({
      type: 'doc',
      content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] }]
    })
    expect(ed.getMarkdown().trim()).toBe('## a b')
    ed.destroy()
  })

  it('orderedList delimiter renders data-delimiter only for ) and survives HTML round-trip', () => {
    const paren = mountEditor('0) a\n1) b')
    const html = paren.getHTML()
    expect(html).toContain('start="0"')
    expect(html).toContain('data-delimiter=")"')
    paren.commands.setContent(html)
    expect(paren.getMarkdown().trim()).toBe('0) a\n1) b')
    paren.destroy()

    const dot = mountEditor('1. a\n2. b')
    expect(dot.getHTML()).not.toContain('data-delimiter')
    dot.destroy()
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
    return new Editor({ extensions: [StarterKit.configure({ underline: false, link: false, strike: false, blockquote: false, orderedList: false, listItem: false }), ...exts] })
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
    // Block formulas may join tightly with a paragraph or heading, which the stock document cannot either.
    // Link definitions may join tightly with neighbours and &nbsp; between lists stays, which the stock document cannot.
    const plain = Object.values(CASES).filter(
      (md) => !md.includes('<') && !md.includes('[^') && !/(^|\n)\$\$\n/.test(md) && !/^#.*\n\[/m.test(md) && !/(^|\n)\[[^\]\n]+\]:.*\n\S/.test(md) && !md.includes('&nbsp;')
    )
    for (const md of [...plain, plain.join('\n\n'), 'a\n\n&nbsp;\n\n&nbsp;\n\nb']) {
      expect(save(new Editor({ extensions: createExtensions() }), md)).toBe(save(stockEditor(), md))
    }
  }, 30_000) // two editors per case and one joined document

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
    // Dollars: formulas, prices, escapes, `$$` lines.
    '$x$ $5 and $10 $$y$$ a$b$c',
    '$a $b$ c$',
    '\\$x$ \\$ $ \\',
    'Preis: $5',
    '$$',
    '$',
    '$$\nx\n$$',
    'Text\n$$\nx\n$$\nweiter',
    '$x$5 $ x$ $x $',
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
    '[ ] a',
    '[x] b [a]: c',
    '[a] [b] [a][] ![x] [^',
    '[a]: b\n[c]: d',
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
    afterImage: (s) => [t('x'), { type: 'image', attrs: { src: 'a.png', alt: 'b' } }, t(s)],
    beforeMath: (s) => [t(s), { type: 'inlineMath', attrs: { latex: 'x', delim: '$' } }],
    afterMath: (s) => [{ type: 'inlineMath', attrs: { latex: 'x', delim: '$$' } }, t(s)],
    aroundMath: (s) => [t(s), { type: 'inlineMath', attrs: { latex: 'x', delim: '$' } }, t(s)]
  }

  // A formula's delimiter may switch to `$$` where `$` would not read back (`$x$5`): same formula.
  const plain = (ed: Editor): unknown => JSON.parse(JSON.stringify(withoutKeptEscapes(ed.getJSON())).replace(/,"delim":"\$\$?"/g, ''))

  for (const [layout, wrap] of Object.entries(LAYOUTS)) {
    it(`reads back the same text (${layout})`, () => {
      // One editor per layout: cheaper than an editor per text.
      const ed = new Editor({ extensions: createExtensions() })
      for (const s of TEXTS) {
        for (const [edge, kids] of Object.entries(EDGES)) {
          const isHeading = layout === 'heading' || layout === 'cell' || layout === 'calloutTitle'
          if (isHeading && (s.includes('\n') || edge.endsWith('Break'))) continue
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

  it('escapes all brackets of a block when the bare form re-parses differently', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent('Text [1] hier\n\nUnd [2]', { contentType: 'markdown' })
    const manager = ed.markdown as unknown as { parse: (md: string) => unknown }
    const parse = manager.parse.bind(manager)
    let calls = 0
    // Only the first block's bare render reads back differently (a link appears).
    manager.parse = (md: string) => {
      calls++
      const text = { type: 'text', text: 'x', ...(md.includes('Text [') ? { marks: [{ type: 'link', attrs: { href: 'a' } }] } : {}) }
      return { type: 'doc', content: [{ type: 'paragraph', content: [text] }] }
    }
    expect(ed.getMarkdown().trim()).toBe('Text \\[1\\] hier\n\nUnd [2]')
    expect(calls).toBe(4)
    manager.parse = parse
    ed.destroy()
  })

  it('re-parses an item start in its list, so container forms are caught', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent('- Text [1]\n- b', { contentType: 'markdown' })
    const manager = ed.markdown as unknown as { parse: (md: string) => unknown }
    const parse = manager.parse.bind(manager)
    // Only the list render (`- Text [1]`, not the paragraph alone) reads back differently.
    manager.parse = (md: string) => {
      const type = md.includes('- Text [1]') ? 'taskList' : 'bulletList'
      return { type: 'doc', content: [{ type, content: [] }] }
    }
    expect(ed.getMarkdown().trim()).toBe('- Text \\[1\\]\n- b')
    manager.parse = parse
    ed.destroy()
  })

  it('re-parses a last item with the first item of a list right after its own', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent('- Text [1]\n\n* b', { contentType: 'markdown' })
    const manager = ed.markdown as unknown as { parse: (md: string) => unknown }
    const parse = manager.parse.bind(manager)
    // Only a render that also holds the next list (they merge) reads back differently.
    manager.parse = (md: string) => {
      const type = md.includes('Text [1]') && md.includes('\n\n- b') ? 'taskList' : 'bulletList'
      return { type: 'doc', content: [{ type, content: [] }] }
    }
    expect(ed.getMarkdown().trim()).toBe('- Text \\[1\\]\n\n- b')
    manager.parse = parse
    ed.destroy()
  })

  it('keeps all bracket escapes and still saves when the bracket re-parse throws', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent('Text [1] hier', { contentType: 'markdown' })
    const manager = ed.markdown as unknown as { parse: () => never }
    manager.parse = () => {
      throw new Error('parse failed')
    }
    expect(ed.getMarkdown().trim()).toBe('Text \\[1\\] hier')
    ed.destroy()
  })

  it('drops escapes that are not needed, keeps the ones that are', () => {
    expect(roundTrip('\\~\\~x\\~\\~').trim()).toBe('\\~\\~x\\~\\~')
    expect(roundTrip('\\*nicht fett\\*').trim()).toBe('\\*nicht fett\\*')
    // Bracket escapes from the file are kept as written (spec decision 1).
    expect(roundTrip('\\[\\[Notiz\\]\\]').trim()).toBe('\\[\\[Notiz\\]\\]')
  })
})

describe('Listen mit Überschrift im Editor', () => {
  let editor: Editor | null = null
  afterEach(() => {
    editor?.destroy()
    editor = null
  })
  const key = (ed: Editor, k: string): void => {
    ed.view.someProp('handleKeyDown', (f) => f(ed.view, new KeyboardEvent('keydown', { key: k })))
  }

  it('the heading in an item is editable, Enter and Backspace at the empty first line do not throw', () => {
    const ed = (editor = mountEditor('- # H\n- b'))
    const item = ed.state.doc.firstChild!.firstChild!
    expect(item.type.name).toBe('listItem')
    expect(item.childCount).toBe(2)
    expect(item.child(1).type.name).toBe('heading')
    // Type at the end of the heading: list (1) + item (1) + empty paragraph (2) + heading start (1) + "H".
    const end = 1 + 1 + 2 + 1 + 1
    ed.commands.setTextSelection(end)
    ed.commands.insertContent('i')
    expect(ed.getMarkdown().trim()).toBe('- # Hi\n- b')
    // Into the empty first paragraph: Enter and Backspace there must not throw.
    ed.commands.setTextSelection(3)
    expect(ed.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(() => key(ed, 'Enter')).not.toThrow()
    expect(() => key(ed, 'Backspace')).not.toThrow()
    // Whatever the commands did, the text survives and saves read back the same.
    const md = ed.getMarkdown()
    expect(md).toContain('Hi')
    expect(md).toContain('b')
    expect(roundTrip(md)).toBe(roundTrip(roundTrip(md)))
  })

  for (const md of ['- # H', '1. # H', '- a\n- # H\n- b']) {
    it(`Enter at the heading start adds an empty item above, the heading stays in its item (${JSON.stringify(md)})`, () => {
      const ed = (editor = mountEditor(md))
      let at = -1
      ed.state.doc.descendants((n, pos) => {
        if (at < 0 && n.type.name === 'heading') at = pos + 1
      })
      ed.commands.setTextSelection(at)
      key(ed, 'Enter')
      const list = ed.state.doc.firstChild!
      const items = md.split('\n').length + 1
      expect(list.childCount).toBe(items)
      const heading = list.child(md.startsWith('- a') ? 2 : 1)
      expect(heading.child(1).type.name).toBe('heading')
      expect(ed.state.selection.$from.parent.type.name).toBe('heading')
      // Save, reload: the same structure, and the next save is the same text.
      const saved = ed.getMarkdown()
      const again = mountEditor(saved)
      try {
        expect(again.getJSON()).toEqual(ed.getJSON())
        expect(again.getMarkdown()).toBe(saved)
      } finally {
        again.destroy()
      }
    })
  }

  it('several empty paragraphs before a heading in an item save like one', () => {
    const ed = (editor = mountEditor('- # H'))
    // Enter in the empty first paragraph (stock split) puts a second empty paragraph before the heading.
    ed.commands.insertContentAt(2, { type: 'paragraph' })
    expect(ed.state.doc.firstChild!.firstChild!.childCount).toBe(3)
    const saved = ed.getMarkdown()
    expect(saved.trim()).toBe('- # H')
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

describe('Formeln im Editor', () => {
  type J = { type: string; text?: string; attrs?: Record<string, unknown>; content?: J[] }
  const types = (ed: Editor): string[] => {
    const out: string[] = []
    ed.state.doc.descendants((n) => {
      out.push(n.type.name)
    })
    return out
  }
  const math = (latex: string, delim = '$'): J => ({ type: 'inlineMath', attrs: { latex, delim } })
  const text = (t: string): J => ({ type: 'text', text: t })
  const docOf = (...kids: J[]): Parameters<Editor['commands']['setContent']>[0] =>
    ({ type: 'doc', content: [{ type: 'paragraph', content: kids }] }) as Parameters<Editor['commands']['setContent']>[0]
  const inline = (ed: Editor): J[] => ((withoutKeptEscapes(ed.getJSON()) as J).content?.[0].content ?? []) as J[]

  it('every editor has its own marked instance: tokenizers do not pile up', () => {
    type Inst = { defaults: { extensions?: { inline?: unknown[]; block?: unknown[] } | null } }
    const inst = (ed: Editor): Inst => (ed.markdown as unknown as { instance: Inst }).instance
    const a = new Editor({ extensions: createExtensions() })
    const b = new Editor({ extensions: createExtensions() })
    expect(inst(a)).not.toBe(inst(b))
    expect(inst(b).defaults.extensions?.inline?.length).toBe(inst(a).defaults.extensions?.inline?.length)
    expect(inst(b).defaults.extensions?.block?.length).toBe(inst(a).defaults.extensions?.block?.length)
    a.destroy()
    b.destroy()
  })

  it('formulas become math nodes, prices stay text', () => {
    const editor = mountEditor('A $x$ B $5 and $10\n\n$$\ny\n$$')
    const t = types(editor)
    expect(t.filter((n) => n === 'inlineMath')).toHaveLength(1)
    expect(t.filter((n) => n === 'blockMath')).toHaveLength(1)
    editor.destroy()
  })

  it('keeps delimiter and source verbatim in attrs', () => {
    const ed = mountEditor('$$ a+b $$ und $c$\n\n$$\n x \n$$')
    const json = ed.getJSON() as J
    expect(json.content?.[0].content?.[0].attrs).toMatchObject({ latex: ' a+b ', delim: '$$' })
    expect(json.content?.[0].content?.[2].attrs).toMatchObject({ latex: 'c', delim: '$' })
    expect(json.content?.[1]).toMatchObject({ type: 'blockMath', attrs: { latex: ' x ', form: 'lines' } })
    ed.destroy()
  })

  it('literal $x$ text saves escaped and reloads as text (preflight C1)', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(docOf(text('Nur $x$ heute, $5 bleibt.')))
    const md = ed.getMarkdown().trim()
    expect(md).toBe('Nur \\$x\\$ heute, $5 bleibt.')
    ed.commands.setContent(md, { contentType: 'markdown' })
    expect(types(ed)).not.toContain('inlineMath')
    ed.destroy()
  })

  it('text right before or between formulas does not break them', () => {
    const ed = new Editor({ extensions: createExtensions() })
    const layouts: J[][] = [
      [text('a$'), math('x')],
      [text('a\\'), math('x')],
      [math('x'), math('y')],
      [math('x'), text('$y$')],
      [text('$'), math('x', '$$'), text('$')],
      [text('$a '), math('x'), text(' b$')]
    ]
    for (const kids of layouts) {
      ed.commands.setContent(docOf(...kids))
      const want = inline(ed)
      const md = ed.getMarkdown()
      ed.commands.setContent(md, { contentType: 'markdown' })
      expect(inline(ed), `${JSON.stringify(kids)} saved as ${JSON.stringify(md)}`).toEqual(want)
    }
    ed.destroy()
  })

  it('a formula followed by a digit saves with $$ so it stays a formula', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(docOf(math('x'), text('5 mal')))
    const md = ed.getMarkdown().trim()
    expect(md).toBe('$$x$$5 mal')
    ed.commands.setContent(md, { contentType: 'markdown' })
    expect(inline(ed)[0]).toMatchObject({ type: 'inlineMath', attrs: { latex: 'x', delim: '$$' } })
    ed.destroy()
  })

  it('a paragraph that starts with $$ lines saves escaped and stays text', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(docOf(text('$$\nx\n$$')))
    const md = ed.getMarkdown().trim()
    expect(md).toBe('\\$$\nx\n$$')
    ed.commands.setContent(md, { contentType: 'markdown' })
    expect(ed.getText()).toBe('$$\nx\n$$')
    expect(types(ed)).not.toContain('blockMath')
    ed.destroy()
  })

  it('reads its own HTML back (copy and paste)', () => {
    const ed = mountEditor('A $$x$$ B\n\n$$\ny\n$$')
    const html = ed.getHTML()
    expect(html).toContain('data-type="inline-math"')
    expect(html).toContain('data-type="block-math"')
    ed.commands.setContent(html)
    expect(ed.getMarkdown().trim()).toBe('A $$x$$ B\n\n$$\ny\n$$')
    ed.commands.setContent('<p><span data-type="inline-math" data-latex="z"></span></p><div data-type="block-math" data-latex="w"></div>')
    expect(ed.getMarkdown().trim()).toBe('$z$\n\n$$\nw\n$$')
    ed.destroy()
  })

  it('a formula inside bold or a link carries the mark', () => {
    const ed = mountEditor('**a $x$** und [$y$](https://x.ch)')
    const kids = inline(ed)
    expect(kids[1]).toMatchObject({ type: 'inlineMath', marks: [{ type: 'bold' }] })
    expect(kids.find((k) => k.attrs?.latex === 'y')).toMatchObject({ marks: [{ type: 'link', attrs: { href: 'https://x.ch' } }] })
    ed.destroy()
  })

  it('a marked formula followed by a digit saves with $$', () => {
    const ed = new Editor({ extensions: createExtensions() })
    ed.commands.setContent(docOf({ ...math('x'), marks: [{ type: 'bold' }] } as J, text('5')))
    expect(ed.getMarkdown().trim()).toBe('**$$x$$**5')
    ed.destroy()
  })

  it('typing $x$ creates a formula, a typed price stays text', () => {
    const ed = mountEditor('')
    const type = (s: string): void => {
      for (const ch of s) {
        const { from, to } = ed.state.selection
        const handled = ed.view.someProp('handleTextInput', (f) => f(ed.view, from, to, ch, () => ed.state.tr.insertText(ch, from, to)))
        if (!handled) ed.view.dispatch(ed.state.tr.insertText(ch, from, to))
      }
    }
    type('Kostet $5 and $10 und $x^2$')
    expect(types(ed).filter((n) => n === 'inlineMath')).toHaveLength(1)
    expect(ed.getMarkdown().trim()).toBe('Kostet $5 and $10 und $x^2$')
    ed.destroy()
  })
})

describe('Befehle über die Befehlsliste', () => {
  const md = 'Erster Absatz mit Wort drin\n\nZweiter Absatz'
  const ctxWithTab = (editor: Editor) =>
    ({ tab: { editor } as unknown as Tab, activeNote: 'A.md', tabCount: 1, canBack: false, canForward: false, autostart: null, app: {} }) as unknown as CommandContext
  const ribbonButton = (root: HTMLElement, id: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button.rb')].find((b) => b.title === tooltip(commandById(id)))!
  const selectWord = (...eds: Editor[]) => { for (const e of eds) e.commands.setTextSelection({ from: 19, to: 23 }) } // "Wort"

  for (const id of ['format.bold', 'format.italic', 'format.strike', 'format.highlight', 'format.code', 'format.h1', 'format.h2', 'format.h3',
    'format.bulletList', 'format.orderedList', 'format.taskList', 'format.quote', 'format.codeBlock', 'insert.hr']) {
    it(`${id} via the registry gives the toolbar's document`, () => {
      const a = mountEditor(md), b = mountEditor(md)
      selectWord(a, b)
      commandById(id).run(ctxWithTab(a))
      const root = document.body.appendChild(document.createElement('div'))
      const ribbon = new Ribbon(root)
      ribbon.setEditor(b)
      ribbonButton(root, id).click()
      expect(a.getMarkdown()).toBe(b.getMarkdown())
      expect(a.getMarkdown()).not.toBe(md)
      expect(roundTrip(a.getMarkdown())).toBe(a.getMarkdown())
      a.destroy(); b.destroy(); root.remove()
    })
  }

  it('bold via the registry writes **Wort**', () => {
    const a = mountEditor(md)
    selectWord(a)
    commandById('format.bold').run(ctxWithTab(a))
    expect(a.getMarkdown()).toContain('Erster Absatz mit **Wort** drin')
    a.destroy()
  })
})

describe('Tabellen bearbeiten: Round-Trip', () => {
  const runCmd = (id: string, ed: ReturnType<typeof mountEditor>): void =>
    commandById(id).run({ tab: { editor: ed } } as Parameters<ReturnType<typeof commandById>['run']>[0])

  it('übernimmt Zeilen-, Spalten- und Ausrichtungsänderungen als sauberes GFM ohne <br>', () => {
    const a = mountEditor('| Name | Wert |\n| :--- | ---: |\n| eins | 10   |')
    // Cursor in Körperzeile 1, Spalte 0 ("eins")
    let pos = -1
    a.state.doc.descendants((n, p) => {
      if (pos < 0 && n.isText && n.text === 'eins') pos = p + 1
    })
    a.commands.setTextSelection(pos)

    runCmd('table.addRowAfter', a)
    runCmd('table.addColumnAfter', a)
    runCmd('table.alignCenter', a)

    const saved = a.getMarkdown()
    expect(saved).not.toContain('<br>')
    expect(saved).toContain('| :----: | --- | ----: |')

    // Spalten- und Zeilenoperationen im geladenen Dokument beibehalten
    expect(roundTrip(saved)).toBe(saved)

    const b = mountEditor(saved)
    let headerB = -1
    b.state.doc.descendants((n, p) => {
      if (headerB < 0 && n.isText && n.text === 'Wert') headerB = p + 1
    })
    b.commands.setTextSelection(headerB)
    runCmd('table.deleteColumn', b)

    const afterDel = b.getMarkdown()
    expect(afterDel).not.toContain('<br>')
    expect(afterDel).not.toContain('Wert')
    expect(roundTrip(afterDel)).toBe(afterDel)

    a.destroy()
    b.destroy()
  })
})

describe('Mermaid-Diagramme im Editor: Round-Trip', () => {
  it('behält ```Mermaid-Schreibweise, ungültigen Quelltext und leere Blöcke beim Mounten unverändert bei', async () => {
    for (const md of [
      '```mermaid\ngraph TD; A-->B\n```',
      '```Mermaid\nsequenceDiagram\n  Alice->>Bob: Hi\n```',
      '```mermaid\ninvalid syntax %%%\n```',
      '```mermaid\n\n```'
    ]) {
      const ed = mountEditor(md)
      await new Promise((r) => setTimeout(r, 10))
      expect(ed.getMarkdown().trim()).toBe(md.trim())
      ed.destroy()
    }
  }, 30_000)
})
