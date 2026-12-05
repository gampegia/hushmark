import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Vault } from '../src/main/vault'
import { ToolError } from '../src/mcp/notes'
import { NO_VAULT } from '../src/mcp/vault-path'
import { createClipperHandler } from '../src/clipper/handler'

let tmp: string
let vault: Vault

const abs = (rel: string): string => join(vault.root, ...rel.split('/'))
function put(rel: string, text: string): void {
  mkdirSync(dirname(abs(rel)), { recursive: true })
  writeFileSync(abs(rel), text)
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hushmark-clipper-handler-'))
  const root = join(tmp, 'vault')
  mkdirSync(join(root, '.notes'), { recursive: true })
  vault = new Vault(root, async () => {}, { init: false })
  put('Work/Dump.md', '---\nid: w1\ntitle: Work Dump\ndump: true\n---\n\n- [ ] Existing task\n')
  put('Work/Plain.md', '---\nid: p1\ntitle: Plain\n---\n\nJust a note\n')
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('clipper handler', () => {
  it('responds to ping with version and vault readiness', async () => {
    const handler = createClipperHandler({ getVault: () => vault, version: '0.1.0-test' })
    expect(await handler({ id: '1', action: 'ping' })).toEqual({
      ok: true,
      id: '1',
      version: '0.1.0-test',
      vaultReady: true
    })

    const noVaultHandler = createClipperHandler({
      getVault: () => {
        throw new ToolError(NO_VAULT)
      },
      version: '0.1.0-test'
    })
    expect(await noVaultHandler({ id: '2', action: 'ping' })).toEqual({
      ok: true,
      id: '2',
      version: '0.1.0-test',
      vaultReady: false,
      vaultError: NO_VAULT
    })
  })

  it('lists dump lists with Allgemein first and recent project lists prioritized', async () => {
    put('Alpha/Dump.md', '---\nid: a1\ntitle: Alpha\ndump: true\n---\n\n')
    const handler = createClipperHandler({
      getVault: () => vault,
      version: '0.1.0-test',
      getRecent: () => ['Work/Dump.md']
    })
    const res = await handler({ action: 'list_lists' })
    expect(res).toEqual({
      ok: true,
      lists: [
        { key: '', label: 'Allgemein' },
        { key: 'Work/Dump.md', label: 'Work' },
        { key: 'Alpha/Dump.md', label: 'Alpha' }
      ]
    })
  })

  it('clips a plain link into Allgemein (creating Inbox/Allgemein.md if missing) and into a project list', async () => {
    const handler = createClipperHandler({ getVault: () => vault, version: '0.1.0-test' })

    const r1 = await handler({
      action: 'clip',
      url: 'https://example.com/a_(1)',
      title: 'Example [One]',
      note: 'Good read',
      list: ''
    })
    expect(r1).toMatchObject({
      ok: true,
      path: 'Inbox/Allgemein.md',
      entry: '- [ ] [Example \\[One\\]](https://example.com/a_%281%29) · Good read'
    })
    expect(readFileSync(abs('Inbox/Allgemein.md'), 'utf8')).toContain(
      '- [ ] [Example \\[One\\]](https://example.com/a_%281%29) · Good read'
    )

    const r2 = await handler({
      action: 'clip',
      url: 'https://example.com/work',
      title: 'Work Ref',
      list: '  Work/Dump.md  '
    })
    expect(r2).toMatchObject({
      ok: true,
      path: 'Work/Dump.md',
      entry: '- [ ] [Work Ref](https://example.com/work)'
    })
    expect(readFileSync(abs('Work/Dump.md'), 'utf8')).toContain('- [ ] [Work Ref](https://example.com/work)')
  })

  it('creates a summary note and links it via noteHref when summarize is enabled', async () => {
    const summarizer = vi.fn(async () => ({ ok: true as const, summary: '- Punkt 1\n- Punkt 2' }))
    const handler = createClipperHandler({
      getVault: () => vault,
      version: '0.1.0-test',
      summarizer
    })

    const res = (await handler({
      action: 'clip',
      url: 'https://example.com/deep',
      title: 'Deep Dive',
      note: 'Lies das',
      list: 'Work/Dump.md',
      summarize: true,
      pageText: 'Volltext der Seite'
    })) as { ok: boolean; path: string; entry: string; notePath: string }

    expect(res.ok).toBe(true)
    expect(res.path).toBe('Work/Dump.md')
    expect(res.notePath).toBe('Work/Deep Dive.md')
    expect(res.entry).toBe('- [ ] [Deep Dive](Deep%20Dive.md) · [Quelle](https://example.com/deep) · Lies das')

    const noteContent = readFileSync(abs('Work/Deep Dive.md'), 'utf8')
    expect(noteContent).toContain('Quelle: [Deep Dive](https://example.com/deep)')
    expect(noteContent).toContain('Notiz: Lies das')
    expect(noteContent).toContain('## Zusammenfassung\n\n- Punkt 1\n- Punkt 2')
    expect(readFileSync(abs('Work/Dump.md'), 'utf8')).toContain(res.entry)
  })

  it('falls back to saving the plain link with a warning when summarization fails', async () => {
    const handler = createClipperHandler({
      getVault: () => vault,
      version: '0.1.0-test',
      summarizer: async () => ({ ok: false, error: 'Claude CLI fehlt.' })
    })

    const res = await handler({
      action: 'clip',
      url: 'https://example.com/fallback',
      title: 'Fallback Page',
      list: 'Work/Dump.md',
      summarize: true,
      pageText: 'Text'
    })

    expect(res).toMatchObject({
      ok: true,
      path: 'Work/Dump.md',
      entry: '- [ ] [Fallback Page](https://example.com/fallback)',
      warning: 'Claude CLI fehlt.'
    })
    expect(readFileSync(abs('Work/Dump.md'), 'utf8')).toContain(
      '- [ ] [Fallback Page](https://example.com/fallback)'
    )
  })

  it('rejects non-http(s) URLs and non-dump notes without leaking absolute paths', async () => {
    const handler = createClipperHandler({ getVault: () => vault, version: '0.1.0-test' })

    const badScheme = await handler({
      action: 'clip',
      url: 'javascript:alert(1)',
      title: 'XSS'
    })
    expect(badScheme).toMatchObject({ ok: false, permanent: true })

    const notDump = await handler({
      action: 'clip',
      url: 'https://example.com',
      title: 'Nope',
      list: 'Work/Plain.md'
    })
    expect(notDump).toMatchObject({ ok: false, permanent: true })

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const errHandler = createClipperHandler({
      getVault: () => {
        throw Object.assign(new Error(`EPERM 'C:\\Users\\me\\vault\\secret'`), { code: 'EPERM' })
      },
      version: '0.1.0-test'
    })
    const failed = await errHandler({ action: 'list_lists' })
    expect(failed).toEqual({ ok: false, error: 'Unexpected error: EPERM' })
    expect(JSON.stringify(failed)).not.toContain('C:\\Users\\me')
    spy.mockRestore()
  })
})
