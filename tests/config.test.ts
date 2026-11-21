import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../src/main/config'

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
})
