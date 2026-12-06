// @vitest-environment happy-dom
// Command registry: ids, titles, availability, actions, template step, tooltips.
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Tab } from '../src/renderer/src/tabs'

// KaTeX refuses quirks mode on import; happy-dom reports no compatMode (see editor-math-view.test.ts).
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))
;(window as any).api = {}
const { COMMANDS, GROUP_ORDER, SLASH_IDS, commandById, commandTitle, tooltip } = await import('../src/renderer/src/commands')
const { matchCommands } = await import('../src/renderer/src/command-match')
const { mountEditor: mount } = await import('./helpers/round-trip')
type Ctx = import('../src/renderer/src/commands').CommandContext

function fakeCtx(over: Partial<Ctx> = {}): Ctx {
  const app = {
    newNote: vi.fn(), newFolder: vi.fn(), templates: vi.fn(async () => ['Meeting', 'Projekt']), newNoteFromTemplate: vi.fn(),
    newTemplate: vi.fn(), renameNote: vi.fn(), deleteNote: vi.fn(), reveal: vi.fn(), createDumpList: vi.fn(), tidyDumpList: vi.fn(), saveAll: vi.fn(),
    openSearch: vi.fn(), back: vi.fn(), forward: vi.fn(), cycleTab: vi.fn(), closeTab: vi.fn(), openCapture: vi.fn(),
    chooseVault: vi.fn(), toggleAutostart: vi.fn(), editLink: vi.fn(), toggleFavorite: vi.fn(), openRecent: vi.fn(),
    toggleFocusMode: vi.fn(), toggleFocusDim: vi.fn(), toggleFocusTypewriter: vi.fn(), setTheme: vi.fn(), openSettings: vi.fn(),
    backlinks: vi.fn(async () => []), openBacklink: vi.fn(), exportNote: vi.fn(),
    folders: vi.fn(() => [{ path: 'Work', name: 'Work' }, { path: 'Work/Sub', name: 'Sub' }]),
    exportFolder: vi.fn(),
    openBackupSetup: vi.fn(),
    runBackupNow: vi.fn(),
    openBackupRestore: vi.fn()
  }
  return {
    tab: null, activeNote: null, tabCount: 0, canBack: false, canForward: false,
    autostart: false, favorite: false, focusMode: false, focusDim: true, focusTypewriter: false, theme: 'system', app, ...over
  }
}

const chain = vi.fn()
// Caret at the doc level: no textblock, no table (block inserts are available)
const state = { selection: { $from: { parent: { isTextblock: false }, depth: 0 } } }
const tab = { editor: { isDestroyed: false, chain, state } } as unknown as Tab

describe('command registry', () => {
  it('ids are unique and groups follow GROUP_ORDER', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
    expect(GROUP_ORDER).toEqual(['Notiz', 'Navigation', 'Format', 'Einfügen', 'Tabelle', 'App'])
    const g = COMMANDS.map((c) => GROUP_ORDER.indexOf(c.group))
    expect(g).toEqual([...g].sort((a, b) => a - b))
    expect(g).not.toContain(-1)
    expect(COMMANDS).toHaveLength(68)
  })

  it('titles and shortcuts as in the spec', () => {
    const s = (id: string) => [commandById(id).title, commandById(id).shortcut]
    expect(s('format.strike')).toEqual(['Durchgestrichen', 'Ctrl+Shift+S'])
    expect(s('format.codeBlock')).toEqual(['Codeblock', 'Ctrl+Alt+C'])
    expect(s('nav.back')).toEqual(['Zurück', 'Alt+←'])
    expect(s('nav.forward')).toEqual(['Vorwärts', 'Alt+→'])
    expect(s('app.capture')).toEqual(['Schnell erfassen', 'Ctrl+Alt+N'])
    expect(s('app.settings')).toEqual(['Einstellungen …', 'Ctrl+,'])
  })

  it('app.settings opens settings from anywhere', () => {
    const c = commandById('app.settings')
    const ctx = fakeCtx()
    expect([c.group, c.icon]).toEqual(['App', 'settings'])
    expect(c.available(ctx)).toBe(true)
    c.run(ctx)
    expect(ctx.app.openSettings).toHaveBeenCalledOnce()
  })

  it('commandById throws on an unknown id', () => {
    expect(() => commandById('nope')).toThrow()
  })

  it('availability without a tab: no editor or note commands', () => {
    const ids = COMMANDS.filter((c) => c.available(fakeCtx())).map((c) => c.id)
    expect(ids.some((i) => i.startsWith('format.') || i.startsWith('insert.') || i.startsWith('table.'))).toBe(false)
    for (const i of ['note.rename', 'note.delete', 'note.reveal', 'note.dumpList', 'nav.closeTab', 'nav.back', 'nav.nextTab']) expect(ids).not.toContain(i)
    expect(ids).toContain('note.new')
    expect(ids).toContain('app.autostart')
  })

  it('template tab: editor and close tab yes, note commands no', () => {
    const ids = COMMANDS.filter((c) => c.available(fakeCtx({ tab, tabCount: 1 }))).map((c) => c.id)
    expect(ids).toContain('format.bold')
    expect(ids).toContain('nav.closeTab')
    expect(ids).not.toContain('note.rename')
    expect(ids).not.toContain('nav.nextTab')
  })

  it('dump list hidden for a note at the vault root', () => {
    expect(commandById('note.dumpList').available(fakeCtx({ tab, activeNote: 'Root.md' }))).toBe(false)
    expect(commandById('note.dumpList').available(fakeCtx({ tab, activeNote: 'P/A.md' }))).toBe(true)
  })

  it('dump.tidy: available only for dump list tabs and calls tidyDumpList', () => {
    const tidy = commandById('dump.tidy')
    expect([tidy.title, tidy.group, tidy.icon]).toEqual(['Dump-Liste aufräumen …', 'Notiz', 'sparkles'])
    expect(tidy.available(fakeCtx())).toBe(false)
    expect(tidy.available(fakeCtx({ tab, activeNote: 'P/A.md' }))).toBe(false)
    expect(tidy.available(fakeCtx({ tab: { ...tab, dump: null } as Tab, activeNote: 'P/A.md' }))).toBe(false)
    expect(tidy.available(fakeCtx({ tab: { ...tab, dump: 'project' } as Tab, activeNote: null }))).toBe(false)

    const projCtx = fakeCtx({ tab: { ...tab, dump: 'project' } as Tab, activeNote: 'P/Dump.md' })
    const globalCtx = fakeCtx({ tab: { ...tab, dump: 'global' } as Tab, activeNote: 'Inbox/Allgemein.md' })
    expect(tidy.available(projCtx)).toBe(true)
    expect(tidy.available(globalCtx)).toBe(true)

    tidy.run(projCtx)
    expect(projCtx.app.tidyDumpList).toHaveBeenCalledWith('P/Dump.md')

    const items = COMMANDS.filter((c) => c.available(projCtx)).map((c) => ({
      id: c.id,
      title: commandTitle(c, projCtx),
      keywords: c.keywords
    }))
    expect(matchCommands(items, 'aufräumen', [])[0]?.id).toBe('dump.tidy')
  })

  it('autostart: hidden when unsupported, title shows the state', () => {
    expect(commandById('app.autostart').available(fakeCtx({ autostart: null }))).toBe(false)
    expect(commandTitle(commandById('app.autostart'), fakeCtx({ autostart: true }))).toBe('Mit Windows starten: an')
    expect(commandTitle(commandById('app.autostart'), fakeCtx({ autostart: false }))).toBe('Mit Windows starten: aus')
    expect(commandTitle(commandById('note.new'), fakeCtx())).toBe('Neue Notiz')
  })

  it('favorite command: needs a note with an id, title by state', () => {
    const fav = commandById('note.favorite')
    expect(fav.available(fakeCtx())).toBe(false)
    expect(fav.available(fakeCtx({ tab: { ...tab, id: '' } as Tab, activeNote: 'P/A.md' }))).toBe(false)
    expect(fav.available(fakeCtx({ tab: { ...tab, id: 'X' } as Tab, activeNote: null }))).toBe(false)
    const ctx = fakeCtx({ tab: { ...tab, id: 'X' } as Tab, activeNote: 'P/A.md' })
    expect(fav.available(ctx)).toBe(true)
    expect(commandTitle(fav, ctx)).toBe('Zu Favoriten hinzufügen')
    expect(commandTitle(fav, { ...ctx, favorite: true })).toBe('Aus Favoriten entfernen')
    fav.run(ctx)
    expect(ctx.app.toggleFavorite).toHaveBeenCalled()
    expect([fav.group, fav.icon]).toEqual(['Notiz', 'star'])
  })

  it('recent command', () => {
    const c = commandById('nav.recent')
    const ctx = fakeCtx()
    expect([c.title, c.group, c.shortcut]).toEqual(['Zuletzt geöffnet …', 'Navigation', 'Ctrl+P'])
    expect(c.keywords).toEqual(['recent', 'zuletzt', 'verlauf', 'history', 'favoriten', 'wo war ich'])
    expect(c.available(ctx)).toBe(true)
    c.run(ctx)
    expect(ctx.app.openRecent).toHaveBeenCalled()
  })

  it('focus mode commands: always available toggle, paragraph dim and typewriter only while focus mode is on', () => {
    const mode = commandById('app.focusMode')
    const dim = commandById('app.focusDim')
    const tw = commandById('app.focusTypewriter')
    const off = fakeCtx({ focusMode: false, focusDim: true, focusTypewriter: false })
    const on = fakeCtx({ focusMode: true, focusDim: true, focusTypewriter: false })
    const noDim = fakeCtx({ focusMode: true, focusDim: false, focusTypewriter: true })

    expect([mode.group, mode.shortcut, mode.icon]).toEqual(['App', 'Ctrl+Shift+D', 'focus'])
    expect(mode.available(off)).toBe(true)
    expect(commandTitle(mode, off)).toBe('Fokus-Modus')
    expect(commandTitle(mode, on)).toBe('Fokus-Modus beenden')
    mode.run(off)
    expect(off.app.toggleFocusMode).toHaveBeenCalledOnce()

    expect([dim.group, dim.shortcut]).toEqual(['App', undefined])
    expect(dim.available(off)).toBe(false)
    expect(dim.available(on)).toBe(true)
    expect(commandTitle(dim, on)).toBe('Absatz-Fokus: an')
    expect(commandTitle(dim, noDim)).toBe('Absatz-Fokus: aus')
    dim.run(on)
    expect(on.app.toggleFocusDim).toHaveBeenCalledOnce()

    expect([tw.group, tw.shortcut]).toEqual(['App', undefined])
    expect(tw.available(off)).toBe(false)
    expect(tw.available(on)).toBe(true)
    expect(commandTitle(tw, on)).toBe('Schreibmaschinen-Modus: aus')
    expect(commandTitle(tw, noDim)).toBe('Schreibmaschinen-Modus: an')
    tw.run(on)
    expect(on.app.toggleFocusTypewriter).toHaveBeenCalledOnce()

    const items = COMMANDS.filter((c) => c.available(on)).map((c) => ({
      id: c.id,
      title: commandTitle(c, on),
      keywords: c.keywords
    }))
    expect(matchCommands(items, 'typewriter', [])[0]?.id).toBe('app.focusTypewriter')
    expect(matchCommands(items, 'schreibmaschine', [])[0]?.id).toBe('app.focusTypewriter')
  })

  it('theme commands: always available, mark active mode, call setTheme', () => {
    const sys = commandById('app.themeSystem')
    const light = commandById('app.themeLight')
    const dark = commandById('app.themeDark')
    const ctxSys = fakeCtx({ theme: 'system' })
    const ctxDark = fakeCtx({ theme: 'dark' })
    const ctxLight = fakeCtx({ theme: 'light' })

    expect([sys.group, sys.shortcut, sys.icon]).toEqual(['App', undefined, 'monitor'])
    expect([light.group, light.shortcut, light.icon]).toEqual(['App', undefined, 'sun'])
    expect([dark.group, dark.shortcut, dark.icon]).toEqual(['App', undefined, 'moon'])

    for (const c of [sys, light, dark]) expect(c.available(ctxSys)).toBe(true)

    expect(commandTitle(sys, ctxSys)).toBe('Design: System (aktiv)')
    expect(commandTitle(light, ctxSys)).toBe('Design: Hell')
    expect(commandTitle(dark, ctxSys)).toBe('Design: Dunkel')

    expect(commandTitle(sys, ctxDark)).toBe('Design: System')
    expect(commandTitle(dark, ctxDark)).toBe('Design: Dunkel (aktiv)')
    expect(commandTitle(light, ctxLight)).toBe('Design: Hell (aktiv)')

    sys.run(ctxDark)
    expect(ctxDark.app.setTheme).toHaveBeenCalledWith('system')
    light.run(ctxDark)
    expect(ctxDark.app.setTheme).toHaveBeenCalledWith('light')
    dark.run(ctxSys)
    expect(ctxSys.app.setTheme).toHaveBeenCalledWith('dark')

    const items = COMMANDS.filter((c) => c.available(ctxSys)).map((c) => ({
      id: c.id,
      title: commandTitle(c, ctxSys),
      keywords: c.keywords
    }))
    expect(matchCommands(items, 'dark', [])[0]?.id).toBe('app.themeDark')
    expect(matchCommands(items, 'dunkel', [])[0]?.id).toBe('app.themeDark')
    expect(matchCommands(items, 'light', [])[0]?.id).toBe('app.themeLight')
    expect(matchCommands(items, 'hell', [])[0]?.id).toBe('app.themeLight')
  })

  it('semantic search command: always available in Navigation group, matches keywords, calls openSearch("semantic")', () => {
    const sem = commandById('nav.semanticSearch')
    expect([sem.title, sem.group, sem.icon, sem.shortcut]).toEqual(['Semantische Suche …', 'Navigation', 'search', undefined])
    const ctx = fakeCtx()
    expect(sem.available(ctx)).toBe(true)
    sem.run(ctx)
    expect(ctx.app.openSearch).toHaveBeenCalledWith('semantic')

    const items = COMMANDS.filter((c) => c.available(ctx)).map((c) => ({
      id: c.id,
      title: commandTitle(c, ctx),
      keywords: c.keywords
    }))
    expect(matchCommands(items, 'semantisch', [])[0]?.id).toBe('nav.semanticSearch')
  })

  it('run calls the app action', () => {
    const ctx = fakeCtx({ tab, activeNote: 'P/A.md' })
    commandById('note.dumpList').run(ctx)
    expect(ctx.app.createDumpList).toHaveBeenCalledWith('P')
    commandById('note.reveal').run(ctx)
    expect(ctx.app.reveal).toHaveBeenCalledWith('P/A.md')
    commandById('nav.prevTab').run(ctx)
    expect(ctx.app.cycleTab).toHaveBeenCalledWith(-1)
    commandById('nav.search').run(ctx)
    expect(ctx.app.openSearch).toHaveBeenCalledWith('text')
    commandById('nav.semanticSearch').run(ctx)
    expect(ctx.app.openSearch).toHaveBeenLastCalledWith('semantic')
    commandById('app.revealVault').run(ctx)
    expect(ctx.app.reveal).toHaveBeenLastCalledWith('')
    commandById('insert.link').run(ctx)
    expect(ctx.app.editLink).toHaveBeenCalledWith(tab.editor)
  })

  it('template step lists templates plus "Neue Vorlage …"', async () => {
    const ctx = fakeCtx()
    const items = await commandById('note.fromTemplate').pick!(ctx)
    expect(items.map((i) => i.title)).toEqual(['Meeting', 'Projekt', 'Neue Vorlage …'])
    items[0].run()
    expect(ctx.app.newNoteFromTemplate).toHaveBeenCalledWith('Meeting')
    items[2].run()
    expect(ctx.app.newTemplate).toHaveBeenCalledOnce()
  })

  it('backlinks command: requires activeNote, lists backlinks with detail/keywords, opens same or new tab', async () => {
    const cmd = commandById('nav.backlinks')
    expect([cmd.title, cmd.group, cmd.icon, cmd.shortcut]).toEqual(['Rückverweise …', 'Navigation', 'link', undefined])
    expect(cmd.available(fakeCtx())).toBe(false)
    expect(cmd.available(fakeCtx({ tab, activeNote: null }))).toBe(false)
    expect(cmd.pickMeta).toEqual({
      placeholder: 'Rückverweise durchsuchen …',
      empty: 'Keine Rückverweise',
      error: 'Rückverweise konnten nicht geladen werden'
    })

    const ctx = fakeCtx({ tab, activeNote: 'Work/Ziel.md' })
    ctx.app.backlinks = vi.fn(async () => [
      { path: 'Work/Quelle.md', title: 'Quelle', snippet: 'Siehe Ziel hier.' },
      { path: 'Root.md', title: 'Start', snippet: '' }
    ])
    expect(cmd.available(ctx)).toBe(true)
    const items = await cmd.pick!(ctx)
    expect(ctx.app.backlinks).toHaveBeenCalledWith('Work/Ziel.md')
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      title: 'Quelle',
      detail: 'Work · Siehe Ziel hier.',
      keywords: ['Work', 'Siehe Ziel hier.'],
      icon: 'file'
    })
    expect(items[1]).toMatchObject({ title: 'Start', detail: undefined, keywords: [], icon: 'file' })

    items[0].run()
    expect(ctx.app.openBacklink).toHaveBeenLastCalledWith('Work/Quelle.md', false)
    items[0].run(true)
    expect(ctx.app.openBacklink).toHaveBeenLastCalledWith('Work/Quelle.md', true)
  })

  it('export commands: require activeNote, expose download icon, and dispatch exportNote', () => {
    const pdf = commandById('note.exportPdf')
    const html = commandById('note.exportHtml')
    expect([pdf.title, pdf.group, pdf.icon, pdf.shortcut]).toEqual(['Als PDF exportieren …', 'Notiz', 'download', undefined])
    expect([html.title, html.group, html.icon, html.shortcut]).toEqual(['Als HTML exportieren …', 'Notiz', 'download', undefined])

    expect(pdf.available(fakeCtx())).toBe(false)
    expect(html.available(fakeCtx())).toBe(false)
    expect(pdf.available(fakeCtx({ tab, activeNote: null }))).toBe(false)
    expect(html.available(fakeCtx({ tab, activeNote: null }))).toBe(false)

    const ctx = fakeCtx({ tab, activeNote: 'P/A.md' })
    expect(pdf.available(ctx)).toBe(true)
    expect(html.available(ctx)).toBe(true)

    pdf.run(ctx)
    expect(ctx.app.exportNote).toHaveBeenLastCalledWith('pdf')
    html.run(ctx)
    expect(ctx.app.exportNote).toHaveBeenLastCalledWith('html')

    const items = COMMANDS.filter((c) => c.available(ctx)).map((c) => ({
      id: c.id,
      title: commandTitle(c, ctx),
      keywords: c.keywords
    }))
    expect(matchCommands(items, 'pdf', [])[0]?.id).toBe('note.exportPdf')
    expect(matchCommands(items, 'html', [])[0]?.id).toBe('note.exportHtml')
    expect(matchCommands(items, 'HTML exportieren', [])[0]?.id).toBe('note.exportHtml')
  })

  it('folder export commands: always available, pick lists vault root + folders, and rank after single-note export', async () => {
    const fPdf = commandById('folder.exportPdf')
    const fHtml = commandById('folder.exportHtml')
    expect([fPdf.title, fPdf.group, fPdf.icon]).toEqual(['Ordner als PDF exportieren …', 'Notiz', 'download'])
    expect([fHtml.title, fHtml.group, fHtml.icon]).toEqual(['Ordner als HTML exportieren …', 'Notiz', 'download'])

    const ctx = fakeCtx()
    expect(fPdf.available(ctx)).toBe(true)
    expect(fHtml.available(ctx)).toBe(true)

    const pdfItems = await fPdf.pick!(ctx)
    expect(pdfItems.map((i) => i.title)).toEqual(['Gesamter Notizordner', 'Work', 'Sub'])
    expect(pdfItems[1].detail).toBeUndefined()
    expect(pdfItems[2].detail).toBe('Work')
    pdfItems[0].run()
    expect(ctx.app.exportFolder).toHaveBeenLastCalledWith('', 'pdf')
    pdfItems[2].run()
    expect(ctx.app.exportFolder).toHaveBeenLastCalledWith('Work/Sub', 'pdf')

    const htmlItems = await fHtml.pick!(ctx)
    htmlItems[1].run()
    expect(ctx.app.exportFolder).toHaveBeenLastCalledWith('Work', 'html')

    const ids = COMMANDS.map((c) => c.id)
    expect(ids.indexOf('folder.exportPdf')).toBeGreaterThan(ids.indexOf('note.exportHtml'))
    expect(ids.indexOf('folder.exportHtml')).toBeGreaterThan(ids.indexOf('folder.exportPdf'))
  })

  it('editor command on a destroyed editor does nothing', () => {
    const dead = vi.fn()
    const ctx = fakeCtx({ tab: { editor: { isDestroyed: true, chain: dead } } as unknown as Tab })
    expect(() => commandById('format.bold').run(ctx)).not.toThrow()
    expect(dead).not.toHaveBeenCalled()
  })

  it('tooltip', () => {
    expect(tooltip(commandById('format.bold'))).toBe('Fett (Ctrl+B)')
    expect(tooltip(commandById('insert.link'))).toBe('Link (Ctrl+K)')
    expect(tooltip(commandById('insert.hr'))).toBe('Trennlinie')
    expect(tooltip(commandById('insert.image'))).toBe('Bild (oder einfach Ctrl+V / hineinziehen)')
  })
})

describe('editor commands with a range', () => {
  const host = { editLink: vi.fn() }
  const editors: Editor[] = []
  const mountEditor = (md: string): Editor => {
    const e = mount(md)
    editors.push(e)
    return e
  }
  afterEach(() => {
    for (const e of editors.splice(0)) {
      e.view.dom.remove()
      e.destroy()
    }
    host.editLink.mockClear()
  })
  // A heading at the end gets a trailing empty paragraph (trailing node), which serialises as a blank line.
  const md = (e: Editor): string => e.getMarkdown().trimEnd()

  it('slash ids exist, have edit, in spec order', () => {
    expect(SLASH_IDS).toEqual(['format.h1', 'format.h2', 'format.h3', 'format.bulletList', 'format.orderedList', 'format.taskList',
      'format.quote', 'insert.callout', 'format.codeBlock', 'insert.formula', 'insert.table', 'insert.hr', 'insert.link', 'insert.image'])
    for (const id of SLASH_IDS) expect(typeof commandById(id).edit).toBe('function')
  })

  it('new commands: titles, icons, group', () => {
    expect(['insert.table', 'insert.formula', 'insert.callout'].map((i) => [commandById(i).title, commandById(i).icon, commandById(i).group]))
      .toEqual([['Tabelle', 'table', 'Einfügen'], ['Formel', 'sigma', 'Einfügen'], ['Hinweisbox', 'callout', 'Einfügen']])
    expect(commandById('format.h1').icon).toBe('heading1')
    expect(commandById('format.h2').icon).toBe('heading2')
    expect(commandById('format.h3').icon).toBe('heading3')
    // appended after insert.hr, no shortcut
    const ids = COMMANDS.map((c) => c.id)
    expect(ids.slice(ids.indexOf('insert.hr'), ids.indexOf('insert.hr') + 4)).toEqual(['insert.hr', 'insert.table', 'insert.formula', 'insert.callout'])
    for (const i of ['insert.table', 'insert.formula', 'insert.callout']) expect(commandById(i).shortcut).toBeUndefined()
  })

  it('edit with a range deletes it in the same step', () => {
    const e = mountEditor('foo /h1') // "/h1" = 5..8
    expect(commandById('format.h1').edit!(e, host, { from: 4, to: 8 })).toBe(true)
    expect(md(e)).toBe('# foo')
  })

  it('edit with a range is its own undo step', () => {
    const e = mountEditor('foo')
    e.commands.insertContentAt(4, ' /h1') // typing, same history group window
    commandById('format.h1').edit!(e, host, { from: 4, to: 8 })
    expect(md(e)).toBe('# foo')
    e.commands.undo()
    expect(md(e)).toBe('foo /h1')
    expect(e.state.doc.firstChild!.type.name).toBe('paragraph')
  })

  it('dry run changes nothing and reports can()', () => {
    const e = mountEditor('- foo /q')
    const before = e.getMarkdown()
    const doc = e.state.doc
    expect(commandById('format.quote').edit!(e, host, { from: 7, to: 9 }, true)).toBe(false)
    expect(commandById('format.h1').edit!(mountEditor('foo /q'), host, { from: 4, to: 7 }, true)).toBe(true)
    expect(commandById('insert.link').edit!(e, host, { from: 7, to: 9 }, true)).toBe(true)
    expect(commandById('insert.image').edit!(e, host, { from: 7, to: 9 }, true)).toBe(true)
    expect(host.editLink).not.toHaveBeenCalled()
    expect(e.getMarkdown()).toBe(before)
    expect(e.state.doc).toBe(doc)
  })

  it('without a range the toolbar call works as before', () => {
    const e = mountEditor('foo')
    commandById('format.h2').edit!(e, host)
    expect(md(e)).toBe('## foo')
  })

  it('insert.table: 3 x 3 with header row, caret in the first header cell', () => {
    const e = mountEditor('/ta')
    commandById('insert.table').edit!(e, host, { from: 1, to: 4 })
    const $f = e.state.selection.$from
    expect($f.node(-1).type.name).toBe('tableHeader')
    expect($f.index(-2)).toBe(0)
    expect(e.getMarkdown().match(/\| --- /g)).toHaveLength(3)
    expect(e.getMarkdown()).not.toContain('/ta')
  })

  it('insert.callout: NOTE, empty title, caret in the body paragraph', () => {
    const e = mountEditor('/hi')
    commandById('insert.callout').edit!(e, host, { from: 1, to: 4 })
    const callout = e.state.doc.firstChild!
    expect(callout.type.name).toBe('callout')
    expect(callout.attrs.type).toBe('NOTE')
    expect(callout.firstChild!.type.name).toBe('calloutTitle')
    expect(callout.firstChild!.content.size).toBe(0)
    const $f = e.state.selection.$from
    expect($f.parent.type.name).toBe('paragraph')
    expect($f.node(-1)).toBe(callout)
    expect($f.index(-1)).toBe(1)
    expect(e.getMarkdown().startsWith('> [!NOTE]')).toBe(true)
    expect(e.getMarkdown()).not.toContain('/hi')
  })

  it('insert.formula: empty block formula, node selected, field open', () => {
    const e = mountEditor('/fo')
    document.body.append(e.view.dom)
    commandById('insert.formula').edit!(e, host, { from: 1, to: 4 })
    expect(e.state.selection).toBeInstanceOf(NodeSelection)
    const node = (e.state.selection as NodeSelection).node
    expect(node.type.name).toBe('blockMath')
    expect(node.attrs.latex).toBe('')
    expect(e.view.dom.querySelector('textarea.math-source')).not.toBeNull()
  })

  it('palette: table, callout and formula are not available with the caret in a table cell', () => {
    const blocks = ['insert.table', 'insert.callout', 'insert.formula']
    const avail = (e: Editor) => blocks.map((i) => commandById(i).available(fakeCtx({ tab: { editor: e } as unknown as Tab, tabCount: 1 })))
    const e = mountEditor('| a | b |\n| --- | --- |\n| c | d |\n\nfoo')
    let cell = -1
    e.state.doc.descendants((n, p) => {
      if (cell < 0 && n.isText && n.text === 'c') cell = p + 1
    })
    e.commands.setTextSelection(cell)
    expect(e.state.selection.$from.node(-1).type.name).toBe('tableCell')
    expect(avail(e)).toEqual([false, false, false])
    e.commands.setTextSelection(e.state.doc.content.size - 1) // in "foo"
    expect(e.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(avail(e)).toEqual([true, true, true])
    // insert.hr keeps its pre-existing palette behaviour (out of scope)
    e.commands.setTextSelection(cell)
    expect(commandById('insert.hr').available(fakeCtx({ tab: { editor: e } as unknown as Tab, tabCount: 1 }))).toBe(true)
  })

  it('palette: block inserts are not available in a code block or callout title', () => {
    const blocks = ['insert.table', 'insert.callout', 'insert.formula']
    const avail = (e: Editor) => blocks.map((i) => commandById(i).available(fakeCtx({ tab: { editor: e } as unknown as Tab, tabCount: 1 })))
    const code = mountEditor('```\nfoo\n```')
    code.commands.setTextSelection(2)
    expect(code.state.selection.$from.parent.type.name).toBe('codeBlock')
    expect(avail(code)).toEqual([false, false, false])
    const callout = mountEditor('> [!NOTE] Titel\n> foo')
    callout.commands.setTextSelection(2)
    expect(callout.state.selection.$from.parent.type.name).toBe('calloutTitle')
    expect(avail(callout)).toEqual([false, false, false])
  })

  it('insert.link passes the range to the host', () => {
    const e = mountEditor('/li')
    commandById('insert.link').edit!(e, host, { from: 1, to: 4 })
    expect(host.editLink).toHaveBeenCalledWith(e, { from: 1, to: 4 })
  })

  it('table commands: availability guards and execution via command registry', () => {
    const tableIds = COMMANDS.filter((c) => c.group === 'Tabelle').map((c) => c.id)
    expect(tableIds).toEqual([
      'table.addRowBefore',
      'table.addRowAfter',
      'table.deleteRow',
      'table.addColumnBefore',
      'table.addColumnAfter',
      'table.deleteColumn',
      'table.alignLeft',
      'table.alignCenter',
      'table.alignRight',
      'table.delete'
    ])

    // Partial depth-0 mock tab must never throw and must hide all table commands
    for (const id of tableIds) expect(commandById(id).available(fakeCtx({ tab }))).toBe(false)

    // Caret in paragraph outside table -> all hidden
    const e = mountEditor('| A | B |\n| --- | --- |\n| 1 | 2 |\n\nfoo')
    e.commands.setTextSelection(e.state.doc.content.size - 1)
    const ctx = fakeCtx({ tab: { editor: e } as unknown as Tab, tabCount: 1 })
    for (const id of tableIds) expect(commandById(id).available(ctx)).toBe(false)

    // Caret in header row 0 -> addRowBefore and deleteRow hidden, others visible
    let headerPos = -1
    let bodyPos = -1
    e.state.doc.descendants((n, p) => {
      if (headerPos < 0 && n.isText && n.text === 'A') headerPos = p + 1
      if (bodyPos < 0 && n.isText && n.text === '1') bodyPos = p + 1
    })
    e.commands.setTextSelection(headerPos)
    expect(commandById('table.addRowBefore').available(ctx)).toBe(false)
    expect(commandById('table.deleteRow').available(ctx)).toBe(false)
    expect(commandById('table.addRowAfter').available(ctx)).toBe(true)
    expect(commandById('table.deleteColumn').available(ctx)).toBe(true)

    // Caret in body row 1 -> all 10 available
    e.commands.setTextSelection(bodyPos)
    for (const id of tableIds) expect(commandById(id).available(ctx)).toBe(true)

    // Execute alignment & row/col edits through run(ctx)
    commandById('table.alignCenter').run(ctx)
    expect(e.getMarkdown()).toContain('| :---: | --- |')
    commandById('table.addRowAfter').run(ctx)
    expect(e.state.doc.firstChild!.childCount).toBe(3)
    commandById('table.addColumnAfter').run(ctx)
    expect(e.state.doc.firstChild!.child(0).childCount).toBe(3)
    expect(e.getMarkdown()).not.toContain('<br>')

    // Delete columns down to 1 -> table.deleteColumn becomes unavailable
    commandById('table.deleteColumn').run(ctx)
    commandById('table.deleteColumn').run(ctx)
    expect(e.state.doc.firstChild!.child(0).childCount).toBe(1)
    expect(commandById('table.deleteColumn').available(ctx)).toBe(false)

    // Delete table removes it completely
    commandById('table.delete').run(ctx)
    expect(e.state.doc.firstChild!.type.name).toBe('paragraph')
  })
})
