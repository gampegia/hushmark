// @vitest-environment happy-dom
// Callout boxes in the editor: node view with icon and title, German default titles (display
// only), a title that stays one line, and edits that keep the bytes of untouched parts.
import { Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { describe, expect, it, vi } from 'vitest'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { icon } from '../src/renderer/src/icons'
import { mountEditor, roundTrip } from './helpers/round-trip'

// KaTeX refuses quirks mode; happy-dom reports no compatMode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

/** Position of the n-th node of `type` in the document. */
function posOf(ed: Editor, type: string, n = 0): number {
  let pos = -1
  let seen = 0
  ed.state.doc.descendants((node, p) => {
    if (pos < 0 && node.type.name === type && seen++ === n) pos = p
    return pos < 0
  })
  if (pos < 0) throw new Error(`no ${type}`)
  return pos
}

/** Puts the cursor `offset` characters into the first callout title. */
function inTitle(ed: Editor, offset: number): number {
  const pos = posOf(ed, 'calloutTitle') + 1 + offset
  ed.commands.setTextSelection(pos)
  return pos
}

/** Puts the cursor at the start of the first body block of the first callout. */
function atBodyStart(ed: Editor): number {
  const callout = posOf(ed, 'callout')
  const title = ed.state.doc.nodeAt(callout + 1)!
  const pos = callout + 1 + title.nodeSize + 1
  ed.commands.setTextSelection(pos)
  return pos
}

function fakeEvent(data: Record<string, string>): ClipboardEvent {
  const clipboardData = { getData: (t: string) => data[t] ?? '', files: [] as unknown as FileList, types: Object.keys(data) }
  return { clipboardData, preventDefault: () => {} } as unknown as ClipboardEvent
}

/** True when any callout title holds a hard break or a newline. */
function titleHasBreak(ed: Editor): boolean {
  let hit = false
  ed.state.doc.descendants((node) => {
    if (node.type.name !== 'calloutTitle') return true
    node.descendants((c) => {
      if (c.type.name === 'hardBreak' || (c.isText && c.text!.includes('\n'))) hit = true
    })
    return false
  })
  return hit
}

/** A real keydown on the editor, e.g. 'Enter', 'Shift-Enter', 'Mod-Enter' (Mod = Ctrl on Windows). */
function press(ed: Editor, keys: string): void {
  const parts = keys.split('-')
  const key = parts[parts.length - 1]
  const event = new KeyboardEvent('keydown', { key, shiftKey: parts.includes('Shift'), ctrlKey: parts.includes('Mod'), bubbles: true, cancelable: true })
  ed.view.dom.dispatchEvent(event)
}

/** The SVG of an icon as the DOM serialises it. */
function svg(name: Parameters<typeof icon>[0]): string {
  const el = document.createElement('span')
  el.innerHTML = icon(name)
  return el.innerHTML
}

const md = (ed: Editor): string => ed.getMarkdown().trim()

describe('Callout box', () => {
  it('known type gets its box and icon', () => {
    const ed = mountEditor('> [!WARNING] Achtung\n> Text')
    const box = ed.view.dom.querySelector('.callout[data-callout="warning"]')!
    expect(box.querySelector('.callout-icon svg')).not.toBeNull()
    expect(box.querySelector('.callout-title')?.textContent).toBe('Achtung')
    expect(box.hasAttribute('data-default-title')).toBe(false)
    ed.destroy()
  })

  it('has the icon outside the editable content and the title as first body child', () => {
    const ed = mountEditor('> [!NOTE] T\n> x')
    const box = ed.view.dom.querySelector('.callout')!
    const iconEl = box.querySelector(':scope > .callout-icon')!
    expect(iconEl.getAttribute('contenteditable')).toBe('false')
    const body = box.querySelector(':scope > .callout-body')!
    expect(body.firstElementChild?.classList.contains('callout-title')).toBe(true)
    expect(body.querySelector('p')?.textContent).toBe('x')
    ed.destroy()
  })

  it('unknown type is neutral', () => {
    const ed = mountEditor('> [!FOO]\n> x')
    const box = ed.view.dom.querySelector('.callout')!
    expect(box.getAttribute('data-callout')).toBe('other')
    expect(box.getAttribute('data-default-title')).toBe('FOO')
    expect(box.querySelector('.callout-icon')!.innerHTML).toBe(svg('info'))
    ed.destroy()
  })

  it('each kind gets its icon and German default title', () => {
    const cases: [string, string, Parameters<typeof icon>[0], string][] = [
      ['NOTE', 'note', 'info', 'Hinweis'],
      ['tip', 'tip', 'lightbulb', 'Tipp'],
      ['Important', 'important', 'messageAlert', 'Wichtig'],
      ['WARNING', 'warning', 'alertTriangle', 'Warnung'],
      ['CAUTION', 'caution', 'octagonAlert', 'Vorsicht']
    ]
    for (const [type, kind, name, label] of cases) {
      const ed = mountEditor(`> [!${type}]\n> x`)
      const box = ed.view.dom.querySelector('.callout')!
      expect(box.getAttribute('data-callout')).toBe(kind)
      expect(box.getAttribute('data-default-title')).toBe(label)
      expect(box.querySelector('.callout-icon')!.innerHTML).toBe(svg(name))
      ed.destroy()
    }
  })

  it('empty title shows the German default without saving it', () => {
    const ed = mountEditor('> [!TIP]\n> x')
    expect(ed.view.dom.querySelector('.callout')!.getAttribute('data-default-title')).toBe('Tipp')
    expect(md(ed)).toBe('> [!TIP]\n> x')
    ed.destroy()
  })

  it('the default title disappears while typing a title and comes back when it is empty again', () => {
    const ed = mountEditor('> [!NOTE]\n> x')
    const box = ed.view.dom.querySelector('.callout')!
    inTitle(ed, 0)
    ed.commands.insertContent('T')
    expect(box.hasAttribute('data-default-title')).toBe(false)
    ed.commands.deleteRange({ from: posOf(ed, 'calloutTitle') + 1, to: posOf(ed, 'calloutTitle') + 2 })
    expect(ed.view.dom.querySelector('.callout')!.getAttribute('data-default-title')).toBe('Hinweis')
    ed.destroy()
  })

  it('a type change updates kind, icon and default title in place', () => {
    const ed = mountEditor('> [!NOTE]\n> x')
    const box = ed.view.dom.querySelector('.callout')!
    const pos = posOf(ed, 'callout')
    ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...ed.state.doc.nodeAt(pos)!.attrs, type: 'CAUTION' }))
    expect(ed.view.dom.querySelector('.callout')).toBe(box)
    expect(box.getAttribute('data-callout')).toBe('caution')
    expect(box.getAttribute('data-default-title')).toBe('Vorsicht')
    expect(box.querySelector('.callout-icon')!.innerHTML).toBe(svg('octagonAlert'))
    expect(md(ed)).toBe('> [!CAUTION]\n> x')
    ed.destroy()
  })

  it('nested callouts each get a box', () => {
    const ed = mountEditor('> [!NOTE] A\n> > [!TIP] B\n> > y')
    expect(ed.view.dom.querySelectorAll('.callout .callout-body .callout[data-callout="tip"] .callout-icon svg').length).toBe(1)
    ed.destroy()
  })

  it('opening a note with callouts does not report a change', () => {
    const onUpdate = vi.fn()
    const text = '> [!NOTE]\n>\n> x\n>\n\n> [!tip]-  Titel \n> y\n\n> [!FOO]'
    const ed = new Editor({ element: document.createElement('div'), extensions: createExtensions(), onUpdate })
    ed.commands.setContent(text, { contentType: 'markdown', emitUpdate: false })
    expect(onUpdate).not.toHaveBeenCalled()
    expect(md(ed)).toBe(text)
    ed.destroy()
  })
})

describe('Callout title stays one line', () => {
  it('Enter in the title moves into the body', () => {
    const ed = mountEditor('> [!NOTE] T\n> x')
    inTitle(ed, 1)
    press(ed, 'Enter')
    ed.commands.insertContent('neu')
    expect(md(ed)).toBe('> [!NOTE] T\n> neu\n>\n> x')
    ed.destroy()
  })

  it('Enter at the end of a title without body starts the body', () => {
    const ed = mountEditor('> [!NOTE] T')
    inTitle(ed, 1)
    press(ed, 'Enter')
    ed.commands.insertContent('neu')
    expect(md(ed)).toBe('> [!NOTE] T\n> neu')
    ed.destroy()
  })

  it('Enter inside the title moves the rest of the title into the body', () => {
    const ed = mountEditor('> [!NOTE] Ti**tel**\n> x')
    inTitle(ed, 2)
    press(ed, 'Enter')
    expect(md(ed)).toBe('> [!NOTE] Ti\n> **tel**\n>\n> x')
    expect(ed.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(ed.state.selection.$from.parentOffset).toBe(0)
    ed.destroy()
  })

  it('Enter with a selection in the title replaces it and moves on', () => {
    const ed = mountEditor('> [!NOTE] Titel\n> x')
    const start = posOf(ed, 'calloutTitle') + 1
    ed.commands.setTextSelection({ from: start + 2, to: start + 4 })
    press(ed, 'Enter')
    expect(md(ed)).toBe('> [!NOTE] Ti\n> l\n>\n> x')
    ed.destroy()
  })

  it('Shift+Enter and Mod+Enter in the title do not store a hard break', () => {
    for (const keys of ['Shift-Enter', 'Mod-Enter']) {
      const ed = mountEditor('> [!NOTE] Titel\n> x')
      inTitle(ed, 5)
      press(ed, keys)
      ed.commands.insertContent('neu')
      expect(titleHasBreak(ed)).toBe(false)
      expect(md(ed)).toBe('> [!NOTE] Titel\n> neu\n>\n> x')
      ed.destroy()
    }
  })

  it('Shift+Enter in the body still makes a hard break', () => {
    const ed = mountEditor('> [!NOTE] T\n> ab')
    ed.commands.setTextSelection(atBodyStart(ed) + 1)
    press(ed, 'Shift-Enter')
    expect(md(ed)).toBe('> [!NOTE] T\n> a  \n> b')
    ed.destroy()
  })

  it('a hard break inserted by command moves the rest into the body', () => {
    const ed = mountEditor('> [!NOTE] Titel\n> x')
    inTitle(ed, 2)
    ed.commands.setHardBreak()
    expect(titleHasBreak(ed)).toBe(false)
    expect(md(ed)).toBe('> [!NOTE] Ti\n> tel\n>\n> x')
    ed.destroy()
  })

  it('pasted HTML with a line break keeps the title on one line', () => {
    const ed = mountEditor('> [!NOTE] Titel\n> x')
    inTitle(ed, 5)
    const html = '<span>eins</span><br><span>zwei</span>'
    ed.view.pasteHTML(html, fakeEvent({ 'text/html': html, 'text/plain': 'eins\nzwei' }))
    expect(titleHasBreak(ed)).toBe(false)
    expect(md(ed).startsWith('> [!NOTE] Titeleins\n')).toBe(true)
    expect(md(ed)).toContain('zwei')
    ed.destroy()
  })

  it('pasted text with line breaks keeps the title on one line', () => {
    for (const text of ['eins\nzwei', 'eins\n\nzwei']) {
      const ed = mountEditor('> [!NOTE] Titel\n> x')
      inTitle(ed, 5)
      ed.view.pasteText(text, fakeEvent({ 'text/plain': text }))
      expect(titleHasBreak(ed)).toBe(false)
      expect(md(ed).split('\n')[0]).toBe('> [!NOTE] Titeleins')
      expect(md(ed)).toContain('zwei')
      expect(md(ed)).toContain('> x')
      ed.destroy()
    }
  })

  it('pasted code keeps the title on one line and saves stable Markdown', () => {
    const html = '<pre><code>q\nw</code></pre>'
    const pastes: ((ed: Editor) => void)[] = [
      (ed) => ed.view.pasteHTML(html, fakeEvent({ 'text/html': html, 'text/plain': 'q\nw' })),
      (ed) => ed.view.pasteText('```\nq\nw\n```', fakeEvent({ 'text/plain': '```\nq\nw\n```' })),
      (ed) => ed.view.pasteHTML('<pre><code>q\nw\ne</code></pre>', fakeEvent({ 'text/html': '<pre><code>q\nw\ne</code></pre>', 'text/plain': 'q\nw\ne' }))
    ]
    for (const paste of pastes) {
      const ed = mountEditor('> [!NOTE] T\n> x')
      inTitle(ed, 1)
      paste(ed)
      expect(titleHasBreak(ed)).toBe(false)
      const out = md(ed)
      expect(out.split('\n')[0]).toBe('> [!NOTE] Tq')
      expect(out.split('\n').every((l) => l.startsWith('>'))).toBe(true)
      expect(out).toContain('w')
      expect(out).toContain('> x')
      expect(roundTrip(out).trim()).toBe(out)
      ed.destroy()
    }
  })

  it('joining a body paragraph with a hard break into the title keeps the title on one line', () => {
    const ed = mountEditor('> [!NOTE] T\n> a  \n> b')
    atBodyStart(ed)
    press(ed, 'Backspace')
    expect(titleHasBreak(ed)).toBe(false)
    expect(md(ed)).toBe('> [!NOTE] Ta\n> b')
    ed.destroy()
  })
})

describe('Callout Backspace and delete', () => {
  it('Backspace at the start of the title keeps the callout', () => {
    for (const text of ['> [!NOTE] Titel\n> x', '> [!NOTE]\n> x', 'Davor\n\n> [!NOTE] Titel\n> x', 'Davor\n\n> [!NOTE]\n> x']) {
      const ed = mountEditor(text)
      inTitle(ed, 0)
      press(ed, 'Backspace')
      expect(md(ed)).toBe(text)
      ed.destroy()
    }
  })

  it('Backspace in an empty callout turns it into an empty paragraph', () => {
    const ed = mountEditor('Davor\n\n> [!NOTE]\n\nDanach')
    inTitle(ed, 0)
    press(ed, 'Backspace')
    expect(ed.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(ed.state.selection.$from.parent.content.size).toBe(0)
    expect(posOfOrNone(ed, 'callout')).toBe(false)
    ed.destroy()
  })

  it('Backspace in an empty first body paragraph removes it and keeps the rest', () => {
    const ed = mountEditor('> [!NOTE] T\n> x')
    inTitle(ed, 1)
    press(ed, 'Enter')
    press(ed, 'Backspace')
    expect(md(ed)).toBe('> [!NOTE] T\n> x')
    expect(ed.state.selection.$from.parent.type.name).toBe('calloutTitle')
    ed.destroy()
  })

  it('Backspace at the start of body text does not lose it', () => {
    for (const text of ['> [!NOTE] T\n> Body', '> [!NOTE]\n> Body', '> [!NOTE]\n> Body\n>\n> mehr']) {
      const ed = mountEditor(text)
      atBodyStart(ed)
      press(ed, 'Backspace')
      expect(posOfOrNone(ed, 'callout')).toBe(true)
      expect(md(ed)).toContain('Body')
      if (text.includes('mehr')) expect(md(ed)).toContain('mehr')
      ed.destroy()
    }
  })

  it('the whole callout can be selected and deleted', () => {
    const ed = mountEditor('Davor\n\n> [!NOTE] T\n> x\n\nDanach')
    ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, posOf(ed, 'callout'))))
    press(ed, 'Backspace')
    expect(posOfOrNone(ed, 'callout')).toBe(false)
    expect(md(ed)).toContain('Davor')
    expect(md(ed)).toContain('Danach')
    ed.destroy()
  })

  it('a text selection across the callout can be deleted', () => {
    const ed = mountEditor('Davor\n\n> [!NOTE] T\n> x\n\nDanach')
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, 1, ed.state.doc.content.size - 1)))
    press(ed, 'Backspace')
    expect(posOfOrNone(ed, 'callout')).toBe(false)
    ed.destroy()
  })
})

describe('Callout edits keep untouched bytes', () => {
  const edit = (text: string, at: 'title' | 'body', offset: number, insert: string): string => {
    const ed = mountEditor(text)
    if (at === 'title') inTitle(ed, offset)
    else ed.commands.setTextSelection(atBodyStart(ed) + offset)
    ed.commands.insertContent(insert)
    const out = md(ed)
    ed.destroy()
    return out
  }

  it('editing body text round-trips', () => {
    expect(edit('> [!NOTE]\n> Text', 'body', 0, 'mehr ')).toBe('> [!NOTE]\n> mehr Text')
  })

  it('typing a title after marker-line whitespace leaves no trailing whitespace', () => {
    expect(edit('> [!NOTE] \n> x', 'title', 0, 'text')).toBe('> [!NOTE] text\n> x')
    expect(edit('> [!tip]-\t\n> x', 'title', 0, 'a')).toBe('> [!tip]-\ta\n> x')
    expect(edit('> [!NOTE] \n> x', 'body', 1, 'y')).toBe('> [!NOTE] \n> xy')
  })

  it('typing in an empty title saves it after the marker', () => {
    expect(edit('> [!NOTE]', 'title', 0, 'text')).toBe('> [!NOTE] text')
    expect(edit('> [!NOTE]\n> x', 'title', 0, 'text')).toBe('> [!NOTE] text\n> x')
  })

  it('keeps gap, trailing blank line, tail, fold and separator', () => {
    expect(edit('> [!NOTE] Titel\n>\n> x', 'body', 1, 'y')).toBe('> [!NOTE] Titel\n>\n> xy')
    expect(edit('> [!NOTE] Titel\n>\n> x', 'title', 5, '!')).toBe('> [!NOTE] Titel!\n>\n> x')
    expect(edit('> [!NOTE]\n> x\n>', 'body', 1, 'y')).toBe('> [!NOTE]\n> xy\n>')
    expect(edit('> [!NOTE] Titel  \n> x', 'body', 1, 'y')).toBe('> [!NOTE] Titel  \n> xy')
    expect(edit('> [!tip]-\t\n> x', 'body', 0, 'a')).toBe('> [!tip]-\t\n> ax')
    expect(edit('> [!tip]- T\n> x', 'title', 1, 'neu')).toBe('> [!tip]- Tneu\n> x')
    expect(edit('> [!NOTE]  Titel\n> x', 'body', 1, 'y')).toBe('> [!NOTE]  Titel\n> xy')
    expect(edit('> [!NOTE]  Titel\n> x', 'title', 0, 'Ein ')).toBe('> [!NOTE]  Ein Titel\n> x')
  })

  it('Enter in the title keeps the gap after the marker line', () => {
    const ed = mountEditor('> [!NOTE] T\n>\n> x')
    inTitle(ed, 1)
    press(ed, 'Enter')
    ed.commands.insertContent('neu')
    expect(md(ed)).toBe('> [!NOTE] T\n>\n> neu\n>\n> x')
    ed.destroy()
  })
})

function posOfOrNone(ed: Editor, type: string): boolean {
  let found = false
  ed.state.doc.descendants((node) => {
    if (node.type.name === type) found = true
    return !found
  })
  return found
}
