import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Vault } from '../src/main/vault'

let tmp: string
let vault: Vault

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hushmark-mcp-'))
  vault = new Vault(join(tmp, 'vault'), async () => {})
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('Vault additions for the MCP server', () => {
  it('init: false writes nothing', () => {
    const root = join(tmp, 'v') // does not exist
    new Vault(root, async () => {}, { init: false })
    expect(existsSync(root)).toBe(false)
  })

  it('default constructor still creates Inbox and .templates', () => {
    const v = new Vault(join(tmp, 'v2'), async () => {})
    expect(existsSync(join(v.root, 'Inbox'))).toBe(true)
    expect(existsSync(join(v.root, '.templates', 'Meeting.md'))).toBe(true)
  })

  it('createNoteWithContent writes frontmatter, title and body', () => {
    const r = vault.createNoteWithContent('Work/Alpha', 'Plan: Q1?', 'Hello **x**\n')
    expect(r.path).toBe('Work/Alpha/Plan Q1.md')
    const text = readFileSync(vault.abs(r.path), 'utf8')
    const n = vault.readNote(r.path)
    expect(n.id).toBe(r.id)
    expect(n.title).toBe('Plan: Q1?')
    expect(n.body).toBe('Hello **x**\n')
    expect(text).toMatch(/^---\nid: \S+\ntitle: .+\ncreated: .+\nupdated: .+\nschema: 1\n---\n\nHello \*\*x\*\*\n$/)
  })

  it('createNoteWithContent picks a free name on collision', () => {
    vault.createNoteWithContent('', 'Todo', '')
    expect(vault.createNoteWithContent('', 'todo', '').path).toBe('todo (2).md')
  })
})
