// Notiz-Explorer: Baum, Auswahl, Kontextmenü, Drag & Drop, Umbenennen, Löschen.
import type { ExportFormat, TreeNode } from '../../shared/api'
import { dirOf } from './editor/note-editor'
import { icon } from './icons'
import { collectNotes } from './search'
import type { Tabs } from './tabs'
import { api, confirmDialog, el, errorText, escapeHtml, promptDialog, showMenu, toast, type MenuEntry } from './ui'

export class Explorer {
  tree: TreeNode = { type: 'folder', name: 'Notizen', path: '', children: [] }
  expanded = new Set<string>()
  selected: string | null = null
  onStateChange: () => void = () => {}
  /** Nach jedem Einlesen des Baums (z. B. Notiz-Index für Links neu bauen) */
  onTreeLoaded: () => void = () => {}
  /** Set by main.ts; null = no entry (note without id) */
  favoriteEntry: (node: TreeNode) => Promise<MenuEntry | null> = async () => null
  /** Checks whether a note is a dump list (open tab first, else via main). */
  isDumpList: (node: TreeNode) => Promise<boolean> = async (node) => {
    const tab = this.tabs.find?.(node.path)
    if (tab) return tab.dump != null
    return (await api.isDumpList?.(node.path)) ?? false
  }
  onTidyDumpList: (path: string) => void = () => {}
  onExport: (path: string, format: ExportFormat) => void = () => {}
  onExportFolder: (path: string, format: ExportFormat) => void = () => {}
  private activePath: string | null = null
  private dragPath: string | null = null

  constructor(
    private root: HTMLElement,
    private tabs: Tabs
  ) {
    root.addEventListener('contextmenu', (e) => {
      if ((e.target as HTMLElement).closest('.tree-row')) return
      e.preventDefault()
      this.selected = null
      this.render()
      showMenu(e.clientX, e.clientY, this.folderMenu(this.tree))
    })
    // Leerer Bereich = Hauptordner als Ablageziel
    root.addEventListener('dragover', (e) => {
      if (!this.dragPath || (e.target as HTMLElement).closest('.tree-row')) return
      e.preventDefault()
      root.classList.add('root-drop')
    })
    root.addEventListener('dragleave', () => root.classList.remove('root-drop'))
    root.addEventListener('drop', (e) => {
      root.classList.remove('root-drop')
      if ((e.target as HTMLElement).closest('.tree-row') || !this.dragPath) return
      e.preventDefault()
      void this.move(this.dragPath, '')
    })
  }

  async refresh(): Promise<void> {
    try {
      this.tree = await api.listTree()
    } catch (err) {
      toast(`Notizordner nicht lesbar: ${errorText(err)}`, 'error')
    }
    this.render()
    this.onTreeLoaded()
  }

  /** Ordner, in den neue Notizen/Ordner kommen: ausgewählter Ordner bzw. Ordner der ausgewählten Notiz */
  get targetFolder(): string {
    const sel = this.selected ?? this.activePath
    if (sel === null) return ''
    const node = this.findNode(sel)
    if (node?.type === 'folder') return node.path
    return dirOf(sel)
  }

  setActive(path: string | null): void {
    this.activePath = path
    if (path) {
      // Ordner der aktiven Notiz aufklappen
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) this.expanded.add(parts.slice(0, i).join('/'))
    }
    this.render()
    this.root.querySelector('.tree-row.active')?.scrollIntoView({ block: 'nearest' })
  }

  /** Node of the active tab's note; null for templates, folders or no active tab */
  get activeNote(): TreeNode | null {
    if (this.activePath === null) return null
    const node = this.findNode(this.activePath)
    return node?.type === 'note' ? node : null
  }

  async renameActiveNote(): Promise<void> {
    const node = this.activeNote
    if (node) await this.renameNote(node)
  }

  /** Moves the active note to the recycle bin after the usual confirmation */
  async deleteActiveNote(): Promise<void> {
    const node = this.activeNote
    if (node) await this.remove(node)
  }

  findNode(path: string, node: TreeNode = this.tree): TreeNode | null {
    if (node.path === path) return node
    for (const c of node.children ?? []) {
      const f = this.findNode(path, c)
      if (f) return f
    }
    return null
  }

  allNotes(node: TreeNode = this.tree, out: TreeNode[] = []): TreeNode[] {
    return collectNotes(node, out)
  }

  allFolders(node: TreeNode = this.tree, out: TreeNode[] = []): TreeNode[] {
    for (const c of node.children ?? []) {
      if (c.type === 'folder') {
        out.push(c)
        this.allFolders(c, out)
      }
    }
    return out
  }

  // ---------- Darstellung ----------

  render(): void {
    this.root.innerHTML = ''
    const kids = this.tree.children ?? []
    if (!kids.length) {
      this.root.append(el('div', 'tree-empty', 'Noch keine Notizen.<br>Leg oben eine an.'))
      return
    }
    for (const c of kids) this.renderNode(c, 0)
  }

  private renderNode(node: TreeNode, depth: number): void {
    const isFolder = node.type === 'folder'
    const open = isFolder && this.expanded.has(node.path)
    const row = el('div', 'tree-row')
    row.style.paddingLeft = `${8 + depth * 16}px`
    if (node.path === this.selected) row.classList.add('selected')
    if (node.path === this.activePath) row.classList.add('active')
    row.innerHTML =
      `<span class="chev">${isFolder ? icon(open ? 'chevronDown' : 'chevronRight', 14) : ''}</span>` +
      `<span class="ico">${icon(isFolder ? 'folder' : 'file', 15)}</span>` +
      `<span class="label">${escapeHtml(node.name)}</span>`
    row.title = node.path
    row.draggable = true

    row.addEventListener('click', () => {
      this.selected = node.path
      if (isFolder) {
        if (open) this.expanded.delete(node.path)
        else this.expanded.add(node.path)
        this.onStateChange()
        this.render()
      } else {
        void this.tabs.open(node.path)
      }
    })
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.selected = node.path
      this.render()
      const x = e.clientX
      const y = e.clientY
      if (isFolder) showMenu(x, y, this.folderMenu(node))
      else void this.noteMenu(node).then((entries) => showMenu(x, y, entries))
    })

    // Drag & Drop
    row.addEventListener('dragstart', (e) => {
      this.dragPath = node.path
      e.dataTransfer!.effectAllowed = 'move'
      e.dataTransfer!.setData('text/plain', node.path)
    })
    row.addEventListener('dragend', () => {
      this.dragPath = null
      this.root.querySelectorAll('.drop-target').forEach((r) => r.classList.remove('drop-target'))
    })
    const dropFolder = isFolder ? node.path : dirOf(node.path)
    row.addEventListener('dragover', (e) => {
      if (!this.dragPath || !this.canDrop(this.dragPath, dropFolder)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'move'
      row.classList.add('drop-target')
    })
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'))
    row.addEventListener('drop', (e) => {
      e.preventDefault()
      row.classList.remove('drop-target')
      if (this.dragPath && this.canDrop(this.dragPath, dropFolder)) void this.move(this.dragPath, dropFolder)
    })

    this.root.append(row)
    if (open) for (const c of node.children ?? []) this.renderNode(c, depth + 1)
  }

  private canDrop(src: string, targetFolder: string): boolean {
    if (dirOf(src) === targetFolder) return false
    return !(targetFolder === src || targetFolder.startsWith(src + '/'))
  }

  // ---------- Menüs ----------

  private folderMenu(node: TreeNode): MenuEntry[] {
    const isRoot = node.path === ''
    const entries: MenuEntry[] = [
      { label: 'Neue Notiz', icon: 'plus', action: () => void this.newNote(node.path) },
      { label: 'Neue Notiz aus Vorlage …', icon: 'template', action: () => void this.templateMenuAt(node.path) },
      { label: isRoot ? 'Neuer Ordner' : 'Neuer Unterordner', icon: 'folderPlus', action: () => void this.newFolder(node.path) }
    ]
    if (isRoot) {
      entries.push(
        { separator: true },
        { label: 'Als PDF exportieren …', icon: 'download', action: () => this.onExportFolder('', 'pdf') },
        { label: 'Als HTML exportieren …', icon: 'download', action: () => this.onExportFolder('', 'html') }
      )
    } else {
      entries.push(
        { label: 'Dump-Liste hier anlegen', icon: 'listChecks', action: () => void this.createDumpList(node.path) },
        { separator: true },
        { label: 'Umbenennen', action: () => void this.renameFolder(node) },
        { label: 'Im Explorer zeigen', action: () => void api.reveal(node.path) },
        { separator: true },
        { label: 'Als PDF exportieren …', icon: 'download', action: () => this.onExportFolder(node.path, 'pdf') },
        { label: 'Als HTML exportieren …', icon: 'download', action: () => this.onExportFolder(node.path, 'html') },
        { separator: true },
        { label: 'Löschen', danger: true, action: () => void this.remove(node) }
      )
    }
    return entries
  }

  private async noteMenu(node: TreeNode): Promise<MenuEntry[]> {
    // Failed lookups must not lose the rest of the menu
    const [fav, isDump] = await Promise.all([
      this.favoriteEntry(node).catch(() => null),
      this.isDumpList(node).catch(() => false)
    ])
    return [
      { label: 'Öffnen', icon: 'file', action: () => void this.tabs.open(node.path) },
      ...(fav ? [fav] : []),
      { label: 'Umbenennen', action: () => void this.renameNote(node) },
      { label: 'Im Explorer zeigen', action: () => void api.reveal(node.path) },
      ...(isDump
        ? [
            { separator: true as const },
            { label: 'Dump-Liste aufräumen …', icon: 'sparkles' as const, action: () => this.onTidyDumpList(node.path) }
          ]
        : []),
      { separator: true },
      { label: 'Als PDF exportieren …', icon: 'download', action: () => this.onExport(node.path, 'pdf') },
      { label: 'Als HTML exportieren …', icon: 'download', action: () => this.onExport(node.path, 'html') },
      { separator: true },
      { label: 'Löschen', danger: true, action: () => void this.remove(node) }
    ]
  }

  private lastMouse = { x: 200, y: 120 }
  trackMouse(e: MouseEvent): void {
    this.lastMouse = { x: e.clientX, y: e.clientY }
  }

  async templateMenuAt(folder: string, x = this.lastMouse.x, y = this.lastMouse.y): Promise<void> {
    const templates = await api.listTemplates()
    const entries: MenuEntry[] = [{ heading: 'Neue Notiz aus Vorlage' }]
    for (const t of templates) entries.push({ label: t, icon: 'template', action: () => void this.newNote(folder, t) })
    if (!templates.length) entries.push({ heading: 'Noch keine Vorlagen' })
    entries.push({ separator: true }, { heading: 'Vorlagen bearbeiten' })
    for (const t of templates) entries.push({ label: `${t} bearbeiten`, action: () => void this.tabs.open(`.templates/${t}.md`) })
    entries.push({ label: 'Neue Vorlage …', icon: 'plus', action: () => void this.newTemplate() })
    showMenu(x, y, entries)
  }

  // ---------- Aktionen ----------

  async newNote(folder = this.targetFolder, template?: string): Promise<void> {
    try {
      const n = await api.createNote(folder, template)
      if (folder) this.expanded.add(folder)
      await this.refresh()
      await this.tabs.openCreated(n)
    } catch (err) {
      toast(`Notiz konnte nicht erstellt werden: ${errorText(err)}`, 'error')
    }
  }

  async newFolder(parent = this.targetFolder): Promise<void> {
    const name = await promptDialog('Neuer Ordner', '', 'Ordnername', 'Erstellen')
    if (name === null) return
    try {
      const p = await api.createFolder(parent, name)
      if (parent) this.expanded.add(parent)
      this.expanded.add(p)
      this.selected = p
      this.onStateChange()
      await this.refresh()
    } catch (err) {
      toast(`Ordner konnte nicht erstellt werden: ${errorText(err)}`, 'error')
    }
  }

  /** Opens the folder's dump list, creating "Dump" first if the folder has none */
  async createDumpList(folder: string): Promise<void> {
    try {
      const r = await api.createDumpList(folder)
      this.expanded.add(folder)
      await this.refresh()
      await this.tabs.open(r.path)
    } catch (err) {
      toast(`Dump-Liste konnte nicht angelegt werden: ${errorText(err)}`, 'error')
    }
  }

  async newTemplate(): Promise<void> {
    const name = await promptDialog('Neue Vorlage', '', 'Name der Vorlage, z. B. Projekt', 'Erstellen')
    if (name === null) return
    try {
      const p = await api.createTemplate(name)
      await this.tabs.open(p, { cursor: true })
    } catch (err) {
      toast(errorText(err), 'error')
    }
  }

  private async renameNote(node: TreeNode): Promise<void> {
    const tab = this.tabs.find(node.path)
    const current = tab ? tab.titleInput.value : (await api.readNote(node.path)).title || node.name
    const title = await promptDialog('Notiz umbenennen', current, 'Titel', 'Umbenennen')
    if (title === null || title.trim() === current.trim()) return
    try {
      if (tab) {
        tab.titleInput.value = title.trim()
        tab.titleInput.dispatchEvent(new Event('input'))
        await this.tabs.commitTitle(tab)
      } else {
        await this.tabs.relink(() => api.setTitle(node.path, title.trim()))
      }
      await this.refresh()
    } catch (err) {
      toast(`Umbenennen fehlgeschlagen: ${errorText(err)}`, 'error')
    }
  }

  private async renameFolder(node: TreeNode): Promise<void> {
    const name = await promptDialog('Ordner umbenennen', node.name, 'Ordnername', 'Umbenennen')
    if (name === null || name.trim() === node.name) return
    try {
      const r = await this.tabs.relink(() => api.renameFolder(node.path, name))
      this.remapExpanded(node.path, r.path)
      await this.refresh()
    } catch (err) {
      toast(`Umbenennen fehlgeschlagen: ${errorText(err)}`, 'error')
    }
  }

  async move(src: string, targetFolder: string): Promise<void> {
    try {
      const r = await this.tabs.relink(() => api.move(src, targetFolder))
      this.remapExpanded(src, r.path)
      if (targetFolder) this.expanded.add(targetFolder)
      this.selected = r.path
      await this.refresh()
    } catch (err) {
      toast(`Verschieben fehlgeschlagen: ${errorText(err)}`, 'error')
    }
  }

  private async remove(node: TreeNode): Promise<void> {
    let message: string
    if (node.type === 'note') {
      message = `„${node.name}“ wird in den Windows-Papierkorb verschoben.`
    } else {
      const n = await api.countNotes(node.path)
      message =
        n === 0
          ? `Der leere Ordner „${node.name}“ wird in den Papierkorb verschoben.`
          : `Der Ordner „${node.name}“ mit ${n} ${n === 1 ? 'Notiz' : 'Notizen'} wird in den Papierkorb verschoben.`
    }
    const ok = await confirmDialog(node.type === 'note' ? 'Notiz löschen?' : 'Ordner löschen?', message, 'Löschen', true)
    if (!ok) return
    try {
      await this.tabs.runExclusive(async () => {
        await this.tabs.closeUnder(node.path)
        await api.trash(node.path)
      })
      if (this.selected === node.path) this.selected = null
      await this.refresh()
      toast('In den Papierkorb verschoben')
    } catch (err) {
      toast(`Löschen fehlgeschlagen: ${errorText(err)}`, 'error')
    }
  }

  private remapExpanded(oldPath: string, newPath: string): void {
    for (const p of [...this.expanded]) {
      if (p === oldPath || p.startsWith(oldPath + '/')) {
        this.expanded.delete(p)
        this.expanded.add(newPath + p.slice(oldPath.length))
      }
    }
    this.onStateChange()
  }
}
