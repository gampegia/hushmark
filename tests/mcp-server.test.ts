import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Vault } from '../src/main/vault'
import { ToolError } from '../src/mcp/notes'
import { createHushmarkServer } from '../src/mcp/tools'
import { NO_VAULT } from '../src/mcp/vault-path'

let tmp: string
let vault: Vault
let client: Client | undefined

const abs = (rel: string): string => join(vault.root, ...rel.split('/'))
function put(rel: string, text: string): void {
  mkdirSync(dirname(abs(rel)), { recursive: true })
  writeFileSync(abs(rel), text)
}

/** In-process client over a linked InMemoryTransport pair (2025-era connection). */
async function connect(getVault: () => Vault): Promise<Client> {
  const server = createHushmarkServer(getVault, '0.0.0-test')
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const c = new Client({ name: 'test-client', version: '1.0.0' })
  await c.connect(clientSide)
  client = c
  return c
}

const textOf = (r: { content?: unknown }): string =>
  ((r.content as { type: string; text?: string }[] | undefined) ?? []).map((c) => c.text ?? '').join('\n')

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hushmark-mcp-server-'))
  const root = join(tmp, 'vault')
  mkdirSync(join(root, '.notes'), { recursive: true })
  vault = new Vault(root, async () => {}, { init: false })
  put('Work/Todo.md', '---\nid: t1\ntitle: Todo\n---\n\nEinkaufen\n')
  put('.notes/x.md', 'geheim\n')
})
afterEach(async () => {
  await client?.close()
  client = undefined
  rmSync(tmp, { recursive: true, force: true })
})

describe('hushmark MCP server', () => {
  it('lists exactly the six tools with their annotations', async () => {
    const c = await connect(() => vault)
    const { tools } = await c.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['append_to_dump_list', 'create_note', 'list_dump_lists', 'list_folder', 'read_note', 'search_notes']
    )
    const byName = new Map(tools.map((t) => [t.name, t]))
    expect(byName.get('read_note')!.annotations?.readOnlyHint).toBe(true)
    expect(byName.get('append_to_dump_list')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    for (const t of tools) expect(t.outputSchema).toBeDefined()
  })

  it('search_notes returns hits as structured content', async () => {
    const c = await connect(() => vault)
    const r = await c.callTool({ name: 'search_notes', arguments: { query: 'todo' } })
    expect(r.isError).toBeFalsy()
    const hits = (r.structuredContent as { hits: { path: string }[] }).hits
    expect(hits[0].path).toBe('Work/Todo.md')
    expect(JSON.parse(textOf(r))).toEqual(r.structuredContent)
  })

  it('append_to_dump_list adds an open checkbox to Allgemein', async () => {
    const c = await connect(() => vault)
    const r = await c.callTool({ name: 'append_to_dump_list', arguments: { list: 'Allgemein', text: 'Zahnarzt anrufen' } })
    expect(r.isError).toBeFalsy()
    const { path } = r.structuredContent as { path: string }
    expect(readFileSync(abs(path), 'utf8')).toContain('- [ ] Zahnarzt anrufen')
  })

  it('read_note on a hidden path is an error naming the path rule', async () => {
    const c = await connect(() => vault)
    const r = await c.callTool({ name: 'read_note', arguments: { path: '.notes/x.md' } })
    expect(r.isError).toBe(true)
    expect(textOf(r)).toContain('Hidden paths are not allowed')
  })

  it('read_note, list_folder, list_dump_lists and create_note return structured results', async () => {
    const c = await connect(() => vault)
    const note = await c.callTool({ name: 'read_note', arguments: { path: 'Work/Todo.md' } })
    expect(note.structuredContent).toMatchObject({ path: 'Work/Todo.md', id: 't1', body: expect.stringContaining('Einkaufen') })
    const folder = await c.callTool({ name: 'list_folder', arguments: {} })
    expect(folder.structuredContent).toMatchObject({ path: '', folders: ['Work'] })
    const lists = await c.callTool({ name: 'list_dump_lists', arguments: {} })
    expect((lists.structuredContent as { lists: unknown[] }).lists[0]).toMatchObject({ key: 'Allgemein', path: null })
    const created = await c.callTool({ name: 'create_note', arguments: { folder: 'Neu', title: 'Idee' } })
    expect(created.isError).toBeFalsy()
    expect((created.structuredContent as { path: string }).path).toMatch(/^Neu\/Idee\.md$/)
  })

  it('every tool returns NO_VAULT as an error when no vault is found', async () => {
    const c = await connect(() => {
      throw new ToolError(NO_VAULT)
    })
    const calls: [string, Record<string, unknown>][] = [
      ['list_folder', {}],
      ['search_notes', { query: 'x' }],
      ['read_note', { path: 'a.md' }],
      ['list_dump_lists', {}],
      ['append_to_dump_list', { list: 'Allgemein', text: 'x' }],
      ['create_note', { title: 'x' }]
    ]
    for (const [name, args] of calls) {
      const r = await c.callTool({ name, arguments: args })
      expect(r.isError, name).toBe(true)
      expect(textOf(r), name).toBe(NO_VAULT)
    }
  })

  it('unexpected errors are logged to stderr and marked', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = await connect(() => {
      throw new TypeError('boom')
    })
    const r = await c.callTool({ name: 'list_dump_lists', arguments: {} })
    expect(r.isError).toBe(true)
    expect(textOf(r)).toBe('Unexpected error: TypeError')
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('unexpected errors do not echo their message (it may hold an absolute path)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = Object.assign(new Error("EPERM: operation not permitted, mkdir 'C:\\Users\\me\\vault\\a'"), { code: 'EPERM' })
    const c = await connect(() => {
      throw err
    })
    const r = await c.callTool({ name: 'list_dump_lists', arguments: {} })
    expect(r.isError).toBe(true)
    expect(textOf(r)).toBe('Unexpected error: EPERM')
    expect(spy).toHaveBeenCalledWith(err)
    spy.mockRestore()
  })

  it('ENOENT errors become a short message without the absolute path', async () => {
    const err = Object.assign(new Error("ENOENT: no such file or directory, open 'C:\\Users\\me\\vault\\a.md'"), {
      code: 'ENOENT'
    })
    const c = await connect(() => {
      throw err
    })
    const r = await c.callTool({ name: 'read_note', arguments: { path: 'a.md' } })
    expect(r.isError).toBe(true)
    expect(textOf(r)).toBe('Note or folder not found.')
  })

  it('create_note refuses an invalid new folder name without leaking the vault path', async () => {
    const c = await connect(() => vault)
    const r = await c.callTool({ name: 'create_note', arguments: { folder: 'Ideen?', title: 'x' } })
    expect(r.isError).toBe(true)
    expect(textOf(r)).toBe('Invalid folder name: Ideen?')
    expect(textOf(r)).not.toContain(tmp)
  })
})
