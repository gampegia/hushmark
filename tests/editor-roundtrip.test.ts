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
  htmlThenHtmlTight: '<!-- a -->\n<div>b</div>'
}

// Erlaubte Normalisierung: <url> wird zur nackten URL.
const NORMALISED: Record<string, [string, string]> = {
  autolink: ['<https://x.ch>', 'https://x.ch']
}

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
    })
  }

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
    return new Editor({ extensions: [StarterKit.configure({ underline: false, link: false }), ...exts] })
  }
  const save = (ed: Editor, content: string | object): string => {
    if (typeof content === 'string') ed.commands.setContent(content, { contentType: 'markdown' })
    else ed.commands.setContent(content)
    const out = ed.getMarkdown()
    ed.destroy()
    return out
  }

  it('saves HTML-free documents exactly like the stock StarterKit document', () => {
    const plain = Object.values(CASES).filter((md) => !md.includes('<'))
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
