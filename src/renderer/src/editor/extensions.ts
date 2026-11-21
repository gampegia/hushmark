// Zentrale Liste aller Editor-Erweiterungen.
// Wird von der App UND von den Round-Trip-Tests genutzt, damit Tests exakt den echten Editor prüfen.
import { mergeAttributes, type AnyExtension } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'

export interface ExtensionOptions {
  /** Wandelt einen relativen Bildpfad (z. B. "_assets/x.png") in eine anzeigbare URL um. */
  resolveImage?: (src: string) => string
  placeholder?: string
}

export function createExtensions(opts: ExtensionOptions = {}): AnyExtension[] {
  const resolve = opts.resolveImage ?? ((s: string) => s)

  // Bild: Pfad in der Datei bleibt relativ, nur die Anzeige nutzt die aufgelöste URL.
  const VaultImage = Image.extend({
    renderHTML({ HTMLAttributes }) {
      const src = typeof HTMLAttributes.src === 'string' ? resolve(HTMLAttributes.src) : HTMLAttributes.src
      return ['img', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { src })]
    }
  }).configure({ inline: true, allowBase64: false })

  // Link: Ist der Text gleich der Adresse, wird die nackte URL gespeichert
  // ("https://x.ch" statt "[https://x.ch](https://x.ch)") – im Texteditor viel lesbarer.
  const PlainUrlLink = Link.extend({
    // Marks werden mit Platzhalter gerendert; der echte Linktext steht in ctx.meta.markText
    renderMarkdown: (node, h, ctx) => {
      const href: string = node.attrs?.href ?? ''
      const title: string = node.attrs?.title ?? ''
      const text = h.renderChildren(node)
      const markText = (ctx as { meta?: { markText?: string } } | undefined)?.meta?.markText
      if (!title && markText === href && /^https?:\/\/\S+$/i.test(href)) return text
      return title ? `[${text}](${href} "${title}")` : `[${text}](${href})`
    }
  }).configure({
    openOnClick: false, // Öffnen nur mit Ctrl+Klick (siehe note-editor.ts)
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: 'https'
  })

  return [
    StarterKit.configure({
      underline: false, // kein Markdown-Standard
      link: false
    }),
    PlainUrlLink,
    TaskList,
    TaskItem.configure({ nested: true }),
    Highlight,
    VaultImage,
    TableKit.configure({ table: { resizable: false } }),
    Placeholder.configure({ placeholder: opts.placeholder ?? 'Schreib los …' }),
    Markdown
  ]
}
