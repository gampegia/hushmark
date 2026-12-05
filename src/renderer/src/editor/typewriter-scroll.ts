// Focus mode typewriter scrolling: keeps the active caret line vertically centered in `.note-view`
// after typing or keyboard navigation, never on mouse clicks. View-only: never mutates the document.
import { Extension, type AnyExtension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

export interface CenterScrollInput {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  containerTop: number
  caretTop: number
  caretBottom: number
}

interface TypewriterState {
  /** Incremented whenever a transaction qualifies for typewriter centering. */
  seq: number
}

export const typewriterScrollKey = new PluginKey<TypewriterState>('typewriterScroll')

/** Computes the clamped scrollTop that places the caret's vertical midpoint at the container's vertical center. */
export function computeTypewriterScrollTop(input: CenterScrollInput): number | null {
  const { scrollTop, scrollHeight, clientHeight, containerTop, caretTop, caretBottom } = input
  if (
    !Number.isFinite(scrollTop) ||
    !Number.isFinite(scrollHeight) ||
    !Number.isFinite(clientHeight) ||
    !Number.isFinite(containerTop) ||
    !Number.isFinite(caretTop) ||
    !Number.isFinite(caretBottom)
  ) {
    return null
  }
  if (clientHeight <= 0 || scrollHeight <= clientHeight) return null
  const caretMidY = (caretTop + caretBottom) / 2
  const targetY = containerTop + clientHeight / 2
  const delta = caretMidY - targetY
  const maxScroll = Math.max(0, scrollHeight - clientHeight)
  const next = Math.max(0, Math.min(maxScroll, scrollTop + delta))
  if (Math.abs(next - scrollTop) < 0.5) return null
  return next
}

function isMathSourceFocused(): boolean {
  const active = document.activeElement
  return active instanceof Element && !!active.closest('.math-source')
}

export function typewriterScrollExtension(isEnabled: () => boolean): AnyExtension {
  return Extension.create({
    name: 'typewriterScroll',
    addProseMirrorPlugins() {
      let keyboardActive = false
      let centeredThisUpdate = false
      const suppressPointer = (): boolean => {
        keyboardActive = false
        centeredThisUpdate = false
        return false
      }
      const allowKeyboard = (): boolean => {
        keyboardActive = true
        return false
      }

      return [
        new Plugin<TypewriterState>({
          key: typewriterScrollKey,
          state: {
            init: () => {
              keyboardActive = false
              centeredThisUpdate = false
              return { seq: 0 }
            },
            apply(tr, old) {
              if (!isEnabled() || !keyboardActive) return old
              if (!tr.docChanged && !tr.selectionSet) return old
              if (tr.getMeta('addToHistory') === false) return old
              if (tr.getMeta('preventUpdate')) return old
              if (tr.getMeta('pointer') || tr.getMeta('uiEvent') === 'drop') return old
              if (isMathSourceFocused()) return old
              return { seq: old.seq + 1 }
            }
          },
          props: {
            handleDOMEvents: {
              mousedown: suppressPointer,
              pointerdown: suppressPointer,
              blur: suppressPointer,
              keydown: allowKeyboard,
              beforeinput: allowKeyboard,
              compositionstart: allowKeyboard,
              paste: allowKeyboard,
              cut: allowKeyboard
            },
            handleScrollToSelection() {
              const handled = centeredThisUpdate && isEnabled() && keyboardActive && !isMathSourceFocused()
              centeredThisUpdate = false
              return handled
            }
          },
          view: () => ({
            update(view, prevState) {
              centeredThisUpdate = false
              const cur = typewriterScrollKey.getState(view.state)
              const prev = typewriterScrollKey.getState(prevState)
              if (!cur || cur.seq === 0 || cur.seq === prev?.seq) return
              if (!isEnabled() || isMathSourceFocused()) return
              const container = view.dom.closest<HTMLElement>('.note-view')
              if (!container) return
              let coords: { top: number; bottom: number }
              try {
                coords = view.coordsAtPos(view.state.selection.head)
              } catch {
                return
              }
              centeredThisUpdate = true
              const rect = container.getBoundingClientRect()
              const next = computeTypewriterScrollTop({
                scrollTop: container.scrollTop,
                scrollHeight: container.scrollHeight,
                clientHeight: container.clientHeight,
                containerTop: rect.top,
                caretTop: coords.top,
                caretBottom: coords.bottom
              })
              if (next !== null) container.scrollTop = next
            }
          })
        })
      ]
    }
  })
}
