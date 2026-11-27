// Formula view: KaTeX output, and the LaTeX source in a field while the formula is selected.
// One view per formula; KaTeX runs on create and when this node's latex (or display mode) changes,
// never per keystroke elsewhere in the document.
import type { NodeViewRenderer } from '@tiptap/core'
import { Selection } from '@tiptap/pm/state'
import type { Decoration } from '@tiptap/pm/view'
import katex from 'katex'

/** Spec key of the node decoration that shows an inline `$$x$$` alone in its paragraph as a block. */
export const MATH_DISPLAY = 'mathDisplay'

const INVALID_DOLLAR = 'Ein $ ist in einer Formel nicht erlaubt.'
const INVALID_BLOCK = 'Leere Zeilen und Zeilen nur mit $$ sind in einer Formel nicht erlaubt.'

const isDisplay = (decorations: readonly Decoration[]): boolean =>
  decorations.some((d) => (d.spec as Record<string, unknown>)[MATH_DISPLAY] === true)

/** Source as it will be saved, or an error message when it would not load back as a formula. */
function prepare(raw: string, block: boolean): { latex: string } | { error: string } {
  if (!block) {
    const latex = raw.replace(/\s*[\r\n]+\s*/g, ' ').trim()
    return latex.includes('$') ? { error: INVALID_DOLLAR } : { latex }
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

    /** Saves the field's source. Refused sources keep the field open, marked invalid. */
    function commit(side: -1 | 1 | 0): void {
      const el = source
      if (!el) return
      const result = prepare(el.value, display)
      if ('error' in result) {
        el.classList.add('math-invalid')
        el.setAttribute('aria-invalid', 'true')
        el.title = result.error
        return
      }
      const pos = getPos()
      const { latex } = result
      if (pos === undefined || latex === current.attrs.latex) return close(side)
      source = null
      el.remove()
      dom.classList.remove('math-editing')
      const { state } = editor.view
      const tr = latex === '' ? state.tr.delete(pos, pos + current.nodeSize) : state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, latex })
      if (side !== 0) {
        const at = latex === '' ? pos : side > 0 ? pos + current.nodeSize : pos
        tr.setSelection(Selection.near(tr.doc.resolve(at), side))
      }
      editor.view.dispatch(tr)
      if (side !== 0) editor.view.focus()
    }

    function onKey(e: KeyboardEvent): void {
      const el = e.target as HTMLInputElement | HTMLTextAreaElement
      if (e.key === 'Escape') {
        e.preventDefault()
        return close(1)
      }
      if (e.key === 'Enter' && (!display || e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        return commit(1)
      }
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
      source = el
      onInput()
      dom.classList.add('math-editing')
      dom.append(el)
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }

    render()

    return {
      dom,
      update(next, decos) {
        if (next.type !== current.type) return false
        const nextDisplay = display || isDisplay(decos)
        const changed = next.attrs.latex !== current.attrs.latex || nextDisplay !== shownDisplay
        current = next
        shownDisplay = nextDisplay
        if (changed) render()
        return true
      },
      selectNode() {
        dom.classList.add('ProseMirror-selectednode')
        open()
      },
      deselectNode() {
        dom.classList.remove('ProseMirror-selectednode')
        commit(0)
      },
      stopEvent: (e) => e.target instanceof Element && e.target.closest('.math-source') !== null,
      ignoreMutation: () => true,
      destroy() {
        source = null
      }
    }
  }
}
