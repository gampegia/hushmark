import { describe, expect, it } from 'vitest'
import {
  ClipFormatError,
  encodeMarkdownLinkUrl,
  escapeMarkdownLinkTitle,
  formatClipEntry,
  formatClipNoteBody,
  validateHttpUrl
} from '../src/clipper/format'

describe('clipper format & URL validation', () => {
  it('formats [Title](url) and [Title](url) · note cleanly', () => {
    expect(formatClipEntry({ title: 'Example Page', url: 'https://example.com/a' })).toBe(
      '[Example Page](https://example.com/a)'
    )
    expect(
      formatClipEntry({
        title: 'Example Page',
        url: 'https://example.com/a',
        note: '  Read\n  later  '
      })
    ).toBe('[Example Page](https://example.com/a) · Read later')
  })

  it('escapes backslashes, square brackets, parentheses, spaces, and lone CR characters', () => {
    expect(escapeMarkdownLinkTitle('Docs [v2] (beta)\nLine 2')).toBe('Docs \\[v2\\] (beta) Line 2')
    expect(escapeMarkdownLinkTitle('Trailing\\')).toBe('Trailing\\\\')
    expect(escapeMarkdownLinkTitle('Already\\]Escaped')).toBe('Already\\\\\\]Escaped')
    expect(escapeMarkdownLinkTitle('Lone\rCR\rHere')).toBe('Lone CR Here')
    expect(encodeMarkdownLinkUrl('https://en.wikipedia.org/wiki/Markdown (markup) test\\slash')).toBe(
      'https://en.wikipedia.org/wiki/Markdown%20%28markup%29%20test%5Cslash'
    )
    expect(
      formatClipEntry({
        title: 'Wiki [1]\\',
        url: 'https://en.wikipedia.org/wiki/Foo_(bar)?q=a\\b baz',
        note: 'First\rSecond'
      })
    ).toBe('[Wiki \\[1\\]\\\\](https://en.wikipedia.org/wiki/Foo_%28bar%29?q=a%5Cb%20baz) · First Second')
  })

  it('falls back to the URL when the title is blank', () => {
    expect(formatClipEntry({ title: '   \n  ', url: 'https://example.com/path' })).toBe(
      '[https://example.com/path](https://example.com/path)'
    )
  })

  it('rejects non-http(s) URL schemes and malformed URLs', () => {
    for (const bad of [
      '',
      '   ',
      'not a url',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///C:/Users/me/secret.txt',
      'chrome://settings',
      'chrome-extension://abcdef/popup.html',
      'mailto:test@example.com',
      'ftp://example.com/file'
    ]) {
      expect(() => validateHttpUrl(bad), bad).toThrow(ClipFormatError)
      expect(() => formatClipEntry({ title: 'x', url: bad }), bad).toThrow(ClipFormatError)
    }
  })

  it('formats a summary-linked dump entry and summary note body', () => {
    expect(
      formatClipEntry({
        title: 'Deep [Dive]',
        url: 'https://example.com/post_(1)',
        note: 'Check section 2',
        noteLink: 'Deep%20Dive.md'
      })
    ).toBe('[Deep \\[Dive\\]](Deep%20Dive.md) · [Quelle](https://example.com/post_%281%29) · Check section 2')

    const body = formatClipNoteBody({
      title: 'Deep [Dive]',
      url: 'https://example.com/post_(1)',
      note: 'Check section 2',
      summary: '- Point A\n- Point B'
    })
    expect(body).toContain('Quelle: [Deep \\[Dive\\]](https://example.com/post_%281%29)')
    expect(body).toContain('Notiz: Check section 2')
    expect(body).toContain('## Zusammenfassung\n\n- Point A\n- Point B')
  })
})
