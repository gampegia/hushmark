// @vitest-environment happy-dom
// Focus mode typewriter scrolling: pure offset helper and ProseMirror plugin skip conditions.
import { Editor } from '@tiptap/core'
import { undoDepth } from '@tiptap/pm/history'
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'

// KaTeX refuses quirks mode on import; happy-dom reports no compatMode.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const { createExtensions } = await import('../src/renderer/src/editor/extensions')
const { computeTypewriterScrollTop } = await import('../src/renderer/src/editor/typewriter-scroll')

const editors: Editor[] = []

interface Mounted {
  editor: Editor
  view: HTMLElement
  setCaretY: (top: number, bottom?: number) => void
}

function make(
  md: string,
  opts: {
    enabled?: () => boolean
    clientHeight?: number
    scrollHeight?: number
    scrollTop?: number
    containerTop?: number
    caretTop?: number
  } = {}
): Mounted {
  const view = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'note-view active' }))
  const host = view.appendChild(document.createElement('div'))
  const clientHeight = opts.clientHeight ?? 600
  const scrollHeight = opts.scrollHeight ?? 2400
  const containerTop = opts.containerTop ?? 0
  let scrollTop = opts.scrollTop ?? 0
  let caretTop = opts.caretTop ?? 500
  let caretBottom = caretTop + 20

  Object.defineProperty(view, 'clientHeight', { get: () => clientHeight, configurable: true })
  Object.defineProperty(view, 'scrollHeight', { get: () => scrollHeight, configurable: true })
  Object.defineProperty(view, 'scrollTop', {
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = v
    },
    configurable: true
  })
  view.getBoundingClientRect = () =>
    ({
      top: containerTop,
      bottom: containerTop + clientHeight,
      left: 0,
      right: 800,
      width: 800,
      height: clientHeight,
      x: 0,
      y: containerTop,
      toJSON: () => ({})
    }) as DOMRect

  const editor = new Editor({
    element: host,
    extensions: createExtensions({ isFocusTypewriter: opts.enabled ?? (() => true) })
  })
  editor.view.coordsAtPos = () => ({ left: 100, right: 100, top: caretTop, bottom: caretBottom })
  editor.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
  editor.view.dom.focus()
  editors.push(editor)

  return {
    editor,
    view,
    setCaretY: (top: number, bottom = top + 20) => {
      caretTop = top
      caretBottom = bottom
    }
  }
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy()
  document.body.innerHTML = ''
})

describe('computeTypewriterScrollTop', () => {
  it('increases scrollTop when the caret is below the vertical center', () => {
    const next = computeTypewriterScrollTop({
      scrollTop: 200,
      scrollHeight: 2400,
      clientHeight: 600,
      containerTop: 0,
      caretTop: 490,
      caretBottom: 510
    })
    // Caret midpoint 500, target center 300 => delta +200 => scrollTop 400
    expect(next).toBe(400)
  })

  it('decreases scrollTop when the caret is above the vertical center', () => {
    const next = computeTypewriterScrollTop({
      scrollTop: 500,
      scrollHeight: 2400,
      clientHeight: 600,
      containerTop: 40,
      caretTop: 130,
      caretBottom: 150
    })
    // Caret midpoint 140, target center 340 => delta -200 => scrollTop 300
    expect(next).toBe(300)
  })

  it('clamps to 0 near the top and to maxScroll near the bottom', () => {
    expect(
      computeTypewriterScrollTop({
        scrollTop: 50,
        scrollHeight: 2400,
        clientHeight: 600,
        containerTop: 0,
        caretTop: 90,
        caretBottom: 110
      })
    ).toBe(0)

    expect(
      computeTypewriterScrollTop({
        scrollTop: 1700,
        scrollHeight: 2400,
        clientHeight: 600,
        containerTop: 0,
        caretTop: 590,
        caretBottom: 610
      })
    ).toBe(1800)
  })

  it('returns null when already centered, non-scrollable, or hidden', () => {
    expect(
      computeTypewriterScrollTop({
        scrollTop: 200,
        scrollHeight: 2400,
        clientHeight: 600,
        containerTop: 0,
        caretTop: 290,
        caretBottom: 310
      })
    ).toBeNull()

    expect(
      computeTypewriterScrollTop({
        scrollTop: 0,
        scrollHeight: 500,
        clientHeight: 600,
        containerTop: 0,
        caretTop: 400,
        caretBottom: 420
      })
    ).toBeNull()

    expect(
      computeTypewriterScrollTop({
        scrollTop: 0,
        scrollHeight: 2400,
        clientHeight: 0,
        containerTop: 0,
        caretTop: 400,
        caretBottom: 420
      })
    ).toBeNull()
  })
})

describe('typewriterScroll plugin', () => {
  it('centers on typing and keyboard navigation when enabled', () => {
    const { editor, view, setCaretY } = make('Erste Zeile\n\nZweite Zeile', {
      scrollTop: 200,
      caretTop: 490
    })
    // setContent uses emitUpdate: false (preventUpdate) -> no initial scroll
    expect(view.scrollTop).toBe(200)

    // Typing centers the caret
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    editor.commands.insertContent('!')
    expect(view.scrollTop).toBe(400)

    // Keyboard navigation centers the caret
    setCaretY(190, 210)
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    editor.commands.setTextSelection(2)
    expect(view.scrollTop).toBe(300)
  })

  it('does nothing when disabled (outside focus mode or typewriter off)', () => {
    let enabled = false
    const { editor, view } = make('Erste Zeile\n\nZweite Zeile', {
      enabled: () => enabled,
      scrollTop: 200,
      caretTop: 490
    })
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    editor.commands.insertContent('x')
    expect(view.scrollTop).toBe(200)

    enabled = true
    editor.commands.insertContent('y')
    expect(view.scrollTop).toBe(400)
  })

  it('never scrolls on mouse clicks, then resumes on keyboard input', () => {
    const { editor, view } = make('Erste Zeile\n\nZweite Zeile', {
      scrollTop: 200,
      caretTop: 490
    })

    // Mouse down suppresses selection scroll
    editor.view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    editor.commands.setTextSelection(3)
    expect(view.scrollTop).toBe(200)

    // Explicit ProseMirror pointer meta is also skipped
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 5)).setMeta('pointer', true))
    expect(view.scrollTop).toBe(200)

    // Next keyboard navigation centers again
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.commands.setTextSelection(6)
    expect(view.scrollTop).toBe(400)
  })

  it('skips addToHistory: false, preventUpdate, drop, and EditorState.create resets', () => {
    const { editor, view } = make('Erste Zeile\n\nZweite Zeile', {
      scrollTop: 200,
      caretTop: 490
    })

    // Arm keyboardActive so each guard is tested on its own
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))

    // addToHistory: false
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 4)).setMeta('addToHistory', false)
    )
    expect(view.scrollTop).toBe(200)

    // preventUpdate (programmatic setContent)
    editor.commands.setContent('Neu geladen\n\nZweiter Absatz', { contentType: 'markdown', emitUpdate: false })
    expect(view.scrollTop).toBe(200)

    // drop
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)).setMeta('uiEvent', 'drop')
    )
    expect(view.scrollTop).toBe(200)

    // EditorState.create (tab loadInto reset)
    const { state } = editor
    editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: TextSelection.atStart(state.doc) })
    )
    expect(view.scrollTop).toBe(200)
  })

  it('does nothing while a .math-source input is focused', () => {
    const { editor, view } = make('Erste Zeile\n\nZweite Zeile', {
      scrollTop: 200,
      caretTop: 490
    })
    const mathInput = view.appendChild(Object.assign(document.createElement('input'), { className: 'math-source' }))
    mathInput.focus()
    expect(document.activeElement).toBe(mathInput)

    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.commands.setTextSelection(4)
    expect(view.scrollTop).toBe(200)

    mathInput.blur()
    editor.view.dom.focus()
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.commands.setTextSelection(5)
    expect(view.scrollTop).toBe(400)
  })

  it('leaves Markdown and undo history untouched on keyboard navigation', () => {
    const md = '# Titel\n\nAbsatz mit **Fett** und $x^2$.\n\n- Eins\n- Zwei\n'
    const { editor, view } = make(md, { scrollTop: 200, caretTop: 490 })
    const { state } = editor
    editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: TextSelection.atStart(state.doc) })
    )
    const baseline = editor.getMarkdown()
    const depthBefore = undoDepth(editor.state)

    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.commands.setTextSelection(10)
    expect(view.scrollTop).toBe(400)
    expect(editor.getMarkdown()).toBe(baseline)
    expect(undoDepth(editor.state)).toBe(depthBefore)
  })

  it('clears keyboardActive on blur so subsequent non-keyboard selections do not scroll until next keydown', () => {
    const { editor, view } = make('Erste Zeile\n\nZweite Zeile', {
      scrollTop: 200,
      caretTop: 490
    })

    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.view.dom.blur()
    editor.commands.setTextSelection(4)
    expect(view.scrollTop).toBe(200)

    editor.view.dom.focus()
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.commands.setTextSelection(6)
    expect(view.scrollTop).toBe(400)
  })

  it('suppresses default scrollToSelection for tall NodeSelections after keyboard navigation, but allows it after mousedown or when disabled', () => {
    let enabled = true
    const { editor, view } = make('Oben\n\n---\n\nUnten', {
      enabled: () => enabled,
      scrollTop: 200,
      caretTop: 490
    })
    view.style.overflowY = 'auto'

    let hrPos = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'horizontalRule') {
        hrPos = pos
        return false
      }
      return true
    })
    expect(hrPos).toBeGreaterThan(0)

    const hrDom = editor.view.nodeDOM(hrPos) as HTMLElement | null
    expect(hrDom).not.toBeNull()
    hrDom!.getBoundingClientRect = () =>
      ({
        top: 480,
        bottom: 980,
        left: 0,
        right: 700,
        width: 700,
        height: 500,
        x: 0,
        y: 480,
        toJSON: () => ({})
      }) as DOMRect

    // After keydown: typewriter centers to 400 and handleScrollToSelection returns true,
    // so ProseMirror's default scrollRectIntoView does not overwrite scrollTop.
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, hrPos)).scrollIntoView()
    )
    expect(view.scrollTop).toBe(400)

    // After mousedown: handleScrollToSelection returns false so default ProseMirror scroll runs.
    view.scrollTop = 200
    editor.view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    const handledAfterMouse = editor.view.someProp('handleScrollToSelection', (f) => f(editor.view))
    expect(handledAfterMouse).toBeFalsy()
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, hrPos)).scrollIntoView()
    )
    expect(view.scrollTop).not.toBe(400)

    // When disabled: handleScrollToSelection returns false even after keydown.
    enabled = false
    view.scrollTop = 200
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, hrPos)).scrollIntoView()
    )
    const handledWhenDisabled = editor.view.someProp('handleScrollToSelection', (f) => f(editor.view))
    expect(handledWhenDisabled).toBeFalsy()
    expect(view.scrollTop).not.toBe(400)
  })
})
