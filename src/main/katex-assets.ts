// Loads katex.min.css and embeds its .woff2 fonts as base64 data URLs for self-contained export.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const cache = new Map<string, string>()

function defaultKatexDir(): string {
  const resPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resPath) {
    const packaged = join(resPath, 'katex')
    if (existsSync(join(packaged, 'katex.min.css'))) return packaged
  }
  // Resolves to <repo>/node_modules/katex/dist from both src/main/ (Vitest) and out/main/ (Electron).
  return join(__dirname, '../../node_modules/katex/dist')
}

export function clearKatexCssCache(): void {
  cache.clear()
}

export function loadKatexCss(katexDir = defaultKatexDir()): string {
  const hit = cache.get(katexDir)
  if (hit !== undefined) return hit

  const cssPath = join(katexDir, 'katex.min.css')
  if (!existsSync(cssPath)) {
    throw new Error(`KaTeX CSS nicht gefunden: ${cssPath}`)
  }

  let css = readFileSync(cssPath, 'utf8')
  const fontSrcRe = /src:url\((fonts\/([^)]+\.woff2))\)\s*format\("woff2"\)(?:,url\([^)]+\)\s*format\("[^"]+"\))*/g
  css = css.replace(fontSrcRe, (_full, _relPath: string, fileName: string) => {
    const fontPath = join(katexDir, 'fonts', fileName)
    if (!existsSync(fontPath)) {
      throw new Error(`KaTeX-Schriftart nicht gefunden: ${fontPath}`)
    }
    const b64 = readFileSync(fontPath).toString('base64')
    return `src:url(data:font/woff2;base64,${b64}) format("woff2")`
  })

  if (/url\(fonts\//i.test(css)) {
    throw new Error('KaTeX CSS enthält noch relative Font-URLs')
  }

  cache.set(katexDir, css)
  return css
}
