// Tabs + Speichern. Herzstück der Datensicherheit in der Oberfläche:
// - jede Änderung wird 500 ms später gespeichert
// - alle Dateioperationen eines Tabs laufen nacheinander (Warteschlange), nie gleichzeitig
// - beim Beenden/Herunterfahren wird blockierend gespeichert (flushSync)
import type { Editor } from '@tiptap/core'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import {
  TEMPLATE_DIR,
  type Backlink,
  type CreatedNote,
  type LinkUpdateResult,
  type NoteData,
  type TabAppendResult,
  type TreeNode
} from '../../shared/api'
import { appendEntry, type DumpKind } from '../../shared/dump'
import { planRewrite, rewriteLinks, type RewritePlan } from '../../shared/link-rewrite'
import { createNoteIndex, type NoteIndex } from '../../shared/links'
import { formatMeta } from '../../shared/note-meta'

export { formatMeta }
import { BacklinksView } from './backlinks-view'
import { markdownForSave } from './editor/nodes/math'
import { MATH_FLUSH } from './editor/nodes/math-view'
import { refreshFocusDim } from './editor/focus-dim'
import type { SlashHooks } from './editor/slash'
import { createNoteEditor, dirOf, flushEditorDOM, placeCursorToken, type EditorLinkHost } from './editor/note-editor'
import { icon } from './icons'
import { NavHistory } from './nav-history'
import { api, el, errorText, toast } from './ui'

const SAVE_DELAY = 500
const EXTERNAL_CHANGE_TOAST =
  'Notiz wurde ausserhalb geändert. Deine Version wird gespeichert, die andere liegt im Verlauf (.notes/history).'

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
  backlinks: BacklinksView
  dirty: boolean
  timer?: number
  queue: Promise<unknown>
  savedTitle: string
  missing: boolean
  history: NavHistory
  /** Dump list kind from the frontmatter, null = ordinary note */
  dump: DumpKind | null
}

export type SaveStatus = 'saved' | 'saving' | 'error'

export function isTemplatePath(path: string): boolean {
  return path.startsWith(TEMPLATE_DIR + '/')
}

function hasImage(doc: Editor['state']['doc']): boolean {
  let found = false
  doc.descendants((node) => {
    if (node.type.name === 'image') found = true
    return !found
  })
  return found
}

export class Tabs {
  tabs: Tab[] = []
  active: Tab | null = null
  onActiveChange: (tab: Tab | null) => void = () => {}
  onStatus: (s: SaveStatus) => void = () => {}
  onPathsChanged: () => void = () => {}
  onSaved: () => void = () => {}
  onEditorTransaction: () => void = () => {}
  /** Loader for incoming links of a note path (set by main.ts; null in isolated tab tests) */
  backlinksLoader: ((path: string) => Promise<Backlink[]>) | null = null
  /** Aktueller Notiz-Index (setzt main.ts); Grundlage für das Umschreiben von Links in ungespeicherten Tabs */
  noteIndex: () => NoteIndex = () => createNoteIndex([])
  /** Slash menu hooks, set by main.ts before any tab opens */
  slashHooks: SlashHooks | null = null
  /** True while focus mode paragraph dimming is active (set by main.ts) */
  isFocusDim: () => boolean = () => false
  /** True while focus mode typewriter scrolling is active (set by main.ts) */
  isFocusTypewriter: () => boolean = () => false
  /** Link-Anbindung für neue Editoren (setzt main.ts mit dem LinkController) */
  linkHost: ((getPath: () => string) => EditorLinkHost) | null = null
  /** Umbenennen/Verschieben/Löschen laufen nacheinander, nie gleichzeitig (siehe exclusive) */
  private exclusiveQueue: Promise<unknown> = Promise.resolve()
  /** Active hold gate while an exclusive rename/move is running, so newly opened tabs wait too. */
  private saveGate: Promise<void> | null = null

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

  /** Recomputes focus-dimming decorations on all open tabs without dirtying or scrolling them. */
  refreshFocusDim(): void {
    for (const t of this.tabs) refreshFocusDim(t.editor)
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
    titleInput.spellcheck = true
    const metaEl = el('div', 'note-meta')
    const editorEl = el('div', 'note-editor')
    const backlinks = new BacklinksView((targetPath, newTab) => {
      if (newTab) void this.open(targetPath)
      else void this.navigate(tab, targetPath)
    })
    page.append(titleInput, metaEl, editorEl, backlinks.el)
    view.append(page)
    this.views.append(view)

    const tabEl = el('div', 'tab')
    tabEl.innerHTML = `<span class="tab-title"></span><button class="tab-close" title="Schliessen (Ctrl+W)">${icon('x', 14)}</button>`
    this.tabbar.append(tabEl)

    const tab: Tab = {
      path,
      id: '',
      created: '',
      updated: '',
      editor: null as unknown as Editor,
      view,
      tabEl,
      titleInput,
      metaEl,
      backlinks,
      dirty: false,
      queue: this.saveGate ?? Promise.resolve(),
      savedTitle: '',
      missing: false,
      history: new NavHistory(),
      dump: null
    }
    tab.editor = createNoteEditor(editorEl, '', {
      getPath: () => tab.path,
      onChange: () => this.markDirty(tab),
      links: this.linkHost?.(() => tab.path),
      isDumpList: () => tab.dump !== null,
      slash: this.slashHooks ?? undefined,
      isFocusDim: () => this.isFocusDim(),
      isFocusTypewriter: () => this.isFocusTypewriter()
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
    this.loadInto(tab, note)
    if (!opts.background) this.activate(tab, opts.focusTitle || opts.cursor ? 'none' : 'editor')

    if (opts.cursor && placeCursorToken(tab.editor)) {
      /* Cursor steht an der Vorlagen-Stelle */
    } else if (opts.focusTitle) {
      // Sofort fokussieren (nicht per requestAnimationFrame: das pausiert, wenn das Fenster verdeckt ist)
      titleInput.focus()
      titleInput.select()
      let leftTitle = false
      const onBlur = () => (leftTitle = true)
      titleInput.addEventListener('blur', onBlur, { once: true })
      setTimeout(() => {
        titleInput.removeEventListener('blur', onBlur)
        if (
          !leftTitle &&
          tab === this.active &&
          !document.querySelector('.overlay') &&
          document.activeElement !== titleInput &&
          !tab.editor.isFocused
        ) {
          titleInput.focus()
        }
      }, 50)
    }
    this.onPathsChanged()
    return tab
  }

  /** Notiz in einen Tab laden (Öffnen und Navigieren). Rückgängig reicht danach nicht in die vorige Notiz zurück. */
  private loadInto(tab: Tab, note: NoteData): void {
    tab.path = note.path
    tab.id = note.id
    tab.created = note.created
    tab.updated = note.updated
    tab.titleInput.value = note.title
    tab.savedTitle = note.title
    tab.dump = note.dump ?? null
    if (tab.missing) this.setMissing(tab, false)
    tab.editor.commands.setContent(note.body, { contentType: 'markdown', emitUpdate: false })
    // Frischer Zustand mit leerem Rückgängig-Verlauf
    const { state } = tab.editor
    tab.editor.view.updateState(
      EditorState.create({ doc: state.doc, plugins: state.plugins, selection: TextSelection.atStart(state.doc) })
    )
    this.renderTabLabel(tab)
    this.renderMeta(tab)
    tab.backlinks.reset()
  }

  // ---------- Navigieren im selben Tab ----------

  /** Andere Notiz im selben Tab zeigen. Vorher wird gespeichert wie beim Tab-Wechsel. */
  navigate(tab: Tab, path: string, mode: 'push' | 'back' | 'forward' = 'push'): Promise<void> {
    if (path === tab.path) return Promise.resolve()
    const open = this.find(path)
    if (open) {
      // Eine Notiz = ein Tab: dorthin wechseln, Verlauf bleibt unverändert
      this.activate(open)
      return Promise.resolve()
    }
    const task = async (): Promise<void> => {
      if (!this.tabs.includes(tab)) return
      const saved = async (): Promise<boolean> => {
        try {
          await this.saveInQueue(tab)
          return true
        } catch (err) {
          // Nicht wegnavigieren: ungespeicherte Änderungen bleiben im Tab und werden erneut gespeichert
          tab.dirty = true
          toast(`Speichern fehlgeschlagen: ${errorText(err)}`, 'error')
          this.markDirty(tab)
          return false
        }
      }
      if (!(await saved())) return
      let note: NoteData
      try {
        note = await api.readNote(path)
      } catch {
        toast(`Notiz nicht gefunden: ${path}`, 'error')
        tab.history.drop(path)
        this.onPathsChanged()
        return
      }
      // Während des Einlesens weitergetippt: auch das zuerst speichern
      if (tab.dirty && !(await saved())) return
      const opened = this.find(path)
      if (opened) {
        this.activate(opened)
        return
      }
      if (mode === 'push') tab.history.push(tab.path)
      else if (mode === 'back') tab.history.goBack(tab.path)
      else tab.history.goForward(tab.path)
      this.loadInto(tab, note)
      tab.view.scrollTop = 0
      if (tab === this.active) {
        if (document.activeElement !== tab.titleInput) tab.editor.view.focus()
        this.refreshBacklinks(tab)
        this.onActiveChange(tab)
      }
      this.onPathsChanged()
    }
    // Neuer Titel noch nicht übernommen (der Fokus blieb im Titelfeld, z. B. Zurück-Pfeil oder Alt+←):
    // zuerst umbenennen, sonst passen Dateiname und Links nicht mehr zum Titel
    if (tab.titleInput.value.trim() !== tab.savedTitle) {
      return this.commitTitle(tab)
        .catch(() => undefined)
        .then(() => {
          // Umbenennen fehlgeschlagen (Hinweis kam schon): hierbleiben, der Titel wird beim Verlassen erneut übernommen
          if (this.tabs.includes(tab) && tab.titleInput.value.trim() !== tab.savedTitle) return
          return this.enqueue(tab, task)
        })
    }
    return this.enqueue(tab, task)
  }

  async back(): Promise<void> {
    const tab = this.active
    const p = tab?.history.peekBack()
    if (tab && p) await this.navigate(tab, p, 'back')
  }

  async forward(): Promise<void> {
    const tab = this.active
    const p = tab?.history.peekForward()
    if (tab && p) await this.navigate(tab, p, 'forward')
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
      // Focus synchronously: TipTap's commands.focus() uses requestAnimationFrame, which can fire
      // late and steal focus from an overlay (palette, link picker) opened right after tab switch.
      if (focus === 'editor' && document.activeElement !== tab.titleInput) tab.editor.view.focus()
      this.refreshBacklinks(tab)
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
      const body = markdownForSave(tab.editor)
      const title = tab.titleInput.value.trim()
      try {
        const r = await api.saveNote({ path: tab.path, id: tab.id, title, body })
        if (r.path !== tab.path) {
          tab.path = r.path
          this.renderTabLabel(tab)
          this.onPathsChanged()
        }
        tab.id = r.id
        tab.updated = r.updated
        this.renderMeta(tab)
        this.onSaved()
        if (!this.tabs.some((t) => t.dirty)) this.onStatus('saved')
      } catch (err) {
        this.saveFailed(tab, err)
      }
    })
  }

  /** Speichern fehlgeschlagen: ungespeichert lassen, melden, in 3 s erneut versuchen */
  private saveFailed(tab: Tab, err: unknown): void {
    tab.dirty = true
    this.onStatus('error')
    toast(`Speichern fehlgeschlagen – neuer Versuch in 3 s: ${errorText(err)}`, 'error')
    clearTimeout(tab.timer)
    tab.timer = window.setTimeout(() => void this.save(tab), 3000)
  }

  async flushAll(): Promise<void> {
    await Promise.all(this.tabs.map((t) => this.save(t)))
  }

  /** Flushes pending math-source, DOM edits, title rename, and save for a tab if open; returns post-flush path. */
  async flushTab(pathOrTab: string | Tab): Promise<string> {
    const tab = typeof pathOrTab === 'string' ? this.find(pathOrTab) : pathOrTab
    if (!tab || !this.tabs.includes(tab)) return typeof pathOrTab === 'string' ? pathOrTab : pathOrTab.path
    for (const el of tab.view.querySelectorAll<HTMLElement>('.math-source')) {
      el.dispatchEvent(new Event(MATH_FLUSH))
    }
    if (tab === this.active) flushEditorDOM(tab.editor)
    if (tab.titleInput.value.trim() !== tab.savedTitle) {
      await this.commitTitle(tab).catch(() => undefined)
    }
    await this.save(tab)
    return tab.path
  }

  /**
   * 3-pass flush for all open non-template tabs under `folderPath` (or all non-template tabs when `folderPath === ''`):
   * Pass 1: flush open `.math-source` fields and active editor DOM.
   * Pass 2: commit pending unblurred title renames.
   * Pass 3: save all matching tabs so any `applyLinkUpdate` / `reloadTab` triggered by Pass 2 settles before export.
   */
  async flushFolder(folderPath: string): Promise<void> {
    const norm = folderPath.replace(/\\/g, '/').replace(/\/+$/, '')
    const prefix = norm ? norm.toLowerCase() + '/' : ''
    const inFolder = (tab: Tab): boolean => {
      if (isTemplatePath(tab.path)) return false
      if (!prefix) return true
      return tab.path.toLowerCase().startsWith(prefix)
    }
    const matching = this.tabs.filter(inFolder)
    for (const tab of matching) {
      for (const el of tab.view.querySelectorAll<HTMLElement>('.math-source')) {
        el.dispatchEvent(new Event(MATH_FLUSH))
      }
      if (tab === this.active) flushEditorDOM(tab.editor)
    }
    for (const tab of matching) {
      if (!this.tabs.includes(tab)) continue
      if (tab.titleInput.value.trim() !== tab.savedTitle) {
        await this.commitTitle(tab).catch(() => undefined)
      }
    }
    await Promise.all(this.tabs.filter(inFolder).map((t) => this.save(t)))
  }

  /** Blockierendes Speichern aller offenen Änderungen (Beenden, Herunterfahren, Fenster zu). */
  flushSync(): void {
    // An open formula field is saved synchronously first, so the typed LaTeX reaches the document
    // (and marks the tab dirty) before saving. A source the field refuses is kept as text.
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('.math-source')) {
      active.dispatchEvent(new Event(MATH_FLUSH))
      if (active.isConnected) active.blur()
    }
    for (const tab of this.tabs) {
      if (!tab.dirty) continue
      clearTimeout(tab.timer)
      const r = api.saveNoteSync({
        path: tab.path,
        id: tab.id,
        title: tab.titleInput.value.trim(),
        body: markdownForSave(tab.editor)
      })
      if (r) {
        tab.dirty = false
        if (r.path !== tab.path) {
          tab.path = r.path
          this.renderTabLabel(tab)
        }
        tab.id = r.id
        tab.updated = r.updated
      }
    }
  }

  /** Titel übernehmen: speichern + Datei passend umbenennen. Unverändert: sofort fertig. */
  commitTitle(tab: Tab): Promise<void> {
    if (tab.titleInput.value.trim() === tab.savedTitle) return Promise.resolve()
    // Erst die Sperre, dann die eigene Warteschlange: so kann kein relink auf diesen Tab warten,
    // während dieser auf die Sperre wartet (Verklemmung).
    return this.exclusive(() =>
      this.enqueue(tab, async () => {
        if (!this.tabs.includes(tab)) return
        const title = tab.titleInput.value.trim()
        if (title === tab.savedTitle) return
        try {
          await this.saveInQueue(tab)
        } catch (err) {
          // Änderungen bleiben ungespeichert markiert und werden erneut gespeichert; umbenannt wird später
          tab.dirty = true
          toast(`Speichern fehlgeschlagen: ${errorText(err)}`, 'error')
          this.markDirty(tab)
          return
        }
        if (isTemplatePath(tab.path)) {
          tab.savedTitle = title
          return
        }
        // Die anderen Tabs anhalten: das Umbenennen kann Links in jeder Notiz umschreiben (siehe holdQueues).
        // Die eigene Warteschlange ist schon belegt (diese Aufgabe).
        const release = await this.holdQueues(this.tabs.filter((t) => t !== tab))
        try {
          const index = this.noteIndex() // vor dem Aufruf festhalten, siehe relink
          const r = await api.setTitle(tab.path, title, tab.savedTitle)
          tab.savedTitle = title
          this.renderTabLabel(tab)
          // tab.path wird erst hier angepasst (renamePath): zum Umschreiben braucht es den alten Pfad
          this.applyLinkUpdate(r, index)
        } catch (err) {
          toast(`Umbenennen fehlgeschlagen: ${errorText(err)}`, 'error')
        } finally {
          release()
        }
      })
    )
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
      body: markdownForSave(tab.editor)
    })
    const moved = r.path !== tab.path
    tab.path = r.path
    tab.id = r.id
    tab.updated = r.updated
    if (moved) {
      this.renderTabLabel(tab)
      this.onPathsChanged()
    }
    this.renderMeta(tab)
    this.onSaved()
  }

  /** Globale Sperre: Dateioperationen, die Links in jeder Notiz umschreiben können, laufen nacheinander. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.exclusiveQueue.then(fn, fn)
    this.exclusiveQueue = run.catch(() => undefined)
    return run
  }

  /**
   * Warteschlangen der Tabs anhalten: zuerst wird jeder Tab gespeichert, dann wartet seine Warteschlange,
   * bis release() aufgerufen wird. Ein Speichern, das währenddessen fällig wird, reiht sich dahinter ein und
   * schreibt erst danach – mit neuem Pfad und (über applyLinkUpdate) umgeschriebenen Links.
   * Löst auf, sobald alle Tabs angehalten sind. release() immer aufrufen (finally)!
   */
  private async holdQueues(tabs: Tab[]): Promise<() => void> {
    let release!: () => void
    const gate = new Promise<void>((res) => (release = res))
    this.saveGate = gate
    const done = (): void => {
      if (this.saveGate === gate) this.saveGate = null
      release()
    }
    try {
      await Promise.all(
        tabs.map((t) => {
          void this.save(t)
          return new Promise<void>((held) => {
            void this.enqueue(t, () => {
              held()
              return gate
            })
          })
        })
      )
    } catch (err) {
      done()
      throw err
    }
    return done
  }

  /** Führt eine Dateioperation aus, nachdem alle Tabs gespeichert sind; währenddessen speichert kein Tab
   *  (Umbenennen/Verschieben kann Links in jeder Notiz umschreiben). */
  runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const release = await this.holdQueues(this.tabs)
      try {
        return await fn()
      } finally {
        release()
      }
    })
  }

  /** Umbenennen/Verschieben exklusiv ausführen, danach Pfade und Links in offenen Tabs nachziehen –
   *  noch während die Tabs angehalten sind, damit kein Speichern alte Links oder den alten Pfad schreibt.
   *  Der Notiz-Index wird VOR dem Aufruf festgehalten: der Datei-Watcher kann den Baum (und damit den
   *  Index) schon während des Aufrufs neu laden, das Umschreiben braucht aber die alten Pfade. */
  relink(fn: () => Promise<LinkUpdateResult>): Promise<LinkUpdateResult> {
    return this.runExclusive(async () => {
      const index = this.noteIndex()
      const r = await fn()
      this.applyLinkUpdate(r, index)
      return r
    })
  }

  /** Nach Umbenennen/Verschieben: Pfade und Verlauf der offenen Tabs anpassen */
  renamePath(oldPath: string, newPath: string): void {
    for (const t of this.tabs) {
      t.history.rename(oldPath, newPath)
      if (t.path === oldPath || t.path.startsWith(oldPath + '/')) {
        const prevDir = dirOf(t.path)
        t.path = newPath + t.path.slice(oldPath.length)
        this.renderTabLabel(t)
        // Only reload the editor when the folder changed and the note contains an image:
        // resolveImage depends only on the folder, and rebuilding the doc on a plain title rename
        // would disrupt in-progress typing or selections.
        if (dirOf(t.path) !== prevDir && hasImage(t.editor.state.doc)) {
          this.replaceContent(t, t.editor.getMarkdown())
        }
      }
    }
    this.onPathsChanged()
  }

  /** Nach Umbenennen/Verschieben (Ergebnis aus dem Vault): Pfade anpassen und Links in offenen Tabs nachziehen.
   *  Ungespeicherte Änderungen werden nie überschrieben: dort werden die Links im Speicher umgeschrieben. */
  applyLinkUpdate(r: LinkUpdateResult, index: NoteIndex = this.noteIndex()): void {
    const oldPaths = new Map(this.tabs.map((t) => [t, t.path]))
    // Plan jetzt (synchron) aus dem Index VOR dem Umbenennen bauen. Später in der Warteschlange könnte ein
    // Baum-Refresh schon den neuen Index liefern: dann würde ein ungespeicherter Tab nicht umgeschrieben,
    // und sein Speichern brächte die alten Links zurück.
    const plan = planRewrite([...index.byPath.values()], r.change)
    for (const m of r.change.moves) this.renamePath(m.from, m.to)
    if (r.failed.length) {
      const n = r.failed.length
      toast(`Links in ${n} ${n === 1 ? 'Notiz' : 'Notizen'} konnten nicht angepasst werden.`, 'error')
    }
    for (const tab of this.tabs) {
      const oldPath = oldPaths.get(tab)!
      // Ungespeichert: sofort umschreiben, damit auch ein schon wartendes Speichern die neuen Links schreibt
      if (tab.dirty) {
        this.rewriteInMemory(tab, oldPath, plan)
        continue
      }
      const reload = r.rewritten.includes(tab.path)
      void this.enqueue(tab, async () => {
        if (!this.tabs.includes(tab)) return
        // Inzwischen bearbeitet (auch während des Einlesens): der Inhalt stammt noch von vor dem
        // Umbenennen, also im Speicher umschreiben
        if (!tab.dirty && reload) await this.reloadTab(tab)
        if (tab.dirty) this.rewriteInMemory(tab, oldPath, plan)
      }).catch(() => {
        // Notiz inzwischen gelöscht oder nicht lesbar: reconcile markiert den Tab als fehlend
      })
    }
  }

  private rewriteInMemory(tab: Tab, oldPath: string, plan: RewritePlan): void {
    const md = tab.editor.getMarkdown()
    const next = rewriteLinks(md, oldPath, plan)
    if (next === md) return
    this.replaceContent(tab, next)
    this.markDirty(tab)
  }

  /** Inhalt ersetzen, Cursor/Auswahl so gut wie möglich behalten. Nicht im Rückgängig-Verlauf:
   *  sonst holte Ctrl+Z nach einem Umbenennen unbemerkt die alten Links zurück. */
  private replaceContent(tab: Tab, md: string): void {
    const { doc: before, selection: sel } = tab.editor.state
    // Die Markdown-Erweiterung ruft setContent mit derselben (verketteten) Transaktion auf: die Meta-Angabe bleibt
    tab.editor.chain().setMeta('addToHistory', false).setContent(md, { contentType: 'markdown', emitUpdate: false }).run()
    const after = tab.editor.state.doc
    const size = after.content.size
    // Hinter der geänderten Stelle (z. B. neuer Linktext) um die Längendifferenz verschieben
    const start = before.content.findDiffStart(after.content)
    const end = start === null ? null : before.content.findDiffEnd(after.content)
    const map = (pos: number) => Math.min(end && pos >= end.a ? pos + end.b - end.a : pos, size)
    try {
      const nextSel = TextSelection.between(after.resolve(map(sel.anchor)), after.resolve(map(sel.head)))
      tab.editor.view.dispatch(tab.editor.state.tr.setSelection(nextSel).setMeta('addToHistory', false))
    } catch {
      /* Auswahl nicht mehr gültig */
    }
  }

  // ---------- Schnellerfassung ----------

  /**
   * Captured entry for a list that may be open in a tab (main → `dump-append`). The entry goes into the
   * editor (keeping unsaved edits, outside the undo history) and is saved through the tab's queue, so a
   * relink hold or a running save is respected and no "changed outside" conflict arises.
   * `not-open`: no tab (paths compared case-insensitively, like the vault) or the file is missing; main
   * writes the file. Once the entry is in the tab, every error yields `save-failed`: the entry stays
   * unsaved in the tab and is retried as usual.
   */
  appendToOpen(path: string, text: string): Promise<TabAppendResult> {
    const k = path.toLowerCase()
    const tab = this.tabs.find((t) => t.path.toLowerCase() === k)
    if (!tab || tab.missing) return Promise.resolve('not-open')
    return this.enqueue(tab, async (): Promise<TabAppendResult> => {
      if (!this.tabs.includes(tab) || tab.missing) return 'not-open'
      // A navigate/back/forward queued before this job may have switched the tab to another note
      if (tab.path.toLowerCase() !== k) return 'not-open'
      // Errors before the insert also answer save-failed (main keeps the draft): answering not-open
      // here would let main write the file and a dirty tab's next save overwrite it
      try {
        this.insertEntry(tab, appendEntry(tab.editor.getMarkdown(), text))
        tab.dirty = true
        await this.saveInQueue(tab)
        if (!this.tabs.some((t) => t.dirty)) this.onStatus('saved')
        return 'saved'
      } catch (err) {
        this.saveFailed(tab, err)
        return 'save-failed'
      }
    })
  }

  /**
   * Applies only the changed range (the new entry) instead of replacing the whole document, so
   * ProseMirror maps the cursor and the user's earlier undo steps survive. Not in the undo history
   * itself: Ctrl+Z must not silently drop a captured thought.
   */
  private insertEntry(tab: Tab, md: string): void {
    const { state } = tab.editor
    const after = state.schema.nodeFromJSON(tab.editor.markdown!.parse(md))
    const start = state.doc.content.findDiffStart(after.content)
    if (start === null) return
    const end = state.doc.content.findDiffEnd(after.content)!
    // Ambiguous boundary (repeated content): diff end lies before the start, shift both ends
    if (end.a < start) {
      end.b += start - end.a
      end.a = start
    }
    tab.editor.view.dispatch(state.tr.replace(start, end.a, after.slice(start, end.b)).setMeta('addToHistory', false))
  }

  // ---------- Externe Änderungen ----------

  async reloadIfOpen(path: string): Promise<void> {
    const tab = this.find(path)
    if (!tab) return
    await this.enqueue(tab, async () => {
      if (!this.tabs.includes(tab) || tab.path !== path) return
      if (tab.dirty) {
        toast(EXTERNAL_CHANGE_TOAST)
        return
      }
      if (!(await this.reloadTab(tab)) && this.tabs.includes(tab) && tab.dirty) {
        toast(EXTERNAL_CHANGE_TOAST)
      }
    })
  }

  /** Datei neu einlesen und anzeigen. Nur für Tabs ohne ungespeicherte Änderungen, innerhalb der Warteschlange. */
  private async reloadTab(tab: Tab): Promise<boolean> {
    const n = await api.readNote(tab.path)
    if (!this.tabs.includes(tab)) return false
    // Die Dump-Art gehört zur Datei, nicht zum Text: auch bei ungespeicherten Änderungen übernehmen
    tab.dump = n.dump ?? null
    // Während des Einlesens weitergetippt: nichts überschreiben
    if (tab.dirty) return false
    if (n.body.trimEnd() === tab.editor.getMarkdown().trimEnd() && n.title === tab.titleInput.value.trim()) return true
    this.replaceContent(tab, n.body)
    tab.titleInput.value = n.title
    tab.savedTitle = n.title
    tab.updated = n.updated
    this.renderTabLabel(tab)
    this.renderMeta(tab)
    return true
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
    if (missing) tab.backlinks.reset()
    else if (tab === this.active) this.refreshBacklinks(tab)
  }

  private refreshBacklinks(tab: Tab): void {
    if (!this.backlinksLoader || tab.missing || isTemplatePath(tab.path)) {
      tab.backlinks.reset()
      return
    }
    const path = tab.path
    const loader = this.backlinksLoader
    void tab.backlinks.load(() => loader(path))
  }

  /** Refreshes backlinks for the currently active tab without resetting expanded state. */
  refreshActiveBacklinks(): void {
    if (this.active) this.refreshBacklinks(this.active)
  }

  // ---------- Darstellung ----------

  private renderTabLabel(tab: Tab): void {
    const title = tab.titleInput.value.trim() || 'Unbenannt'
    const prefix = isTemplatePath(tab.path) ? 'Vorlage: ' : ''
    tab.tabEl.querySelector('.tab-title')!.textContent = prefix + title
    tab.tabEl.title = tab.missing ? 'Datei wurde ausserhalb gelöscht oder verschoben' : tab.path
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
