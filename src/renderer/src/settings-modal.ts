// Calm Settings modal: general preferences, searchable shortcut reference, dictation/AI, and local integrations.
import type { DictationConfig } from '../../shared/api'
import type { ThemeMode } from '../../shared/theme'
import { COMMANDS, commandTitle, type CommandContext } from './commands'
import { icon, type IconName } from './icons'
import { el, escapeHtml, toast } from './ui'

export type SettingsTabId = 'general' | 'shortcuts' | 'dictation' | 'integrations'

export type ShortcutGroup = 'Notiz' | 'Navigation' | 'Format' | 'Einfügen' | 'Tabelle' | 'Ansicht' | 'App'

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  'Notiz',
  'Navigation',
  'Format',
  'Einfügen',
  'Tabelle',
  'Ansicht',
  'App'
]

export interface ShortcutEntry {
  id: string
  title: string
  shortcut: string
  group: ShortcutGroup
  keywords: readonly string[]
}

export interface SettingsModalOptions {
  initialTab?: SettingsTabId
  vaultPath: string
  theme: ThemeMode
  focusDim: boolean
  focusTypewriter: boolean
  autostart: boolean | null
  dictation: DictationConfig
  onChooseVault(): Promise<string | null>
  onRevealVault(): void
  onSetTheme(mode: ThemeMode): void
  onSetFocusDim(enabled: boolean): void
  onSetFocusTypewriter(enabled: boolean): void
  onSetAutostart(enabled: boolean): Promise<void>
  onSaveDictation(config: DictationConfig): Promise<DictationConfig>
  onOpenBackup?: () => void
}

export interface SettingsModalHandle {
  close(): void
}

const NEUTRAL_CTX = {
  tab: null,
  activeNote: null,
  tabCount: 0,
  canBack: false,
  canForward: false,
  autostart: false,
  favorite: false,
  focusMode: false,
  focusDim: true,
  focusTypewriter: false,
  theme: 'system'
} as unknown as CommandContext

const EXTRA_SHORTCUTS: readonly ShortcutEntry[] = [
  {
    id: 'nav.newTabClick',
    title: 'Link in neuem Tab öffnen',
    shortcut: 'Ctrl+Klick',
    group: 'Navigation',
    keywords: ['link', 'tab', 'neu', 'klick', 'click', 'mittelklick']
  },
  {
    id: 'editor.slash',
    title: 'Slash-Menü öffnen',
    shortcut: '/',
    group: 'Einfügen',
    keywords: ['slash', 'menü', 'befehl', 'block', 'einfügen']
  },
  {
    id: 'editor.wikilink',
    title: 'Link-Auswahl beim Tippen',
    shortcut: '[[',
    group: 'Einfügen',
    keywords: ['link', 'picker', 'auswahl', 'notiz', 'wikilink']
  },
  {
    id: 'editor.paste',
    title: 'Bild oder KI-Markdown einfügen',
    shortcut: 'Ctrl+V',
    group: 'Einfügen',
    keywords: ['paste', 'einfügen', 'bild', 'screenshot', 'ki', 'markdown']
  },
  {
    id: 'table.nextCell',
    title: 'Nächste Zelle / neue Zeile',
    shortcut: 'Tab',
    group: 'Tabelle',
    keywords: ['tabelle', 'table', 'zelle', 'zeile', 'tab']
  },
  {
    id: 'table.prevCell',
    title: 'Vorherige Zelle',
    shortcut: 'Shift+Tab',
    group: 'Tabelle',
    keywords: ['tabelle', 'table', 'zelle', 'zurück']
  },
  {
    id: 'table.nextRow',
    title: 'Zelle darunter',
    shortcut: 'Enter',
    group: 'Tabelle',
    keywords: ['tabelle', 'table', 'zeile', 'unten', 'enter']
  },
  {
    id: 'app.palette',
    title: 'Befehlspalette öffnen',
    shortcut: 'Ctrl+Shift+P',
    group: 'App',
    keywords: ['palette', 'befehl', 'command', 'suche', 'aktion']
  },
  {
    id: 'app.captureDictate',
    title: 'Diktieren in Schnell erfassen',
    shortcut: 'Ctrl+M',
    group: 'App',
    keywords: ['diktat', 'diktieren', 'sprache', 'whisper', 'mikrofon', 'schnell erfassen', 'voice']
  }
]

function normalizeFilter(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
}

/** Collects every shortcut from COMMANDS plus global, editor, and table shortcuts in group order. */
export function buildShortcutEntries(): ShortcutEntry[] {
  const entries: ShortcutEntry[] = []
  const seen = new Set<string>()

  for (const c of COMMANDS) {
    if (!c.shortcut) continue
    const group: ShortcutGroup = c.id === 'app.focusMode' ? 'Ansicht' : c.group
    entries.push({
      id: c.id,
      title: commandTitle(c, NEUTRAL_CTX),
      shortcut: c.shortcut,
      group,
      keywords: c.keywords
    })
    seen.add(c.id)
  }

  for (const extra of EXTRA_SHORTCUTS) {
    if (seen.has(extra.id)) continue
    entries.push(extra)
    seen.add(extra.id)
  }

  return entries.sort((a, b) => SHORTCUT_GROUPS.indexOf(a.group) - SHORTCUT_GROUPS.indexOf(b.group))
}

/** Filters shortcut entries by multi-term, case-, accent-, and ß-insensitive matching. */
export function filterShortcuts(entries: readonly ShortcutEntry[], query: string): ShortcutEntry[] {
  const terms = normalizeFilter(query).trim().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...entries]
  return entries.filter((entry) => {
    const haystack = normalizeFilter(`${entry.title} ${entry.shortcut} ${entry.group} ${entry.keywords.join(' ')}`)
    return terms.every((t) => haystack.includes(t))
  })
}

function renderShortcutChips(shortcut: string): string {
  return shortcut
    .split('+')
    .map((part) => `<kbd>${escapeHtml(part)}</kbd>`)
    .join('')
}

const TABS: readonly { id: SettingsTabId; label: string; icon: IconName }[] = [
  { id: 'general', label: 'Allgemein', icon: 'settings' },
  { id: 'shortcuts', label: 'Tastenkürzel', icon: 'keyboard' },
  { id: 'dictation', label: 'Diktat & KI', icon: 'mic' },
  { id: 'integrations', label: 'Integrationen', icon: 'plug' }
]

/** Opens the accessible Settings modal; Esc or close button dismisses it and restores focus. */
export function openSettingsModal(opts: SettingsModalOptions): SettingsModalHandle {
  if (document.querySelector('.overlay')) return { close: () => {} }

  const prevFocus = document.activeElement
  const overlay = el('div', 'overlay')
  const box = el('div', 'dialog settings-modal')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  box.setAttribute('aria-labelledby', 'settings-modal-title')

  // Header
  const head = el('div', 'settings-head')
  const title = el('h3', 'settings-title', 'Einstellungen')
  title.id = 'settings-modal-title'
  const closeBtn = el('button', 'icon-btn settings-close', icon('x', 16))
  closeBtn.type = 'button'
  closeBtn.title = 'Schliessen (Esc)'
  closeBtn.setAttribute('aria-label', 'Schliessen')
  head.append(title, closeBtn)

  // Body: left tab rail + scrollable content pane
  const body = el('div', 'settings-body')
  const rail = el('div', 'settings-rail')
  rail.setAttribute('role', 'tablist')
  rail.setAttribute('aria-orientation', 'vertical')
  rail.setAttribute('aria-label', 'Einstellungsbereiche')

  const content = el('div', 'settings-content')

  const tabButtons = new Map<SettingsTabId, HTMLButtonElement>()
  const panels = new Map<SettingsTabId, HTMLElement>()

  for (const t of TABS) {
    const btn = el('button', 'settings-tab')
    btn.type = 'button'
    btn.id = `settings-tab-${t.id}`
    btn.dataset.tab = t.id
    btn.setAttribute('role', 'tab')
    btn.setAttribute('aria-controls', `settings-panel-${t.id}`)
    btn.setAttribute('aria-selected', 'false')
    btn.innerHTML = `<span class="settings-tab-ico">${icon(t.icon, 15)}</span><span>${escapeHtml(t.label)}</span>`
    rail.append(btn)
    tabButtons.set(t.id, btn)

    const panel = el('section', 'settings-panel')
    panel.id = `settings-panel-${t.id}`
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', btn.id)
    panel.hidden = true
    content.append(panel)
    panels.set(t.id, panel)
  }

  // ---------- 1. Allgemein ----------
  const generalPanel = panels.get('general')!
  let activeTheme = opts.theme

  const vaultSection = el('div', 'settings-section')
  vaultSection.append(el('h4', 'settings-heading', 'Notizordner'))
  const vaultPathEl = el('code', 'settings-path')
  vaultPathEl.textContent = opts.vaultPath
  vaultPathEl.title = opts.vaultPath
  const vaultActions = el('div', 'settings-btn-row')
  const chooseVaultBtn = el('button', 'btn settings-choose-vault', 'Ordner wechseln …')
  chooseVaultBtn.type = 'button'
  const revealVaultBtn = el('button', 'btn settings-reveal-vault', 'Im Explorer zeigen')
  revealVaultBtn.type = 'button'
  chooseVaultBtn.onclick = async () => {
    chooseVaultBtn.disabled = true
    try {
      const next = await opts.onChooseVault()
      if (next) {
        vaultPathEl.textContent = next
        vaultPathEl.title = next
      }
    } finally {
      chooseVaultBtn.disabled = false
    }
  }
  revealVaultBtn.onclick = () => opts.onRevealVault()
  vaultActions.append(chooseVaultBtn, revealVaultBtn)
  vaultSection.append(vaultPathEl, vaultActions)

  const themeSection = el('div', 'settings-section')
  themeSection.append(el('h4', 'settings-heading', 'Darstellung'))
  const themeGroup = el('div', 'settings-seg')
  themeGroup.setAttribute('role', 'radiogroup')
  themeGroup.setAttribute('aria-label', 'Darstellung')
  const themeDefs: readonly { mode: ThemeMode; label: string; icon: IconName }[] = [
    { mode: 'system', label: 'System', icon: 'monitor' },
    { mode: 'light', label: 'Hell', icon: 'sun' },
    { mode: 'dark', label: 'Dunkel', icon: 'moon' }
  ]
  const themeBtns: HTMLButtonElement[] = []
  const syncThemeButtons = () => {
    for (const b of themeBtns) {
      const active = b.dataset.theme === activeTheme
      b.classList.toggle('active', active)
      b.setAttribute('aria-checked', String(active))
    }
  }
  for (const td of themeDefs) {
    const b = el('button', 'settings-seg-btn')
    b.type = 'button'
    b.dataset.theme = td.mode
    b.setAttribute('role', 'radio')
    b.innerHTML = `${icon(td.icon, 14)}<span>${escapeHtml(td.label)}</span>`
    b.onclick = () => {
      activeTheme = td.mode
      syncThemeButtons()
      opts.onSetTheme(td.mode)
    }
    themeBtns.push(b)
    themeGroup.append(b)
  }
  syncThemeButtons()
  themeSection.append(themeGroup)

  const focusSection = el('div', 'settings-section')
  focusSection.append(el('h4', 'settings-heading', 'Fokus-Modus'))

  const makeToggle = (
    id: string,
    label: string,
    checked: boolean,
    onChange: (next: boolean, input: HTMLInputElement) => void,
    disabledNote?: string
  ): HTMLElement => {
    const row = el('div', 'settings-toggle-row')
    const labelWrap = el('label', 'settings-toggle-label')
    labelWrap.setAttribute('for', id)
    labelWrap.textContent = label
    const input = el('input', 'settings-checkbox')
    input.type = 'checkbox'
    input.id = id
    input.checked = checked
    if (disabledNote !== undefined) {
      input.disabled = true
      row.classList.add('disabled')
      const textWrap = el('div', 'settings-toggle-text')
      const hint = el('span', 'settings-hint', escapeHtml(disabledNote))
      textWrap.append(labelWrap, hint)
      row.append(textWrap, input)
    } else {
      input.onchange = () => onChange(input.checked, input)
      row.append(labelWrap, input)
    }
    return row
  }

  focusSection.append(
    makeToggle('settings-focus-dim', 'Inaktive Absätze abdunkeln', opts.focusDim, (next) => opts.onSetFocusDim(next)),
    makeToggle('settings-focus-typewriter', 'Schreibmaschinen-Modus', opts.focusTypewriter, (next) =>
      opts.onSetFocusTypewriter(next)
    )
  )

  const systemSection = el('div', 'settings-section')
  systemSection.append(el('h4', 'settings-heading', 'System'))
  systemSection.append(
    makeToggle(
      'settings-autostart',
      'Mit Windows starten',
      opts.autostart === true,
      async (next, input) => {
        input.disabled = true
        try {
          await opts.onSetAutostart(next)
        } catch (err) {
          input.checked = !next
          toast(`Autostart konnte nicht geändert werden: ${err instanceof Error ? err.message : String(err)}`, 'error')
        } finally {
          input.disabled = false
        }
      },
      opts.autostart === null ? 'Nur in der installierten App verfügbar.' : undefined
    )
  )

  generalPanel.append(vaultSection, themeSection, focusSection, systemSection)

  if (opts.onOpenBackup) {
    const backupSection = el('div', 'settings-section')
    backupSection.append(el('h4', 'settings-heading', 'Backup'))
    const backupRow = el('div', 'settings-toggle-row')
    const backupLabel = el('span', 'settings-toggle-label', 'Optionale Sicherung (Ordner, NAS, WebDAV)')
    const backupBtn = el('button', 'btn settings-open-backup', 'Backup einrichten …')
    backupBtn.type = 'button'
    backupBtn.onclick = () => {
      close()
      opts.onOpenBackup?.()
    }
    backupRow.append(backupLabel, backupBtn)
    backupSection.append(backupRow)
    generalPanel.append(backupSection)
  }

  // ---------- 2. Tastenkürzel ----------
  const shortcutsPanel = panels.get('shortcuts')!
  const allShortcuts = buildShortcutEntries()

  const filterWrap = el('div', 'settings-filter-wrap')
  filterWrap.innerHTML = `<span class="settings-filter-ico">${icon('search', 15)}</span>`
  const filterInput = el('input', 'settings-shortcut-filter')
  filterInput.type = 'search'
  filterInput.placeholder = 'Filter …'
  filterInput.setAttribute('aria-label', 'Tastenkürzel filtern')
  filterWrap.append(filterInput)

  const shortcutsList = el('div', 'settings-kbd-list')
  const renderShortcuts = () => {
    const filtered = filterShortcuts(allShortcuts, filterInput.value)
    shortcutsList.innerHTML = ''
    if (filtered.length === 0) {
      shortcutsList.append(el('div', 'settings-empty', 'Kein Tastenkürzel gefunden'))
      return
    }
    let currentGroup: ShortcutGroup | null = null
    let groupEl: HTMLElement | null = null
    for (const entry of filtered) {
      if (entry.group !== currentGroup) {
        currentGroup = entry.group
        groupEl = el('div', 'settings-kbd-group')
        groupEl.append(el('div', 'settings-kbd-group-title', escapeHtml(currentGroup)))
        shortcutsList.append(groupEl)
      }
      const row = el('div', 'settings-kbd-row')
      row.innerHTML =
        `<span class="settings-kbd-title">${escapeHtml(entry.title)}</span>` +
        `<span class="settings-kbd-keys">${renderShortcutChips(entry.shortcut)}</span>`
      groupEl!.append(row)
    }
  }
  filterInput.addEventListener('input', renderShortcuts)
  renderShortcuts()
  shortcutsPanel.append(filterWrap, shortcutsList)

  // ---------- 3. Diktat & KI ----------
  const dictationPanel = panels.get('dictation')!

  const dictSection = el('div', 'settings-section')
  dictSection.append(el('h4', 'settings-heading', 'Spracherkennung (Whisper)'))
  dictSection.append(
    el(
      'p',
      'settings-desc',
      '100 % offline und optional für Schnell erfassen (Ctrl+M). Ohne Angaben sucht Hushmark automatisch auf PATH und in %LOCALAPPDATA%\\whisper.'
    )
  )

  const dictForm = el('form', 'settings-dict-form')
  const makeField = (id: string, label: string, value: string, placeholder: string) => {
    const wrap = el('div', 'settings-field')
    const lbl = el('label', 'settings-field-label', escapeHtml(label))
    lbl.setAttribute('for', id)
    const input = el('input', 'settings-input')
    input.type = 'text'
    input.id = id
    input.value = value
    input.placeholder = placeholder
    wrap.append(lbl, input)
    return { wrap, input }
  }

  const cmdField = makeField('settings-dict-cmd', 'whisper-cli-Befehl', opts.dictation.command ?? '', 'whisper-cli')
  const modelField = makeField(
    'settings-dict-model',
    'Modell-Pfad (.bin)',
    opts.dictation.modelPath ?? '',
    'C:\\Tools\\whisper\\ggml-small.bin'
  )
  const langField = makeField('settings-dict-lang', 'Sprache', opts.dictation.language ?? '', 'de')

  const dictActions = el('div', 'settings-form-actions')
  const saveDictBtn = el('button', 'btn-primary settings-dict-save', 'Speichern')
  saveDictBtn.type = 'submit'
  const saveStatus = el('span', 'settings-save-note')
  saveStatus.setAttribute('aria-live', 'polite')
  dictActions.append(saveDictBtn, saveStatus)

  for (const inp of [cmdField.input, modelField.input, langField.input]) {
    inp.addEventListener('input', () => {
      saveStatus.textContent = ''
    })
  }

  dictForm.onsubmit = async (e) => {
    e.preventDefault()
    saveDictBtn.disabled = true
    saveStatus.textContent = ''
    try {
      const saved = await opts.onSaveDictation({
        command: cmdField.input.value.trim() || undefined,
        modelPath: modelField.input.value.trim() || undefined,
        language: langField.input.value.trim() || undefined
      })
      cmdField.input.value = saved.command ?? ''
      modelField.input.value = saved.modelPath ?? ''
      langField.input.value = saved.language ?? ''
      saveStatus.textContent = 'Gespeichert'
    } catch (err) {
      toast(`Diktat-Einstellungen konnten nicht gespeichert werden: ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      saveDictBtn.disabled = false
    }
  }

  dictForm.append(cmdField.wrap, modelField.wrap, langField.wrap, dictActions)
  dictSection.append(dictForm)

  const aiSection = el('div', 'settings-section')
  aiSection.append(el('h4', 'settings-heading', 'Lokale KI (Dump-Liste aufräumen)'))
  aiSection.append(
    el(
      'p',
      'settings-desc',
      '„Dump-Liste aufräumen …“ nutzt die lokal installierte <code>claude</code>-CLI ohne API-Schlüssel. Frontmatter und „Erledigt“ bleiben unverändert.'
    ),
    el(
      'p',
      'settings-desc',
      'Abweichender Pfad über die Umgebungsvariable <code>HUSHMARK_CLAUDE_BIN</code>.'
    )
  )

  dictationPanel.append(dictSection, aiSection)

  // ---------- 4. Integrationen ----------
  const integrationsPanel = panels.get('integrations')!
  const intSection = el('div', 'settings-section')
  intSection.append(el('h4', 'settings-heading', 'Lokale Werkzeuge'))
  intSection.append(
    el('p', 'settings-desc', 'Alle Integrationen laufen lokal unter Windows ohne Cloud-Dienst oder offenen Netzwerk-Port.')
  )

  const cards = el('div', 'settings-cards')
  const addCard = (heading: string, desc: string, metaHtml: string) => {
    const card = el('div', 'settings-card')
    card.append(el('div', 'settings-card-title', escapeHtml(heading)))
    card.append(el('p', 'settings-card-desc', escapeHtml(desc)))
    card.append(el('div', 'settings-card-meta', metaHtml))
    cards.append(card)
  }

  addCard(
    'Claude Code & Claude Desktop (MCP)',
    'Lokaler stdio-MCP-Server für Notizsuche, Lesen und Dump-Listen.',
    '<code>out/mcp/hushmark-mcp.mjs</code> · <code>docs/claude-integration.md</code>'
  )
  addCard(
    'Chrome / Edge Web Clipper',
    'Seiten, Links und Textauswahl per Alt+Shift+H in eine Dump-Liste übernehmen.',
    '<code>integrations/chrome-clipper</code> · <code>docs/web-clipper.md</code>'
  )
  addCard(
    'Logitech MX Master 4 & Actions Ring',
    'Aktionen über --action CLI (Named Pipe) oder das Actions-Ring-Plugin auslösen.',
    '<code>--action capture | open-today | focus-mode | where-was-i | inbox-triage</code> · <code>docs/mx-master-4.md</code>'
  )

  intSection.append(cards)
  integrationsPanel.append(intSection)

  // ---------- Tab switching & Keyboard ----------
  let activeTab: SettingsTabId = opts.initialTab ?? 'general'
  const selectTab = (id: SettingsTabId) => {
    activeTab = id
    for (const t of TABS) {
      const selected = t.id === id
      const btn = tabButtons.get(t.id)!
      btn.classList.toggle('active', selected)
      btn.setAttribute('aria-selected', String(selected))
      panels.get(t.id)!.hidden = !selected
    }
    content.scrollTop = 0
  }

  for (const t of TABS) {
    const btn = tabButtons.get(t.id)!
    btn.onclick = () => selectTab(t.id)
    btn.onkeydown = (e) => {
      const idx = TABS.findIndex((item) => item.id === t.id)
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault()
        const next = TABS[(idx + 1) % TABS.length]
        selectTab(next.id)
        tabButtons.get(next.id)!.focus()
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const prev = TABS[(idx - 1 + TABS.length) % TABS.length]
        selectTab(prev.id)
        tabButtons.get(prev.id)!.focus()
      }
    }
  }

  body.append(rail, content)
  box.append(head, body)
  overlay.append(box)
  document.body.append(overlay)

  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    overlay.remove()
    document.removeEventListener('keydown', onKey, true)
    if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus()
  }

  const focusables = (): HTMLElement[] =>
    [...box.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]')].filter(
      (node) =>
        !node.hasAttribute('disabled') &&
        node.tabIndex >= 0 &&
        !node.closest('[hidden]')
    )

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      const list = focusables()
      if (!list.length) return
      const idx = list.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey
        ? idx <= 0
          ? list[list.length - 1]
          : list[idx - 1]
        : idx < 0 || idx === list.length - 1
          ? list[0]
          : list[idx + 1]
      next.focus()
    }
  }

  document.addEventListener('keydown', onKey, true)
  closeBtn.onclick = close
  overlay.onmousedown = (e) => {
    if (e.target === overlay) close()
  }

  selectTab(activeTab)
  tabButtons.get(activeTab)!.focus()

  return { close }
}
