// Bundles the stdio Chrome Native Messaging host into one ESM file (out/clipper/hushmark-clipper-host.mjs) without node_modules.
// Runs after `electron-vite build`, so emptyOutDir only clears out/clipper.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string }

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve(__dirname, 'src/clipper/host.ts'),
    outDir: resolve(__dirname, 'out/clipper'),
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      output: { entryFileNames: 'hushmark-clipper-host.mjs', format: 'es' }
    }
  }
})
