import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ToolError } from '../src/mcp/errors'
import { NO_VAULT, VaultProvider, resolveVaultPath, type PathEnv } from '../src/mcp/vault-path'

const APPDATA = join('C:', 'AppData')
const HUSHMARK_CFG = join(APPDATA, 'Hushmark', 'config.json')
const LEGACY_CFG = join(APPDATA, 'Notizen', 'config.json')

function fake(opts: {
  argv?: string[]
  env?: Record<string, string | undefined>
  files?: Record<string, string>
  dirs?: string[]
}): PathEnv {
  return {
    argv: opts.argv ?? [],
    env: opts.env ?? { APPDATA },
    exists: (p) => (opts.dirs ?? []).includes(p),
    readFile: (p) => opts.files?.[p] ?? null
  }
}
const cfg = (p: unknown) => JSON.stringify({ vaultPath: p })

describe('resolveVaultPath', () => {
  const all = ['/arg', '/env', '/cfg', '/legacy']
  it('argument beats env beats config beats legacy', () => {
    const files = { [HUSHMARK_CFG]: cfg('/cfg'), [LEGACY_CFG]: cfg('/legacy') }
    const env = { APPDATA, HUSHMARK_VAULT: '/env' }
    expect(resolveVaultPath(fake({ argv: ['--vault', '/arg'], env, files, dirs: all }))).toEqual({ path: '/arg' })
    expect(resolveVaultPath(fake({ env, files, dirs: all }))).toEqual({ path: '/env' })
    expect(resolveVaultPath(fake({ files, dirs: all }))).toEqual({ path: '/cfg' })
  })
  it('legacy is used when the Hushmark config is missing', () => {
    expect(resolveVaultPath(fake({ files: { [LEGACY_CFG]: cfg('/legacy') }, dirs: all }))).toEqual({ path: '/legacy' })
  })
  it('supports --vault=<p>', () => {
    expect(resolveVaultPath(fake({ argv: ['--vault=/arg'], dirs: all }))).toEqual({ path: '/arg' })
  })
  it('broken Hushmark config does not fall through to legacy', () => {
    const files = { [HUSHMARK_CFG]: '{nope', [LEGACY_CFG]: cfg('/legacy') }
    expect(resolveVaultPath(fake({ files, dirs: all }))).toEqual({ error: NO_VAULT })
  })
  it('non-string vaultPath does not fall through to legacy', () => {
    const files = { [HUSHMARK_CFG]: cfg(42), [LEGACY_CFG]: cfg('/legacy') }
    expect(resolveVaultPath(fake({ files, dirs: all }))).toEqual({ error: NO_VAULT })
  })
  it('reports a missing folder', () => {
    expect(resolveVaultPath(fake({ argv: ['--vault', '/gone'] }))).toEqual({
      error: 'The notes folder /gone does not exist. Start Hushmark once, or pass --vault <folder>.'
    })
  })
  it('no APPDATA and nothing else gives NO_VAULT', () => {
    expect(resolveVaultPath(fake({ env: {} }))).toEqual({ error: NO_VAULT })
  })
})

describe('VaultProvider', () => {
  const tmp: string[] = []
  afterEach(() => {
    for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
  })
  const mk = () => {
    const d = mkdtempSync(join(tmpdir(), 'hushmark-mcp-'))
    tmp.push(d)
    return d
  }

  it('caches per path and builds a new Vault after the config changes', () => {
    const a = mk()
    const b = mk()
    const files: Record<string, string> = { [HUSHMARK_CFG]: cfg(a) }
    const e: PathEnv = {
      argv: [],
      env: { APPDATA },
      exists: (p) => existsSync(p) || p === a.toUpperCase(),
      readFile: (p) => files[p] ?? null
    }
    const provider = new VaultProvider(e)
    const v1 = provider.get()
    expect(provider.get()).toBe(v1)
    files[HUSHMARK_CFG] = cfg(a.toUpperCase())
    expect(provider.get()).toBe(v1) // case-insensitive
    files[HUSHMARK_CFG] = cfg(b)
    expect(provider.get()).not.toBe(v1)
  })

  it('throws ToolError for a missing folder and creates nothing', () => {
    const missing = join(mk(), 'nope')
    const provider = new VaultProvider(fake({ argv: ['--vault', missing] }))
    expect(() => provider.get()).toThrow(ToolError)
    expect(existsSync(missing)).toBe(false)
  })

  it('does not write into an existing folder', async () => {
    const d = mk()
    const provider = new VaultProvider({ argv: ['--vault', d], env: {}, exists: existsSync, readFile: () => null })
    const v = provider.get()
    await expect(v['trashFn'](join(d, 'x'))).rejects.toThrow('Deleting is not supported.')
    expect(readdirSync(d)).toEqual([])
  })
})
