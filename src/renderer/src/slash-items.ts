// Slash menu: which registry commands are offered, how a query filters them, and the menu model
// (focus, keys, running) that the popup renders. DOM-free.
import type { Editor } from '@tiptap/core'
import { SLASH_IDS, commandById, type Command, type EditorHost } from './commands'
import { matchCommands } from './command-match'
import { closeSlash, slashReplaceRange, type SlashHooks, type SlashKey, type SlashRangeKind, type SlashSession } from './editor/slash'

/** Inline commands keep the space before '/' (block toggles strip it at the block end). */
export const SLASH_INLINE: ReadonlySet<string> = new Set(['insert.link', 'insert.image'])
/** Block inserts strip the blanks before '/' and after the query (see slashReplaceRange). */
export const SLASH_INSERT: ReadonlySet<string> = new Set(['insert.callout', 'insert.formula', 'insert.table', 'insert.hr'])

const kindOf = (cmd: Command): SlashRangeKind => (SLASH_INLINE.has(cmd.id) ? 'inline' : SLASH_INSERT.has(cmd.id) ? 'insert' : 'toggle')

/**
 * Ids hidden while the '/' sits inside a node of this type (any ancestor counts, the textblock too).
 * A heading is also looked up as `heading<level>`.
 */
export const SLASH_DENY: Readonly<Record<string, readonly string[]>> = {
  // toggleHeading lifts the block out of the list; the divider leaves unstable trailing lines
  listItem: ['format.h1', 'format.h2', 'format.h3', 'insert.hr'],
  // as listItem; matrix cell task x insert.formula: a $$ block in a task item reloads as item text
  taskItem: ['format.h1', 'format.h2', 'format.h3', 'insert.hr', 'insert.formula'],
  // divider in a callout body: unstable trailing lines
  callout: ['insert.hr'],
  // matrix cell quote x format.quote: toggleBlockquote lifts the block out of the quote
  blockquote: ['format.quote'],
  // matrix cell heading x format.h<n>: toggleHeading on the same level turns it into a paragraph
  heading1: ['format.h1'],
  heading2: ['format.h2'],
  heading3: ['format.h3']
}

const SLASH_COMMANDS: readonly Command[] = SLASH_IDS.map(commandById)

function denied(editor: Editor, s: SlashSession): Set<string> {
  const $from = editor.state.doc.resolve(s.from)
  const out = new Set<string>()
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    const keys = node.type.name === 'heading' ? ['heading', 'heading' + node.attrs.level] : [node.type.name]
    for (const key of keys) for (const id of SLASH_DENY[key] ?? []) out.add(id)
  }
  return out
}

const rangeFor = (editor: Editor, s: SlashSession, cmd: Command) => slashReplaceRange(editor.state, s, kindOf(cmd))

/** Commands that can run here (deny list, then a dry run with the query removed), in SLASH_IDS order. */
export function slashAvailable(editor: Editor, s: SlashSession, host: EditorHost): Command[] {
  const deny = denied(editor, s)
  return SLASH_COMMANDS.filter((cmd) => !deny.has(cmd.id) && !!cmd.edit?.(editor, host, rangeFor(editor, s, cmd), true))
}

export function slashMatches(editor: Editor, s: SlashSession, host: EditorHost): Command[] {
  // Slash commands have static titles; the wrapper makes them Matchable.
  const items = slashAvailable(editor, s, host).map((cmd) => ({ id: cmd.id, title: cmd.title as string, keywords: cmd.keywords, cmd }))
  return matchCommands(items, s.query, []).map((m) => m.cmd)
}

/** Closes the session, then runs cmd.edit with the replace range (per slashReplaceRange and kindOf). */
export function runSlash(editor: Editor, s: SlashSession, cmd: Command, host: EditorHost): void {
  const range = rangeFor(editor, s, cmd)
  closeSlash(editor)
  if (!editor.isDestroyed) cmd.edit?.(editor, host, range)
}

export interface SlashView { editor: Editor; session: SlashSession; items: readonly Command[]; focus: number }

export class SlashMenuModel implements SlashHooks {
  private editor: Editor | null = null
  private session: SlashSession | null = null
  private items: readonly Command[] = []
  private focus = 0

  constructor(
    private readonly host: () => EditorHost,
    private readonly render: (view: SlashView | null) => void
  ) {}

  onChange(editor: Editor, session: SlashSession | null): void {
    if (!session) {
      this.reset()
      this.render(null)
      return
    }
    const queryChanged = this.editor !== editor || this.session?.query !== session.query
    this.editor = editor
    this.session = session
    this.items = slashMatches(editor, session, this.host())
    if (queryChanged || this.focus >= this.items.length) this.focus = 0
    if (this.items.length === 0) {
      // A typed space after a dead query: it was plain text. closeSlash's onChange(null) renders null.
      if (session.query.endsWith(' ')) closeSlash(editor)
      else this.render(null) // hidden, still tracking
      return
    }
    this.show()
  }

  onKey(_editor: Editor, key: SlashKey): boolean {
    const { editor, session } = this
    if (!editor || !session) return false
    if (this.items.length === 0) {
      if (key === 'Enter') closeSlash(editor)
      return false
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const n = this.items.length
      this.focus = (this.focus + (key === 'ArrowDown' ? 1 : n - 1)) % n
      this.show()
      return true
    }
    runSlash(editor, session, this.items[this.focus], this.host())
    return true
  }

  visible(editor: Editor): boolean {
    return this.editor === editor && this.session !== null && this.items.length > 0
  }

  /** Mouse click on a row. */
  choose(index: number): void {
    const { editor, session } = this
    const cmd = this.items[index]
    if (editor && session && cmd) runSlash(editor, session, cmd, this.host())
  }

  /** Tab switch: closeSlash on the tracked editor. */
  close(): void {
    if (this.editor) closeSlash(this.editor)
  }

  private show(): void {
    this.render({ editor: this.editor!, session: this.session!, items: this.items, focus: this.focus })
  }

  private reset(): void {
    this.editor = null
    this.session = null
    this.items = []
    this.focus = 0
  }
}
