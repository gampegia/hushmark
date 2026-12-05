// Offline Mermaid diagram pre-rendering for HTML and PDF export.
// Collects Mermaid blocks using export-html's exact lexer and renders SVGs in a locked-down hidden window.
import type { Token, Tokens } from 'marked'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { NoteData } from '../shared/api'
import { isMermaidLanguage, sanitizeMermaidSvg } from '../shared/mermaid'
import { lexExportMarkdown } from './export-html'

export interface RenderMermaidOptions {
  timeoutMs?: number
  scriptPath?: string
}

const MERMAID_PARTITION = 'hushmark-mermaid-export'
const BASE_TIMEOUT_MS = 15_000
const FONT_FAMILY = "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"

let renderQueue: Promise<unknown> = Promise.resolve()
let renderRunCounter = 0

function isSameFileUrl(url: string, targetPath: string): boolean {
  if (!url.startsWith('file:')) return false
  try {
    const filePath = fileURLToPath(url)
    return process.platform === 'win32'
      ? filePath.toLowerCase() === targetPath.toLowerCase()
      : filePath === targetPath
  } catch {
    return false
  }
}

export function resolveMermaidScriptPath(): string {
  const resPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resPath) {
    const packaged = join(resPath, 'mermaid', 'mermaid.min.js')
    if (existsSync(packaged)) return realpathSync(packaged)
  }
  const local = join(__dirname, '../../node_modules/mermaid/dist/mermaid.min.js')
  if (existsSync(local)) return realpathSync(local)
  throw new Error(`Mermaid-Skript nicht gefunden: ${local}`)
}

function collectFromTokens(tokens: Token[], seen: Set<string>, out: string[]): void {
  for (const rawTok of tokens) {
    const t = rawTok as Tokens.Generic
    if (t.type === 'code') {
      const tag = String(t.lang ?? '').match(/^\S+/)?.[0] ?? ''
      if (isMermaidLanguage(tag)) {
        const clean = String(t.text ?? '').replace(/\n$/, '')
        if (clean.trim() !== '' && !seen.has(clean)) {
          seen.add(clean)
          out.push(clean)
        }
      }
    }
    if (t.type === 'footnoteGroup' && !t.itemText && Array.isArray(t.defs)) {
      for (const def of t.defs as { tokens?: Token[] }[]) {
        if (Array.isArray(def.tokens)) collectFromTokens(def.tokens, seen, out)
      }
    }
    if (Array.isArray(t.tokens)) collectFromTokens(t.tokens as Token[], seen, out)
    if (Array.isArray(t.items)) {
      for (const item of t.items as Tokens.ListItem[]) collectFromTokens(item.tokens, seen, out)
    }
  }
}

/** Collects unique non-empty Mermaid code block sources using `export-html` fence rules. */
export function collectMermaidBlocks(markdown: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  collectFromTokens(lexExportMarkdown(markdown), seen, out)
  return out
}

/** Collects unique non-empty Mermaid code block sources across a folder's notes. */
export function collectMermaidBlocksFromNotes(notes: readonly NoteData[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const note of notes) {
    for (const block of collectMermaidBlocks(note.body)) {
      if (!seen.has(block)) {
        seen.add(block)
        out.push(block)
      }
    }
  }
  return out
}

function buildRenderScript(sources: readonly string[], runId: number): string {
  return `(async (items, fontFamily, runId) => {
  if (!globalThis.mermaid || typeof globalThis.mermaid.render !== 'function') {
    throw new Error('Mermaid runtime unavailable');
  }
  globalThis.mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    htmlLabels: false,
    suppressErrorRendering: true,
    secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels'],
    flowchart: { htmlLabels: false },
    theme: 'default',
    fontFamily
  });
  const out = [];
  for (let i = 0; i < items.length; i++) {
    try {
      const res = await globalThis.mermaid.render('mermaid-exp-' + runId + '-' + i, items[i]);
      out.push(res && typeof res.svg === 'string' ? res.svg : null);
    } catch {
      out.push(null);
    }
  }
  return out;
})(${JSON.stringify(sources)}, ${JSON.stringify(FONT_FAMILY)}, ${runId})`
}

async function runRenderWindow(uniqueSources: readonly string[], opts: RenderMermaidOptions): Promise<Map<string, string>> {
  const { BrowserWindow, session } = await import('electron')
  const rawScriptPath = opts.scriptPath ?? resolveMermaidScriptPath()
  if (!existsSync(rawScriptPath)) {
    throw new Error(`Mermaid-Skript nicht gefunden: ${rawScriptPath}`)
  }
  const scriptPath = realpathSync(rawScriptPath)
  const timeoutMs = opts.timeoutMs ?? Math.min(45_000, Math.max(BASE_TIMEOUT_MS, uniqueSources.length * 1500))

  const tmpDir = realpathSync(mkdtempSync(join(tmpdir(), 'hushmark-mermaid-')))
  const tmpHtml = join(tmpDir, 'mermaid.html')
  const runnerHtml = `<!doctype html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src file:; style-src 'unsafe-inline';">
<script src="${pathToFileURL(scriptPath).href}"></script>
</head>
<body></body>
</html>
`
  writeFileSync(tmpHtml, runnerHtml, 'utf8')

  const exportSession = session.fromPartition(MERMAID_PARTITION, { cache: false })
  exportSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isSameFileUrl(details.url, tmpHtml) || isSameFileUrl(details.url, scriptPath)
    callback(allowed ? {} : { cancel: true })
  })

  let w: InstanceType<typeof BrowserWindow> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    w = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      width: 1280,
      height: 900,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: exportSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webgl: false,
        plugins: false,
        spellcheck: false
      }
    })

    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e, url) => {
      if (!isSameFileUrl(url, tmpHtml)) e.preventDefault()
    })

    const runId = ++renderRunCounter
    const renderWork = async (): Promise<unknown> => {
      await w!.loadFile(tmpHtml)
      return await w!.webContents.executeJavaScript(buildRenderScript(uniqueSources, runId), false)
    }

    const work = renderWork()
    work.catch(() => undefined)
    const rawResults = await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Zeitüberschreitung beim Rendern von Mermaid-Diagrammen')), timeoutMs)
      })
    ])

    const svgs = new Map<string, string>()
    if (Array.isArray(rawResults)) {
      for (let i = 0; i < uniqueSources.length; i++) {
        const raw = rawResults[i]
        if (typeof raw !== 'string') continue
        const clean = sanitizeMermaidSvg(raw)
        if (clean) svgs.set(uniqueSources[i], clean)
      }
    }
    return svgs
  } finally {
    if (timer) clearTimeout(timer)
    exportSession.webRequest.onBeforeRequest(null)
    if (w && !w.isDestroyed()) w.destroy()
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

/**
 * Renders Mermaid diagram sources into sanitized light-mode SVGs using a locked-down hidden window.
 * Returns an empty Map without creating any window when `sources` has no non-empty diagrams.
 */
export async function renderMermaidSvgs(
  sources: readonly string[],
  opts: RenderMermaidOptions = {}
): Promise<Map<string, string>> {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const s of sources) {
    if (s.trim() !== '' && !seen.has(s)) {
      seen.add(s)
      unique.push(s)
    }
  }
  if (unique.length === 0) return new Map()

  const task = renderQueue.then(
    () => runRenderWindow(unique, opts),
    () => runRenderWindow(unique, opts)
  )
  renderQueue = task.catch(() => undefined)
  return task
}
