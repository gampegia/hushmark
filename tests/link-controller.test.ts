// @vitest-environment happy-dom
// LinkController: Links öffnen (Web, Notiz, kaputt), über den Picker setzen/ändern, Kontextmenü.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import type { TreeNode } from '../src/shared/api'
import { createExtensions } from '../src/renderer/src/editor/extensions'

const fakeApi = {
  openExternal: vi.fn(async () => {}),
  readNote: vi.fn(async (path: string) => ({ path, id: '', title: path === 'Work/Todo.md' ? 'Meine Aufgaben' : '', created: '', updated: '', body: '' }))
}
;(window as any).api = fakeApi
const { LinkController } = await import('../src/renderer/src/link-controller')

const tree: TreeNode = { type: 'folder', name: 'Notizen', path: '', children: [
  { type: 'note', name: 'Root', path: 'Root.md' },
  { type: 'folder', name: 'Work', path: 'Work', children: [
    { type: 'note', name: 'Todo', path: 'Work/Todo.md' },
    { type: 'note', name: 'Ohne Titel', path: 'Work/Ohne Titel.md' } ] } ] }
const notes = (n: TreeNode, out: TreeNode[] = []): TreeNode[] => {
  for (const c of n.children ?? []) c.type === 'note' ? out.push(c) : notes(c, out)
  return out
}

const fromTab = { path: 'Root.md' }
const tabs = {
  tabs: [] as { editor: Editor; path: string }[],
  find: vi.fn((p: string) => (p === fromTab.path ? fromTab : undefined)),
  open: vi.fn(async () => null),
  navigate: vi.fn(async () => {})
}
const explorer = { tree, allNotes: () => notes(tree) }

const editors: Editor[] = []
let links: InstanceType<typeof LinkController>
const make = (md: string) => {
  const e = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: createExtensions({ linkKind: (h) => links.host(() => 'Root.md').kind(h) })
  })
  editors.push(e)
  e.commands.setContent(md, { contentType: 'markdown' })
  return e
}
const toasts = () => [...document.querySelectorAll('.toast')].map((t) => t.textContent)
const key = (k: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
const search = (q: string) => {
  const s = document.querySelector<HTMLInputElement>('.lp-search')!
  s.value = q
  s.dispatchEvent(new Event('input'))
  key('Enter')
}

beforeEach(() => {
  vi.clearAllMocks()
  links = new LinkController(tabs as any, explorer as any)
  links.refreshIndex()
})
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy())
  document.querySelectorAll('.overlay, .menu, .toast').forEach((e) => e.remove())
})

describe('open', () => {
  it('Webadresse geht an den Browser', async () => {
    await links.open('www.example.ch', 'Root.md', false)
    expect(fakeApi.openExternal).toHaveBeenCalledWith('https://www.example.ch')
  })
  it('Notiz: Klick navigiert im Tab, mit neuem Tab öffnet sie separat', async () => {
    await links.open('Work/Todo.md', 'Root.md', false)
    expect(tabs.navigate).toHaveBeenCalledWith(fromTab, 'Work/Todo.md')
    await links.open('Work/Todo.md', 'Root.md', true)
    expect(tabs.open).toHaveBeenCalledWith('Work/Todo.md')
  })
  it('kaputter Link: Hinweis, nichts öffnet', async () => {
    await links.open('Weg%20da.md', 'Root.md', false)
    expect(toasts()).toContain('Verlinkte Notiz nicht gefunden: Weg da.md')
    expect(tabs.navigate).not.toHaveBeenCalled()
    expect(tabs.open).not.toHaveBeenCalled()
  })
  it('Öffnen schlägt fehl: Hinweis statt stillem Fehler', async () => {
    fakeApi.openExternal.mockRejectedValueOnce(new Error('kein Mailprogramm'))
    await links.open('mailto:a@b.ch', 'Root.md', false)
    expect(toasts()).toContain('Link konnte nicht geöffnet werden: kein Mailprogramm')
  })
  it('andere Adressen werden ignoriert', async () => {
    await links.open('file:///C:/x', 'Root.md', false)
    expect(fakeApi.openExternal).not.toHaveBeenCalled()
    expect(tabs.open).not.toHaveBeenCalled()
  })
})

it('refreshIndex: neuer Index, Link-Klassen in offenen Tabs werden neu bewertet', () => {
  const e = make('[x](Neu.md)')
  tabs.tabs = [{ editor: e, path: 'Root.md' }]
  expect(e.view.dom.querySelector('.link-broken')).not.toBeNull()
  explorer.allNotes = () => [...notes(tree), { type: 'note', name: 'Neu', path: 'Neu.md' }]
  links.refreshIndex()
  expect(links.index.byPath.has('neu.md')).toBe(true)
  expect(e.view.dom.querySelector('.link-broken')).toBeNull()
  explorer.allNotes = () => notes(tree)
  tabs.tabs = []
})

describe('edit', () => {
  it('Notiz wählen: Titel als Text, relativer Pfad als Ziel, Fokus zurück im Editor', async () => {
    const e = make('Hallo')
    e.commands.setTextSelection(6)
    const p = links.edit(e, 'Root.md')
    search('todo')
    await p
    expect(e.getMarkdown().trim()).toBe('Hallo[Meine Aufgaben](Work/Todo.md)')
    await vi.waitFor(() => expect(document.activeElement).toBe(e.view.dom))
  })

  it('ohne Titel: Dateiname ohne .md; "[[" wird ersetzt', async () => {
    const e = make('x [[')
    const p = links.edit(e, 'Work/Todo.md', { from: 3, to: 5 })
    search('ohne')
    await p
    expect(e.getMarkdown().trim()).toBe('x [Ohne Titel](Ohne%20Titel.md)')
  })

  it('bestehender Link: Ziel wird vorausgewählt, Sprungmarke bleibt bei gleicher Notiz', async () => {
    const e = make('[Hier](Work/Todo.md#teil)')
    e.commands.setTextSelection(2)
    const p = links.edit(e, 'Root.md')
    expect(document.querySelector('.lp-row.focus')?.textContent).toContain('Todo')
    key('Enter')
    await p
    expect(e.getMarkdown().trim()).toBe('[Hier](Work/Todo.md#teil)')
  })

  it('Webadresse wählen', async () => {
    const e = make('')
    const p = links.edit(e, 'Root.md')
    const w = document.querySelector<HTMLInputElement>('.lp-web')!
    w.focus()
    w.value = 'example.ch'
    key('Enter')
    await p
    expect(e.getMarkdown().trim()).toBe('https://example.ch')
  })

  it('"[[" inzwischen verschwunden (Tab neu geladen): Link am Cursor einfügen, nichts anderes ersetzen', async () => {
    const e = make('x [[')
    const p = links.edit(e, 'Root.md', { from: 3, to: 5 })
    e.commands.setContent('abcd', { contentType: 'markdown' })
    e.commands.setTextSelection(5)
    search('todo')
    await p
    expect(e.getMarkdown().trim()).toBe('abcd[Meine Aufgaben](Work/Todo.md)')
  })

  it('"[["-Auslöser: Position nicht ermittelbar, Picker öffnet trotzdem', async () => {
    const e = make('x [[')
    e.view.coordsAtPos = () => {
      throw new Error('kein Layout')
    }
    expect(() => links.host(() => 'Root.md').trigger(e, { from: 3, to: 5 })).not.toThrow()
    await vi.waitFor(() => expect(document.querySelector('.lp-search')).not.toBeNull())
    key('Escape')
  })

  it('Abbruch: "[[" bleibt stehen', async () => {
    const e = make('x [[')
    const p = links.edit(e, 'Root.md', { from: 3, to: 5 })
    key('Escape')
    await p
    expect(e.getText()).toBe('x [[')
    await vi.waitFor(() => expect(document.activeElement).toBe(e.view.dom))
  })

  it('editAt: "/li" is replaced by the chosen link', async () => {
    const e = make('foo /li')
    const p = links.editAt(e, 'Root.md', { from: 5, to: 8 })
    search('Todo')
    await p
    expect(e.getMarkdown()).toBe('foo [Meine Aufgaben](Work/Todo.md)')
  })

  it('editAt: one undo brings "/li" back', async () => {
    const e = make('foo /li')
    const p = links.editAt(e, 'Root.md', { from: 5, to: 8 })
    search('Todo')
    await p
    e.commands.undo()
    expect(e.getMarkdown()).toBe('foo /li')
  })

  it('editAt: cancel keeps "/li" as typed', async () => {
    const e = make('foo /li')
    const p = links.editAt(e, 'Root.md', { from: 5, to: 8 })
    key('Escape')
    await p
    expect(e.getMarkdown()).toBe('foo /li')
    await vi.waitFor(() => expect(document.activeElement).toBe(e.view.dom))
  })

  it('editAt: text changed meanwhile, link goes to the cursor, nothing else replaced', async () => {
    const e = make('foo /li')
    const p = links.editAt(e, 'Root.md', { from: 5, to: 8 })
    e.commands.insertContentAt({ from: 7, to: 8 }, 'x')
    e.commands.setTextSelection(1)
    search('Todo')
    await p
    expect(e.getMarkdown()).toBe('[Meine Aufgaben](Work/Todo.md)foo /lx')
  })

  it('editAt: the picker opens at the end of the range', async () => {
    const e = make('foo /li')
    const seen: number[] = []
    e.view.coordsAtPos = (pos: number) => (seen.push(pos), { left: 10, right: 10, top: 20, bottom: 30 })
    const p = links.editAt(e, 'Root.md', { from: 5, to: 8 })
    key('Escape')
    await p
    expect(seen).toEqual([8])
  })

  it('"[[" without expect still checks "[["', async () => {
    const e = make('x ab')
    const p = links.edit(e, 'Root.md', { from: 3, to: 5 })
    e.commands.setTextSelection(1)
    search('todo')
    await p
    expect(e.getMarkdown().trim()).toBe('[Meine Aufgaben](Work/Todo.md)x ab')
  })
})

describe('menu', () => {
  // Beschriftung ohne Kürzel-Hinweis (zweites span)
  const label = (b: Element) => b.querySelector('span:nth-child(2)')?.textContent
  const labels = () => [...document.querySelectorAll('.menu-item')].map(label)
  const click = (l: string) => [...document.querySelectorAll<HTMLElement>('.menu-item')].find((b) => label(b) === l)!.click()

  it('zeigt die fünf Einträge', () => {
    const e = make('[T](Work/Todo.md)')
    links.host(() => 'Root.md').menu(e, 'Work/Todo.md', 10, 10)
    expect(labels()).toEqual(['Öffnen', 'In neuem Tab öffnen', 'Link bearbeiten', 'Link entfernen', 'Adresse kopieren'])
    expect(document.querySelector('.menu-hint')?.textContent).toBe('Ctrl+Klick')
  })

  it('Öffnen / In neuem Tab öffnen', () => {
    const e = make('[T](Work/Todo.md)')
    const h = links.host(() => 'Root.md')
    h.menu(e, 'Work/Todo.md', 10, 10)
    click('Öffnen')
    expect(tabs.navigate).toHaveBeenCalledWith(fromTab, 'Work/Todo.md')
    h.menu(e, 'Work/Todo.md', 10, 10)
    click('In neuem Tab öffnen')
    expect(tabs.open).toHaveBeenCalledWith('Work/Todo.md')
  })

  it('Link entfernen lässt den Text stehen', () => {
    const e = make('[T](Work/Todo.md) x')
    e.commands.setTextSelection(1)
    links.host(() => 'Root.md').menu(e, 'Work/Todo.md', 10, 10)
    click('Link entfernen')
    expect(e.getMarkdown().trim()).toBe('T x')
  })

  it('Adresse kopieren', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const e = make('[T](Work/Todo.md)')
    links.host(() => 'Root.md').menu(e, 'Work/Todo.md', 10, 10)
    click('Adresse kopieren')
    expect(writeText).toHaveBeenCalledWith('Work/Todo.md')
    await vi.waitFor(() => expect(toasts()).toContain('Adresse kopiert'))
  })
})
