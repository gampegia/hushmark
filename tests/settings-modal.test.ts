// @vitest-environment happy-dom
// Settings modal: tabs, shortcut registry & filter, callbacks, focus trap, and Esc close.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// KaTeX refuses quirks mode on import via commands -> note-editor.
vi.hoisted(() => Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true }))
;(window as any).api = {}

const { buildShortcutEntries, filterShortcuts, openSettingsModal, SHORTCUT_GROUPS } = await import(
  '../src/renderer/src/settings-modal'
)

function makeOpts(over: Partial<Parameters<typeof openSettingsModal>[0]> = {}) {
  return {
    vaultPath: 'C:\\Users\\demo\\Documents\\Hushmark',
    theme: 'system' as const,
    focusDim: true,
    focusTypewriter: false,
    autostart: false as boolean | null,
    dictation: { command: 'whisper-cli', modelPath: 'C:\\models\\ggml-small.bin', language: 'de' },
    onChooseVault: vi.fn(async () => null),
    onRevealVault: vi.fn(),
    onSetTheme: vi.fn(),
    onSetFocusDim: vi.fn(),
    onSetFocusTypewriter: vi.fn(),
    onSetAutostart: vi.fn(async () => {}),
    onSaveDictation: vi.fn(async (cfg) => cfg),
    onOpenBackup: vi.fn(),
    ...over
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('shortcut reference builder and filter', () => {
  it('builds grouped shortcuts from COMMANDS plus global, editor, and table shortcuts', () => {
    const entries = buildShortcutEntries()
    const groups = new Set(entries.map((e) => e.group))
    for (const g of SHORTCUT_GROUPS) {
      expect(groups.has(g), `missing group ${g}`).toBe(true)
    }

    const byKey = new Map(entries.map((e) => [e.id, e]))
    expect(byKey.get('app.settings')?.shortcut).toBe('Ctrl+,')
    expect(byKey.get('app.capture')?.shortcut).toBe('Ctrl+Alt+N')
    expect(byKey.get('app.captureDictate')?.shortcut).toBe('Ctrl+M')
    expect(byKey.get('app.focusMode')?.group).toBe('Ansicht')
    expect(byKey.get('editor.slash')?.shortcut).toBe('/')
    expect(byKey.get('editor.wikilink')?.shortcut).toBe('[[')
    expect(byKey.get('nav.newTabClick')?.shortcut).toBe('Ctrl+Klick')
    expect(byKey.get('nav.back')?.shortcut).toBe('Alt+←')
    expect(byKey.get('nav.forward')?.shortcut).toBe('Alt+→')
  })

  it('filters shortcuts case- and accent-insensitively across title, key, group, and keywords', () => {
    const entries = buildShortcutEntries()
    const headings = filterShortcuts(entries, 'uberschrift')
    expect(headings.map((e) => e.shortcut)).toEqual(['Ctrl+1', 'Ctrl+2', 'Ctrl+3'])

    const dictation = filterShortcuts(entries, 'ctrl+m')
    expect(dictation.some((e) => e.id === 'app.captureDictate')).toBe(true)

    const settings = filterShortcuts(entries, 'einstellungen')
    expect(settings.some((e) => e.id === 'app.settings')).toBe(true)

    expect(filterShortcuts(entries, 'nonexistent-xyz')).toEqual([])
  })
})

describe('openSettingsModal', () => {
  it('switches across all 4 tabs via click and arrow keys', () => {
    openSettingsModal(makeOpts())
    const modal = document.querySelector('.dialog.settings-modal')!
    expect(modal.getAttribute('role')).toBe('dialog')
    expect(modal.getAttribute('aria-modal')).toBe('true')

    const tab = (id: string) => document.querySelector<HTMLButtonElement>(`#settings-tab-${id}`)!
    const panel = (id: string) => document.querySelector<HTMLElement>(`#settings-panel-${id}`)!

    expect(tab('general').getAttribute('aria-selected')).toBe('true')
    expect(panel('general').hidden).toBe(false)
    expect(panel('shortcuts').hidden).toBe(true)

    tab('shortcuts').click()
    expect(tab('shortcuts').getAttribute('aria-selected')).toBe('true')
    expect(panel('shortcuts').hidden).toBe(false)
    expect(panel('general').hidden).toBe(true)

    // ArrowDown moves to dictation tab
    tab('shortcuts').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(tab('dictation').getAttribute('aria-selected')).toBe('true')
    expect(panel('dictation').hidden).toBe(false)
    expect(panel('dictation').textContent).toContain('HUSHMARK_CLAUDE_BIN')

    tab('integrations').click()
    expect(panel('integrations').hidden).toBe(false)
    expect(panel('integrations').textContent).toContain('MCP')
    expect(panel('integrations').textContent).toContain('Web Clipper')
    expect(panel('integrations').textContent).toContain('--action')
  })

  it('filters shortcuts live in the Tastenkürzel tab and renders kbd chips', () => {
    openSettingsModal(makeOpts({ initialTab: 'shortcuts' }))
    const filter = document.querySelector<HTMLInputElement>('.settings-shortcut-filter')!
    expect(document.querySelectorAll('.settings-kbd-row').length).toBeGreaterThan(15)
    expect(document.querySelectorAll('.settings-kbd-keys kbd').length).toBeGreaterThan(15)

    filter.value = 'Schnell erfassen'
    filter.dispatchEvent(new Event('input'))
    const titles = [...document.querySelectorAll('.settings-kbd-title')].map((el) => el.textContent)
    expect(titles).toContain('Schnell erfassen')
    expect(titles).toContain('Diktieren in Schnell erfassen')

    filter.value = 'keine-treffer-hier'
    filter.dispatchEvent(new Event('input'))
    expect(document.querySelector('.settings-empty')?.textContent).toBe('Kein Tastenkürzel gefunden')
  })

  it('wires vault, theme, focus, autostart, and dictation save callbacks', async () => {
    const opts = makeOpts({
      onChooseVault: vi.fn(async () => 'D:\\Notes\\NewVault')
    })
    openSettingsModal(opts)

    // Vault actions
    document.querySelector<HTMLButtonElement>('.settings-choose-vault')!.click()
    await vi.waitFor(() => expect(opts.onChooseVault).toHaveBeenCalledOnce())
    expect(document.querySelector('.settings-path')?.textContent).toBe('D:\\Notes\\NewVault')

    document.querySelector<HTMLButtonElement>('.settings-reveal-vault')!.click()
    expect(opts.onRevealVault).toHaveBeenCalledOnce()

    // Theme segmented buttons
    const darkBtn = document.querySelector<HTMLButtonElement>('.settings-seg-btn[data-theme="dark"]')!
    darkBtn.click()
    expect(opts.onSetTheme).toHaveBeenCalledWith('dark')
    expect(darkBtn.getAttribute('aria-checked')).toBe('true')

    // Focus toggles
    const dimBox = document.querySelector<HTMLInputElement>('#settings-focus-dim')!
    dimBox.checked = false
    dimBox.dispatchEvent(new Event('change'))
    expect(opts.onSetFocusDim).toHaveBeenCalledWith(false)

    const twBox = document.querySelector<HTMLInputElement>('#settings-focus-typewriter')!
    twBox.checked = true
    twBox.dispatchEvent(new Event('change'))
    expect(opts.onSetFocusTypewriter).toHaveBeenCalledWith(true)

    // Autostart toggle
    const autoBox = document.querySelector<HTMLInputElement>('#settings-autostart')!
    autoBox.checked = true
    autoBox.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(opts.onSetAutostart).toHaveBeenCalledWith(true))

    // Dictation tab save
    document.querySelector<HTMLButtonElement>('#settings-tab-dictation')!.click()
    const cmdInput = document.querySelector<HTMLInputElement>('#settings-dict-cmd')!
    const modelInput = document.querySelector<HTMLInputElement>('#settings-dict-model')!
    const langInput = document.querySelector<HTMLInputElement>('#settings-dict-lang')!
    expect([cmdInput.value, modelInput.value, langInput.value]).toEqual([
      'whisper-cli',
      'C:\\models\\ggml-small.bin',
      'de'
    ])

    cmdInput.value = '  C:\\Tools\\whisper-cli.exe  '
    modelInput.value = '  C:\\Tools\\ggml-base.bin '
    langInput.value = ' en '
    document.querySelector<HTMLFormElement>('.settings-dict-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(() =>
      expect(opts.onSaveDictation).toHaveBeenCalledWith({
        command: 'C:\\Tools\\whisper-cli.exe',
        modelPath: 'C:\\Tools\\ggml-base.bin',
        language: 'en'
      })
    )
    expect(document.querySelector('.settings-save-note')?.textContent).toBe('Gespeichert')
  })

  it('disables autostart checkbox when autostart is null', () => {
    openSettingsModal(makeOpts({ autostart: null }))
    const autoBox = document.querySelector<HTMLInputElement>('#settings-autostart')!
    expect(autoBox.disabled).toBe(true)
    expect(document.querySelector('.settings-hint')?.textContent).toContain('installierten App')
  })

  it('traps Tab and Shift+Tab inside visible modal controls and closes on Esc with focus restore', () => {
    const trigger = document.body.appendChild(document.createElement('button'))
    trigger.focus()

    openSettingsModal(makeOpts({ initialTab: 'integrations' }))
    const closeBtn = document.querySelector<HTMLButtonElement>('.settings-close')!
    const generalTab = document.querySelector<HTMLButtonElement>('#settings-tab-general')!
    const integrationsTab = document.querySelector<HTMLButtonElement>('#settings-tab-integrations')!

    expect(document.activeElement).toBe(integrationsTab)

    const tabKey = (shiftKey = false) =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }))

    // Forward from last focusable (integrations tab, since integrations panel has no inputs/buttons) wraps to closeBtn
    tabKey(false)
    expect(document.activeElement).toBe(closeBtn)
    tabKey(false)
    expect(document.activeElement).toBe(generalTab)

    // Backward from closeBtn wraps to integrationsTab
    tabKey(true)
    expect(document.activeElement).toBe(closeBtn)
    tabKey(true)
    expect(document.activeElement).toBe(integrationsTab)

    // Esc closes and restores trigger focus
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(document.querySelector('.overlay')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('closes settings and calls onOpenBackup when Backup einrichten is clicked', () => {
    const opts = makeOpts()
    openSettingsModal(opts)
    const btn = document.querySelector<HTMLButtonElement>('.settings-open-backup')!
    expect(btn).not.toBeNull()
    expect(btn.textContent).toBe('Backup einrichten …')
    btn.click()
    expect(document.querySelector('.overlay')).toBeNull()
    expect(opts.onOpenBackup).toHaveBeenCalledTimes(1)
  })

  it('constrains settings-modal max-width to 720px in styles.css', () => {
    const css = readFileSync(join(__dirname, '..', 'src/renderer/src/styles.css'), 'utf8')
    expect(css).toMatch(/\.dialog\.settings-modal\s*\{[^}]*max-width:\s*min\(720px/)
  })
})
