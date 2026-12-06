import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore, DEFAULT_UI, uiForNewVault } from '../src/main/config'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-config-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const writeConfig = (sub: string, data: object) => {
  mkdirSync(join(dir, sub), { recursive: true })
  writeFileSync(join(dir, sub, 'config.json'), JSON.stringify(data))
}

describe('ConfigStore', () => {
  it('uses defaults without any config', () => {
    const c = new ConfigStore(join(dir, 'new'), 'D:/vault', join(dir, 'old'))
    expect(c.data.vaultPath).toBe('D:/vault')
  })

  it('takes over settings from the legacy app (Notizen) on first start', () => {
    writeConfig('old', { vaultPath: 'C:/Users/me/Documents/Notizen', trayHintShown: true })
    const c = new ConfigStore(join(dir, 'new'), 'D:/vault', join(dir, 'old'))
    expect(c.data.vaultPath).toBe('C:/Users/me/Documents/Notizen')
    expect(c.data.trayHintShown).toBe(true)
  })

  it('prefers its own config over the legacy one', () => {
    writeConfig('old', { vaultPath: 'old-vault' })
    writeConfig('new', { vaultPath: 'new-vault' })
    const c = new ConfigStore(join(dir, 'new'), 'D:/vault', join(dir, 'old'))
    expect(c.data.vaultPath).toBe('new-vault')
  })

  it('adds capture defaults to an old config', () => {
    writeConfig('new', { vaultPath: 'v' })
    expect(new ConfigStore(join(dir, 'new'), 'D:/vault').data.capture).toEqual({ draft: null, recent: [] })
    writeConfig('new', { vaultPath: 'v', capture: { draft: { text: 'Halb', list: 'P/Dump.md' } } })
    expect(new ConfigStore(join(dir, 'new'), 'D:/vault').data.capture).toEqual({
      draft: { text: 'Halb', list: 'P/Dump.md' },
      recent: []
    })
  })

  it.each([
    ['capture is not an object', 'kaputt', { draft: null, recent: [] }],
    ['recent is not an array', { recent: 'P/Dump.md' }, { draft: null, recent: [] }],
    ['recent has non-strings', { recent: ['A/Dump.md', 3, null, 'B/Dump.md'] }, { draft: null, recent: ['A/Dump.md', 'B/Dump.md'] }],
    ['draft is a string', { draft: 'Halb' }, { draft: null, recent: [] }],
    ['draft text missing', { draft: { list: '' } }, { draft: null, recent: [] }],
    ['draft list not a string', { draft: { text: 'Halb', list: 1 } }, { draft: null, recent: [] }]
  ])('normalizes a malformed capture config (%s)', (_name, capture, expected) => {
    writeConfig('new', { vaultPath: 'v', capture })
    expect(new ConfigStore(join(dir, 'new'), 'D:/vault').data.capture).toEqual(expected)
  })

  it('ui.recent defaults to [] and keeps only strings', () => {
    expect(new ConfigStore(join(dir, 'new'), 'D:/v').data.ui.recent).toEqual([])
    writeConfig('a', { ui: { tabs: [], active: null, expanded: [], sidebarWidth: 260, recent: ['format.bold', 7, 'nav.open'] } })
    expect(new ConfigStore(join(dir, 'a'), 'D:/v').data.ui.recent).toEqual(['format.bold', 'nav.open'])
    writeConfig('b', { ui: { recent: 'kaputt' } })
    expect(new ConfigStore(join(dir, 'b'), 'D:/v').data.ui.recent).toEqual([])
  })

  it('ui note lists default to [] and keep only well-formed refs', () => {
    const ui = new ConfigStore(join(dir, 'new'), 'D:/v').data.ui
    expect(ui.recentNotes).toEqual([])
    expect(ui.favorites).toEqual([])
    writeConfig('a', {
      ui: {
        recentNotes: [{ id: 'A', path: 'a.md' }, { id: '', path: 'x.md' }, { id: 'B' }, 'kaputt', null,
          { id: 7, path: 'y.md' }, { id: 'A', path: 'dup.md' }, { id: 'C', path: 'c.md', extra: 1 }],
        favorites: 'kaputt'
      }
    })
    const a = new ConfigStore(join(dir, 'a'), 'D:/v').data.ui
    expect(a.recentNotes).toEqual([{ id: 'A', path: 'a.md' }, { id: 'C', path: 'c.md' }])
    expect(a.favorites).toEqual([])
  })

  it('uiForNewVault keeps recent, recentNotes, favorites, focus and theme, resets the rest', () => {
    const ui = {
      tabs: ['a.md'], active: 'a.md', expanded: ['P'], sidebarWidth: 300, recent: ['nav.open'],
      recentNotes: [{ id: 'A', path: 'a.md' }], favorites: [{ id: 'B', path: 'b.md' }],
      focusMode: true, focusDim: false, focusTypewriter: true, theme: 'dark' as const
    }
    expect(uiForNewVault(ui)).toEqual({
      ...DEFAULT_UI, recent: ['nav.open'], recentNotes: [{ id: 'A', path: 'a.md' }], favorites: [{ id: 'B', path: 'b.md' }],
      focusMode: true, focusDim: false, focusTypewriter: true, theme: 'dark'
    })
    expect(uiForNewVault({ tabs: [], active: null, expanded: [], sidebarWidth: 260 })).toEqual(DEFAULT_UI)
    expect(
      uiForNewVault({ tabs: [], active: null, expanded: [], sidebarWidth: 260, theme: 'broken' as unknown as 'dark' }).theme
    ).toBe('system')
  })

  it('ui theme defaults to system, preserves valid values and normalizes malformed values', () => {
    expect(new ConfigStore(join(dir, 'new'), 'D:/v').data.ui.theme).toBe('system')

    writeConfig('dark', { ui: { theme: 'dark' } })
    expect(new ConfigStore(join(dir, 'dark'), 'D:/v').data.ui.theme).toBe('dark')

    writeConfig('light', { ui: { theme: 'light' } })
    expect(new ConfigStore(join(dir, 'light'), 'D:/v').data.ui.theme).toBe('light')

    writeConfig('bad', { ui: { theme: 'midnight' } })
    expect(new ConfigStore(join(dir, 'bad'), 'D:/v').data.ui.theme).toBe('system')

    writeConfig('num', { ui: { theme: 42 } })
    expect(new ConfigStore(join(dir, 'num'), 'D:/v').data.ui.theme).toBe('system')
  })

  it('ui focusMode and focusTypewriter default to false, focusDim defaults to true, and malformed values normalize', () => {
    const fresh = new ConfigStore(join(dir, 'new'), 'D:/v').data.ui
    expect(fresh.focusMode).toBe(false)
    expect(fresh.focusDim).toBe(true)
    expect(fresh.focusTypewriter).toBe(false)

    writeConfig('valid', { ui: { focusMode: true, focusDim: false, focusTypewriter: true } })
    const valid = new ConfigStore(join(dir, 'valid'), 'D:/v').data.ui
    expect(valid.focusMode).toBe(true)
    expect(valid.focusDim).toBe(false)
    expect(valid.focusTypewriter).toBe(true)

    writeConfig('bad', { ui: { focusMode: 'yes', focusDim: 0, focusTypewriter: 'yes' } })
    const bad = new ConfigStore(join(dir, 'bad'), 'D:/v').data.ui
    expect(bad.focusMode).toBe(false)
    expect(bad.focusDim).toBe(true)
    expect(bad.focusTypewriter).toBe(false)
  })

  it('setDictation normalizes, persists, preserves argsTemplate, and deletes empty config', () => {
    const storeDir = join(dir, 'dict')
    const store = new ConfigStore(storeDir, 'D:/v')
    expect(store.data.dictation).toBeUndefined()

    const saved = store.setDictation({ command: '  whisper-cli ', modelPath: ' C:/m.bin ', language: ' de ' })
    expect(saved).toEqual({ command: 'whisper-cli', modelPath: 'C:/m.bin', language: 'de' })
    expect(new ConfigStore(storeDir, 'D:/v').data.dictation).toEqual(saved)

    // Preserves hand-edited argsTemplate when UI saves command/modelPath/language
    writeConfig('dict-args', { dictation: { argsTemplate: ['-m', '{model}', '-f', '{input}'] } })
    const withArgs = new ConfigStore(join(dir, 'dict-args'), 'D:/v')
    const updated = withArgs.setDictation({ command: 'whisper', modelPath: '', language: 'en' })
    expect(updated).toEqual({
      command: 'whisper',
      language: 'en',
      argsTemplate: ['-m', '{model}', '-f', '{input}']
    })

    // Clearing all fields removes dictation block when no argsTemplate is present
    expect(store.setDictation({ command: '  ', modelPath: '', language: '' })).toBeUndefined()
    expect(store.data.dictation).toBeUndefined()
    expect(new ConfigStore(storeDir, 'D:/v').data.dictation).toBeUndefined()
  })
})
