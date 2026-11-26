// Tabs + Speichern. Herzstück der Datensicherheit in der Oberfläche:
// - jede Änderung wird 500 ms später gespeichert
// - alle Dateioperationen eines Tabs laufen nacheinander (Warteschlange), nie gleichzeitig
// - beim Beenden/Herunterfahren wird blockierend gespeichert (flushSync)
import type { Editor } from '@tiptap/core'
import { TEMPLATE_DIR, type CreatedNote, type TreeNode } from '../../shared/api'
import { createNoteEditor, placeCursorToken } from './editor/note-editor'
import { icon } from './icons'
import { api, el, errorText, toast } from './ui'

const SAVE_DELAY = 500

export interface Tab {
  path: string
  id: string
  created: string
  updated: string
  editor: Editor
  view: HTMLElement
  tabEl: HTMLElement
  titleInput: HTMLInputElement
  metaEl: HTMLElement
  dirty: boolean
  timer?: number
  queue: Promise<unknown>
  savedTitle: string
  missing: boolean
}

export type SaveStatus = 'saved' | 'saving' | 'error'

export function isTemplatePath(path: string): boolean {
  return path.startsWith(TEMPLATE_DIR + '/')
}

function fmtDate(iso: string): { date: string; time: string } | null {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  const p = (n: number) => String(n).padStart(2, '0')
  return { date: `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` }
}

export function formatMeta(created: string, updated: string): string {
  const c = fmtDate(created)
  const u = fmtDate(updated)
  if (!c) return ''
  let s = `${c.date}, ${c.time}`
  if (u && Math.abs(new Date(updated).getTime() - new Date(created).getTime()) > 60_000) {
    s += ` · geändert ${u.date === c.date ? u.time : `${u.date}, ${u.time}`}`
  }
  return s
}

export class Tabs {
  tabs: Tab[] = []
  active: Tab | null = null
  onActiveChange: (tab: Tab | null) => void = () => {}
  onStatus: (s: SaveStatus) => void = () => {}
  onPathsChanged: () => void = () => {}
  onEditorTransaction: () => void = () => {}

  constructor(
    private tabbar: HTMLElement,
    private views: HTMLElement,
    private empty: HTMLElement
  ) {
    // Mausrad über Tabs = horizontal scrollen
    tabbar.addEventListener('wheel', (e) => {
      tabbar.scrollLeft += e.deltaY
    })
  }

  find(path: string): Tab | undefined {
    return this.tabs.find((t) => t.path === path)
  }

  // ---------- Öffnen / Schliessen ----------

  async open(path: string, opts: { focusTitle?: boolean; cursor?: boolean; background?: boolean } = {}): Promise<Tab | null> {
    const existing = this.find(path)
    if (existing) {
      if (!opts.background) this.activate(existing)
      return existing
    }
    let note
    try {
      note = await api.readNote(path)
    } catch (err) {
      toast(`Notiz konnte nicht geöffnet werden: ${errorText(err)}`, 'error')
      return null
    }
    if (this.find(path)) return this.find(path)!

    const view = el('div', 'note-view')
    const page = el('div', 'note-page')
    const titleInput = el('input', 'note-title')
    titleInput.placeholder = 'Unbenannt'
    titleInput.value = note.title
    titleInput.spellcheck = true
    const metaEl = el('div', 'note-meta')
    const editorEl = el('div', 'note-editor')
    page.append(titleInput, metaEl, editorEl)
    view.append(page)
    this.views.append(view)

    const tabEl = el('div', 'tab')
    tabEl.innerHTML = `<span class="tab-title"></span><button class="tab-close" title="Schliessen (Ctrl+W)">${icon('x', 14)}</button>`
    this.tabbar.append(tabEl)

    const tab: Tab = {
      path,
      id: note.id,
      created: note.created,
      updated: note.updated,
      editor: null as unknown as Editor,
      view,
      tabEl,
      titleInput,
      metaEl,
      dirty: false,
      queue: Promise.resolve(),
      savedTitle: titleInput.value,
      missing: false
    }
    tab.editor = createNoteEditor(editorEl, note.body, {
      getPath: () => tab.path,
      onChange: () => this.markDirty(tab)
    })
    tab.editor.on('transaction', () => {
      if (tab === this.active) this.onEditorTransaction()
    })

    titleInput.addEventListener('input', () => {
      this.renderTabLabel(tab)
      this.markDirty(tab)
    })
    titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        e.preventDefault()
        // sofort (synchron) fokussieren, damit schnell weitergetippte Zeichen nicht im Titel landen
        tab.editor.commands.setTextSelection(1)
        tab.editor.view.focus()
      }
    })
    titleInput.addEventListener('blur', () => void this.commitTitle(tab))

    tabEl.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault()
        void this.close(tab)
      }
    })
    tabEl.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.tab-close')) void this.close(tab)
      else this.activate(tab)
    })

    this.tabs.push(tab)
    this.renderTabLabel(tab)
    this.renderMeta(tab)
    if (!opts.background) this.activate(tab, opts.focusTitle || opts.cursor ? 'none' : 'editor')

    if (opts.cursor && placeCursorToken(tab.editor)) {
      /* Cursor steht an der Vorlagen-Stelle */
    } else if (opts.focusTitle) {
      // Sofort fokussieren (nicht per requestAnimationFrame: das pausiert, wenn das Fenster verdeckt ist)
      titleInput.focus()
      titleInput.select()
      setTimeout(() => {
        if (document.activeElement !== titleInput && !tab.editor.isFocused) titleInput.focus()
      }, 50)
    }
    this.onPathsChanged()
    return tab
  }

  /** Neue Notiz (oder Schnellnotiz) öffnen */
  async openCreated(n: CreatedNote): Promise<void> {
    await this.open(n.path, { cursor: n.hasCursor, focusTitle: !n.hasCursor })
  }

  activate(tab: Tab | null, focus: 'editor' | 'none' = 'editor'): void {
    this.active = tab
    for (const t of this.tabs) {
      t.view.classList.toggle('active', t === tab)
      t.tabEl.classList.toggle('active', t === tab)
    }
    this.empty.classList.toggle('hidden', !!tab)
    if (tab) {
      tab.tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      if (focus === 'editor' && document.activeElement !== tab.titleInput) tab.editor.commands.focus()
    }
    this.onActiveChange(tab)
    this.onPathsChanged()
  }

  async close(tab: Tab, save = true): Promise<void> {
    if (save) await this.save(tab)
    const idx = this.tabs.indexOf(tab)
    if (idx < 0) return
    this.tabs.splice(idx, 1)
    tab.editor.destroy()
    tab.view.remove()
    tab.tabEl.remove()
    if (this.active === tab) this.activate(this.tabs[idx] ?? this.tabs[idx - 1] ?? null)
    else this.onPathsChanged()
  }

  async closeUnder(path: string): Promise<void> {
    for (const t of [...this.tabs]) if (t.path === path || t.path.startsWith(path + '/')) await this.close(t, false)
  }

  cycle(dir: 1 | -1): void {
    if (!this.tabs.length) return
    const i = this.active ? this.tabs.indexOf(this.active) : 0
    this.activate(this.tabs[(i + dir + this.tabs.length) % this.tabs.length])
  }

  // ---------- Speichern ----------

  private enqueue<T>(tab: Tab, fn: () => Promise<T>): Promise<T> {
    const run = tab.queue.then(fn, fn)
    tab.queue = run.catch(() => undefined)
    return run
  }

  private markDirty(tab: Tab): void {
    if (tab.missing) return
    tab.dirty = true
    this.onStatus('saving')
    clearTimeout(tab.timer)
    tab.timer = window.setTimeout(() => void this.save(tab), SAVE_DELAY)
  }

  save(tab: Tab): Promise<void> {
    clearTimeout(tab.timer)
    return this.enqueue(tab, async () => {
      if (!tab.dirty || !this.tabs.includes(tab)) return
      tab.dirty = false
      const body = tab.editor.getMarkdown()
      const title = tab.titleInput.value.trim()
      try {
        const r = await api.saveNote({ path: tab.path, id: tab.id, title, body })
        if (r.path !== tab.path) {
          tab.path = r.path
          this.onPathsChanged()
        }
        tab.id = r.id
        tab.updated = r.updated
        this.renderMeta(tab)
        if (!this.tabs.some((t) => t.dirty)) this.onStatus('saved')
      } catch (err) {
        tab.dirty = true
        this.onStatus('error')
        toast(`Speichern fehlgeschlagen – neuer Versuch in 3 s: ${errorText(err)}`, 'error')
        tab.timer = window.setTimeout(() => void this.save(tab), 3000)
      }
    })
  }

  async flushAll(): Promise<void> {
    await Promise.all(this.tabs.map((t) => this.save(t)))
  }

  /** Blockierendes Speichern aller offenen Änderungen (Beenden, Herunterfahren, Fenster zu). */
  flushSync(): void {
    for (const tab of this.tabs) {
      if (!tab.dirty) continue
      clearTimeout(tab.timer)
      const r = api.saveNoteSync({
        path: tab.path,
        id: tab.id,
        title: tab.titleInput.value.trim(),
        body: tab.editor.getMarkdown()
      })
      if (r) {
        tab.dirty = false
        tab.path = r.path
        tab.id = r.id
        tab.updated = r.updated
      }
    }
  }

  /** Titel übernehmen: speichern + Datei passend umbenennen */
  commitTitle(tab: Tab): Promise<void> {
    return this.enqueue(tab, async () => {
      if (!this.tabs.includes(tab)) return
      const title = tab.titleInput.value.trim()
      if (title === tab.savedTitle) return
      await this.saveInQueue(tab)
      if (isTemplatePath(tab.path)) {
        tab.savedTitle = title
        return
      }
      try {
        tab.path = (await api.setTitle(tab.path, title, tab.savedTitle)).path
        tab.savedTitle = title
        this.renderTabLabel(tab)
        this.onPathsChanged()
      } catch (err) {
        toast(`Umbenennen fehlgeschlagen: ${errorText(err)}`, 'error')
      }
    })
  }

  /** Speichern innerhalb einer bereits laufenden Warteschlangen-Aufgabe */
  private async saveInQueue(tab: Tab): Promise<void> {
    clearTimeout(tab.timer)
    if (!tab.dirty) return
    tab.dirty = false
    const r = await api.saveNote({
      path: tab.path,
      id: tab.id,
      title: tab.titleInput.value.trim(),
      body: tab.editor.getMarkdown()
    })
    tab.path = r.path
    tab.id = r.id
    tab.updated = r.updated
    this.renderMeta(tab)
  }

  /** Führt eine Dateioperation aus, nachdem alles gespeichert ist und keine andere läuft. */
  async runExclusive<T>(paths: string[], fn: () => Promise<T>): Promise<T> {
    const affected = this.tabs.filter((t) => paths.some((p) => t.path === p || t.path.startsWith(p + '/')))
    await Promise.all(affected.map((t) => this.save(t)))
    await Promise.all(affected.map((t) => t.queue))
    return fn()
  }

  /** Nach Umbenennen/Verschieben von aussen (Explorer): Pfade der offenen Tabs anpassen */
  renamePath(oldPath: string, newPath: string): void {
    for (const t of this.tabs) {
      if (t.path === oldPath || t.path.startsWith(oldPath + '/')) {
        t.path = newPath + t.path.slice(oldPath.length)
        // Bilder mit neuem Ordner neu darstellen
        t.editor.commands.setContent(t.editor.getMarkdown(), { contentType: 'markdown', emitUpdate: false })
      }
    }
    this.onPathsChanged()
  }

  // ---------- Externe Änderungen ----------

  async reloadIfOpen(path: string): Promise<void> {
    const tab = this.find(path)
    if (!tab) return
    await this.enqueue(tab, async () => {
      if (tab.dirty) {
        toast('Notiz wurde ausserhalb geändert. Deine Version wird gespeichert, die andere liegt im Verlauf (.notes/history).')
        return
      }
      const n = await api.readNote(tab.path)
      if (n.body.trimEnd() === tab.editor.getMarkdown().trimEnd() && n.title === tab.titleInput.value.trim()) return
      const sel = tab.editor.state.selection
      tab.editor.commands.setContent(n.body, { contentType: 'markdown', emitUpdate: false })
      try {
        tab.editor.commands.setTextSelection(Math.min(sel.from, tab.editor.state.doc.content.size))
      } catch {
        /* Auswahl nicht mehr gültig */
      }
      tab.titleInput.value = n.title
      tab.savedTitle = n.title
      tab.updated = n.updated
      this.renderTabLabel(tab)
      this.renderMeta(tab)
    })
  }

  /** Nach Baumänderung: Tabs, deren Datei verschwunden ist, über die ID wiederfinden */
  async reconcile(tree: TreeNode): Promise<void> {
    const paths = new Set<string>()
    const walk = (n: TreeNode) => {
      if (n.type === 'note') paths.add(n.path)
      n.children?.forEach(walk)
    }
    walk(tree)
    let changed = false
    for (const tab of this.tabs) {
      if (isTemplatePath(tab.path) || paths.has(tab.path)) {
        if (tab.missing) this.setMissing(tab, false)
        continue
      }
      const found = tab.id ? await api.findById(tab.id) : null
      if (found) {
        tab.path = found
        this.setMissing(tab, false)
        changed = true
      } else if (!tab.dirty && !tab.missing) this.setMissing(tab, true)
    }
    // Nur melden, wenn sich wirklich ein Pfad geändert hat (sonst Endlosschleife mit Baum-Refresh)
    if (changed) this.onPathsChanged()
  }

  private setMissing(tab: Tab, missing: boolean): void {
    tab.missing = missing
    tab.tabEl.classList.toggle('missing', missing)
    tab.tabEl.title = missing ? 'Datei wurde ausserhalb gelöscht oder verschoben' : tab.path
  }

  // ---------- Darstellung ----------

  private renderTabLabel(tab: Tab): void {
    const title = tab.titleInput.value.trim() || 'Unbenannt'
    const prefix = isTemplatePath(tab.path) ? 'Vorlage: ' : ''
    tab.tabEl.querySelector('.tab-title')!.textContent = prefix + title
    tab.tabEl.title = tab.path
  }

  private renderMeta(tab: Tab): void {
    if (isTemplatePath(tab.path)) {
      tab.metaEl.innerHTML =
        `<span class="tpl-hint">Vorlage · Platzhalter: <code>{{date}}</code> <code>{{time}}</code> ` +
        `<code>{{title}}</code> <code>{{cursor}}</code></span>`
      return
    }
    tab.metaEl.textContent = formatMeta(tab.created, tab.updated)
  }

  get openPaths(): string[] {
    return this.tabs.map((t) => t.path)
  }
}
