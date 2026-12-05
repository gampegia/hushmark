// Zentrale Liste aller Editor-Erweiterungen.
// Wird von der App UND von den Round-Trip-Tests genutzt, damit Tests exakt den echten Editor prüfen.
import { Extension, mergeAttributes, type AnyExtension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { Marked, type marked } from 'marked'
import type { LinkKind } from '../../../shared/links'
import { dumpListMove } from './dump-move'
import { focusDimExtension } from './focus-dim'
import { typewriterScrollExtension } from './typewriter-scroll'
import { aiPaste } from './nodes/ai-paste'
import { markdownSafety } from './nodes/markdown-safety'
import { Callout, CalloutKeys, CalloutTitle, QuoteBlockquote } from './nodes/callout'
import { createCodeBlock } from './nodes/code-highlight'
import { withMermaidNodeView, type MermaidRenderer } from './nodes/mermaid'
import { EmojiShortcode } from './nodes/emoji-shortcode'
import { FootnoteDef, FootnoteGroup, FootnoteLiteral, FootnoteRef, FootnoteView } from './nodes/footnotes'
import { KeptEscape, MathBlock, MathInline, TexSource } from './nodes/math'
import { HeadingListItem } from './nodes/list-item'
import { NumericOrderedList } from './nodes/ordered-list'
import { RawBlock, RawHtmlInline, TightDocument, linkDefinitionExtension } from './nodes/raw-html'
import { SafeTable, SafeTableCell, SafeTableHeader, TableKeys, TableRow } from './nodes/table'
import { slashCommands, type SlashHooks } from './slash'
import { RESCAN_DELAY, createTypingTracker } from './typing'

export interface ExtensionOptions {
  /** Wandelt einen relativen Bildpfad (z. B. "_assets/x.png") in eine anzeigbare URL um. */
  resolveImage?: (src: string) => string
  placeholder?: string
  /** Art eines Link-Ziels (Notiz, Web, kaputt …); steuert die CSS-Klasse "link-<art>". */
  linkKind?: (href: string) => LinkKind
  /** Wird nach getipptem "[[" aufgerufen; range umfasst die beiden Klammern. */
  onLinkTrigger?: (range: { from: number; to: number }) => void
  /** True while the note is a dump list: checked entries then move to "## Erledigt". Default: never. */
  isDumpList?: () => boolean
  /** Slash menu hooks. The slash plugin is always installed; without hooks it tracks and decorates only. */
  slash?: SlashHooks
  /** True while focus mode paragraph dimming is active. Default: never. */
  isFocusDim?: () => boolean
  /** True while focus mode typewriter scrolling is active. Default: never. */
  isFocusTypewriter?: () => boolean
  /** Optional custom Mermaid renderer (used by unit tests; defaults to offline bundled Mermaid). */
  renderMermaid?: MermaidRenderer
}

const KATEX_OPTIONS = { throwOnError: false, trust: false }
const linkStyleKey = new PluginKey<LinkStyleState>('linkStyles')

interface LinkStyleState {
  deco: DecorationSet
  stale: boolean // true: nach Tippen nur verschoben, Neubewertung steht aus
}

/** Bewertet alle Links neu, z. B. wenn sich der Notiz-Index geändert hat. */
export function refreshLinkStyles(editor: Editor): void {
  if (editor.isDestroyed) return
  editor.view.dispatch(editor.state.tr.setMeta(linkStyleKey, 'rescan').setMeta('addToHistory', false))
}

// Nach Markdown-Regeln muss das Linkziel in <…>, wenn es Leerraum, spitze Klammern
// oder unausgeglichene runde Klammern enthält – sonst liest der Parser es anders zurück.
function needsAngle(href: string): boolean {
  if (/[\s<>]/.test(href)) return true
  let depth = 0
  for (let i = 0; i < href.length; i++) {
    const c = href[i]
    if (c === '\\') i++
    else if (c === '(') depth++
    else if (c === ')' && --depth < 0) return true
  }
  return depth !== 0
}

function formatHref(href: string): string {
  return needsAngle(href) ? `<${href.replace(/[<>]/g, (c) => '\\' + c)}>` : href
}

// Ein Inline-Decoration pro verlinktem Textstück. ProseMirror legt dafür ein <span>
// innerhalb des <a> an; CSS greift deshalb über "a:has(.link-broken)".
function scanLinks(doc: PMNode, kind: (href: string) => LinkKind): DecorationSet {
  const cache = new Map<string, LinkKind>()
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find((m) => m.type.name === 'link')
    const href: string | undefined = mark?.attrs.href
    if (href == null) return
    let k = cache.get(href)
    if (k === undefined) cache.set(href, (k = kind(href)))
    const attrs = k === 'broken' ? { class: 'link-broken', title: 'Verlinkte Notiz nicht gefunden' } : { class: 'link-' + k }
    decos.push(Decoration.inline(pos, pos + node.nodeSize, attrs))
  })
  return DecorationSet.create(doc, decos)
}

// Notiz-Links: Klassen je Linkart und der "[["-Auslöser für den Link-Picker.
function noteLinks(opts: ExtensionOptions): AnyExtension {
  return Extension.create({
    name: 'noteLinks',
    priority: 1000, // vor den Eingaberegeln, damit jeder Tastendruck hier ankommt
    addProseMirrorPlugins() {
      const typing = createTypingTracker()
      const kind = opts.linkKind
      const trigger = opts.onLinkTrigger

      const handleTextInput = (
        view: { state: EditorState; dispatch: (tr: Transaction) => void },
        from: number,
        to: number,
        text: string
      ): boolean => {
        typing.markTyping()
        if (!trigger || text !== '[' || from !== to) return false
        const { state } = view
        const $from = state.doc.resolve(from)
        if ($from.parent.type.spec.code || $from.parentOffset === 0) return false
        if ((state.storedMarks ?? $from.marks()).some((m) => m.type.spec.code)) return false
        if (state.doc.textBetween(from - 1, from) !== '[') return false
        view.dispatch(state.tr.insertText('[', from, to))
        trigger({ from: from - 1, to: from + 1 })
        return true
      }

      const plugin = new Plugin<LinkStyleState>({
        key: linkStyleKey,
        state: {
          init: (_, state) => ({ deco: kind ? scanLinks(state.doc, kind) : DecorationSet.empty, stale: false }),
          apply(tr, old, _oldState, newState) {
            if (!kind) return old
            if (tr.getMeta(linkStyleKey) === 'rescan') return { deco: scanLinks(newState.doc, kind), stale: false }
            if (!tr.docChanged) return old
            // Tippen: nur verschieben, später gesammelt neu bewerten. Alles andere sofort.
            if (typing.isTyping(tr)) return { deco: old.deco.map(tr.mapping, tr.doc), stale: true }
            return { deco: scanLinks(newState.doc, kind), stale: false }
          }
        },
        props: {
          decorations: (state) => linkStyleKey.getState(state)?.deco,
          handleTextInput,
          handleKeyDown: typing.props.handleKeyDown
        },
        view: () => {
          let timer: ReturnType<typeof setTimeout> | undefined
          return {
            update(view) {
              if (!linkStyleKey.getState(view.state)?.stale) return
              clearTimeout(timer)
              timer = setTimeout(() => {
                if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(linkStyleKey, 'rescan').setMeta('addToHistory', false))
              }, RESCAN_DELAY)
            },
            destroy: () => clearTimeout(timer)
          }
        }
      })
      return [plugin]
    }
  })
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

  // Link: Ist der Text gleich der Adresse (URL, E-Mail oder www.) und sicher nackt lesbar
  // (geprüft von settleBareLinks in markdown-safety.ts), wird er nackt gespeichert.
  const PlainUrlLink = Link.extend({
    renderMarkdown: (node, h) => {
      const href: string = node.attrs?.href ?? ''
      const title: string = node.attrs?.title ?? ''
      const text = h.renderChildren(node)
      if (!title && node.attrs?.bare === true) return text
      const dest = formatHref(href)
      return title ? `[${text}](${dest} "${title}")` : `[${text}](${dest})`
    }
  }).configure({
    openOnClick: false, // Öffnen übernimmt note-editor.ts (Link-Host)
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: 'https'
  })

  return [
    StarterKit.configure({
      underline: false, // kein Markdown-Standard
      link: false,
      strike: false, // markdownSafety: strike only on ~~
      document: false, // TightDocument
      blockquote: false, // QuoteBlockquote
      orderedList: false, // NumericOrderedList
      listItem: false, // HeadingListItem
      codeBlock: false // createCodeBlock (syntax colors)
    }),
    TightDocument,
    withMermaidNodeView(createCodeBlock(), opts.renderMermaid),
    NumericOrderedList,
    HeadingListItem,
    QuoteBlockquote,
    Callout,
    CalloutTitle,
    CalloutKeys,
    PlainUrlLink,
    TaskList,
    TaskItem.configure({ nested: true }),
    Highlight,
    VaultImage,
    SafeTable.configure({ resizable: false }),
    TableRow,
    SafeTableCell,
    SafeTableHeader,
    TableKeys,
    Placeholder.configure({ placeholder: opts.placeholder ?? 'Schreib los …' }),
    RawBlock,
    RawHtmlInline,
    EmojiShortcode,
    FootnoteRef,
    FootnoteGroup,
    FootnoteDef,
    FootnoteLiteral,
    FootnoteView,
    // KaTeX never throws on bad input and never trusts commands like \href (global constraints).
    MathInline.configure({ katexOptions: KATEX_OPTIONS }),
    MathBlock.configure({ katexOptions: KATEX_OPTIONS }),
    KeptEscape,
    TexSource,
    // Own marked instance per editor: the shared default would collect every editor's tokenizers.
    // Link reference definitions are kept as raw blocks (linkDefinitionExtension).
    Markdown.configure({ marked: new Marked(linkDefinitionExtension as never) as unknown as typeof marked }), // option is typed as the default export
    markdownSafety(), // after Markdown: installs the text escaping on editor.markdown
    slashCommands(opts.slash),
    noteLinks(opts),
    aiPaste(),
    dumpListMove(opts.isDumpList ?? (() => false)),
    focusDimExtension(opts.isFocusDim ?? (() => false)),
    typewriterScrollExtension(opts.isFocusTypewriter ?? (() => false))
  ]
}
