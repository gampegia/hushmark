// @vitest-environment happy-dom
// Bilder: in der Datei bleibt der relative Pfad, angezeigt wird die aufgelöste vault://-Adresse.
import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { createExtensions } from '../src/renderer/src/editor/extensions'

describe('Bilder', () => {
  it('zeigt aufgelöste URL, speichert relativen Pfad', () => {
    const el = document.createElement('div')
    const editor = new Editor({
      element: el,
      extensions: createExtensions({ resolveImage: (s) => 'vault://local/Ordner/' + s })
    })
    editor.commands.setContent('![x](_assets/a.png)', { contentType: 'markdown' })
    expect(el.querySelector('img:not(.ProseMirror-separator)')?.getAttribute('src')).toBe('vault://local/Ordner/_assets/a.png')
    expect(editor.getMarkdown().trim()).toBe('![x](_assets/a.png)')
    editor.destroy()
  })
})
