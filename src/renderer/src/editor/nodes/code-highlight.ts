// Syntax colors for fenced code blocks (display only: decorations never change the document).
// Replaces the official lowlight plugin, which re-highlights every block whenever the cursor sits in
// any code block and auto-detects unknown languages (preflight M5, m14).
import type { AnyExtension } from '@tiptap/core'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { AttrStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { createLowlight, type LanguageFn } from 'lowlight'
// Single grammars only, never the full common bundle.
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

/** highlight.js names; aliases (js, ts, html, sh, …) come from the grammars. */
export const LANGUAGES: Record<string, LanguageFn> = {
  bash, c, cpp, csharp, css, diff, go, java, javascript, json, markdown, php, powershell, python, rust, sql, typescript, xml, yaml
}

export const lowlight = createLowlight(LANGUAGES)

const NAME = 'codeBlock'
const highlightKey = new PluginKey<DecorationSet>('codeHighlight')

interface HastNode {
  type: string
  value?: string
  properties?: { className?: string[] }
  children?: HastNode[]
}

/** Inline decorations for one block; none when the language is missing or not registered (m14). */
function blockDecorations(node: PMNode, pos: number): Decoration[] {
  const language: unknown = node.attrs.language
  if (typeof language !== 'string' || !language || !lowlight.registered(language)) return []
  const decos: Decoration[] = []
  let from = pos + 1
  const walk = (nodes: HastNode[], classes: string[]): void => {
    for (const n of nodes) {
      const cls = n.properties?.className ? [...classes, ...n.properties.className] : classes
      if (n.children) walk(n.children, cls)
      else {
        const to = from + (n.value ?? '').length
        if (cls.length && to > from) decos.push(Decoration.inline(from, to, { class: cls.join(' ') }))
        from = to
      }
    }
  }
  walk(lowlight.highlight(language, node.textContent).children as HastNode[], [])
  return decos
}

function fullScan(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === NAME) decos.push(...blockDecorations(node, pos))
    return !node.isTextblock
  })
  return DecorationSet.create(doc, decos)
}

/** Changed ranges of a transaction, in positions of the final document. */
function changedRanges(tr: Transaction): [number, number][] {
  const ranges: [number, number][] = []
  tr.steps.forEach((step, i) => {
    const rest = tr.mapping.slice(i + 1)
    if (step instanceof AttrStep) {
      // Attribute steps have an empty map; the node starts at step.pos.
      const p = tr.mapping.slice(i).map(step.pos, 1)
      ranges.push([p, p + 1])
      return
    }
    step.getMap().forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      ranges.push([rest.map(newFrom, -1), rest.map(newTo, 1)])
    })
  })
  return ranges
}

/** Code blocks (position → node) overlapping any changed range. */
function touchedBlocks(doc: PMNode, ranges: [number, number][]): Map<number, PMNode> {
  const found = new Map<number, PMNode>()
  const size = doc.content.size
  for (const [a, b] of ranges) {
    const from = Math.max(0, Math.min(a, size))
    const to = Math.max(from, Math.min(b, size))
    for (const p of [from, to]) {
      const $p = doc.resolve(p)
      for (let d = $p.depth; d > 0; d--) {
        if ($p.node(d).type.name === NAME) found.set($p.before(d), $p.node(d))
      }
    }
    if (to > from) {
      doc.nodesBetween(from, to, (node, pos) => {
        if (node.type.name === NAME) found.set(pos, node)
        return !node.isTextblock
      })
    }
  }
  return found
}

function codeHighlight(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, { doc }) => fullScan(doc),
      apply(tr, old) {
        if (!tr.docChanged) return old
        let set = old.map(tr.mapping, tr.doc)
        const blocks = touchedBlocks(tr.doc, changedRanges(tr))
        if (!blocks.size) return set
        const stale: Decoration[] = []
        const fresh: Decoration[] = []
        blocks.forEach((node, pos) => {
          stale.push(...set.find(pos, pos + node.nodeSize))
          fresh.push(...blockDecorations(node, pos))
        })
        set = set.remove(stale)
        return set.add(tr.doc, fresh)
      }
    },
    props: { decorations: (state) => highlightKey.getState(state) }
  })
}

/** CodeBlockLowlight (Markdown, options, commands) with the official highlight plugin swapped out. */
export function createCodeBlock(): AnyExtension {
  return CodeBlockLowlight.extend({
    addProseMirrorPlugins() {
      const inherited = this.parent?.() ?? []
      // The official plugin's key is `lowlight$` (PluginKey("lowlight")).
      const kept = inherited.filter((p) => !(p as unknown as { key: string }).key.startsWith('lowlight$'))
      return [...kept, codeHighlight()]
    }
  }).configure({ lowlight, defaultLanguage: null })
}
