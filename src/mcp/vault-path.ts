// Finds the notes folder the same way the app does, without writing anything.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Vault } from '../main/vault'
import { ToolError } from './errors'

export interface PathEnv {
  argv: string[] // process.argv.slice(2)
  env: Record<string, string | undefined>
  exists(path: string): boolean // directory exists
  readFile(path: string): string | null // null if missing or unreadable
}

export const NO_VAULT = 'No Hushmark notes folder found. Start Hushmark once, or pass --vault <folder>.'

function fromArgv(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--vault') {
      const v = argv[i + 1]
      if (v) return v
    } else if (a.startsWith('--vault=')) {
      const v = a.slice('--vault='.length)
      if (v) return v
    }
  }
  return undefined
}

type Read = { found: boolean; path?: string }

/** found=false: file missing/unreadable. found=true: file exists; path set only for a usable vaultPath. */
function readConfig(e: PathEnv, file: string): Read {
  const text = e.readFile(file)
  if (text === null) return { found: false }
  try {
    const v = (JSON.parse(text) as { vaultPath?: unknown } | null)?.vaultPath
    return { found: true, path: typeof v === 'string' && v ? v : undefined }
  } catch {
    return { found: true }
  }
}

export function resolveVaultPath(e: PathEnv): { path: string } | { error: string } {
  let path = fromArgv(e.argv) || e.env.HUSHMARK_VAULT || undefined
  const appData = e.env.APPDATA
  if (!path && appData) {
    const own = readConfig(e, join(appData, 'Hushmark', 'config.json'))
    if (own.found) path = own.path
    else path = readConfig(e, join(appData, 'Notizen', 'config.json')).path
  }
  if (!path) return { error: NO_VAULT }
  if (!e.exists(path)) {
    return { error: `The notes folder ${path} does not exist. Start Hushmark once, or pass --vault <folder>.` }
  }
  return { path }
}

export class VaultProvider {
  private cache = new Map<string, Vault>()
  constructor(private e: PathEnv) {}

  get(): Vault {
    const r = resolveVaultPath(this.e)
    if ('error' in r) throw new ToolError(r.error)
    const key = r.path.toLowerCase()
    let v = this.cache.get(key)
    if (!v) {
      v = new Vault(r.path, () => Promise.reject(new ToolError('Deleting is not supported.')), { init: false })
      this.cache.set(key, v)
    }
    return v
  }
}

export const nodePathEnv = (): PathEnv => ({
  argv: process.argv.slice(2),
  env: process.env,
  exists: (p) => {
    try {
      return existsSync(p) && statSync(p).isDirectory()
    } catch {
      return false
    }
  },
  readFile: (p) => {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      return null
    }
  }
})
