import { describe, expect, it } from 'vitest'
import { appendEntry, dumpKindOf, entryText } from '../src/shared/dump'

describe('dumpKindOf', () => {
  it('maps the frontmatter flag', () => {
    expect(dumpKindOf(true)).toBe('project')
    expect(dumpKindOf('true')).toBe('project')
    expect(dumpKindOf('global')).toBe('global')
    for (const v of [false, 'false', undefined, null, 1, 'Global ', 'yes']) expect(dumpKindOf(v)).toBeNull()
  })
})

describe('entryText', () => {
  it('joins line breaks and trims', () => {
    expect(entryText('  Idee\r\nzwei\ndrei  ')).toBe('Idee zwei drei')
    expect(entryText(' \n ')).toBe('')
  })
  it('keeps internal double spaces as typed', () => {
    expect(entryText('a  b')).toBe('a  b')
    // a line break (with surrounding spaces) becomes exactly one space; inner double spaces stay
    expect(entryText('a  b \n c  d')).toBe('a  b c  d')
  })
})

describe('appendEntry', () => {
  const add = (body: string): string => appendEntry(body, 'Neu')
  it('empty body', () => {
    expect(add('')).toBe('- [ ] Neu\n')
    expect(add('\n')).toBe('- [ ] Neu\n')
  })
  it('at the end of the open list', () => expect(add('- [ ] a\n- [ ] b\n')).toBe('- [ ] a\n- [ ] b\n- [ ] Neu\n'))
  it('no trailing newline', () => expect(add('- [ ] a')).toBe('- [ ] a\n- [ ] Neu\n'))
  it('before ## Erledigt', () =>
    expect(add('- [ ] a\n\n## Erledigt\n\n- [x] c\n')).toBe('- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c\n'))
  it('spec example form (no blank line after heading)', () =>
    expect(add('- [ ] a\n- [ ] b\n\n## Erledigt\n- [x] c\n')).toBe(
      '- [ ] a\n- [ ] b\n- [ ] Neu\n\n## Erledigt\n- [x] c\n'
    ))
  it('only Erledigt section', () =>
    expect(add('## Erledigt\n\n- [x] c\n')).toBe('- [ ] Neu\n\n## Erledigt\n\n- [x] c\n'))
  it('after nested items, at top level', () =>
    expect(add('- [ ] a\n  - [ ] sub\n')).toBe('- [ ] a\n  - [ ] sub\n- [ ] Neu\n'))
  it('after paragraph: blank line first', () => expect(add('Notiz\n')).toBe('Notiz\n\n- [ ] Neu\n'))
  it('keeps trailing blank lines and CRLF', () => {
    expect(add('- [ ] a\n\n\n')).toBe('- [ ] a\n- [ ] Neu\n\n\n')
    expect(add('- [ ] a\r\n\r\n## Erledigt\r\n')).toBe('- [ ] a\r\n- [ ] Neu\r\n\r\n## Erledigt\r\n')
  })
  it('ignores heading in code fence; uses the last real heading', () => {
    const b = '```\n## Erledigt\n```\n\n- [ ] a\n\n## Erledigt\n\n- [x] c\n'
    expect(add(b)).toBe('```\n## Erledigt\n```\n\n- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c\n')
  })
  // F-L3: never change bytes the user did not touch
  it('adds no final newline before the heading when the body had none', () =>
    expect(add('- [ ] a\n\n## Erledigt\n\n- [x] c')).toBe('- [ ] a\n- [ ] Neu\n\n## Erledigt\n\n- [x] c'))

  it('fenced heading last: no heading found, entry goes to the end', () =>
    expect(add('- [ ] a\n\n```\n## Erledigt\n```\n')).toBe('- [ ] a\n\n```\n## Erledigt\n```\n\n- [ ] Neu\n'))
  it('tilde fence is tracked too', () =>
    expect(add('- [ ] a\n\n~~~\n## Erledigt\n~~~\n')).toBe('- [ ] a\n\n~~~\n## Erledigt\n~~~\n\n- [ ] Neu\n'))
  it('unclosed fence swallows the rest', () =>
    expect(add('- [ ] a\n\n```\n## Erledigt\n- [x] c\n')).toBe('- [ ] a\n\n```\n## Erledigt\n- [x] c\n- [ ] Neu\n'))
  it('empty region: blank lines before the heading are dropped', () =>
    expect(add('\n\n## Erledigt\n')).toBe('- [ ] Neu\n\n## Erledigt\n'))
  it('CRLF body without a final newline', () => {
    expect(add('- [ ] a\r\n- [ ] b')).toBe('- [ ] a\r\n- [ ] b\r\n- [ ] Neu\r\n')
    expect(add('- [ ] a\r\n\r\n## Erledigt')).toBe('- [ ] a\r\n- [ ] Neu\r\n\r\n## Erledigt')
  })
  it('mixed line endings: every original byte stays, only the insertion is new', () => {
    expect(add('- [ ] a\n- [ ] b\r\n\r\n## Erledigt\n')).toBe('- [ ] a\n- [ ] b\r\n- [ ] Neu\r\n\r\n## Erledigt\n')
    expect(add('- [ ] a\r\n- [ ] b\n\n## Erledigt\r\n')).toBe('- [ ] a\r\n- [ ] b\n- [ ] Neu\r\n\n## Erledigt\r\n')
  })
})
