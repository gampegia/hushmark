// @vitest-environment happy-dom
// Round-trip matrix: every slash command in every context. Offered cells run the real command and
// must save, reload and save again byte-identical; hidden cells are asserted hidden.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'

// KaTeX refuses quirks mode on import; happy-dom reports no compatMode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))

const IMAGE_SRC = '_assets/a.png'
;(window as any).api = { saveImage: vi.fn(async () => IMAGE_SRC) }

const { createNoteEditor } = await import('../src/renderer/src/editor/note-editor')
const { slashSession } = await import('../src/renderer/src/editor/slash')
const { applyLink } = await import('../src/renderer/src/editor/link-commands')
const { markdownForSave } = await import('../src/renderer/src/editor/nodes/math')
const { SLASH_IDS, commandById } = await import('../src/renderer/src/commands')
const { slashAvailable, runSlash } = await import('../src/renderer/src/slash-items')
const { roundTrip, mountEditor } = await import('./helpers/round-trip')
type Command = import('../src/renderer/src/commands').Command
type EditRange = import('../src/renderer/src/commands').EditRange

interface Context {
  name: string
  md: string
  /** typed before '/' + query, character by character */
  lead: string
  /** runs after the caret is placed, before typing */
  prep?: (e: Editor) => void
}

const CONTEXTS: readonly Context[] = [
  { name: 'empty', md: '', lead: '' },
  { name: 'paragraph', md: 'foo', lead: ' ' },
  { name: 'bullet', md: '- foo', lead: ' ' },
  { name: 'task', md: '- [ ] foo', lead: ' ' },
  { name: 'ordered', md: '1. foo', lead: ' ' },
  { name: 'quote', md: '> foo', lead: ' ' },
  { name: 'callout', md: '> [!NOTE]\n> foo', lead: ' ' },
  { name: 'heading', md: '## foo', lead: ' ' },
  // Ruling F9: hard break, NBSP, mid-block and a second callout paragraph
  { name: 'hardBreak', md: 'foo', lead: '', prep: (e) => void e.commands.setHardBreak() },
  { name: 'nbsp', md: 'foo', lead: '\u00a0' },
  { name: 'midBlock', md: 'foo bar', lead: ' ' },
  // final review I1: block insert mid-heading must not leave a trailing space on "## foo"
  { name: 'headingMid', md: '## foo bar', lead: ' ' },
  { name: 'calloutSecond', md: '> [!NOTE]\n> a\n>\n> foo', lead: ' ' }
]

const ALL = SLASH_IDS
const without = (...hidden: string[]) => ALL.filter((id) => !hidden.includes(id))

/** Expected offered ids per context (empty query), in SLASH_IDS order. */
const LIST_ITEM = ['format.bulletList', 'format.orderedList', 'format.taskList', 'insert.callout', 'insert.formula', 'insert.table', 'insert.link', 'insert.image']
const OFFERED: Record<string, readonly string[]> = {
  empty: ALL,
  paragraph: ALL,
  // codeBlock and quote: can() is false in a list item; headings, divider: SLASH_DENY listItem
  bullet: LIST_ITEM,
  // formula: SLASH_DENY taskItem (a $$ block in a task item reloads as item text)
  task: LIST_ITEM.filter((id) => id !== 'insert.formula'),
  ordered: LIST_ITEM,
  quote: without('format.quote'),
  callout: without('insert.hr'),
  // lists: can() is false in a heading; h2: SLASH_DENY heading2
  heading: without('format.h2', 'format.bulletList', 'format.orderedList', 'format.taskList'),
  hardBreak: ALL,
  nbsp: ALL,
  midBlock: ALL,
  headingMid: without('format.h2', 'format.bulletList', 'format.orderedList', 'format.taskList'),
  calloutSecond: without('insert.hr')
}

const editors: Editor[] = []
afterEach(() => {
  for (const e of editors.splice(0)) {
    const el = e.view.dom.parentElement
    e.destroy()
    el?.remove()
  }
  vi.restoreAllMocks()
})

const track = (e: Editor): Editor => (editors.push(e), e)

/** Text input through the plugins' handleTextInput, as a keypress would. */
const type = (e: Editor, s: string) => {
  for (const ch of s) {
    const { from, to } = e.state.selection
    const v = e.view
    if (!v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to))))
      v.dispatch(v.state.tr.insertText(ch, from, to))
  }
}

/** Caret right after the last "foo" (start of the doc when there is none). */
const caretAfterFoo = (e: Editor) => {
  let pos = 1
  e.state.doc.descendants((n, p) => {
    if (n.isText && n.text!.includes('foo')) pos = p + n.text!.lastIndexOf('foo') + 3
  })
  e.commands.setTextSelection(pos)
}

const host = {
  editLink: (e: Editor, r?: EditRange) => applyLink(e, { href: 'https://x.ch', text: 'x' }, r)
}

const queryOf = (id: string) => id.split('.')[1].slice(0, 4)

/** Block inserts split a mid-block "foo /query bar" into "foo", the block, "bar" (no blank left on either side). */
const MID = new Set(['midBlock', 'headingMid'])
const BLOCK_INSERT = new Set(['insert.callout', 'insert.formula', 'insert.table', 'insert.hr'])

/** Editor in the context with lead + '/' + query typed; returns it with its open session. */
const open = (ctx: Context, query: string) => {
  const el = document.body.appendChild(document.createElement('div'))
  const e = track(createNoteEditor(el, ctx.md, { getPath: () => 'N.md', onChange() {} }))
  caretAfterFoo(e)
  ctx.prep?.(e)
  type(e, ctx.lead + '/' + query)
  const s = slashSession(e.state)
  expect(s, ctx.name).not.toBeNull()
  expect(s!.query).toBe(query)
  return { e, s: s! }
}

const ids = (cs: readonly Command[]) => cs.map((c) => c.id)

/** Runs the command like a menu pick, plus what the user does right after (formula source, file chooser). */
const run = async (e: Editor, s: ReturnType<typeof open>['s'], id: string, formula = 'x') => {
  if (id === 'insert.image') {
    // The file chooser: pickImage's input gets one file and fires onchange (real insertImageFiles path).
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, 'files', { value: [new File([new Uint8Array([1])], 'a.png', { type: 'image/png' })] })
      this.onchange?.(new Event('change'))
    })
  }
  runSlash(e, s, commandById(id), host)
  if (id === 'insert.formula') {
    const area = e.view.dom.querySelector<HTMLTextAreaElement>('textarea.math-source')
    expect(area, 'formula field open').not.toBeNull()
    if (formula) area!.value = formula
    area!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
  }
  if (id === 'insert.image') await vi.waitFor(() => expect(has(e.state.doc, (n) => n.type.name === 'image')).toBe(true))
}

const has = (doc: PMNode, pred: (n: PMNode) => boolean) => {
  let found = false
  doc.descendants((n) => {
    if (pred(n)) found = true
    return !found
  })
  return found
}

/** True when the text "foo" sits inside a node matching pred (any "foo" when the doc has one). */
const fooIn = (doc: PMNode, pred: (n: PMNode) => boolean) => {
  let ok = false
  let any = false
  doc.descendants((n, p) => {
    if (!n.isText || !n.text!.includes('foo')) return
    any = true
    const $p = doc.resolve(p)
    for (let d = $p.depth; d > 0; d--) if (pred($p.node(d))) ok = true
  })
  return any ? ok : has(doc, pred)
}

const type_ = (name: string) => (n: PMNode) => n.type.name === name
const EXPECT: Record<string, (doc: PMNode) => boolean> = {
  'format.h1': (d) => fooIn(d, (n) => n.type.name === 'heading' && n.attrs.level === 1),
  'format.h2': (d) => fooIn(d, (n) => n.type.name === 'heading' && n.attrs.level === 2),
  'format.h3': (d) => fooIn(d, (n) => n.type.name === 'heading' && n.attrs.level === 3),
  'format.bulletList': (d) => fooIn(d, type_('bulletList')),
  'format.orderedList': (d) => fooIn(d, type_('orderedList')),
  'format.taskList': (d) => fooIn(d, type_('taskList')),
  'format.quote': (d) => fooIn(d, type_('blockquote')),
  'format.codeBlock': (d) => fooIn(d, type_('codeBlock')),
  'insert.callout': (d) => has(d, type_('callout')),
  'insert.formula': (d) => has(d, (n) => n.type.name === 'blockMath' && n.attrs.latex === 'x'),
  'insert.table': (d) => has(d, type_('table')),
  'insert.hr': (d) => has(d, type_('horizontalRule')),
  'insert.link': (d) => has(d, (n) => n.isText && n.marks.some((m) => m.type.name === 'link' && m.attrs.href === 'https://x.ch')),
  'insert.image': (d) => has(d, (n) => n.type.name === 'image' && n.attrs.src === IMAGE_SRC)
}

describe.each(CONTEXTS)('slash in $name', (ctx) => {
  it('offered set per context', () => {
    const { e, s } = open(ctx, '')
    expect(ids(slashAvailable(e, s, host))).toEqual(OFFERED[ctx.name])
  })

  it.each(SLASH_IDS)('%s', async (id) => {
    const query = queryOf(id)
    const { e, s } = open(ctx, query)
    const offered = ids(slashAvailable(e, s, host))
    if (!OFFERED[ctx.name].includes(id)) {
      expect(offered).not.toContain(id)
      return
    }
    expect(offered).toContain(id)
    await run(e, s, id)
    // Empty context: the user writes the block's text. An empty heading or quote does not survive a
    // save today with or without the slash menu ('#' and '>' alone save as ''); see the task 6 report.
    if (ctx.name === 'empty' && id.startsWith('format.')) type(e, 'foo')
    const md1 = markdownForSave(e)
    const md2 = roundTrip(md1)
    const md3 = roundTrip(md2)
    expect(md2, 'save 2').toBe(md1)
    expect(md3, 'save 3').toBe(md1)
    expect(md1).not.toContain('/' + query)
    if (MID.has(ctx.name) && BLOCK_INSERT.has(id)) {
      expect(md1, 'no blank after foo').not.toMatch(/foo[ \t\u00a0]/)
      expect(md1, 'no blank before bar').not.toMatch(/(^|[^#])[ \t\u00a0]bar/m)
      expect(md1).toContain('bar')
    }
    const back = track(mountEditor(md1))
    expect(EXPECT[id](back.state.doc), md1).toBe(true)
  })
})

describe('empty formula', () => {
  it('saved without a source: no $$ survives, stable', async () => {
    const { e, s } = open(CONTEXTS[1], 'form')
    await run(e, s, 'insert.formula', '')
    const md1 = markdownForSave(e)
    expect(md1).not.toContain('$$')
    expect(md1).not.toContain('/form')
    expect(roundTrip(md1)).toBe(md1)
    expect(roundTrip(roundTrip(md1))).toBe(md1)
  })
})
