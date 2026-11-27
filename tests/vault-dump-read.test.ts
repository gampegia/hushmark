// readDumpInfo reads a bounded prefix first: a big non-dump note is not read in full at startup.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ full: [] as string[], bytes: 0 }))
vi.mock('node:fs', async (orig) => {
  const m = await orig<typeof import('node:fs')>()
  return {
    ...m,
    readFileSync: ((...a: Parameters<typeof m.readFileSync>) => {
      io.full.push(String(a[0]))
      return m.readFileSync(...a)
    }) as typeof m.readFileSync,
    readSync: ((...a: Parameters<typeof m.readSync>) => {
      const n = m.readSync(...a)
      io.bytes += n
      return n
    }) as typeof m.readSync
  }
})
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-dumpread-'))
  vault = new Vault(dir, async (p) => rmSync(p, { recursive: true, force: true }))
  mkdirSync(join(dir, 'P'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const reset = () => {
  io.full = []
  io.bytes = 0
}
const fullReads = (name: string) => io.full.filter((p) => p.endsWith(name)).length

describe('readDumpInfo prefix read', () => {
  it('a big note without a dump line is not read in full', () => {
    writeFileSync(join(dir, 'P', 'big.md'), '---\nid: B\n---\n' + 'x'.repeat(500_000))
    reset()
    expect(vault.readDumpInfo('P/big.md')).toBeNull()
    expect(fullReads('big.md')).toBe(0)
    expect(io.bytes).toBeGreaterThan(0)
    expect(io.bytes).toBeLessThanOrEqual(8192)
  })

  it('a big note without frontmatter is not read in full', () => {
    writeFileSync(join(dir, 'P', 'plain.md'), 'x'.repeat(500_000))
    reset()
    expect(vault.readDumpInfo('P/plain.md')).toBeNull()
    expect(fullReads('plain.md')).toBe(0)
  })

  it('counts bytes, not characters: a multi-byte note is still cut at the prefix', () => {
    writeFileSync(join(dir, 'P', 'umlaut.md'), '---\nid: U\n---\n' + 'ä'.repeat(100_000))
    reset()
    expect(vault.readDumpInfo('P/umlaut.md')).toBeNull()
    expect(fullReads('umlaut.md')).toBe(0)
  })

  it('a dump note with a big body is read in full and parsed as before', () => {
    writeFileSync(join(dir, 'P', 'Dump.md'), '---\nid: D\ntitle: Gross\ndump: true\n---\n' + 'x'.repeat(100_000))
    expect(vault.readDumpInfo('P/Dump.md')).toEqual({ path: 'P/Dump.md', title: 'Gross', kind: 'project' })
  })

  it('frontmatter longer than the prefix with the dump line at the end still counts', () => {
    const filler = Array.from({ length: 600 }, (_, i) => `feld${i}: wert`).join('\n')
    writeFileSync(join(dir, 'P', 'Lang.md'), `---\nid: L\n${filler}\ndump: global\n---\nB`)
    expect(vault.readDumpInfo('P/Lang.md')).toMatchObject({ kind: 'global' })
  })

  it('BOM and CRLF notes keep working', () => {
    writeFileSync(join(dir, 'P', 'a.md'), '\uFEFF---\r\nid: A\r\ndump: true\r\n---\r\nB')
    writeFileSync(join(dir, 'P', 'b.md'), '---\r\nid: B\r\n---\r\n' + 'x'.repeat(20_000))
    expect(vault.readDumpInfo('P/a.md')).toMatchObject({ kind: 'project' })
    expect(vault.readDumpInfo('P/b.md')).toBeNull()
  })

  it('a missing file is null', () => {
    expect(vault.readDumpInfo('P/fehlt.md')).toBeNull()
  })
})
