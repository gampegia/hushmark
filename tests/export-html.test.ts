import { describe, expect, it } from 'vitest'
import type { NoteData } from '../src/shared/api'
import { exportNoteToHtml } from '../src/main/export-html'

function note(over: Partial<NoteData> = {}): NoteData {
  return {
    path: 'Work/Testnote.md',
    id: '01JC8ZK4M2X7Q9',
    title: 'Testnote',
    created: '2026-11-06T14:32:00+01:00',
    updated: '2026-11-06T15:10:00+01:00',
    body: '',
    ...over
  }
}

describe('exportNoteToHtml', () => {
  it('renders title, German date meta, and omits empty h1 on untitled notes', () => {
    const html = exportNoteToHtml(note({ title: 'Meeting: Q4?', body: 'Hallo' }))
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain('<title>Meeting: Q4?</title>')
    expect(html).toContain('<h1 class="doc-title">Meeting: Q4?</h1>')
    expect(html).toContain('06.11.2026, 14:32 · geändert 15:10')
    expect(html).not.toContain('01JC8ZK4M2X7Q9')

    const untitled = exportNoteToHtml(note({ title: '   ', body: '' }))
    expect(untitled).toContain('<title>Testnote</title>')
    expect(untitled).not.toContain('<h1')
    expect(untitled).toContain('<article class="doc-body"></article>')
  })

  it('renders Markdown formatting, ~literal~ vs ~~strike~~, ==highlight==, 0-ordered, tight/loose/mixed task lists, tables', () => {
    const md = [
      '## Abschnitt',
      '',
      'Text **fett**, *kursiv*, ~~weg~~, ~H2O~, ==Markiert==.',
      '',
      '0. Null',
      '1. Eins',
      '',
      '- [ ] Offen tight',
      '- [x] Erledigt tight',
      '- Normal item',
      '',
      'Absatz dazwischen.',
      '',
      '- [ ] Offen loose',
      '',
      '  Unterabsatz',
      '',
      '- [x] Erledigt loose',
      '',
      '| A | B |',
      '| --- | ---: |',
      '| 1 | 2 |',
      '',
      '> Zitat',
      '',
      '---'
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }))

    expect(html).toContain('<h2>Abschnitt</h2>')
    expect(html).toContain('<strong>fett</strong>')
    expect(html).toContain('<em>kursiv</em>')
    expect(html).toContain('<del>weg</del>')
    expect(html).toContain('~H2O~')
    expect(html).not.toContain('<del>H2O</del>')
    expect(html).toContain('<mark>Markiert</mark>')
    expect(html).toContain('<ol start="0">')
    expect(html).toContain('<li class="task-item" data-checked="false">')
    expect(html).toContain('<li class="task-item" data-checked="true">')
    expect(html).toContain('<li>Normal item</li>')
    expect(html).toContain('<ul class="task-list">')
    expect(html).not.toContain('type="checkbox"')
    expect(html).toContain('<table>')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('<hr>')
  })

  it('renders KaTeX inline, single-line $$x$$ block, multi-line block, price rule, kept escapes, and .math-error fallback', () => {
    const md = [
      'Inline $E = mc^2$ und Preis $5 and $10 und \\$5.',
      '',
      'TeX verbatim \\(a + b\\).',
      '',
      '$$x^2 + y^2$$',
      '',
      '$$',
      '\\int_0^1 x\\,dx',
      '$$',
      '',
      'Kaputt $\\frac{1}$ hier.'
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }))

    expect(html).toContain('class="katex"')
    expect(html).toContain('data:font/woff2;base64,')
    expect(html).not.toContain('url(fonts/')
    expect(html).toContain('Preis $5 and $10 und $5.')
    expect(html).toContain('<span class="tex-source">\\(a + b\\)</span>')
    expect(html).toContain('<div class="math-block"><span class="katex-display">')
    expect(html).not.toContain('<p><div class="math-block">')
    expect(html).toContain('math-error')
    expect(html).toContain('\\frac{1}')

    // Math-free note omits KaTeX CSS and fonts completely
    const noMath = exportNoteToHtml(note({ body: 'Nur Text mit $5 und $10.' }))
    expect(noMath).not.toContain('data:font/woff2;base64,')
    expect(noMath).not.toContain('.katex{')
  })

  it('renders all 5 callout kinds with German default titles, custom kind, inline SVG, and nested callouts', () => {
    const md = [
      '> [!NOTE]',
      '> Eins',
      '',
      '> [!TIP]',
      '> Zwei',
      '',
      '> [!IMPORTANT]',
      '> Drei',
      '',
      '> [!WARNING]',
      '> Vier',
      '',
      '> [!CAUTION]',
      '> Fünf',
      '',
      '> [!CUSTOM] Eigener **Titel**',
      '> Inhalt',
      '>',
      '> > [!NOTE]',
      '> > Verschachtelt'
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }))

    expect(html).toContain('data-callout="note"')
    expect(html).toContain('data-callout="tip"')
    expect(html).toContain('data-callout="important"')
    expect(html).toContain('data-callout="warning"')
    expect(html).toContain('data-callout="caution"')
    expect(html).toContain('data-callout="other"')
    for (const label of ['Hinweis', 'Tipp', 'Wichtig', 'Warnung', 'Vorsicht']) {
      expect(html).toContain(`<div class="callout-title">${label}</div>`)
    }
    expect(html).toContain('<div class="callout-title">Eigener <strong>Titel</strong></div>')
    expect(html).toContain('<span class="callout-icon"><svg')
    expect(html).toContain('Verschachtelt')
  })

  it('highlights registered code languages case-insensitively and leaves unknown languages uncolored', () => {
    const md = [
      '```Python',
      'def hi():',
      '    return "<tag>"',
      '```',
      '',
      '```unknownlang',
      'x < y & z',
      '```'
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }))

    expect(html).toContain('<span class="hljs-keyword">def</span>')
    expect(html).toContain('&lt;tag&gt;')
    expect(html).toContain('<pre><code class="language-unknownlang">x &lt; y &amp; z</code></pre>')
  })

  it('numbers footnotes by first reference, handles missing defs, multi-paragraph raw blocks, and list-item definitions', () => {
    const md = [
      'Erste[^b] und zweite[^a] und fehlend[^missing].',
      '',
      '- [^1]: Notiz im Listenpunkt',
      '',
      '[^a]: Definition A',
      '[^b]: Definition B',
      '',
      '[^multi]: Absatz eins',
      '',
      '    Absatz zwei'
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }))

    expect(html).toContain('<sup class="footnote-ref"><a href="#fn-1">1</a></sup>')
    expect(html).toContain('<sup class="footnote-ref"><a href="#fn-2">2</a></sup>')
    expect(html).toContain('<sup class="footnote-ref footnote-missing"')
    expect(html).toContain('<div class="footnote-def" id="fn-1" data-n="1">')
    expect(html).toContain('<div class="footnote-def" id="fn-2" data-n="2">')
    expect(html).toContain('[^1]: Notiz im Listenpunkt')
    expect(html).toContain('<pre class="raw-block"><code>[^multi]: Absatz eins')
  })

  it('resolves reference links while omitting raw link definitions, upgrades bare www., turns .md links to spans, and blocks XSS', () => {
    const md = [
      'Siehe [Referenz][1], [Web](https://example.com), www.example.org, [Notiz](../Other/Ziel.md),',
      '[Bad](javascript:alert(1)), [Data](data:text/html,hi), <script>alert(1)</script>,',
      'und inline <img src=x onerror=alert(1)> sowie <?xml version="1.0"?>.',
      '',
      '[1]: https://ref.example.com "Ref Title"'
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }))

    expect(html).toContain('<a href="https://ref.example.com" title="Ref Title" target="_blank" rel="noopener noreferrer">Referenz</a>')
    expect(html).not.toContain('[1]: https://ref.example.com')
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">Web</a>')
    expect(html).toContain('<a href="https://www.example.org" target="_blank" rel="noopener noreferrer">www.example.org</a>')
    expect(html).toContain('<span class="note-link">Notiz</span>')
    expect(html).not.toContain('href="../Other/Ziel.md"')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('data:text/html')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('&lt;?xml version=&quot;1.0&quot;?&gt;')
  })

  it('uses distinct CSP metas for HTML vs PDF and handles local/remote/missing images cleanly', () => {
    const png = Buffer.from([137, 80, 78, 71])
    const md = '![Lokal](_assets/ok.png) ![Fehlt](_assets/nope.png) ![Web](https://example.com/pic.png)'

    const htmlOut = exportNoteToHtml(note({ body: md }), {
      forPdf: false,
      resolveImage: (src) => (src === '_assets/ok.png' ? { mime: 'image/png', data: png } : null)
    })
    expect(htmlOut).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:;")
    expect(htmlOut).toContain(`src="data:image/png;base64,${png.toString('base64')}"`)
    expect(htmlOut).toContain('<span class="img-missing">[Bild nicht gefunden: Fehlt]</span>')
    expect(htmlOut).toContain('<img src="https://example.com/pic.png" alt="Web">')

    const pdfOut = exportNoteToHtml(note({ body: md }), {
      forPdf: true,
      resolveImage: (src) => (src === '_assets/ok.png' ? { mime: 'image/png', data: png } : null)
    })
    expect(pdfOut).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;")
    expect(pdfOut).toContain(`src="data:image/png;base64,${png.toString('base64')}"`)
    expect(pdfOut).not.toContain('<img src="https://example.com/pic.png"')
  })

  it('supports footnotePrefix and guarded resolveNoteLink for folder exports', () => {
    const md = [
      'Siehe [Ziel](Ziel.md#sec), [Aussen](Aussen.md), [Boes](Boes.md),',
      '[Leer](Leer.md), [SpaceJs](SpaceJs.md), [Proto](Proto.md) und Text[^a].',
      '',
      '[^a]: Fussnote',
      ''
    ].join('\n')
    const html = exportNoteToHtml(note({ body: md }), {
      footnotePrefix: 'n2-',
      resolveNoteLink: (href) => {
        if (href === 'Ziel.md#sec') return '  sub/Ziel.html#sec  '
        if (href === 'Boes.md') return 'javascript:alert(1)'
        if (href === 'Leer.md') return '   '
        if (href === 'SpaceJs.md') return ' javascript:alert(1)'
        if (href === 'Proto.md') return '\t//evil.example/a'
        return null
      }
    })
    expect(html).toContain('<a href="sub/Ziel.html#sec">Ziel</a>')
    expect(html).not.toContain('href="sub/Ziel.html#sec" target="_blank"')
    expect(html).toContain('<span class="note-link">Aussen</span>')
    expect(html).toContain('<span class="note-link">Boes</span>')
    expect(html).toContain('<span class="note-link">Leer</span>')
    expect(html).toContain('<span class="note-link">SpaceJs</span>')
    expect(html).toContain('<span class="note-link">Proto</span>')
    expect(html).not.toContain('javascript:alert(1)')
    expect(html).not.toContain('evil.example')
    expect(html).toContain('href="#fn-n2-1"')
    expect(html).toContain('id="fn-n2-1"')
  })
})
