// @vitest-environment happy-dom
// Dump lists: checking an open entry moves it to "## Erledigt", unchecking moves it back.
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { createExtensions } from '../src/renderer/src/editor/extensions'
import { roundTrip } from './helpers/round-trip'

let editor: Editor | null = null

afterEach(() => {
  editor?.destroy()
  editor = null
})

function make(md: string, dump = true): Editor {
  // Initial content outside the undo history, like a freshly opened tab.
  editor = new Editor({ extensions: createExtensions({ isDumpList: () => dump }), content: md, contentType: 'markdown' })
  // Let TipTap's trailing node add its empty paragraph now (outside the history), as in the app.
  editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false))
  expect(editor.state.doc.lastChild?.type.name).toBe('paragraph')
  return editor
}

/** Position of the first taskItem whose own paragraph text equals `text`. */
function itemPos(ed: Editor, text: string): { pos: number; node: PMNode } {
  let found: { pos: number; node: PMNode } | null = null
  ed.state.doc.descendants((node, pos) => {
    if (found) return false
    if (node.type.name === 'taskItem' && node.firstChild?.textContent === text) found = { pos, node }
    return true
  })
  if (!found) throw new Error(`no taskItem "${text}"`)
  return found
}

function toggle(ed: Editor, text: string): void {
  const { pos, node } = itemPos(ed, text)
  ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs.checked }))
}

const md = (ed: Editor): string => ed.getMarkdown().trim()

const CASES: { name: string; input: string; toggle: string; expected: string; dump?: boolean }[] = [
  { name: 'creates Erledigt and moves the entry', input: '- [ ] a\n- [ ] b', toggle: 'a', expected: '- [ ] b\n\n## Erledigt\n\n- [x] a' },
  {
    name: 'appends to the end of the Erledigt list',
    input: '- [ ] a\n- [ ] b\n\n## Erledigt\n\n- [x] c',
    toggle: 'b',
    expected: '- [ ] a\n\n## Erledigt\n\n- [x] c\n- [x] b'
  },
  {
    name: 'moves nested items along',
    input: '- [ ] a\n  - [ ] sub\n- [ ] b',
    toggle: 'a',
    expected: '- [ ] b\n\n## Erledigt\n\n- [x] a\n  - [ ] sub'
  },
  {
    name: 'last open entry: list goes, heading stays',
    input: '- [ ] a\n\n## Erledigt\n\n- [x] c',
    toggle: 'a',
    expected: '## Erledigt\n\n- [x] c\n- [x] a'
  },
  {
    name: 'unchecking moves back to the end of open entries',
    input: '- [ ] a\n\n## Erledigt\n\n- [x] c',
    toggle: 'c',
    expected: '- [ ] a\n- [ ] c\n\n## Erledigt'
  },
  { name: 'unchecking without open list', input: '## Erledigt\n\n- [x] c', toggle: 'c', expected: '- [ ] c\n\n## Erledigt' },
  {
    name: 'section ends at the next ## heading',
    input: '- [ ] a\n\n## Erledigt\n\n- [x] c\n\n## Notizen\n\ntext',
    toggle: 'a',
    expected: '## Erledigt\n\n- [x] c\n- [x] a\n\n## Notizen\n\ntext'
  },
  { name: 'nested sub-item does not move', input: '- [ ] a\n  - [ ] sub', toggle: 'sub', expected: '- [ ] a\n  - [x] sub' },
  { name: 'not a dump list: no move', input: '- [ ] a\n- [ ] b', toggle: 'a', expected: '- [x] a\n- [ ] b', dump: false }
]

describe('dump list Erledigt move', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const ed = make(c.input, c.dump ?? true)
      toggle(ed, c.toggle)
      expect(md(ed)).toBe(c.expected)
    })
  }

  it('the move is one undo step', () => {
    const input = '- [ ] a\n- [ ] b'
    const ed = make(input)
    toggle(ed, 'a')
    expect(md(ed)).toBe('- [ ] b\n\n## Erledigt\n\n- [x] a')
    ed.commands.undo()
    expect(md(ed)).toBe(input)
  })

  it('undo of a toggle that did not move does not move', () => {
    const input = '## Erledigt\n\n- [ ] c'
    const ed = make(input)
    toggle(ed, 'c') // checked inside Erledigt: stays
    expect(md(ed)).toBe('## Erledigt\n\n- [x] c')
    ed.commands.undo()
    expect(md(ed)).toBe(input)
    ed.commands.redo()
    expect(md(ed)).toBe('## Erledigt\n\n- [x] c')
  })

  it('loading content with checked items does not move them', () => {
    const ed = make('- [ ] x')
    ed.commands.setContent('- [x] a\n- [ ] b', { contentType: 'markdown' })
    expect(md(ed)).toBe('- [x] a\n- [ ] b')
  })

  it('typing inside an entry does not move it', () => {
    const ed = make('- [x] a\n- [ ] b')
    const { pos, node } = itemPos(ed, 'a')
    ed.commands.insertContentAt(pos + 1 + node.firstChild!.nodeSize - 1, 'z')
    expect(md(ed)).toBe('- [x] az\n- [ ] b')
  })

  it('an entry inserted outside the history moves when checked', () => {
    const ed = make('- [ ] a')
    const { pos, node } = itemPos(ed, 'a')
    const item = ed.schema.nodes.taskItem.create({ checked: false }, ed.schema.nodes.paragraph.create(null, ed.schema.text('neu')))
    ed.view.dispatch(ed.state.tr.insert(pos + node.nodeSize, item).setMeta('addToHistory', false))
    expect(md(ed)).toBe('- [ ] a\n- [ ] neu')
    toggle(ed, 'neu')
    expect(md(ed)).toBe('- [ ] a\n\n## Erledigt\n\n- [x] neu')
  })

  it('dump list round-trip after a move is stable', () => {
    const ed = make('- [ ] a\n  - [ ] sub\n- [ ] b\n\n## Erledigt\n\n- [x] c')
    toggle(ed, 'a')
    toggle(ed, 'c')
    const out = ed.getMarkdown()
    expect(out.trim()).toBe('- [ ] b\n- [ ] c\n\n## Erledigt\n\n- [x] a\n  - [ ] sub')
    expect(roundTrip(out)).toBe(out)
  })
})
