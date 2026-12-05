// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { EMOJI_SHORTCODES, EMOJI_SHORTCODE_RE, findEmojiShortcodeStart, lookupEmoji, scanEmojiShortcode } from '../src/shared/emoji-shortcodes'
import { exportNoteToHtml } from '../src/main/export-html'
import type { NoteData } from '../src/shared/api'
import { mountEditor, roundTrip } from './helpers/round-trip'

const editors: Editor[] = []
afterEach(() => {
  while (editors.length) editors.pop()!.destroy()
})

function open(md: string): Editor {
  const ed = mountEditor(md)
  editors.push(ed)
  return ed
}

function typeText(ed: Editor, text: string): void {
  const { from, to } = ed.state.selection
  let handled = false
  const deflt = (): typeof ed.state.tr => ed.state.tr.insertText(text, from, to)
  ed.view.someProp('handleTextInput', (fn) => {
    if (fn(ed.view, from, to, text, deflt)) {
      handled = true
      return true
    }
    return false
  })
  if (!handled) {
    ed.view.dispatch(deflt())
  }
}

function makeNote(body: string): NoteData {
  return {
    path: 'Test.md',
    id: '01TEST',
    title: 'Test',
    created: '2026-12-05T10:00:00+01:00',
    updated: '2026-12-05T10:00:00+01:00',
    body
  }
}

describe('emoji-shortcodes shared map and scanner', () => {
  it('contains a curated set of common shortcodes with valid lowercase keys', () => {
    const keys = Object.keys(EMOJI_SHORTCODES)
    expect(keys.length).toBeGreaterThanOrEqual(120)
    expect(keys.length).toBeLessThanOrEqual(220)
    for (const k of keys) {
      expect(EMOJI_SHORTCODE_RE.test(`:${k}:`), k).toBe(true)
      expect(EMOJI_SHORTCODES[k].length, k).toBeGreaterThan(0)
    }
  })

  it('looks up known shortcodes and rejects unknown or prototype keys', () => {
    expect(lookupEmoji('smile')).toBe('😄')
    expect(lookupEmoji('white_check_mark')).toBe('✅')
    expect(lookupEmoji('+1')).toBe('👍')
    expect(lookupEmoji('-1')).toBe('👎')
    expect(lookupEmoji('100')).toBe('💯')
    expect(lookupEmoji('nope')).toBeUndefined()
    expect(lookupEmoji('toString')).toBeUndefined()
    expect(lookupEmoji('constructor')).toBeUndefined()
    expect(lookupEmoji('__proto__')).toBeUndefined()
  })

  it('enforces word and colon boundaries in scanEmojiShortcode and findEmojiShortcodeStart', () => {
    expect(scanEmojiShortcode(':smile: world', ' ')).toEqual({ raw: ':smile:', shortcode: 'smile', emoji: '😄' })
    expect(scanEmojiShortcode(':smile:', 'o')).toBeNull()
    expect(scanEmojiShortcode(':smile:', ':')).toBeNull()
    expect(scanEmojiShortcode(':smile:', ':', true)?.shortcode).toBe('smile')
    expect(scanEmojiShortcode(':100:00', ' ')).toBeNull()
    expect(scanEmojiShortcode(':x:foo', ' ')).toBeNull()
    expect(findEmojiShortcodeStart('Time: 12:30:00 and https://example.com')).toBe(-1)
    expect(findEmojiShortcodeStart('std::vector and std::smile:')).toBe(-1)
    expect(findEmojiShortcodeStart('Hello :rocket: launch')).toBe(6)
  })
})

describe('EmojiShortcode TipTap node', () => {
  it('renders recognized shortcodes as inline emoji atoms and serializes back to :shortcode:', () => {
    const md = 'Ready :rocket: and done :white_check_mark: with :+1: and :-1:'
    const ed = open(md)
    const spans = ed.view.dom.querySelectorAll('span.emoji-shortcode')
    expect(spans.length).toBe(4)
    expect(spans[0].getAttribute('data-emoji-shortcode')).toBe('rocket')
    expect(spans[0].getAttribute('title')).toBe(':rocket:')
    expect(spans[0].textContent).toBe('🚀')
    expect(spans[1].textContent).toBe('✅')
    expect(spans[2].textContent).toBe('👍')
    expect(spans[3].textContent).toBe('👎')
    expect(ed.getMarkdown().trim()).toBe(md)
    expect(roundTrip(md).trim()).toBe(md)
  })

  it('supports consecutive shortcodes and shortcodes inside marks and links', () => {
    const cases = [
      ':smile::rocket::tada:',
      '**Done :white_check_mark: today**',
      '*Hot :fire: take*',
      '==Important :warning: note==',
      '[:rocket: Launch](https://example.com)',
      '# :bulb: Ideas',
      '- [x] Ship :tada:',
      '> [!NOTE]\n> Check :eyes: this',
      'Note[^1]\n\n[^1]: Footnote :memo: text.',
      '| Status             |\n| ------------------ |\n| :white_check_mark: |'
    ]
    for (const md of cases) {
      const ed = open(md)
      expect(ed.view.dom.querySelectorAll('span.emoji-shortcode').length, md).toBeGreaterThan(0)
      expect(ed.getMarkdown().trim(), md).toBe(md)
      expect(roundTrip(md).trim(), md).toBe(md)
    }
  })

  it('leaves unknown shortcodes, times, URLs, namespaces, code, math, and raw HTML untouched', () => {
    const literalCases = [
      'Unknown :nope: stays literal.',
      'Time is 12:30:00 and 12:100:00 today.',
      'URL: https://example.com and https://example.com/:smile:/test',
      'C++ std::vector and std::smile: and ::smile: and foo:smile: and :x:bar',
      'Inline code `:smile:` stays literal.',
      '```js\nconst s = ":rocket:"\n```',
      'Math $a :smile: b$ and\n\n$$\n:rocket:\n$$',
      'HTML <span title=":smile:">ok</span> here.',
      '[r]: https://example.com'
    ]
    for (const md of literalCases) {
      const ed = open(md)
      expect(ed.view.dom.querySelectorAll('span.emoji-shortcode').length, md).toBe(0)
      expect(ed.getMarkdown().trim(), md).toBe(md)
    }
  })

  it('parses span[data-emoji-shortcode] HTML back into emojiShortcode atoms', () => {
    const ed = new Editor({ extensions: createExtensions() })
    editors.push(ed)
    ed.commands.setContent('<p>Hi <span class="emoji-shortcode" data-emoji-shortcode="tada">🎉</span>!</p>')
    expect(ed.getMarkdown().trim()).toBe('Hi :tada:!')
  })

  it('converts typed :shortcode: via InputRule in text, keeps it literal in code and URLs, and saves as :shortcode:', () => {
    const ed = open('')
    ed.commands.focus('end')
    for (const ch of 'Hi :smile:') typeText(ed, ch)
    expect(ed.view.dom.querySelectorAll('span.emoji-shortcode').length).toBe(1)
    expect(ed.view.dom.querySelector('span.emoji-shortcode')?.textContent).toBe('😄')
    expect(ed.getMarkdown().trim()).toBe('Hi :smile:')

    // Typing inside a code block must NOT convert.
    const codeEd = open('```\n\n```')
    codeEd.commands.setTextSelection(1)
    for (const ch of ':smile:') typeText(codeEd, ch)
    expect(codeEd.view.dom.querySelectorAll('span.emoji-shortcode').length).toBe(0)
    expect(codeEd.getMarkdown().trim()).toContain(':smile:')

    // Typing inside inline code must NOT convert.
    const inlineCodeEd = open('`x`')
    inlineCodeEd.commands.setTextSelection(2)
    for (const ch of ' :smile:') typeText(inlineCodeEd, ch)
    expect(inlineCodeEd.view.dom.querySelectorAll('span.emoji-shortcode').length).toBe(0)

    // Typing inside a URL must NOT convert.
    const urlEd = open('')
    urlEd.commands.focus('end')
    for (const ch of 'https://example.com/:smile:') typeText(urlEd, ch)
    expect(urlEd.view.dom.querySelectorAll('span.emoji-shortcode').length).toBe(0)
  })
})

describe('HTML export emoji shortcodes', () => {
  it('renders recognized shortcodes in exported HTML while skipping code, math, raw HTML, URLs, and unknown shortcodes', () => {
    const md = [
      'Launch :rocket: and **done :white_check_mark:** and :smile::tada:',
      '',
      'Unknown :nope:, time 12:30:00, ns std::vector, url https://example.com/:smile:/ok',
      '',
      'Inline `:fire:` and math $x :star: y$ and <kbd>:bulb:</kbd>',
      '',
      '```ts',
      'const e = ":rocket:"',
      '```'
    ].join('\n')

    const html = exportNoteToHtml(makeNote(md), { katexCss: '' })
    expect(html).toContain('<span class="emoji-shortcode" title=":rocket:" role="img" aria-label="rocket">🚀</span>')
    expect(html).toContain('<span class="emoji-shortcode" title=":white_check_mark:" role="img" aria-label="white_check_mark">✅</span>')
    expect(html).toContain('<span class="emoji-shortcode" title=":smile:" role="img" aria-label="smile">😄</span><span class="emoji-shortcode" title=":tada:" role="img" aria-label="tada">🎉</span>')

    // Literal / skipped contexts
    expect(html).toContain(':nope:')
    expect(html).toContain('12:30:00')
    expect(html).toContain('std::vector')
    expect(html).toContain('https://example.com/:smile:/ok')
    expect(html).toContain('<code>:fire:</code>')
    expect(html).toContain('&lt;kbd&gt;:bulb:&lt;/kbd&gt;')
    expect(html).toContain('&quot;:rocket:&quot;')
    expect(html).not.toContain('title=":nope:"')
    expect(html).not.toContain('title=":fire:"')
    expect(html).not.toContain('title=":bulb:"')
  })
})
