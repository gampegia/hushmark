// Bundle entry of the stdio MCP server. stdout is the protocol channel: log only to stderr.
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { createHushmarkServer } from './tools'
import { VaultProvider, nodePathEnv } from './vault-path'

// Defined by the bundler.
declare const __APP_VERSION__: string

const provider = new VaultProvider(nodePathEnv())
const handle = serveStdio(() => createHushmarkServer(() => provider.get(), __APP_VERSION__), {
  onerror: (err) => console.error(err)
})

const shutdown = (): void => {
  handle.close().finally(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

console.error(`hushmark-mcp ${__APP_VERSION__} ready`)
