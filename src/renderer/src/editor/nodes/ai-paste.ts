// Paste of AI answers. HTML selections (KaTeX with TeX annotation) get math placeholders before
// ProseMirror parses them; Markdown text (copy button, `\( \)` formulas) is inserted as Markdown.
// Runs only on paste. Inside a code block nothing is transformed: the text lands verbatim.
import { Extension, type AnyExtension, type Editor } from '@tiptap/core'
import { Slice } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { choosePasteSource, mathFromHtml, normalizeMathDelimiters, trimCodeEnd } from '../paste/paste-transform'

const inCode = (view: EditorView): boolean => !!view.state.selection.$from.parent.type.spec.code

/** Parses `md` and inserts it like a normal paste: a single paragraph joins the text at the cursor. */
function insertMarkdown(editor: Editor, view: EditorView, md: string): boolean {
  if (!editor.markdown) return false
  const doc = editor.schema.nodeFromJSON(editor.markdown.parse(md))
  if (!doc.content.size) return false
  view.dispatch(view.state.tr.replaceSelection(Slice.maxOpen(doc.content)).scrollIntoView().setMeta('paste', true))
  return true
}

export function aiPaste(): AnyExtension {
  return Extension.create({
    name: 'aiPaste',
    addProseMirrorPlugins() {
      const editor = this.editor
      return [
        new Plugin({
          key: new PluginKey('aiPaste'),
          props: {
            transformPastedHTML: (html, view) => (inCode(view) ? html : trimCodeEnd(mathFromHtml(html))),
            handlePaste: (view, event) => {
              const data = event.clipboardData
              if (!data || inCode(view)) return false
              const text = data.getData('text/plain').replace(/\r\n?/g, '\n')
              if (choosePasteSource({ html: data.getData('text/html'), text }) !== 'markdown') return false
              return insertMarkdown(editor, view, normalizeMathDelimiters(text))
            }
          }
        })
      ]
    }
  })
}
