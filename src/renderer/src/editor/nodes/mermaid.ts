// Mermaid diagrams: NodeView for `codeBlock` when `(language ?? '').toLowerCase() === 'mermaid'`.
// Shows a calm, theme-aware SVG preview at rest; clicking opens the real ProseMirror code content
// so native undo, verbatim paste, and autosave work directly on the document.
import type { AnyExtension, Editor } from '@tiptap/core'
import type { CodeBlock } from '@tiptap/extension-code-block'
import { isHistoryTransaction } from '@tiptap/pm/history'
import type { Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { AttrStep, ReplaceAroundStep, ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type NodeView } from '@tiptap/pm/view'
import { isMermaidLanguage, sanitizeMermaidSvg } from '../../../../shared/mermaid'

export type MermaidTheme = 'light' | 'dark'
export type MermaidRenderer = (source: string, theme: MermaidTheme) => Promise<string>

const MERMAID_EDITING = 'mermaidEditing'
const SYNTAX_HINT = 'Diagramm-Syntaxfehler'
const FONT_FAMILY = "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"

export const mermaidEditKey = new PluginKey<number | null>('mermaidEdit')

const isMermaidNode = (node: PMNode | null | undefined): boolean =>
  !!node && node.type.name === 'codeBlock' && isMermaidLanguage(node.attrs.language)

const isEditingDeco = (decos: readonly Decoration[]): boolean =>
  decos.some((d) => (d.spec as Record<string, unknown>)[MERMAID_EDITING] === true)

function currentTheme(): MermaidTheme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

type ThemeListener = (theme: MermaidTheme) => void
const themeListeners = new Set<ThemeListener>()
let themeObserver: MutationObserver | null = null
let observedTheme: MermaidTheme | null = null

function subscribeTheme(listener: ThemeListener): () => void {
  themeListeners.add(listener)
  if (!themeObserver && typeof MutationObserver !== 'undefined') {
    observedTheme = currentTheme()
    themeObserver = new MutationObserver(() => {
      const next = currentTheme()
      if (next === observedTheme) return
      observedTheme = next
      for (const fn of themeListeners) fn(next)
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  }
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect()
      themeObserver = null
      observedTheme = null
    }
  }
}

let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null
let renderQueue: Promise<unknown> = Promise.resolve()
let renderIdCounter = 0

/** Renders a Mermaid source string using the offline bundled library in strict mode. */
export function renderBundledMermaid(source: string, theme: MermaidTheme): Promise<string> {
  const run = async (): Promise<string> => {
    mermaidModulePromise ??= import('mermaid')
    const { default: mermaid } = await mermaidModulePromise
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      suppressErrorRendering: true,
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels'],
      flowchart: { htmlLabels: false },
      theme: theme === 'dark' ? 'dark' : 'default',
      fontFamily: FONT_FAMILY
    })
    const { svg } = await mermaid.render(`mermaid-ed-${++renderIdCounter}`, source)
    return svg
  }
  const next = renderQueue.then(run, run)
  renderQueue = next.catch(() => undefined)
  return next
}

function isFullDocReplace(tr: Transaction, oldState: EditorState): boolean {
  if (tr.steps.length !== 1 || !(tr.steps[0] instanceof ReplaceStep)) return false
  const step = tr.steps[0] as ReplaceStep
  return step.from === 0 && step.to === oldState.doc.content.size
}

function stepTouchesBlock(tr: Transaction, blockPos: number, blockEnd: number): boolean {
  let touched = false
  tr.steps.forEach((step, i) => {
    if (touched) return
    if (step instanceof AttrStep) {
      const p = tr.mapping.slice(i).map(step.pos, 1)
      if (p >= blockPos && p < blockEnd) touched = true
      return
    }
    const rest = tr.mapping.slice(i + 1)
    if (step instanceof ReplaceAroundStep) {
      const here = tr.mapping.slice(i)
      const a = here.map(step.gapFrom, 1)
      const b = here.map(step.gapTo, -1)
      if (a < blockEnd && b > blockPos) touched = true
    }
    step.getMap().forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      const a = rest.map(newFrom, -1)
      const b = rest.map(newTo, 1)
      if (a <= blockPos && b >= blockEnd) touched = true
      else if (a >= blockPos && a < blockEnd) touched = true
      else if (b > blockPos && b <= blockEnd) touched = true
    })
  })
  return touched
}

function nextOpenPos(tr: Transaction, prevOpen: number | null, oldState: EditorState, newState: EditorState): number | null {
  const meta = tr.getMeta(mermaidEditKey) as { openPos: number | null } | undefined
  if (meta !== undefined) return meta.openPos
  if (tr.getMeta('preventUpdate')) return null
  if (!tr.getMeta('paste') && isFullDocReplace(tr, oldState)) return null

  const sel = newState.selection
  if (prevOpen !== null) {
    const mapped = tr.mapping.mapResult(prevOpen, -1)
    if (mapped.deleted) return null
    const node = newState.doc.nodeAt(mapped.pos)
    if (!isMermaidNode(node)) return null
    if (sel instanceof TextSelection && mapped.pos < sel.from && sel.to < mapped.pos + node!.nodeSize) {
      return mapped.pos
    }
    return null
  }

  if (isHistoryTransaction(tr) || tr.getMeta('addToHistory') === false) return null
  if (!(sel instanceof TextSelection) || !sel.$from.sameParent(sel.$to)) return null
  const parent = sel.$from.parent
  if (!isMermaidNode(parent)) return null
  if (tr.getMeta('paste') && parent.textContent.trim() !== '') return null
  const blockPos = sel.$from.before()
  const touched = tr.docChanged && stepTouchesBlock(tr, blockPos, blockPos + parent.nodeSize)
  if (!tr.selectionSet && !touched) return null
  return blockPos
}

function createMermaidPlugin(editor: Editor): Plugin<number | null> {
  return new Plugin<number | null>({
    key: mermaidEditKey,
    state: {
      init: () => null,
      apply: (tr, prev, oldState, newState) => nextOpenPos(tr, prev, oldState, newState)
    },
    props: {
      decorations(state) {
        const openPos = mermaidEditKey.getState(state)
        if (openPos === null || openPos === undefined) return null
        const node = state.doc.nodeAt(openPos)
        if (!isMermaidNode(node)) return null
        return DecorationSet.create(state.doc, [Decoration.node(openPos, openPos + node!.nodeSize, {}, { [MERMAID_EDITING]: true })])
      },
      handleDOMEvents: {
        blur(view) {
          if (editor.isDestroyed) return false
          const openPos = mermaidEditKey.getState(view.state)
          if (openPos === null || openPos === undefined) return false
          const node = view.state.doc.nodeAt(openPos)
          const tr = view.state.tr.setMeta(mermaidEditKey, { openPos: null }).setMeta('addToHistory', false)
          if (isMermaidNode(node)) {
            tr.setSelection(NodeSelection.create(view.state.doc, openPos))
          }
          view.dispatch(tr)
          return false
        }
      }
    }
  })
}

function createMermaidView(
  initialNode: PMNode,
  getPos: () => number | undefined,
  editor: Editor,
  initialDecos: readonly Decoration[],
  renderMermaid: MermaidRenderer
) {
  const dom = document.createElement('div')
  dom.className = 'mermaid-block'

  const preview = document.createElement('div')
  preview.className = 'mermaid-preview'
  preview.contentEditable = 'false'
  preview.setAttribute('role', 'button')
  preview.tabIndex = 0
  preview.setAttribute('aria-label', 'Mermaid-Diagramm bearbeiten')

  const pre = document.createElement('pre')
  pre.className = 'mermaid-source'
  pre.spellcheck = false
  const code = document.createElement('code')
  pre.append(code)

  const hint = document.createElement('div')
  hint.className = 'mermaid-hint'
  hint.contentEditable = 'false'
  hint.textContent = SYNTAX_HINT

  dom.append(preview, pre, hint)

  let current = initialNode
  let editing = isEditingDeco(initialDecos)
  let status: 'pending' | 'ready' | 'error' = 'pending'
  let renderedSource: string | null = null
  let renderedTheme: MermaidTheme | null = null
  let renderSeq = 0
  let destroyed = false

  function syncCodeClass(node: PMNode): void {
    const lang = typeof node.attrs.language === 'string' ? node.attrs.language : ''
    code.className = lang ? `language-${lang}` : ''
  }

  function syncVisibility(): void {
    const showPreview = !editing && status === 'ready'
    const showError = status === 'error'
    const showSource = editing || status !== 'ready'

    dom.classList.toggle('mermaid-editing', editing)
    dom.classList.toggle('mermaid-ready', status === 'ready')
    dom.classList.toggle('mermaid-error', showError)

    preview.hidden = !showPreview
    pre.hidden = !showSource
    hint.hidden = !showError
  }

  async function renderDiagram(): Promise<void> {
    const source = current.textContent
    const theme = currentTheme()
    if (source.trim() === '') {
      ++renderSeq
      status = 'error'
      renderedSource = source
      renderedTheme = theme
      preview.innerHTML = ''
      syncVisibility()
      return
    }
    if (status !== 'pending' && renderedSource === source && renderedTheme === theme) {
      syncVisibility()
      return
    }

    const seq = ++renderSeq
    try {
      const rawSvg = await renderMermaid(source, theme)
      if (destroyed || seq !== renderSeq) return
      if (editing) {
        status = 'pending'
        renderedSource = null
        renderedTheme = null
        syncVisibility()
        return
      }
      const cleanSvg = sanitizeMermaidSvg(rawSvg)
      if (!cleanSvg) {
        status = 'error'
        preview.innerHTML = ''
      } else {
        status = 'ready'
        preview.innerHTML = cleanSvg
      }
      renderedSource = source
      renderedTheme = theme
    } catch {
      if (destroyed || seq !== renderSeq) return
      if (editing) {
        status = 'pending'
        renderedSource = null
        renderedTheme = null
        syncVisibility()
        return
      }
      status = 'error'
      renderedSource = source
      renderedTheme = theme
      preview.innerHTML = ''
    }
    syncVisibility()
  }

  function enterEdit(): void {
    if (!editor.isEditable || destroyed) return
    const pos = getPos()
    if (pos === undefined) return
    const endPos = pos + 1 + current.content.size
    const tr = editor.state.tr
      .setSelection(TextSelection.create(editor.state.doc, endPos))
      .setMeta(mermaidEditKey, { openPos: pos })
      .setMeta('addToHistory', false)
    editor.view.dispatch(tr)
    editor.view.focus()
  }

  preview.addEventListener('mousedown', (e) => {
    if (e.button === 0 && editor.isEditable) e.preventDefault()
  })
  preview.addEventListener('click', (e) => {
    if (e.button === 0) enterEdit()
  })
  preview.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      enterEdit()
    }
  })

  const unsubscribeTheme = subscribeTheme(() => {
    if (destroyed) return
    if (!editing) void renderDiagram()
    else renderedTheme = null
  })

  syncCodeClass(current)
  syncVisibility()
  if (!editing) void renderDiagram()

  return {
    dom,
    contentDOM: code,
    update(nextNode: PMNode, decos: readonly Decoration[]) {
      if (nextNode.type !== current.type || !isMermaidNode(nextNode)) return false
      const prevText = current.textContent
      const nextEditing = isEditingDeco(decos)
      const langChanged = nextNode.attrs.language !== current.attrs.language
      current = nextNode
      if (langChanged) syncCodeClass(nextNode)

      const wasEditing = editing
      editing = nextEditing
      const textChanged = nextNode.textContent !== prevText
      const stale = renderedSource !== nextNode.textContent || renderedTheme !== currentTheme()

      if (!editing && (wasEditing || textChanged || stale)) {
        void renderDiagram()
      } else if (editing && textChanged && status === 'error') {
        status = 'pending'
      }
      syncVisibility()
      return true
    },
    stopEvent: (e: Event) => e.target instanceof Element && e.target.closest('.mermaid-preview') !== null,
    ignoreMutation: (m: MutationRecord | { type: 'selection'; target: globalThis.Node }) =>
      m.type !== 'selection' && !code.contains(m.target),
    destroy() {
      destroyed = true
      unsubscribeTheme()
    }
  }
}

/** Enhances `codeBlock` with the Mermaid diagram NodeView while keeping all other languages unchanged. */
export function withMermaidNodeView(codeBlockExt: typeof CodeBlock, renderMermaid: MermaidRenderer = renderBundledMermaid): AnyExtension {
  return codeBlockExt.extend({
    addNodeView() {
      return ({ node, getPos, editor, decorations }) => {
        if (!isMermaidNode(node)) return undefined as unknown as NodeView
        return createMermaidView(node, getPos as () => number | undefined, editor, decorations, renderMermaid)
      }
    },
    addProseMirrorPlugins() {
      return [...(this.parent?.() ?? []), createMermaidPlugin(this.editor)]
    },
    addKeyboardShortcuts() {
      const parentShortcuts = this.parent?.() ?? {}
      return {
        ...parentShortcuts,
        Escape: ({ editor }) => {
          const openPos = mermaidEditKey.getState(editor.state)
          if (openPos === null || openPos === undefined) return false
          const node = editor.state.doc.nodeAt(openPos)
          if (!isMermaidNode(node)) return false
          const tr = editor.state.tr
            .setSelection(NodeSelection.create(editor.state.doc, openPos))
            .setMeta(mermaidEditKey, { openPos: null })
            .setMeta('addToHistory', false)
          editor.view.dispatch(tr)
          return true
        },
        Enter: ({ editor }) => {
          const sel = editor.state.selection
          if (sel instanceof NodeSelection && isMermaidNode(sel.node)) {
            const pos = sel.from
            const tr = editor.state.tr
              .setSelection(TextSelection.create(editor.state.doc, pos + 1 + sel.node.content.size))
              .setMeta(mermaidEditKey, { openPos: pos })
              .setMeta('addToHistory', false)
            editor.view.dispatch(tr)
            return true
          }
          return parentShortcuts.Enter?.({ editor }) ?? false
        }
      }
    }
  })
}
