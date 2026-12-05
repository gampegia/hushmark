// Bundle entry of the stdio Chrome Native Messaging host.
// stdout is reserved exclusively for framed binary messages: log only to stderr.
import { VaultProvider, nodePathEnv } from '../mcp/vault-path'
import { serveNativeStdio } from './framing'
import { createClipperHandler, readRecentFromConfig } from './handler'

declare const __APP_VERSION__: string

const provider = new VaultProvider(nodePathEnv())
const handler = createClipperHandler({
  getVault: () => provider.get(),
  version: __APP_VERSION__,
  getRecent: () => readRecentFromConfig()
})

serveNativeStdio(process.stdin, process.stdout, handler).catch((err) => {
  console.error(err)
  process.exit(1)
})
