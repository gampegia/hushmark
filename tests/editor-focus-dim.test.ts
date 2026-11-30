// @vitest-environment happy-dom
// Focus mode dimming plugin: marks only the active top-level block or top-level list item.
import { Editor } from '@tiptap/core'
import { AllSelection, EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'

// KaTeX refuses quirks mode on import; happy-dom reports no compatMode.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const { createExtensions } = await import('../src/renderer/src/editor/extensions')
const { focusDecorations, refreshFocusDim } = await import('../src/renderer/src/editor/focus-dim')

const editors: Editor[] = []
function make(md: string, opts: { enabled?: () => boolean; onUpdate?: () => void } = {}): { editor: Editor; el: HTMLElement } {
  const el = document.body.appendChild(document.createElement('div'))
  const editor = new Editor({
    element: el,
    extensions: createExtensions({ isFocusDim: opts.enabled ?? (() => true) }),
    onUpdate: opts.onUpdate
  })
  editor.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
  editors.push(editor)
  return { editor, el }
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy()
  document.body.innerHTML = ''
})

/** Finds the document position of the first occurrence of `needle` inside text nodes. */
function findTextPos(editor: Editor, needle: string): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText || !node.text) return
    const i = node.text.indexOf(needle)
    if (i >= 0) found = pos + i
  })
  if (found < 0) throw new Error(`Text not found: ${needle}`)
  return found
}

describe('focusDim plugin', () => {
  it('adds no decorations when disabled', () => {
    const { el } = make('Erster Absatz\n\nZweiter Absatz', { enabled: () => false })
    expect(el.querySelectorAll('.focus-active')).toHaveLength(0)
  })

  it('marks only the active paragraph or heading as focus-active', () => {
    const { editor, el } = make('# Titel\n\nErster Absatz\n\nZweiter Absatz')
    editor.commands.setTextSelection(findTextPos(editor, 'Erster'))
    const active1 = [...el.querySelectorAll('.focus-active')]
    expect(active1).toHaveLength(1)
    expect(active1[0].tagName).toBe('P')
    expect(active1[0].textContent).toBe('Erster Absatz')

    editor.commands.setTextSelection(findTextPos(editor, 'Titel'))
    const active2 = [...el.querySelectorAll('.focus-active')]
    expect(active2).toHaveLength(1)
    expect(active2[0].tagName).toBe('H1')
    expect(active2[0].textContent).toBe('Titel')
  })

  it('lists: never marks ul/ol, only the active direct li (including nested sub-lists)', () => {
    const md = 'Intro\n\n- Eins\n  - Unterpunkt\n- Zwei\n\n1. Drei\n2. Vier\n\n- [ ] Aufgabe A\n- [x] Aufgabe B'
    const { editor, el } = make(md)

    // Caret in nested sub-item lights up its top-level li ("Eins"), not the ul and not "Zwei"
    editor.commands.setTextSelection(findTextPos(editor, 'Unterpunkt'))
    expect(el.querySelectorAll('ul.focus-active, ol.focus-active')).toHaveLength(0)
    const activeBullet = [...el.querySelectorAll('.focus-active')]
    expect(activeBullet).toHaveLength(1)
    expect(activeBullet[0].tagName).toBe('LI')
    expect(activeBullet[0].textContent).toContain('Eins')
    expect(activeBullet[0].textContent).toContain('Unterpunkt')

    // Ordered list item
    editor.commands.setTextSelection(findTextPos(editor, 'Vier'))
    const activeOrd = [...el.querySelectorAll('.focus-active')]
    expect(activeOrd).toHaveLength(1)
    expect(activeOrd[0].tagName).toBe('LI')
    expect(activeOrd[0].textContent).toContain('Vier')

    // Task list item
    editor.commands.setTextSelection(findTextPos(editor, 'Aufgabe A'))
    const activeTask = [...el.querySelectorAll('.focus-active')]
    expect(activeTask).toHaveLength(1)
    expect(activeTask[0].tagName).toBe('LI')
    expect(activeTask[0].textContent).toContain('Aufgabe A')
  })

  it('marks special blocks (code, callout, blockquote, table, blockMath, hr) without double-lighting neighbors', () => {
    const md = [
      'Vorher',
      '',
      '```ts',
      'const x = 1',
      '```',
      '',
      '> [!NOTE] Hinweis',
      '> Inhalt',
      '',
      '> Zitat',
      '',
      '| A | B |',
      '| --- | --- |',
      '| Zelle1 | Zelle2 |',
      '',
      '$$',
      'x^2',
      '$$',
      '',
      '---',
      '',
      'Nachher'
    ].join('\n')
    const { editor, el } = make(md)

    editor.commands.setTextSelection(findTextPos(editor, 'const x'))
    expect([...el.querySelectorAll('.focus-active')].map((n) => n.tagName)).toEqual(['PRE'])

    editor.commands.setTextSelection(findTextPos(editor, 'Inhalt'))
    expect([...el.querySelectorAll('.focus-active')].map((n) => n.classList.contains('callout'))).toEqual([true])

    editor.commands.setTextSelection(findTextPos(editor, 'Zitat'))
    expect([...el.querySelectorAll('.focus-active')].map((n) => n.tagName)).toEqual(['BLOCKQUOTE'])

    editor.commands.setTextSelection(findTextPos(editor, 'Zelle1'))
    expect([...el.querySelectorAll('.focus-active')].map((n) => n.tagName === 'TABLE' || n.classList.contains('tableWrapper'))).toEqual([true])

    // NodeSelection on blockMath must light ONLY blockMath, not adjacent table or hr
    let mathPos = -1
    let hrPos = -1
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name === 'blockMath') mathPos = pos
      if (node.type.name === 'horizontalRule') hrPos = pos
    })
    expect(mathPos).toBeGreaterThan(0)
    expect(hrPos).toBeGreaterThan(0)

    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, mathPos)))
    const mathActive = [...el.querySelectorAll('.focus-active')]
    expect(mathActive).toHaveLength(1)
    expect(mathActive[0].classList.contains('math-block')).toBe(true)

    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, hrPos)))
    const hrActive = [...el.querySelectorAll('.focus-active')]
    expect(hrActive).toHaveLength(1)
    expect(hrActive[0].tagName).toBe('HR')
  })

  it('multi-block selection and Ctrl+A highlight every spanned block and list item', () => {
    const { editor, el } = make('Absatz 1\n\n- Punkt A\n- Punkt B\n- Punkt C\n\nAbsatz 2')
    const from = findTextPos(editor, 'Absatz 1')
    const to = findTextPos(editor, 'Punkt B') + 3
    editor.commands.setTextSelection({ from, to })
    const spanned = [...el.querySelectorAll('.focus-active')].map((n) => n.textContent?.trim())
    expect(spanned).toEqual(['Absatz 1', 'Punkt A', 'Punkt B'])

    editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)))
    const all = [...el.querySelectorAll('.focus-active')].map((n) => n.textContent?.trim())
    expect(all).toEqual(['Absatz 1', 'Punkt A', 'Punkt B', 'Punkt C', 'Absatz 2'])
  })

  it('depth-0 boundary selection fallback highlights adjacent block instead of dimming everything', () => {
    const { editor } = make('---\n\n$$\nx^2\n$$\n\n- Eins\n- Zwei')
    const { doc } = editor.state
    const gapBetweenAtoms = doc.child(0).nodeSize // between horizontalRule and blockMath
    const beforeList = gapBetweenAtoms + doc.child(1).nodeSize // right before bulletList
    const selAt = (d: typeof doc, pos: number) => ({ from: pos, to: pos, empty: true, $from: d.resolve(pos) }) as unknown as TextSelection

    const startDecos = focusDecorations(doc, selAt(doc, 0)).find()
    expect(startDecos).toHaveLength(1)
    expect(doc.nodeAt(startDecos[0].from)?.type.name).toBe('horizontalRule')

    const midDecos = focusDecorations(doc, selAt(doc, gapBetweenAtoms)).find()
    expect(midDecos).toHaveLength(1)
    expect(doc.nodeAt(midDecos[0].from)?.type.name).toBe('blockMath')

    const beforeListDecos = focusDecorations(doc, selAt(doc, beforeList)).find()
    expect(beforeListDecos).toHaveLength(1)
    expect(doc.nodeAt(beforeListDecos[0].from)?.textContent).toBe('Eins')

    // Doc ending directly with a list (no trailing paragraph): end fallback highlights the last item
    const listOnlyDoc = doc.type.create(null, [doc.child(2)])
    const endListDecos = focusDecorations(listOnlyDoc, selAt(listOnlyDoc, listOnlyDoc.content.size)).find()
    expect(endListDecos).toHaveLength(1)
    expect(listOnlyDoc.nodeAt(endListDecos[0].from)?.textContent).toBe('Zwei')
  })

  it('refreshFocusDim toggles decorations cleanly with no doc change, no onUpdate, no undo, no scroll', () => {
    let enabled = false
    const onUpdate = vi.fn()
    const { editor, el } = make('Absatz A\n\nAbsatz B', { enabled: () => enabled, onUpdate })
    // Fresh state like loadInto so undo history starts empty
    editor.view.updateState(
      EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins, selection: TextSelection.create(editor.state.doc, findTextPos(editor, 'Absatz B')) })
    )
    onUpdate.mockClear()

    const docBefore = editor.state.doc
    let sawScroll = false
    editor.on('transaction', ({ transaction }) => {
      if (transaction.scrolledIntoView) sawScroll = true
    })

    enabled = true
    refreshFocusDim(editor)
    expect(el.querySelectorAll('.focus-active')).toHaveLength(1)
    expect(el.querySelector('.focus-active')?.textContent).toBe('Absatz B')
    expect(editor.state.doc).toBe(docBefore)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(editor.can().undo()).toBe(false)
    expect(sawScroll).toBe(false)

    enabled = false
    refreshFocusDim(editor)
    expect(el.querySelectorAll('.focus-active')).toHaveLength(0)
    expect(editor.state.doc).toBe(docBefore)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(editor.can().undo()).toBe(false)
    expect(sawScroll).toBe(false)

    // No-op on a destroyed editor
    editor.destroy()
    expect(() => refreshFocusDim(editor)).not.toThrow()
  })

  it('survives EditorState.create (tab loadInto) with current enabled state', () => {
    let enabled = true
    const { editor, el } = make('Erster\n\nZweiter', { enabled: () => enabled })
    const { state } = editor
    editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: TextSelection.atStart(state.doc) })
    )
    expect(el.querySelectorAll('.focus-active')).toHaveLength(1)
    expect(el.querySelector('.focus-active')?.textContent).toBe('Erster')

    enabled = false
    editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: TextSelection.atStart(state.doc) })
    )
    expect(el.querySelectorAll('.focus-active')).toHaveLength(0)
  })

  it('round-trip: toggling dimming and moving caret never changes Markdown', () => {
    const md = '# Überschrift\n\nEin Satz mit **Fett** und $x^2$.\n\n- Eins\n- Zwei\n\n> [!TIP]\n> Hinweis\n'
    let enabled = false
    const { editor } = make(md, { enabled: () => enabled })
    const baseline = editor.getMarkdown()

    enabled = true
    refreshFocusDim(editor)
    editor.commands.setTextSelection(findTextPos(editor, 'Zwei'))
    editor.commands.setTextSelection(findTextPos(editor, 'Hinweis'))
    expect(editor.getMarkdown()).toBe(baseline)

    enabled = false
    refreshFocusDim(editor)
    expect(editor.getMarkdown()).toBe(baseline)
  })
})
