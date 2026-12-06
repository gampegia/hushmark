// Einstiegspunkt der Oberfläche: verbindet Explorer, Tabs, Ribbon, Links, Suche und Speicher-Ereignisse.
import 'katex/dist/katex.min.css'
import type { AppActionEvent, ExportFormat, TidyPreviewResult } from '../../shared/api'
import { DEFAULT_THEME, normalizeTheme, type ThemeMode } from '../../shared/theme'
import { openBackupModal, openRestoreModal } from './backup-modal'
import { COMMANDS, type CommandContext, type EditorHost } from './commands'
import { flushEditorDOM } from './editor/note-editor'
import { Explorer } from './explorer'
import { FavoritesPanel } from './favorites-panel'
import { FocusController } from './focus-controller'
import { icon } from './icons'
import { LinkController } from './link-controller'
import { NoteMemory } from './note-memory'
import { openPalette } from './palette'
import { pushRecent, sanitizeRecent } from './recent-commands'
import { Ribbon } from './ribbon'
import { openSearch, type SearchMode } from './search'
import { SlashMenu } from './slash-menu'
import { openSettingsModal } from './settings-modal'
import { isTemplatePath, Tabs } from './tabs'
import { openTidyPreviewModal, showTidyProgress } from './tidy-modal'
import { api, closeMenu, errorText, showMenu, toast } from './ui'

const $ = (id: string) => document.getElementById(id)!

const tabs = new Tabs($('tabbar'), $('views'), $('empty'))
const ribbon = new Ribbon($('ribbon'))
const explorer = new Explorer($('tree'), tabs)
const links = new LinkController(tabs, explorer)
const sidebar = $('sidebar')
let sidebarWidth = 260
const focusExit = $('focus-exit') as HTMLButtonElement
const memory = new NoteMemory((refs) => api.resolveNotes(refs))
const favorites = new FavoritesPanel($('favorites'), {
  open: (p) => void tabs.open(p),
  remove: (ref) => memory.removeFavorite(ref.id)
})
const treePaths = () => new Set(explorer.allNotes().map((n) => n.path))
const renderFavorites = () => favorites.render(memory.shownFavorites(treePaths()), tabs.active?.path ?? null)
memory.onChange = () => {
  renderFavorites()
  saveState()
}
const search = (mode: SearchMode) =>
  openSearch(explorer, tabs, mode, { quick: () => memory.quick(tabs.active?.id || null, treePaths()) })
let switchingVault = false
/** Command palette: recently used command ids, most recent first */
let recentCommands: string[] = []
/** Cached so the palette opens synchronously; null = unsupported (dev mode) */
let autostart: boolean | null = null
/** Active theme preference; updated synchronously in setTheme so menus/palette stay in sync */
let currentTheme: ThemeMode = DEFAULT_THEME

// ---------- UI-Zustand merken (offene Tabs, aufgeklappte Ordner, Breite) ----------

let stateTimer: number | undefined
function buildState() {
  if (sidebar.offsetWidth > 0) sidebarWidth = sidebar.offsetWidth
  return {
    tabs: tabs.openPaths,
    active: tabs.active?.path ?? null,
    expanded: [...explorer.expanded],
    sidebarWidth,
    recent: recentCommands,
    recentNotes: memory.recent,
    favorites: memory.favorites,
    focusMode: focus.mode,
    focusDim: focus.dim,
    focusTypewriter: focus.typewriter,
    theme: currentTheme
  }
}
function saveState(): void {
  if (switchingVault) return
  clearTimeout(stateTimer)
  stateTimer = window.setTimeout(() => {
    void api.saveState(buildState())
  }, 300)
}
async function flushState(): Promise<void> {
  if (switchingVault) return
  clearTimeout(stateTimer)
  await api.saveState(buildState())
}

let refreshTimer: number | undefined
function refreshTreeSoon(): void {
  clearTimeout(refreshTimer)
  refreshTimer = window.setTimeout(async () => {
    await explorer.refresh()
    await tabs.reconcile(explorer.tree)
  }, 120)
}

let backlinksTimer: number | undefined
function cancelBacklinksRefresh(): void {
  clearTimeout(backlinksTimer)
}
function refreshBacklinksSoon(): void {
  clearTimeout(backlinksTimer)
  backlinksTimer = window.setTimeout(() => tabs.refreshActiveBacklinks(), 120)
}

// ---------- Verbindungen ----------

const updateNav = () => ribbon.setNav(!!tabs.active?.history.canBack, !!tabs.active?.history.canForward)
tabs.backlinksLoader = (p) => api.backlinks(p)
tabs.onActiveChange = (t) => {
  cancelBacklinksRefresh()
  slash.close()
  ribbon.setEditor(t?.editor ?? null)
  explorer.setActive(t?.path ?? null)
  updateNav()
  memory.record(t)
  renderFavorites()
}
tabs.onEditorTransaction = () => ribbon.update()
tabs.onStatus = (s) => ribbon.setStatus(s)
tabs.onSaved = refreshBacklinksSoon
tabs.onPathsChanged = () => {
  updateNav()
  explorer.setActive(tabs.active?.path ?? null)
  memory.refreshPath(tabs.active)
  refreshTreeSoon()
  refreshBacklinksSoon()
  saveState()
}
explorer.onStateChange = saveState

// Links: Index nach jedem Baum-Refresh, Editor-Anbindung, Picker, Zurück/Vor
tabs.linkHost = (getPath) => links.host(getPath)
tabs.noteIndex = () => links.index
explorer.onTreeLoaded = () => {
  links.refreshIndex()
  renderFavorites()
  refreshBacklinksSoon()
  void memory.resolveIfChanged(explorer.allNotes().map((n) => n.path).join('\n'))
}
explorer.favoriteEntry = async (node) => {
  const id = tabs.find(node.path)?.id || (await api.noteId(node.path))
  if (!id) return null
  return {
    label: memory.isFavorite(id) ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen',
    icon: 'star',
    action: () => memory.toggleFavorite({ id, path: node.path })
  }
}
explorer.onTidyDumpList = (p) => void tidyDumpList(p)
explorer.onExport = (p, format) => void exportNote(p, format)
explorer.onExportFolder = (p, format) => void exportFolder(p, format)
/** Link picker for editor commands: ribbon, palette and slash menu (with the `/query` range) */
const editorHost: EditorHost = {
  editLink: (e, range) => {
    const p = tabs.active?.path
    if (p === undefined) return
    void (range ? links.editAt(e, p, range) : links.edit(e, p))
  }
}
const slash = new SlashMenu(() => editorHost)
const focus = new FocusController($('app'), focusExit, {
  closePopups: () => {
    closeMenu()
    slash.close()
  },
  refreshDim: () => tabs.refreshFocusDim(),
  focusEditor: () => {
    if (tabs.active && !tabs.active.editor.isDestroyed) tabs.active.editor.view.focus()
  },
  onChange: saveState
})
tabs.slashHooks = slash.hooks
tabs.isFocusDim = () => focus.dimming
tabs.isFocusTypewriter = () => focus.typewriterActive
ribbon.onLink = (e) => editorHost.editLink(e)
ribbon.onBack = () => void tabs.back()
ribbon.onForward = () => void tabs.forward()
ribbon.onFocusMode = () => focus.toggleMode()

let appStarted = false
const pendingAppActions: AppActionEvent[] = []

async function handleAppAction(action: AppActionEvent): Promise<void> {
  if (action.type === 'focus-mode') {
    focus.toggleMode()
    return
  }
  if (action.type === 'open-note') {
    await explorer.refresh()
    await tabs.open(action.path, { cursor: action.hasCursor, focusTitle: action.focusTitle })
    return
  }
  if (action.type === 'where-was-i') {
    if (tabs.active) {
      if (!tabs.active.editor.isDestroyed) tabs.active.editor.view.focus()
      return
    }
    const available = treePaths()
    const hit = memory.recent.find((r) => !memory.isMissing(r.id) && available.has(r.path))
    if (hit) {
      await tabs.open(hit.path)
      return
    }
    search('title')
  }
}

api.onTreeChanged(refreshTreeSoon)
api.onExternalChange((p) => void tabs.reloadIfOpen(p))
api.onDumpAppend((p, t) => tabs.appendToOpen(p, t))
api.onOpenNote(async (n) => {
  await explorer.refresh()
  await tabs.openCreated(n)
})
api.onAppAction((action) => {
  if (!appStarted) {
    pendingAppActions.push(action)
    return
  }
  void handleAppAction(action)
})
// Main-Prozess bittet ums Speichern (Fenster zu, Beenden, Herunterfahren, Standby)
api.onFlushRequest(() => {
  tabs.flushSync()
  api.flushDone()
})
window.addEventListener('beforeunload', () => tabs.flushSync())
window.addEventListener('blur', () => void tabs.flushAll())
document.addEventListener('visibilitychange', () => {
  if (document.hidden) tabs.flushSync()
})

// ---------- Buttons ----------

$('search-btn').innerHTML = icon('search', 17)
$('search-btn').onclick = () => search('title')
$('new-note').innerHTML = `${icon('plus', 15)} Neue Notiz`
$('new-note').onclick = () => void explorer.newNote()
$('new-note-menu').innerHTML = icon('chevronDown', 15)
$('new-note-menu').onclick = (e) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  void explorer.templateMenuAt(explorer.targetFolder, r.left - 150, r.bottom + 4)
}
$('new-folder').innerHTML = icon('folderPlus', 17)
$('new-folder').onclick = () => void explorer.newFolder()
const settingsBtn = $('settings-btn') as HTMLButtonElement
settingsBtn.innerHTML = icon('settings', 15)
settingsBtn.onclick = () => void openSettings()
focusExit.innerHTML = `${icon('focusExit', 14)}<span>Fokus beenden</span>`
focusExit.addEventListener('mousedown', (e) => e.preventDefault())
focusExit.onclick = () => focus.toggleMode()

// ---------- App-Aktionen (Vault-Menü, Tastenkürzel, Befehlspalette) ----------

function saveAll(): void {
  void tabs.flushAll().then(() => toast('Alles gespeichert', 'info', 1500))
}

async function chooseVault(): Promise<string | null> {
  await tabs.flushAll()
  await flushState()
  const p = await api.chooseVault()
  if (p) {
    switchingVault = true
    location.reload()
  }
  return p
}

let openingSettings = false
async function openSettings(): Promise<void> {
  if (openingSettings || document.querySelector('.overlay')) return
  openingSettings = true
  closeMenu()
  try {
    const settings = await api.getSettings()
    autostart = settings.autostart
    if (document.querySelector('.overlay')) return
    openSettingsModal({
      vaultPath: settings.vaultPath,
      theme: currentTheme,
      focusDim: focus.dim,
      focusTypewriter: focus.typewriter,
      autostart: settings.autostart,
      dictation: settings.dictation,
      onChooseVault: chooseVault,
      onRevealVault: () => void api.reveal(''),
      onSetTheme: setTheme,
      onSetFocusDim: (enabled) => {
        if (focus.dim !== enabled) focus.toggleDim()
      },
      onSetFocusTypewriter: (enabled) => {
        if (focus.typewriter !== enabled) focus.toggleTypewriter()
      },
      onSetAutostart: async (enabled) => {
        await api.setAutostart(enabled)
        autostart = enabled
      },
      onSaveDictation: (dictation) => api.setDictationConfig(dictation),
      onOpenBackup: () => void openBackupSetup()
    })
  } finally {
    openingSettings = false
  }
}

/** The tray menu can change autostart too, so re-read it instead of trusting the cache. */
async function refreshAutostart(): Promise<boolean | null> {
  autostart = await api.getAutostart()
  return autostart
}
window.addEventListener('focus', () => void refreshAutostart())

function toggleAutostart(): void {
  void refreshAutostart().then(async (was) => {
    if (was === null) return
    await api.setAutostart(!was)
    autostart = !was
    toast(was ? 'Autostart aus' : 'Autostart an – App startet unsichtbar im Tray', 'info', 2500)
  })
}

async function exportNote(path: string, format: ExportFormat): Promise<void> {
  const targetPath = await tabs.flushTab(path)
  if (!targetPath || isTemplatePath(targetPath)) return
  try {
    const res = await api.exportNote(targetPath, format)
    if (!res.ok) {
      toast(`Export fehlgeschlagen: ${res.error}`, 'error')
      return
    }
    if (!res.canceled) {
      toast(format === 'pdf' ? 'Als PDF exportiert' : 'Als HTML exportiert')
    }
  } catch (err) {
    toast(`Export fehlgeschlagen: ${errorText(err)}`, 'error')
  }
}

async function exportFolder(folderPath: string, format: ExportFormat): Promise<void> {
  await tabs.flushFolder(folderPath)
  try {
    const res = await api.exportFolder(folderPath, format)
    if (!res.ok) {
      toast(`Export fehlgeschlagen: ${res.error}`, 'error')
      return
    }
    if (!res.canceled) {
      const count = res.noteCount === 1 ? '1 Notiz' : `${res.noteCount} Notizen`
      toast(format === 'pdf' ? `Ordner als PDF exportiert (${count})` : `Ordner als HTML exportiert (${count})`)
    }
  } catch (err) {
    toast(`Export fehlgeschlagen: ${errorText(err)}`, 'error')
  }
}

let tidyingDump = false
async function tidyDumpList(path: string): Promise<void> {
  if (tidyingDump || document.querySelector('.overlay')) return
  tidyingDump = true
  try {
    const targetPath = await tabs.flushTab(path)
    if (!targetPath || isTemplatePath(targetPath)) return
    const openTab = tabs.find(targetPath)
    if (openTab?.dirty) return

    let canceledByUser = false
    const titleHint = openTab?.titleInput.value.trim() || explorer.findNode(targetPath)?.name || ''
    const progress = showTidyProgress(titleHint, () => {
      canceledByUser = true
      void api.cancelTidyDump()
    })

    let preview: TidyPreviewResult
    try {
      preview = await api.previewTidyDump(targetPath)
    } finally {
      progress.close()
    }

    if (canceledByUser || preview.canceled) return
    if (!preview.ok) {
      toast(preview.error ?? 'Aufräumen fehlgeschlagen.', 'error')
      return
    }
    if (preview.empty) {
      toast('Keine offenen Einträge zum Aufräumen.')
      return
    }
    if (!preview.changed || preview.afterOpen === undefined || preview.baseHash === undefined) {
      toast('Die offenen Einträge sind bereits aufgeräumt.')
      return
    }

    const confirmed = await openTidyPreviewModal({
      title: preview.title ?? titleHint,
      beforeOpen: preview.beforeOpen ?? '',
      afterOpen: preview.afterOpen
    })
    if (!confirmed) return

    const applied = await api.applyTidyDump({
      path: targetPath,
      tidiedOpen: preview.afterOpen,
      baseHash: preview.baseHash
    })
    if (!applied.ok) {
      toast(applied.error, 'error')
      return
    }

    await tabs.reloadIfOpen(targetPath)
    tabs.refreshActiveBacklinks()
    if (tabs.active && tabs.active.path === targetPath && !tabs.active.editor.isDestroyed) {
      tabs.active.editor.view.focus()
    }
    toast('Dump-Liste aufgeräumt')
  } catch (err) {
    toast(`Aufräumen fehlgeschlagen: ${errorText(err)}`, 'error')
  } finally {
    tidyingDump = false
  }
}

let themeSeq = 0
function setTheme(mode: ThemeMode): void {
  currentTheme = mode
  const seq = ++themeSeq
  if (mode === 'light' || mode === 'dark') {
    document.documentElement.dataset.theme = mode
  }
  void api.setTheme(mode).then(
    (applied) => {
      if (seq === themeSeq) currentTheme = applied
    },
    () => {}
  )
}

async function openBackupSetup(): Promise<void> {
  if (document.querySelector('.overlay')) return
  try {
    await openBackupModal({
      onBeforeBackup: () => tabs.flushAll()
    })
  } catch (err) {
    toast(`Backup-Einstellungen konnten nicht geöffnet werden: ${errorText(err)}`, 'error')
  }
}

async function runBackupNow(): Promise<void> {
  try {
    await tabs.flushAll()
    const res = await api.backupRunNow()
    if (!res.ok) {
      toast(`Sicherung fehlgeschlagen: ${res.error}`, 'error')
      return
    }
    if (res.skipped) {
      toast('Keine Änderungen seit der letzten Sicherung')
      return
    }
    const count = res.fileCount === 1 ? '1 Datei' : `${res.fileCount ?? 0} Dateien`
    toast(`Backup erstellt (${count})`)
  } catch (err) {
    toast(`Sicherung fehlgeschlagen: ${errorText(err)}`, 'error')
  }
}

async function openBackupRestore(): Promise<void> {
  if (document.querySelector('.overlay')) return
  try {
    const res = await openRestoreModal()
    if (res?.ok) {
      toast(`Backup wiederhergestellt (${res.fileCount} Dateien)`)
    }
  } catch (err) {
    toast(`Wiederherstellung fehlgeschlagen: ${errorText(err)}`, 'error')
  }
}

const vaultBtn = $('vault-btn')
vaultBtn.onclick = async () => {
  const r = vaultBtn.getBoundingClientRect()
  autostart = await api.getAutostart()
  const auto = autostart
  const backupState = await api.backupGetState().catch(() => null)
  const backupHint =
    backupState?.config.enabled
      ? backupState.status === 'offline'
        ? 'offline'
        : backupState.status === 'error'
          ? 'Fehler'
          : 'an'
      : undefined
  showMenu(r.left, r.top, [
    { label: 'Notizordner im Explorer öffnen', icon: 'folder', action: () => void api.reveal('') },
    ...(auto === null
      ? []
      : [
          {
            label: 'Mit Windows starten',
            icon: auto ? ('check' as const) : undefined,
            hint: auto ? 'an' : 'aus',
            action: toggleAutostart
          }
        ]),
    { label: 'Anderen Notizordner wählen …', action: () => void chooseVault() },
    { separator: true },
    { heading: 'Backup' },
    { label: 'Backup einrichten …', icon: 'backup', hint: backupHint, action: () => void openBackupSetup() },
    ...(backupState?.config.enabled
      ? [{ label: 'Jetzt sichern', icon: 'backup' as const, action: () => void runBackupNow() }]
      : []),
    { separator: true },
    { heading: 'Darstellung' },
    { label: 'System', icon: 'monitor', hint: currentTheme === 'system' ? 'aktiv' : undefined, action: () => setTheme('system') },
    { label: 'Hell', icon: 'sun', hint: currentTheme === 'light' ? 'aktiv' : undefined, action: () => setTheme('light') },
    { label: 'Dunkel', icon: 'moon', hint: currentTheme === 'dark' ? 'aktiv' : undefined, action: () => setTheme('dark') }
  ])
}

/** Snapshot for the command palette, taken when it opens */
function paletteContext(): CommandContext {
  const history = tabs.active?.history
  return {
    tab: tabs.active,
    activeNote: explorer.activeNote?.path ?? null,
    tabCount: tabs.tabs.length,
    canBack: !!history?.canBack,
    canForward: !!history?.canForward,
    autostart,
    favorite: !!tabs.active?.id && memory.isFavorite(tabs.active.id),
    focusMode: focus.mode,
    focusDim: focus.dim,
    focusTypewriter: focus.typewriter,
    theme: currentTheme,
    app: {
      newNote: () => void explorer.newNote(),
      newFolder: () => void explorer.newFolder(),
      templates: () => api.listTemplates(),
      newNoteFromTemplate: (t) => void explorer.newNote(explorer.targetFolder, t),
      newTemplate: () => void explorer.newTemplate(),
      renameNote: () => void explorer.renameActiveNote(),
      deleteNote: () => void explorer.deleteActiveNote(),
      reveal: (p) => void api.reveal(p),
      createDumpList: (f) => void explorer.createDumpList(f),
      tidyDumpList: (p) => void tidyDumpList(p),
      saveAll,
      openSearch: (mode) => search(mode),
      back: () => {
        closeMenu()
        void tabs.back()
      },
      forward: () => {
        closeMenu()
        void tabs.forward()
      },
      cycleTab: (dir) => tabs.cycle(dir),
      closeTab: () => tabs.active && void tabs.close(tabs.active),
      openCapture: () => void api.openCapture(),
      chooseVault: () => void chooseVault(),
      toggleAutostart,
      toggleFavorite: () => {
        const t = tabs.active
        if (t?.id && !isTemplatePath(t.path)) memory.toggleFavorite({ id: t.id, path: t.path })
      },
      openRecent: () => search('title'),
      toggleFocusMode: () => focus.toggleMode(),
      toggleFocusDim: () => focus.toggleDim(),
      toggleFocusTypewriter: () => focus.toggleTypewriter(),
      setTheme,
      openSettings: () => void openSettings(),
      backlinks: (p) => api.backlinks(p),
      openBacklink: (p, newTab) => {
        if (newTab || !tabs.active) void tabs.open(p)
        else void tabs.navigate(tabs.active, p)
      },
      exportNote: (format) => {
        const livePath = (tabs.active && !isTemplatePath(tabs.active.path) ? tabs.active.path : null) ?? explorer.activeNote?.path
        if (livePath) void exportNote(livePath, format)
      },
      folders: () => explorer.allFolders().map((f) => ({ path: f.path, name: f.name })),
      exportFolder: (path, format) => void exportFolder(path, format),
      openBackupSetup: () => void openBackupSetup(),
      runBackupNow: () => void runBackupNow(),
      openBackupRestore: () => void openBackupRestore(),
      editLink: editorHost.editLink
    }
  }
}

document.addEventListener('mousedown', (e) => explorer.trackMouse(e), true)

// Seitenleiste in der Breite ziehen
const resizer = $('resizer')
resizer.addEventListener('mousedown', (e) => {
  e.preventDefault()
  resizer.classList.add('dragging')
  const move = (ev: MouseEvent) => {
    sidebarWidth = Math.max(180, Math.min(520, ev.clientX))
    sidebar.style.width = `${sidebarWidth}px`
  }
  const up = () => {
    resizer.classList.remove('dragging')
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', up)
    saveState()
  }
  document.addEventListener('mousemove', move)
  document.addEventListener('mouseup', up)
})

// ---------- Tastenkürzel ----------

document.addEventListener('keydown', (e) => {
  if (document.querySelector('.overlay')) return
  const ctrl = e.ctrlKey || e.metaKey
  // Alt+←/→: im Verlauf des Tabs zurück/vor
  if (e.altKey && !ctrl && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault()
    e.stopPropagation()
    // Ein offenes Link-Menü gehört zur bisherigen Notiz: zuerst schliessen
    closeMenu()
    void (e.key === 'ArrowLeft' ? tabs.back() : tabs.forward())
    return
  }
  if (!ctrl) return
  const activeEd = tabs.active?.editor
  if (activeEd && !activeEd.isDestroyed && document.activeElement instanceof Node && activeEd.view.dom.contains(document.activeElement)) {
    flushEditorDOM(activeEd)
  }
  const k = e.key.toLowerCase()
  let handled = true
  if (k === 'p' && e.shiftKey && !e.altKey) {
    // Ein offenes Kontextmenü ist kein Overlay: schliessen, damit es nicht über der Palette schwebt
    closeMenu()
    openPalette({
      commands: COMMANDS,
      ctx: paletteContext(),
      recent: recentCommands,
      onRun: (id) => {
        recentCommands = pushRecent(recentCommands, id)
        saveState()
      }
    })
  } else if (k === 'd' && e.shiftKey && !e.altKey) {
    if (!e.repeat) focus.toggleMode()
  } else if (k === 'n' && !e.shiftKey && !e.altKey) void explorer.newNote()
  else if (k === 'p' && !e.shiftKey) search('title')
  else if (k === 'f' && e.shiftKey) search('text')
  else if (k === 'w') tabs.active && void tabs.close(tabs.active)
  else if (k === 'tab' || k === 'pagedown' || k === 'pageup') tabs.cycle(e.shiftKey || k === 'pageup' ? -1 : 1)
  else if (k === 's') saveAll()
  else if (e.key === ',' && !e.shiftKey && !e.altKey) void openSettings()
  else handled = ribbon.handleKey(e)
  if (handled) {
    e.preventDefault()
    e.stopPropagation()
  }
}, true)

// Maustasten 4/5 (Zurück/Vor) wie Alt+←/→
document.addEventListener('mouseup', (e) => {
  if (e.button !== 3 && e.button !== 4) return
  e.preventDefault()
  if (document.querySelector('.overlay')) return
  closeMenu()
  void (e.button === 3 ? tabs.back() : tabs.forward())
})

// ---------- Start ----------

async function start(): Promise<void> {
  const vault = await api.getVault()
  vaultBtn.innerHTML = `${icon('folder', 14)}<span>${vault.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>`
  const state = await api.loadState()
  recentCommands = sanitizeRecent(state.recent, new Set(COMMANDS.map((c) => c.id)))
  memory.load(state)
  autostart = await api.getAutostart()
  explorer.expanded = new Set(state.expanded)
  sidebarWidth = state.sidebarWidth || 260
  sidebar.style.width = `${sidebarWidth}px`
  currentTheme = normalizeTheme(state.theme)
  focus.load(state.focusMode === true, state.focusDim !== false, state.focusTypewriter === true)
  await explorer.refresh()
  ribbon.setEditor(null)

  const existing = new Set(explorer.allNotes().map((n) => n.path))
  for (const p of state.tabs) {
    if (existing.has(p) || p.startsWith('.templates/')) await tabs.open(p, { background: true })
  }
  const active = (state.active && tabs.find(state.active)) || tabs.tabs[tabs.tabs.length - 1] || null
  tabs.activate(active)
  appStarted = true
  while (pendingAppActions.length > 0) {
    await handleAppAction(pendingAppActions.shift()!)
  }
}

void start()
