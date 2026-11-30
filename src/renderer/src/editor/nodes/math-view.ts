// Formula view: KaTeX output, and the LaTeX source in a field while the formula is selected.
// One view per formula; KaTeX runs on create and when this node's latex (or display mode) changes,
// never per keystroke elsewhere in the document.
import type { NodeViewRenderer } from '@tiptap/core'
import { isHistoryTransaction } from '@tiptap/pm/history'
import { Mark } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, type Transaction } from '@tiptap/pm/state'
import type { Decoration } from '@tiptap/pm/view'
import katex from 'katex'
import { inlineMathReadsBack, joinTexLines } from '../syntax/math-scan'

/** Spec key of the node decoration that shows an inline `$$x$$` alone in its paragraph as a block. */
export const MATH_DISPLAY = 'mathDisplay'

const INVALID_DOLLAR = 'Ein $ braucht in einer Formel ein \\ davor.'
const INVALID_HERE = 'So lässt sich die Formel an dieser Stelle nicht speichern.'
// A `$` with an even number of backslashes before it.
const UNESCAPED_DOLLAR = /(^|[^\\])(\\\\)*\$/

/** Event a caller dispatches on an open formula field to save it now (window close). */
export const MATH_FLUSH = 'math-flush'
const INVALID_BLOCK = 'Leere Zeilen und Zeilen nur mit $$ sind in einer Formel nicht erlaubt.'

// Keys a field handles itself with Ctrl/Cmd; any other Ctrl/Cmd shortcut is meant for the app.
const FIELD_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Control', 'Meta', 'Shift', 'Alt'])

/** True after an undo/redo transaction: selecting a formula that way does not open its field. */
const HISTORY_SELECT = new PluginKey<boolean>('mathHistorySelect')

export function mathHistoryPlugin(): Plugin<boolean> {
  return new Plugin<boolean>({
    key: HISTORY_SELECT,
    state: {
      init: () => false,
      apply: (tr) => isHistoryTransaction((tr.getMeta('appendedTransaction') as Transaction | undefined) ?? tr)
    }
  })
}

const isDisplay = (decorations: readonly Decoration[]): boolean =>
  decorations.some((d) => (d.spec as Record<string, unknown>)[MATH_DISPLAY] === true)

/**
 * Source as it will be saved, or an error message when it would not load back as a formula.
 * Inline: `delim` is the formula's own delimiter, `next` the character after it in the document.
 */
function prepare(raw: string, block: boolean, delim: '$' | '$$', next: string): { latex: string } | { error: string } {
  if (!block) {
    const latex = joinTexLines(raw)
    if (latex === '' || inlineMathReadsBack(latex, next, delim)) return { latex }
    return { error: UNESCAPED_DOLLAR.test(latex) ? INVALID_DOLLAR : INVALID_HERE }
  }
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length && lines[0].trim() === '') lines.shift()
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.some((l) => l.trim() === '' || l === '$$')) return { error: INVALID_BLOCK }
  return { latex: lines.join('\n') }
}

export function createMathView(display: boolean): NodeViewRenderer {
  return ({ node, getPos, editor, decorations }) => {
    const tag = display ? 'div' : 'span'
    const dom = document.createElement(tag)
    dom.classList.add(display ? 'math-block' : 'math-inline')
    const out = document.createElement(tag)
    out.className = 'math-render'
    dom.append(out)

    let current = node
    let shownDisplay = display || isDisplay(decorations)
    let source: HTMLInputElement | HTMLTextAreaElement | null = null
    let selected = false

    function render(): void {
      const latex = current.attrs.latex as string
      dom.setAttribute('data-latex', latex)
      dom.classList.toggle('math-display', !display && shownDisplay)
      let message: string | null = null
      try {
        katex.render(latex, out, { displayMode: shownDisplay, throwOnError: false, trust: false })
        message = out.querySelector('.katex-error')?.getAttribute('title') ?? null
      } catch (e) {
        message = e instanceof Error ? e.message : String(e)
      }
      dom.classList.toggle('math-error', message !== null)
      if (message !== null) {
        out.textContent = latex
        out.title = message
      } else out.removeAttribute('title')
    }

    /** Closes the field and moves the cursor before or after the formula (`side`), or leaves it. */
    function close(side: -1 | 1 | 0): void {
      const el = source
      if (!el) return
      source = null
      el.remove()
      dom.classList.remove('math-editing')
      if (side === 0) return
      const pos = getPos()
      if (pos === undefined) return
      const { state } = editor.view
      const at = side > 0 ? pos + current.nodeSize : pos
      editor.view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(at), side)))
      editor.view.focus()
    }

    /** Output character right after this inline formula, as far as it is known here. */
    function nextChar(pos: number | undefined): string {
      if (pos === undefined) return ''
      const after = editor.state.doc.resolve(pos + current.nodeSize).nodeAfter
      // Text with other marks: a closing delimiter sits in between.
      return after?.isText && Mark.sameSet(after.marks, current.marks) ? (after.text ?? '')[0] ?? '' : ''
    }

    /** Puts a refused source into the document as text right after the formula, then closes. */
    function keepAsText(el: HTMLInputElement | HTMLTextAreaElement, pos: number | undefined): void {
      source = null
      el.remove()
      dom.classList.remove('math-editing')
      if (pos === undefined) return
      const { state } = editor.view
      const at = pos + current.nodeSize
      if (!display) return editor.view.dispatch(state.tr.insertText(` ${el.value.trim()}`, at))
      const { paragraph } = state.schema.nodes
      const lines = el.value.split(/\r?\n/).filter((l) => l.trim() !== '')
      editor.view.dispatch(state.tr.insert(at, lines.map((l) => paragraph.create(null, state.schema.text(l)))))
    }

    /** True when the saved source is empty or blank: such a formula never stays in the document. */
    const isEmpty = (): boolean => (current.attrs.latex as string).trim() === ''

    /** Closes the field and deletes the formula; with a `side`, the cursor goes where it was. */
    function remove(side: -1 | 1 | 0): void {
      const el = source
      source = null
      el?.remove()
      dom.classList.remove('math-editing')
      const pos = getPos()
      const { state } = editor.view
      // The formula may already be gone (undo, reload): only this node at this position is deleted.
      if (pos === undefined || state.doc.nodeAt(pos) !== current) return
      const tr = state.tr.delete(pos, pos + current.nodeSize)
      if (side !== 0) tr.setSelection(Selection.near(tr.doc.resolve(pos), side))
      editor.view.dispatch(tr)
      if (side !== 0) editor.view.focus()
    }

    /**
     * Saves the field's source. Refused sources keep the field open, marked invalid; with `keep`
     * (window close) they go into the document as text instead, so nothing typed is lost.
     * An empty source deletes the formula on every path, also when it was empty before.
     */
    function commit(side: -1 | 1 | 0, keep = false): void {
      const el = source
      if (!el) return
      const pos = getPos()
      const delim = current.attrs.delim === '$$' ? '$$' : '$'
      const result = prepare(el.value, display, delim, display ? '' : nextChar(pos))
      if ('latex' in result && result.latex === '') return remove(side)
      // An unchanged source always closes, even one that would be refused now.
      if (el.value === current.attrs.latex) return close(side)
      if ('error' in result) {
        if (keep) return keepAsText(el, pos)
        el.classList.add('math-invalid')
        el.setAttribute('aria-invalid', 'true')
        el.title = result.error
        return
      }
      const { latex } = result
      if (pos === undefined || latex === current.attrs.latex) return close(side)
      source = null
      el.remove()
      dom.classList.remove('math-editing')
      const { state } = editor.view
      const tr = state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, latex })
      if (side !== 0) tr.setSelection(Selection.near(tr.doc.resolve(side > 0 ? pos + current.nodeSize : pos), side))
      editor.view.dispatch(tr)
      if (side !== 0) editor.view.focus()
    }

    function onKey(e: KeyboardEvent): void {
      const el = e.target as HTMLInputElement | HTMLTextAreaElement
      const mod = e.ctrlKey || e.metaKey
      const altGr = e.ctrlKey && e.altKey // AltGr types characters like { } \ on German keyboards
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      // Undo / redo with nothing typed: the editor's history, not the field's.
      if (mod && !altGr && (key === 'z' || key === 'y') && el.value === current.attrs.latex) {
        e.preventDefault()
        close(0)
        const redo = key === 'y' || e.shiftKey
        if (redo) editor.commands.redo()
        else editor.commands.undo()
        editor.view.focus()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        // The old source to keep is empty: the formula goes, the cursor stays where it was.
        return isEmpty() ? remove(1) : close(1)
      }
      if (e.key === 'Enter' && (!display || mod)) {
        e.preventDefault()
        return commit(1)
      }
      // An app shortcut (close tab, save, switch note): save the source first, then let it through.
      if (mod && !altGr && !FIELD_KEYS.has(key)) return commit(0)
      // Arrow keys leave the field at its edges, like moving over the formula.
      const collapsed = el.selectionStart === el.selectionEnd
      if (collapsed && el.selectionStart === 0 && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) {
        e.preventDefault()
        return commit(-1)
      }
      if (collapsed && el.selectionEnd === el.value.length && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) {
        e.preventDefault()
        return commit(1)
      }
    }

    function onInput(): void {
      const el = source
      if (!el) return
      el.classList.remove('math-invalid')
      el.removeAttribute('aria-invalid')
      el.removeAttribute('title')
      if (el instanceof HTMLTextAreaElement) el.rows = Math.max(1, el.value.split('\n').length)
      else el.size = Math.max(4, el.value.length + 1)
    }

    function open(): void {
      if (!editor.isEditable) return
      if (source) return source.focus()
      const el: HTMLInputElement | HTMLTextAreaElement = display ? document.createElement('textarea') : document.createElement('input')
      el.className = 'math-source'
      el.spellcheck = false
      el.setAttribute('aria-label', 'Formel (LaTeX)')
      el.value = current.attrs.latex as string
      if (el instanceof HTMLInputElement) el.type = 'text'
      el.addEventListener('keydown', (e) => onKey(e as KeyboardEvent))
      el.addEventListener('input', onInput)
      el.addEventListener('blur', () => {
        if (source === el) commit(0)
      })
      el.addEventListener(MATH_FLUSH, () => {
        if (source === el) commit(0, true)
      })
      // An input field drops line breaks itself, so a `%` comment would swallow the pasted lines
      // after it: multi-line text is joined like the paste of a whole formula.
      if (el instanceof HTMLInputElement) {
        el.addEventListener('paste', (e) => {
          const text = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? ''
          if (!/[\r\n]/.test(text)) return
          e.preventDefault()
          el.setRangeText(joinTexLines(text), el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end')
          onInput()
        })
      }
      source = el
      onInput()
      dom.classList.add('math-editing')
      dom.append(el)
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }

    // Clicking a formula that is still selected (after a blur or an undo) reopens the field.
    dom.addEventListener('click', () => {
      if (selected && !source) open()
    })

    render()

    return {
      dom,
      update(next, decos) {
        if (next.type !== current.type) return false
        const nextDisplay = display || isDisplay(decos)
        const changed = next.attrs.latex !== current.attrs.latex || nextDisplay !== shownDisplay
        // New source from outside (reload, undo): an untouched field follows, a typed value wins.
        if (source && source.value === current.attrs.latex) {
          source.value = next.attrs.latex as string
          onInput()
        }
        current = next
        shownDisplay = nextDisplay
        if (changed) render()
        return true
      },
      selectNode() {
        selected = true
        dom.classList.add('ProseMirror-selectednode')
        if (!HISTORY_SELECT.getState(editor.state)) open()
      },
      // Runs inside ProseMirror's update; commit(0) and remove(0) dispatch there. ProseMirror allows a dispatch
      // from a node view hook (the state is already applied), and the field is detached first.
      // An empty formula selected without its field (brought back by redo) is dropped here too.
      deselectNode() {
        selected = false
        dom.classList.remove('ProseMirror-selectednode')
        if (source) commit(0)
        else if (isEmpty()) remove(0)
      },
      stopEvent: (e) => e.target instanceof Element && e.target.closest('.math-source') !== null,
      ignoreMutation: () => true,
      // An open field is not committed here: the view is gone or replaced (reload, tab closed after
      // its save). Blur, Enter and app shortcuts commit before that happens.
      destroy() {
        source = null
      }
    }
  }
}
