// Pure scanner for callout markers `[!TYPE]` on the first line of a blockquote.
import { describe, expect, it } from 'vitest'
import { calloutKind, CALLOUT_TYPES, parseCalloutMarker } from '../src/renderer/src/editor/syntax/callout-scan'

describe('parseCalloutMarker', () => {
  it('plain', () => expect(parseCalloutMarker('[!NOTE]')).toEqual({ type: 'NOTE', fold: '', title: '' }))
  it('title', () => expect(parseCalloutMarker('[!WARNING] Achtung')).toEqual({ type: 'WARNING', fold: '', title: 'Achtung' }))
  it('fold and lowercase', () => expect(parseCalloutMarker('[!tip]- Eingeklappt')).toEqual({ type: 'tip', fold: '-', title: 'Eingeklappt' }))
  it('not a callout', () => expect(parseCalloutMarker('[!] x')).toBeNull())
  it('kind', () => {
    expect(calloutKind('Warning')).toBe('warning')
    expect(calloutKind('FOO')).toBe('other')
  })
  it('open fold, dashes and digits in the type', () => {
    expect(parseCalloutMarker('[!my-type2]+')).toEqual({ type: 'my-type2', fold: '+', title: '' })
  })
  it('needs whitespace or the line end after the marker', () => {
    expect(parseCalloutMarker('[!NOTE]x')).toBeNull()
    expect(parseCalloutMarker('[!NOTE](x)')).toBeNull()
    expect(parseCalloutMarker('[!1NOTE]')).toBeNull()
    expect(parseCalloutMarker('x [!NOTE]')).toBeNull()
  })
  it('keeps a separator other than one space', () => {
    expect(parseCalloutMarker('[!NOTE]  Zwei')).toEqual({ type: 'NOTE', fold: '', title: 'Zwei', sep: '  ' })
    expect(parseCalloutMarker('[!NOTE]\tTab')).toEqual({ type: 'NOTE', fold: '', title: 'Tab', sep: '\t' })
  })
  it('keeps trailing whitespace', () => {
    expect(parseCalloutMarker('[!NOTE] ')).toEqual({ type: 'NOTE', fold: '', title: '', tail: ' ' })
    expect(parseCalloutMarker('[!NOTE] T  ')).toEqual({ type: 'NOTE', fold: '', title: 'T', tail: '  ' })
    expect(parseCalloutMarker('[!tip]-\t')).toEqual({ type: 'tip', fold: '-', title: '', tail: '\t' })
  })
  it('only the first line counts', () => expect(parseCalloutMarker('[!NOTE] T\nweiter')).toEqual({ type: 'NOTE', fold: '', title: 'T' }))
  it('lists the known types', () => expect(CALLOUT_TYPES).toEqual(['note', 'tip', 'important', 'warning', 'caution']))
})
