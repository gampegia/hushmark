// Shared typing detection for decoration plugins (note links, footnote numbers): while the user
// types, a plugin only maps its decorations and rescans once after RESCAN_DELAY.
import type { Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

export const RESCAN_DELAY = 250 // ms nach dem letzten Tastendruck
export const TYPING_WINDOW = 100 // ms nach keydown/Texteingabe, in denen Änderungen als Tippen zählen

export interface TypingTracker {
  markTyping(): void
  /** True when `tr` counts as typing: inside the window after a key or text input, or IME composition. */
  isTyping(tr: Transaction): boolean
  /** Plugin props that mark typing and never handle the event. */
  props: {
    handleKeyDown(view: EditorView, ev: KeyboardEvent): boolean
    handleTextInput(view: EditorView, from: number, to: number, text: string): boolean
  }
}

export function createTypingTracker(): TypingTracker {
  // Zeitfenster nach einem Tastendruck, in dem Änderungen als Tippen gelten. Nicht nur
  // synchron: Backspace/Entf löscht der Browser nativ, ProseMirror meldet das erst später
  // über den DOM-Observer.
  let typingUntil = 0
  const markTyping = (): void => {
    typingUntil = Date.now() + TYPING_WINDOW
  }
  return {
    markTyping,
    isTyping: (tr) => Date.now() <= typingUntil || tr.getMeta('composition') !== undefined,
    props: {
      // Backspace, Entf, Enter … zählen als Tippen; Tastenkürzel (z. B. Ctrl+Z) nicht.
      handleKeyDown: (_view, ev) => {
        if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) markTyping()
        return false
      },
      handleTextInput: () => {
        markTyping()
        return false
      }
    }
  }
}
