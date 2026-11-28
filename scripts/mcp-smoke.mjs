// Smoke test for the bundled MCP server (out/mcp/hushmark-mcp.mjs).
// Copies the bundle alone to a temp folder (no node_modules next to it), creates a temp vault with one dump list
// and starts the server under Node and under Electron with ELECTRON_RUN_AS_NODE=1.
// Run: npm run build && node scripts/mcp-smoke.mjs
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const EXPECTED_TOOLS = [
  'append_to_dump_list',
  'create_note',
  'list_dump_lists',
  'list_folder',
  'read_note',
  'search_notes'
]

/** Starts the server, lists its tools, calls list_dump_lists and closes. `vault` is passed as --vault. */
export async function runSmoke({ command, args = [], env, vault }) {
  const transport = new StdioClientTransport({
    command,
    args: [...args, '--vault', vault],
    env,
    stderr: 'pipe'
  })
  let stderr = ''
  transport.stderr?.on('data', (chunk) => (stderr += chunk))
  const client = new Client({ name: 'hushmark-mcp-smoke', version: '0.0.0' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    const result = await client.callTool({ name: 'list_dump_lists', arguments: {} })
    if (result.isError) throw new Error(`list_dump_lists failed: ${JSON.stringify(result.content)}`)
    const lists = result.structuredContent?.lists ?? []
    return { tools: tools.map((t) => t.name).sort(), lists }
  } catch (err) {
    if (stderr) err.message += `\nserver stderr:\n${stderr}`
    throw err
  } finally {
    await client.close()
  }
}

/** Starts the server, calls one tool and closes. Returns the tool result (check `isError`) plus `toolNames`. */
export async function callTool({ command, args = [], env, vault }, name, toolArgs = {}) {
  const transport = new StdioClientTransport({ command, args: [...args, '--vault', vault], env, stderr: 'pipe' })
  let stderr = ''
  transport.stderr?.on('data', (chunk) => (stderr += chunk))
  const client = new Client({ name: 'hushmark-mcp-call', version: '0.0.0' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    const result = await client.callTool({ name, arguments: toolArgs })
    return { ...result, toolNames: tools.map((t) => t.name).sort() }
  } catch (err) {
    if (stderr) err.message += `
server stderr:
${stderr}`
    throw err
  } finally {
    await client.close()
  }
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const bundle = join(root, 'out', 'mcp', 'hushmark-mcp.mjs')
  const electronExe = join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
  if (!existsSync(bundle)) {
    console.log(`FAIL ${bundle} missing, run npm run build first`)
    process.exit(1)
  }

  const testDir = mkdtempSync(join(tmpdir(), 'hushmark-mcp-smoke-'))
  // Bundle alone in its own folder: proves it needs no node_modules.
  const binDir = join(testDir, 'bin')
  mkdirSync(binDir)
  const lonely = join(binDir, 'hushmark-mcp.mjs')
  copyFileSync(bundle, lonely)
  // The server never creates the vault root, so create it here with one dump list.
  const vault = join(testDir, 'vault')
  mkdirSync(vault)
  writeFileSync(join(vault, 'Einkauf.md'), '---\ntitle: Einkauf\ndump: true\n---\n\n- [ ] Milch\n')

  const nodeEnv = { ...process.env }
  delete nodeEnv.ELECTRON_RUN_AS_NODE
  const electronEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  const launchers = [
    { label: 'node', command: process.execPath, env: nodeEnv },
    { label: 'electron (ELECTRON_RUN_AS_NODE=1)', command: electronExe, env: electronEnv }
  ]

  let failed = 0
  const check = (ok, label) => {
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`)
    if (!ok) failed++
  }

  try {
    for (const l of launchers) {
      try {
        const { tools, lists } = await runSmoke({ command: l.command, args: [lonely], env: l.env, vault })
        check(JSON.stringify(tools) === JSON.stringify(EXPECTED_TOOLS), `${l.label}: six tools (${tools.join(', ')})`)
        check(lists.some((x) => x.path === 'Einkauf.md' && x.kind === 'project'), `${l.label}: list_dump_lists finds Einkauf.md`)
      } catch (err) {
        check(false, `${l.label}: ${err.message}`)
      }
    }

    console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
  } finally {
    rmSync(testDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main()
