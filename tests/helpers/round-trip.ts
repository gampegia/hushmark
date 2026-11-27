// Gemeinsamer Helfer: Markdown in den Editor laden und wieder serialisieren.
import { Editor } from '@tiptap/core'
import { createExtensions } from '../../src/renderer/src/editor/extensions'

export function roundTrip(md: string): string {
  const editor = new Editor({ extensions: createExtensions() })
  editor.commands.setContent(md, { contentType: 'markdown' })
  const out = editor.getMarkdown()
  editor.destroy()
  return out
}

/** Editor mounted on a detached element with `md` loaded. The caller destroys it. */
export function mountEditor(md: string): Editor {
  const editor = new Editor({ element: document.createElement('div'), extensions: createExtensions() })
  editor.commands.setContent(md, { contentType: 'markdown' })
  return editor
}
