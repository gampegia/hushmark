// @vitest-environment happy-dom
// Command registry: ids, titles, availability, actions, template step, tooltips.
import { describe, expect, it, vi } from 'vitest'
import type { Tab } from '../src/renderer/src/tabs'
;(window as any).api = {}
const { COMMANDS, GROUP_ORDER, commandById, commandTitle, tooltip } = await import('../src/renderer/src/commands')
type Ctx = import('../src/renderer/src/commands').CommandContext

function fakeCtx(over: Partial<Ctx> = {}): Ctx {
  const app = {
    newNote: vi.fn(), newFolder: vi.fn(), templates: vi.fn(async () => ['Meeting', 'Projekt']), newNoteFromTemplate: vi.fn(),
    newTemplate: vi.fn(), renameNote: vi.fn(), deleteNote: vi.fn(), reveal: vi.fn(), createDumpList: vi.fn(), saveAll: vi.fn(),
    openSearch: vi.fn(), back: vi.fn(), forward: vi.fn(), cycleTab: vi.fn(), closeTab: vi.fn(), openCapture: vi.fn(),
    chooseVault: vi.fn(), toggleAutostart: vi.fn(), editLink: vi.fn(), toggleFavorite: vi.fn(), openRecent: vi.fn()
  }
  return { tab: null, activeNote: null, tabCount: 0, canBack: false, canForward: false, autostart: false, favorite: false, app, ...over }
}

const chain = vi.fn()
const tab = { editor: { isDestroyed: false, chain } } as unknown as Tab

describe('command registry', () => {
  it('ids are unique and groups follow GROUP_ORDER', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
    const g = COMMANDS.map((c) => GROUP_ORDER.indexOf(c.group))
    expect(g).toEqual([...g].sort((a, b) => a - b))
    expect(g).not.toContain(-1)
    expect(COMMANDS).toHaveLength(38)
  })

  it('titles and shortcuts as in the spec', () => {
    const s = (id: string) => [commandById(id).title, commandById(id).shortcut]
    expect(s('format.strike')).toEqual(['Durchgestrichen', 'Ctrl+Shift+S'])
    expect(s('format.codeBlock')).toEqual(['Codeblock', 'Ctrl+Alt+C'])
    expect(s('nav.back')).toEqual(['Zurück', 'Alt+←'])
    expect(s('nav.forward')).toEqual(['Vorwärts', 'Alt+→'])
    expect(s('app.capture')).toEqual(['Schnell erfassen', 'Ctrl+Alt+N'])
  })

  it('commandById throws on an unknown id', () => {
    expect(() => commandById('nope')).toThrow()
  })

  it('availability without a tab: no editor or note commands', () => {
    const ids = COMMANDS.filter((c) => c.available(fakeCtx())).map((c) => c.id)
    expect(ids.some((i) => i.startsWith('format.') || i.startsWith('insert.'))).toBe(false)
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
