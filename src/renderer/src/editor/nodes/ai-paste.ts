// Paste of AI answers. HTML selections (KaTeX with TeX annotation) get math placeholders before
// ProseMirror parses them; Markdown text (copy button, `\( \)` formulas) is inserted as Markdown.
// Runs only on paste. Inside a code block, inline code or inline raw HTML nothing is transformed:
// the text lands verbatim.
import { Extension, type AnyExtension, type Editor } from '@tiptap/core'
import { Fragment, Slice, type Node as PMNode, type ResolvedPos, type Schema } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { CellSelection, handlePaste as tableHandlePaste, isInTable } from '@tiptap/pm/tables'
import type { EditorView } from '@tiptap/pm/view'
import { choosePasteSource, cleanPastedHtml, normalizeMathDelimiters } from '../paste/paste-transform'
import { inlineMathReadsBack, joinTexLines } from '../syntax/math-scan'

const inCode = (view: EditorView): boolean => !!view.state.selection.$from.parent.type.spec.code

/** Cursor inside a code mark (inline code, inline raw HTML, TeX source). */
const inCodeMark = (view: EditorView): boolean => view.state.selection.$from.marks().some((m) => !!m.type.spec.code)

/** Selection contained within a single heading. */
const inHeading = (view: EditorView): boolean => {
  const { $from, $to } = view.state.selection
  return $from.parent.type.name === 'heading' && $from.sameParent($to)
}

/** Selection starts inside a heading (including selections spanning into a following block). */
const startsInHeading = (view: EditorView): boolean => view.state.selection.$from.parent.type.name === 'heading'

function cellOf($pos: ResolvedPos): PMNode | null {
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d)
    const role = node.type.spec.tableRole
    if (role === 'cell' || role === 'header_cell') return node
  }
  return null
}

/** Selection contained within a single table cell (not a CellSelection). */
const inSingleTableCell = (view: EditorView): boolean => {
  const sel = view.state.selection
  if (sel instanceof CellSelection) return false
  const fromCell = cellOf(sel.$from)
  return fromCell !== null && fromCell === cellOf(sel.$to)
}

/** Selection starts inside a table cell (TextSelection inside a cell). */
const startsInTableCell = (view: EditorView): boolean => {
  const sel = view.state.selection
  return !(sel instanceof CellSelection) && cellOf(sel.$from) !== null
}

/** True when the slice represents table/row/cell nodes for prosemirror-tables multi-cell paste. */
function isTableSlice(slice: Slice): boolean {
  if (slice.size === 0) return false
  let { content, openStart, openEnd } = slice
  while (content.childCount === 1 && ((openStart > 0 && openEnd > 0) || content.child(0).type.spec.tableRole === 'table')) {
    openStart--
    openEnd--
    content = content.child(0).content
  }
  if (content.childCount === 0) return false
  const role = content.child(0).type.spec.tableRole
  return role === 'row' || role === 'cell' || role === 'header_cell'
}

function sanitizeCellsFragment(fragment: Fragment, schema: Schema): Fragment {
  const out: PMNode[] = []
  fragment.forEach((child) => {
    const role = child.type.spec.tableRole
    if (role === 'cell' || role === 'header_cell') {
      const para = schema.nodes.paragraph.create(null, flattenToInline(child.content, schema))
      out.push(child.type.create(child.attrs, para, child.marks))
    } else if (role === 'table' || role === 'row') {
      out.push(child.copy(sanitizeCellsFragment(child.content, schema)))
    } else {
      out.push(child)
    }
  })
  return Fragment.from(out)
}

/** Flattens a fragment into one-line inline nodes for headings (breaks become spaces, blockMath becomes inline). */
function flattenToInline(fragment: Fragment, schema: Schema): PMNode[] {
  const out: PMNode[] = []
  let needSpace = false
  const pushSpace = (): void => {
    if (!out.length) return
    const last = out[out.length - 1]
    if (last.isText && /\s$/.test(last.text ?? '')) return
    out.push(schema.text(' '))
  }
  const walk = (frag: Fragment): void => {
    frag.forEach((child) => {
      if (child.isText) {
        const cleaned = (child.text ?? '').replace(/[ \t]*\r?\n+[ \t]*/g, ' ')
        if (!cleaned) return
        if (needSpace && !/^\s/.test(cleaned)) pushSpace()
        needSpace = false
        out.push(child.marks.length ? schema.text(cleaned, child.marks) : schema.text(cleaned))
      } else if (child.type.name === 'hardBreak') {
        needSpace = true
      } else if (child.type.name === 'blockMath') {
        const tex = joinTexLines(String(child.attrs.latex ?? ''))
        if (!tex) return
        if (out.length || needSpace) pushSpace()
        needSpace = false
        const mathType = schema.nodes.inlineMath
        out.push(mathType && inlineMathReadsBack(tex, '') ? mathType.create({ latex: tex, delim: '$' }) : schema.text(tex))
        needSpace = true
      } else if (child.isInline) {
        if (needSpace) {
          pushSpace()
          needSpace = false
        }
        out.push(child)
      } else if (child.isBlock) {
        if (out.length) needSpace = true
        walk(child.content)
        if (out.length) needSpace = true
      }
    })
  }
  walk(fragment)
  return out
}

/** Ensures no raw newlines or hard breaks enter a heading on paste (single-heading or cross-block selection). */
function sanitizeHeadingSlice(slice: Slice, view: EditorView): Slice {
  const schema = view.state.schema
  if (inHeading(view)) return new Slice(Fragment.from(flattenToInline(slice.content, schema)), 0, 0)
  if (!startsInHeading(view) || slice.content.childCount === 0) return slice
  const first = slice.content.firstChild!
  if (first.isInline) return new Slice(Fragment.from(flattenToInline(slice.content, schema)), 0, 0)
  // Cross-block selection starting in a heading: flatten only the first block (which merges into
  // the heading) and keep any remaining blocks intact.
  const firstPara = schema.nodes.paragraph.create(null, flattenToInline(Fragment.from(first), schema))
  const rest: PMNode[] = []
  for (let i = 1; i < slice.content.childCount; i++) rest.push(slice.content.child(i))
  return new Slice(Fragment.from([firstPara, ...rest]), 1, rest.length ? slice.openEnd : 1)
}

/** Keeps multi-cell table slices intact (flattening each cell), and flattens non-table content inside a cell. */
function sanitizeTableSlice(slice: Slice, view: EditorView): Slice {
  const schema = view.state.schema
  if (isTableSlice(slice)) {
    return new Slice(sanitizeCellsFragment(slice.content, schema), slice.openStart, slice.openEnd)
  }
  if (!isInTable(view.state)) return slice
  if (view.state.selection instanceof CellSelection || inSingleTableCell(view)) {
    return new Slice(Fragment.from(flattenToInline(slice.content, schema)), 0, 0)
  }
  if (!startsInTableCell(view) || slice.content.childCount === 0) return slice
  const first = slice.content.firstChild!
  if (first.isInline) return new Slice(Fragment.from(flattenToInline(slice.content, schema)), 0, 0)
  const firstPara = schema.nodes.paragraph.create(null, flattenToInline(Fragment.from(first), schema))
  const rest: PMNode[] = []
  for (let i = 1; i < slice.content.childCount; i++) rest.push(slice.content.child(i))
  return new Slice(Fragment.from([firstPara, ...rest]), 1, rest.length ? slice.openEnd : 1)
}

/** Parses `md` and inserts it like a normal paste: a single paragraph joins the text at the cursor. */
function insertMarkdown(editor: Editor, view: EditorView, md: string): boolean {
  if (!editor.markdown) return false
  const doc = editor.schema.nodeFromJSON(editor.markdown.parse(md))
  if (!doc.content.size) return false
  const raw = Slice.maxOpen(doc.content)
  if (isInTable(view.state)) {
    if (isTableSlice(raw)) {
      const tableSlice = sanitizeTableSlice(new Slice(doc.content, 0, 0), view)
      return tableHandlePaste(view, null as unknown as ClipboardEvent, tableSlice)
    }
    const slice = sanitizeTableSlice(raw, view)
    if (view.state.selection instanceof CellSelection) {
      return tableHandlePaste(view, null as unknown as ClipboardEvent, slice)
    }
    view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true))
    return true
  }
  const slice = startsInHeading(view) ? sanitizeHeadingSlice(raw, view) : raw
  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true))
  return true
}

export function aiPaste(): AnyExtension {
  return Extension.create({
    name: 'aiPaste',
    // Run before stock paste plugins (e.g. OrderedList's plain-text list paste) so pasting into
    // a heading keeps it one heading line instead of replacing it with a list.
    priority: 200,
    addProseMirrorPlugins() {
      const editor = this.editor
      return [
        new Plugin({
          key: new PluginKey('aiPaste'),
          props: {
            transformPastedHTML: (html, view) =>
              inCode(view) || inCodeMark(view) ? html : cleanPastedHtml(html, isInTable(view.state)),
            transformPasted: (slice, view) => {
              if (isInTable(view.state) || isTableSlice(slice)) return sanitizeTableSlice(slice, view)
              return startsInHeading(view) ? sanitizeHeadingSlice(slice, view) : slice
            },
            handlePaste: (view, event) => {
              const data = event.clipboardData
              if (!data || inCode(view)) return false
              const text = data.getData('text/plain').replace(/\r\n?/g, '\n')
              if (inCodeMark(view)) {
                // Inline code holds one line: line breaks become spaces, the marks at the cursor stay.
                if (!text) return false
                const { from, to } = view.state.selection
                view.dispatch(view.state.tr.insertText(text.replace(/\n+/g, ' '), from, to).scrollIntoView().setMeta('paste', true))
                return true
              }
              const source = choosePasteSource({ html: data.getData('text/html'), text })
              if (source === 'markdown') return insertMarkdown(editor, view, normalizeMathDelimiters(text))
              if (source === 'default' && (inHeading(view) || inSingleTableCell(view)) && text.includes('\n')) {
                const { from, to } = view.state.selection
                view.dispatch(view.state.tr.insertText(text.replace(/[ \t]*\n+[ \t]*/g, ' '), from, to).scrollIntoView().setMeta('paste', true))
                return true
              }
              return false
            }
          }
        })
      ]
    }
  })
}
