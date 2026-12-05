// Native Messaging entry shim inside integrations/chrome-clipper/native-host.
// Loads the bundled host from out/clipper/ or the installed Hushmark resources folder.
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const candidates = [
  process.env.HUSHMARK_CLIPPER_HOST,
  resolve(here, '../../../out/clipper/hushmark-clipper-host.mjs'),
  process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Programs', 'Hushmark', 'resources', 'clipper', 'hushmark-clipper-host.mjs')
    : undefined
].filter(Boolean)

const target = candidates.find((p) => existsSync(p))
if (!target) {
  const payload = Buffer.from(
    JSON.stringify({
      ok: false,
      error: 'Hushmark clipper host bundle not found. Run npm run build or install Hushmark.'
    }),
    'utf8'
  )
  const header = Buffer.allocUnsafe(4)
  header.writeUInt32LE(payload.length, 0)
  process.stdout.write(Buffer.concat([header, payload]))
  console.error('Hushmark clipper host bundle not found:', candidates)
  process.exit(1)
}

await import(pathToFileURL(target).href)
