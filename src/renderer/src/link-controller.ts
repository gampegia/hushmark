// Notiz-Links in der Oberfläche: öffnen (Web, Notiz, kaputt), über den Link-Picker setzen/ändern, Kontextmenü.
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { createNoteIndex, noteHref, resolveLink, type NoteIndex } from '../../shared/links'
import type { EditRange } from './commands'
import { rangeReads, type EditorLinkHost } from './editor/note-editor'
import { refreshLinkStyles } from './editor/extensions'
import { applyLink, linkAt, removeLink } from './editor/link-commands'
import type { Explorer } from './explorer'
import { openLinkPicker, type LinkPick } from './link-picker'
import type { Tabs } from './tabs'
import { api, errorText, showMenu, toast } from './ui'

/** Dateiname ohne Ordner und ".md" – Linktext für Notizen ohne Titel */
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')

export class LinkController {
  /** Alle Notizen des Vaults; wird nach jedem Baum-Refresh neu gebaut (nicht pro Tastendruck) */
  index: NoteIndex = createNoteIndex([])

  constructor(
    private tabs: Tabs,
    private explorer: Explorer
  ) {}

  /** Index aus dem Explorer-Baum neu bauen und die Link-Darstellung in allen Tabs neu bewerten. */
  refreshIndex(): void {
    this.index = createNoteIndex(this.explorer.allNotes().map((n) => n.path))
    for (const t of this.tabs.tabs) refreshLinkStyles(t.editor)
  }

  /** Link-Anbindung für den Editor eines Tabs; getPath liefert den aktuellen Pfad der Notiz. */
  host(getPath: () => string): EditorLinkHost {
    return {
      kind: (href) => resolveLink(href, getPath(), this.index).kind,
      open: (href, newTab) => void this.open(href, getPath(), newTab),
      menu: (editor, href, x, y) => this.menu(editor, getPath(), href, x, y),
      trigger: (editor, range) => void this.edit(editor, getPath(), range, this.pickerAt(editor, range.to))
    }
  }

  /** Link öffnen. Ist die Zielnotiz schon offen, wechseln tabs.open/navigate dorthin. */
  async open(href: string, fromPath: string, newTab: boolean): Promise<void> {
    try {
      const t = resolveLink(href, fromPath, this.index)
      if (t.kind === 'web') await api.openExternal(t.url)
      else if (t.kind === 'note') {
        const from = this.tabs.find(fromPath)
        if (newTab || !from) await this.tabs.open(t.path)
        else await this.tabs.navigate(from, t.path)
      } else if (t.kind === 'broken') toast(`Verlinkte Notiz nicht gefunden: ${t.path}`, 'error')
    } catch (err) {
      // z. B. kein Mailprogramm für mailto: – nie still scheitern
      toast(`Link konnte nicht geöffnet werden: ${errorText(err)}`, 'error')
    }
  }

  /**
   * Link über den Picker setzen oder ändern (Link-Button, Ctrl+K, "[[", Kontextmenü).
   * replace: Bereich, der durch den Link ersetzt wird (getipptes "[["), nur wenn er dann noch
   * `expect` lautet (Standard "[["); at: Position des Pickers.
   */
  async edit(
    editor: Editor,
    fromPath: string,
    replace?: { from: number; to: number; expect?: string },
    at?: { x: number; y: number }
  ): Promise<void> {
    const existing = replace ? null : linkAt(editor)
    const target = existing ? resolveLink(existing.href, fromPath, this.index) : null
    const current: LinkPick | undefined =
      target?.kind === 'note'
        ? { kind: 'note', path: target.path }
        : target?.kind === 'web'
          ? { kind: 'web', url: existing!.href }
          : undefined

    const pick = await openLinkPicker({ tree: this.explorer.tree, current, at })
    if (editor.isDestroyed) return
    if (!pick) {
      // Abbruch: Cursor bleibt, wo er war (ein getipptes "[[" bleibt stehen)
      editor.view.focus()
      return
    }

    let link: { href: string; text: string }
    if (pick.kind === 'web') link = { href: pick.url, text: pick.url }
    else {
      // Sprungmarke (#…) nur behalten, wenn der Link schon auf dieselbe Notiz zeigte
      const fragment = target?.kind === 'note' && target.path === pick.path ? target.fragment : ''
      link = { href: noteHref(fromPath, pick.path, fragment), text: await this.titleOf(pick.path) }
      if (editor.isDestroyed) return
    }
    // Steht dort nicht mehr "[[" bzw. expect (Tab inzwischen neu geladen), nichts Fremdes ersetzen: am Cursor einfügen
    let range: EditRange | undefined
    if (replace) {
      if (rangeReads(editor, replace, replace.expect ?? '[[')) {
        range = { from: replace.from, to: replace.to }
        // The replaced text stays its own undo step: one Ctrl+Z brings it back
        editor.view.dispatch(closeHistory(editor.state.tr))
      } else {
        const { head } = editor.state.selection
        range = { from: head, to: head }
      }
    }
    applyLink(editor, link, range)
    editor.view.focus()
  }

  /** Picker at range.to; replaces range when it still reads what it reads now. */
  async editAt(editor: Editor, fromPath: string, range: EditRange): Promise<void> {
    const { doc } = editor.state
    const expect = range.to <= doc.content.size ? doc.textBetween(range.from, range.to) : ''
    await this.edit(editor, fromPath, { ...range, expect }, this.pickerAt(editor, range.to))
  }

  /** Screen position for the picker below `pos`; undefined (centered picker) without layout. */
  private pickerAt(editor: Editor, pos: number): { x: number; y: number } | undefined {
    // Runs in the middle of typing: an error here must not disturb the input
    try {
      const c = editor.view.coordsAtPos(pos)
      return { x: c.left, y: c.bottom }
    } catch {
      return undefined
    }
  }

  // Titel der Zielnotiz: im offenen Tab der aktuelle (evtl. ungespeicherte), sonst aus der Datei.
  private async titleOf(path: string): Promise<string> {
    const open = this.tabs.find(path)?.titleInput.value.trim()
    if (open) return open
    try {
      return (await api.readNote(path)).title || baseName(path)
    } catch {
      return baseName(path)
    }
  }

  private menu(editor: Editor, fromPath: string, href: string, x: number, y: number): void {
    showMenu(x, y, [
      { label: 'Öffnen', action: () => void this.open(href, fromPath, false) },
      { label: 'In neuem Tab öffnen', hint: 'Ctrl+Klick', action: () => void this.open(href, fromPath, true) },
      { separator: true },
      { label: 'Link bearbeiten', action: () => void this.edit(editor, fromPath, undefined, { x, y }) },
      {
        label: 'Link entfernen',
        action: () => {
          if (editor.isDestroyed) return
          removeLink(editor)
          editor.view.focus()
        }
      },
      { separator: true },
      {
        label: 'Adresse kopieren',
        action: () =>
          void navigator.clipboard.writeText(href).then(
            () => toast('Adresse kopiert', 'info', 1500),
            (err) => toast(`Kopieren fehlgeschlagen: ${errorText(err)}`, 'error')
          )
      }
    ])
  }
}
