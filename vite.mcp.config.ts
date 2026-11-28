// Bundles the stdio MCP server into one ESM file (out/mcp/hushmark-mcp.mjs) that runs without node_modules.
// Runs after `electron-vite build`, so emptyOutDir only clears out/mcp.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string }

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve(__dirname, 'src/mcp/server.ts'),
    outDir: resolve(__dirname, 'out/mcp'),
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      output: { entryFileNames: 'hushmark-mcp.mjs', format: 'es' }
    }
  }
})
