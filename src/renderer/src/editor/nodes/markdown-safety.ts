// Markdown safety on load and save: strikethrough only on `~~`, minimal text escaping.
import type { AnyExtension, Editor, JSONContent, MarkdownToken } from '@tiptap/core'
import Strike from '@tiptap/extension-strike'
import { escapeMarkdownText, type EscapeContext } from '../syntax/escape'

type MarkdownLexer = { inlineTokens: (src: string) => MarkdownToken[] }

// `~~text~~` with exactly two tildes on each side, no space inside the delimiters and no
// `~~` in between (single tildes inside are text). Any other tilde run is plain text, so
// marked's built-in GFM rule never reads `~x~` as strikethrough (preflight M9).
function tokenizeTilde(src: string, lexer: MarkdownLexer): MarkdownToken | undefined {
  const run = /^~+/.exec(src)?.[0]
  if (!run) return undefined
  if (run.length === 2 && src[2] && !/\s/.test(src[2])) {
    const close = /(?<!~)~~(?!~)/g
    close.lastIndex = 3
    for (let m = close.exec(src); m; m = close.exec(src)) {
      const inner = src.slice(2, m.index)
      if (/(?<!~)~~(?!~)/.test(inner)) break
      if (/\s/.test(inner[inner.length - 1])) continue
      return { type: 'del', raw: src.slice(0, m.index + 2), text: inner, tokens: lexer.inlineTokens(inner) }
    }
  }
  return { type: 'text', raw: run, text: run }
}

const LIST_ITEMS = new Set(['listItem', 'taskItem'])
const CELLS = new Set(['tableCell', 'tableHeader'])

interface ManagerInternals {
  codeTypes: Set<string>
  serialize: (doc: JSONContent) => string
  encodeTextForMarkdown: (text: string, node: JSONContent, parent?: JSONContent) => string
}

/** Context of a text node inside its block, read from the JSON tree being saved. */
function contextOf(node: JSONContent, parent: JSONContent | undefined, grand: JSONContent | undefined): EscapeContext {
  const kids = parent?.content ?? []
  const i = kids.indexOf(node)
  const type = parent?.type
  const block = type === 'paragraph' ? (CELLS.has(grand?.type ?? '') ? 'cell' : 'paragraph') : type === 'heading' ? 'heading' : 'other'
  const inLink = (node.marks ?? []).some((m) => m.type === 'link')
  // Unknown position: assume the worst (line start, more output after).
  if (i < 0) return { block, inLink, inList: true, lineStart: true, firstLine: true, hasNext: true }
  const before = kids.slice(0, i)
  // A strikethrough that opens or closes right next to this text writes `~~` there.
  const strike = (n: JSONContent | undefined): boolean => !!n?.marks?.some((m) => m.type === 'strike')
  const tilde = (n: JSONContent | undefined): string | undefined => (strike(n) !== strike(node) ? '~' : undefined)
  const ends = (n: JSONContent | undefined): boolean => n?.type === 'hardBreak' || (n?.type === 'text' && (n.text ?? '').endsWith('\n'))
  return {
    block,
    inLink,
    inList: LIST_ITEMS.has(grand?.type ?? ''),
    lineStart: i === 0 || ends(kids[i - 1]),
    firstLine: !before.some((n) => n.type === 'hardBreak' || (n.text ?? '').includes('\n')),
    hasNext: i < kids.length - 1, // a cell ends with ' |', like a line end for every rule
    prevChar: i > 0 ? tilde(kids[i - 1]) : undefined,
    nextChar: i < kids.length - 1 ? tilde(kids[i + 1]) : undefined
  }
}

const installed = new WeakSet<object>()

/** Replaces the editor's text escaping (and HTML entity encoding) with escapeMarkdownText. */
function installEscaping(editor: Editor): void {
  // Private in the .d.ts (see task 1 API facts); an instance override is the supported hook.
  const manager = editor.markdown as unknown as ManagerInternals | undefined
  if (!manager || installed.has(manager)) return
  installed.add(manager)
  const parents = new WeakMap<JSONContent, JSONContent>()
  const serialize = manager.serialize.bind(manager)
  manager.serialize = (doc) => {
    const walk = (n: JSONContent): void => {
      for (const kid of n.content ?? []) {
        parents.set(kid, n)
        walk(kid)
      }
    }
    if (doc && typeof doc === 'object') walk(doc)
    return serialize(doc)
  }
  manager.encodeTextForMarkdown = (text, node, parent) => {
    const code = manager.codeTypes
    if ((parent?.type && code.has(parent.type)) || (node.marks ?? []).some((m) => code.has(m.type))) return text
    return escapeMarkdownText(text, contextOf(node, parent, parent ? parents.get(parent) : undefined))
  }
}

/** Strike that only reads `~~text~~`, plus the minimal text escaping on save. */
export function markdownSafety(): AnyExtension {
  return Strike.extend({
    markdownTokenizer: {
      name: 'strike',
      level: 'inline',
      start: (src: string) => src.indexOf('~'),
      tokenize: (src: string, _tokens: MarkdownToken[], lexer: MarkdownLexer) => tokenizeTilde(src, lexer)
    },
    // Must run after Markdown's onBeforeCreate (it creates editor.markdown): register this
    // extension after Markdown. onCreate (async) is only a fallback.
    onBeforeCreate() {
      installEscaping(this.editor)
    },
    onCreate() {
      installEscaping(this.editor)
    }
  })
}
