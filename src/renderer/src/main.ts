// Einstiegspunkt der Oberfläche: verbindet Explorer, Tabs, Ribbon, Links, Suche und Speicher-Ereignisse.
import './styles.css'
import 'katex/dist/katex.min.css'
import { Explorer } from './explorer'
import { icon } from './icons'
import { LinkController } from './link-controller'
import { Ribbon } from './ribbon'
import { openSearch } from './search'
import { Tabs } from './tabs'
import { api, closeMenu, showMenu, toast } from './ui'

const $ = (id: string) => document.getElementById(id)!

const tabs = new Tabs($('tabbar'), $('views'), $('empty'))
const ribbon = new Ribbon($('ribbon'))
const explorer = new Explorer($('tree'), tabs)
const links = new LinkController(tabs, explorer)
const sidebar = $('sidebar')
let switchingVault = false

// ---------- UI-Zustand merken (offene Tabs, aufgeklappte Ordner, Breite) ----------

let stateTimer: number | undefined
function saveState(): void {
  if (switchingVault) return
  clearTimeout(stateTimer)
  stateTimer = window.setTimeout(() => {
    void api.saveState({
      tabs: tabs.openPaths,
      active: tabs.active?.path ?? null,
      expanded: [...explorer.expanded],
      sidebarWidth: sidebar.offsetWidth
    })
  }, 300)
}

let refreshTimer: number | undefined
function refreshTreeSoon(): void {
  clearTimeout(refreshTimer)
  refreshTimer = window.setTimeout(async () => {
    await explorer.refresh()
    await tabs.reconcile(explorer.tree)
  }, 120)
}

// ---------- Verbindungen ----------

const updateNav = () => ribbon.setNav(!!tabs.active?.history.canBack, !!tabs.active?.history.canForward)
tabs.onActiveChange = (t) => {
  ribbon.setEditor(t?.editor ?? null)
  explorer.setActive(t?.path ?? null)
  updateNav()
}
tabs.onEditorTransaction = () => ribbon.update()
tabs.onStatus = (s) => ribbon.setStatus(s)
tabs.onPathsChanged = () => {
  updateNav()
  explorer.setActive(tabs.active?.path ?? null)
  refreshTreeSoon()
  saveState()
}
explorer.onStateChange = saveState

// Links: Index nach jedem Baum-Refresh, Editor-Anbindung, Picker, Zurück/Vor
tabs.linkHost = (getPath) => links.host(getPath)
tabs.noteIndex = () => links.index
explorer.onTreeLoaded = () => links.refreshIndex()
ribbon.onLink = (e) => tabs.active && void links.edit(e, tabs.active.path)
ribbon.onBack = () => void tabs.back()
ribbon.onForward = () => void tabs.forward()

api.onTreeChanged(refreshTreeSoon)
api.onExternalChange((p) => void tabs.reloadIfOpen(p))
api.onDumpAppend((p, t) => tabs.appendToOpen(p, t))
api.onOpenNote(async (n) => {
  await explorer.refresh()
  await tabs.openCreated(n)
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
$('search-btn').onclick = () => openSearch(explorer, tabs, 'title')
$('new-note').innerHTML = `${icon('plus', 15)} Neue Notiz`
$('new-note').onclick = () => void explorer.newNote()
$('new-note-menu').innerHTML = icon('chevronDown', 15)
$('new-note-menu').onclick = (e) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  void explorer.templateMenuAt(explorer.targetFolder, r.left - 150, r.bottom + 4)
}
$('new-folder').innerHTML = icon('folderPlus', 17)
$('new-folder').onclick = () => void explorer.newFolder()

const vaultBtn = $('vault-btn')
vaultBtn.onclick = async () => {
  const r = vaultBtn.getBoundingClientRect()
  const auto = await api.getAutostart()
  showMenu(r.left, r.top, [
    { label: 'Notizordner im Explorer öffnen', icon: 'folder', action: () => void api.reveal('') },
    ...(auto === null
      ? []
      : [
          {
            label: 'Mit Windows starten',
            icon: auto ? ('check' as const) : undefined,
            hint: auto ? 'an' : 'aus',
            action: () => void api.setAutostart(!auto).then(() => toast(auto ? 'Autostart aus' : 'Autostart an – App startet unsichtbar im Tray', 'info', 2500))
          }
        ]),
    {
      label: 'Anderen Notizordner wählen …',
      action: async () => {
        await tabs.flushAll()
        const p = await api.chooseVault()
        if (p) {
          switchingVault = true
          location.reload()
        }
      }
    }
  ])
}

document.addEventListener('mousedown', (e) => explorer.trackMouse(e), true)

// Seitenleiste in der Breite ziehen
const resizer = $('resizer')
resizer.addEventListener('mousedown', (e) => {
  e.preventDefault()
  resizer.classList.add('dragging')
  const move = (ev: MouseEvent) => {
    sidebar.style.width = `${Math.max(180, Math.min(520, ev.clientX))}px`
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
  const k = e.key.toLowerCase()
  let handled = true
  if (k === 'n' && !e.shiftKey && !e.altKey) void explorer.newNote()
  else if (k === 'p' && !e.shiftKey) openSearch(explorer, tabs, 'title')
  else if (k === 'f' && e.shiftKey) openSearch(explorer, tabs, 'text')
  else if (k === 'w') tabs.active && void tabs.close(tabs.active)
  else if (k === 'tab' || k === 'pagedown' || k === 'pageup') tabs.cycle(e.shiftKey || k === 'pageup' ? -1 : 1)
  else if (k === 's') {
    void tabs.flushAll().then(() => toast('Alles gespeichert', 'info', 1500))
  } else handled = ribbon.handleKey(e)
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
  explorer.expanded = new Set(state.expanded)
  if (state.sidebarWidth) sidebar.style.width = `${state.sidebarWidth}px`
  await explorer.refresh()
  ribbon.setEditor(null)

  const existing = new Set(explorer.allNotes().map((n) => n.path))
  for (const p of state.tabs) {
    if (existing.has(p) || p.startsWith('.templates/')) await tabs.open(p, { background: true })
  }
  const active = (state.active && tabs.find(state.active)) || tabs.tabs[tabs.tabs.length - 1] || null
  tabs.activate(active)
}

void start()
