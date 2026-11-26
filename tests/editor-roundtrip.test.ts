// @vitest-environment happy-dom
// Prüft: Markdown laden -> wieder speichern ergibt denselben Text.
// Schutz davor, dass Editor-Änderungen bestehende Notizen verändern.
import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { createExtensions } from '../src/renderer/src/editor/extensions'

function roundTrip(md: string): string {
  const editor = new Editor({ extensions: createExtensions() })
  editor.commands.setContent(md, { contentType: 'markdown' })
  const out = editor.getMarkdown()
  editor.destroy()
  return out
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
  angleBracket: '[x](<a\\<b.md>)'
}

describe('Markdown Round-Trip', () => {
  for (const [name, md] of Object.entries(CASES)) {
    it(name, () => {
      expect(roundTrip(md).trim()).toBe(md.trim())
    })
  }

  it('ist stabil (zweiter Durchlauf ändert nichts mehr)', () => {
    const all = Object.values(CASES).join('\n\n')
    const once = roundTrip(all)
    expect(roundTrip(once)).toBe(once)
  })
})
