// Optional local web-page summarization via `claude -p` over stdin (zero API keys).
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, extname, join } from 'node:path'

export const SUMMARIZE_TIMEOUT_MS = 45_000
export const MAX_PAGE_TEXT_CHARS = 32_000

export interface SummarizeInput {
  title: string
  url: string
  pageText?: string
  selection?: string
  note?: string
}

export type SummarizeResult = { ok: true; summary: string } | { ok: false; error: string }

export type ClaudeRunner = (
  command: string,
  args: string[],
  options: { cwd: string; timeout: number; windowsHide: boolean; input: string }
) => Promise<{ stdout: string; stderr: string }>

export interface SummarizeOptions {
  command?: string
  timeoutMs?: number
  tempDir?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  exists?: (path: string) => boolean
  findOnPath?: (cmd: string) => string | null
  runner?: ClaudeRunner
}

export const SETUP_HINT_NO_CLAUDE =
  'Claude CLI (claude) nicht gefunden. Bitte Claude Code installieren oder Zusammenfassung deaktivieren.'

function defaultFindOnPath(
  cmd: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  exists: (path: string) => boolean
): string | null {
  const pathVar = env.PATH ?? env.Path ?? ''
  const dirs = pathVar.split(delimiter).filter(Boolean)
  const exts =
    platform === 'win32'
      ? ['', ...(env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)]
      : ['']

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = ext && extname(cmd) ? join(dir, cmd) : join(dir, cmd + ext)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

function resolveClaudeCommand(opts: SummarizeOptions): string | null {
  if (opts.command?.trim()) return opts.command.trim()
  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  const exists = opts.exists ?? existsSync
  const fromPath = opts.findOnPath
    ? opts.findOnPath('claude')
    : defaultFindOnPath('claude', env, platform, exists)
  if (fromPath) return fromPath

  if (platform === 'win32') {
    const home = env.USERPROFILE || homedir()
    const fallbacks = [
      join(home, '.local', 'bin', 'claude.exe'),
      ...(env.APPDATA ? [join(env.APPDATA, 'npm', 'claude.cmd')] : []),
      ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Programs', 'claude', 'claude.exe')] : [])
    ]
    for (const p of fallbacks) {
      if (exists(p)) return p
    }
  }
  return null
}

const defaultRunner: ClaudeRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    const useCmdShim = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)
    const bin = useCmdShim ? process.env.ComSpec || 'cmd.exe' : command
    const finalArgs = useCmdShim ? ['/d', '/s', '/c', command, ...args] : args

    const child = spawn(bin, finalArgs, {
      cwd: options.cwd,
      windowsHide: options.windowsHide,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        /* ignore kill error */
      }
    }, options.timeout)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (timedOut) {
        reject(Object.assign(new Error('Claude CLI timed out'), { code: 'ETIMEDOUT', killed: true }))
        return
      }
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Claude CLI exited with code ${code ?? 'unknown'}`))
        return
      }
      resolve({ stdout, stderr })
    })

    child.stdin.on('error', () => {
      /* handled via close/error */
    })
    child.stdin.end(options.input, 'utf8')
  })

/** Builds the stdin prompt for `claude -p`, truncating oversized page text cleanly. */
export function buildSummaryPrompt(input: SummarizeInput): string {
  const parts: string[] = [
    'Fasse die folgende Webseite kurz und sachlich auf Deutsch in Markdown-Stichpunkten zusammen.',
    'Keine Einleitung, keine Meta-Kommentare, nur Fakten aus dem bereitgestellten Text.',
    '',
    `Titel: ${input.title.trim() || 'Ohne Titel'}`,
    `URL: ${input.url.trim()}`
  ]
  if (input.note?.trim()) parts.push(`Benutzernotiz: ${input.note.trim()}`)
  if (input.selection?.trim()) parts.push('', 'Ausgewählter Text:', input.selection.trim())
  const rawBody = input.pageText?.trim() ?? ''
  if (rawBody) {
    const truncated =
      rawBody.length > MAX_PAGE_TEXT_CHARS
        ? `${rawBody.slice(0, MAX_PAGE_TEXT_CHARS)}\n\n[... gekürzt ...]`
        : rawBody
    parts.push('', 'Seitentext:', truncated)
  }
  return parts.join('\n')
}

/** Runs local `claude -p` via stdin in `os.tmpdir()` and returns the trimmed summary. */
export async function summarizePage(input: SummarizeInput, opts: SummarizeOptions = {}): Promise<SummarizeResult> {
  if (!input.selection?.trim() && !input.pageText?.trim()) {
    return { ok: false, error: 'Kein Seitentext zum Zusammenfassen vorhanden.' }
  }
  const command = resolveClaudeCommand(opts)
  if (!command) return { ok: false, error: SETUP_HINT_NO_CLAUDE }

  const runner = opts.runner ?? defaultRunner
  const timeout = opts.timeoutMs ?? SUMMARIZE_TIMEOUT_MS
  const cwd = opts.tempDir ?? tmpdir()
  const prompt = buildSummaryPrompt(input)

  try {
    const { stdout } = await runner(command, ['-p'], {
      cwd,
      timeout,
      windowsHide: true,
      input: prompt
    })
    const summary = stdout.trim()
    if (!summary) return { ok: false, error: 'Claude hat keine Zusammenfassung zurückgegeben.' }
    return { ok: true, summary }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    const killed = (err as { killed?: boolean } | undefined)?.killed
    if (code === 'ETIMEDOUT' || killed) {
      return { ok: false, error: 'Claude-Zusammenfassung hat das Zeitlimit (45 s) überschritten.' }
    }
    if (code === 'ENOENT') return { ok: false, error: SETUP_HINT_NO_CLAUDE }
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `Claude-Zusammenfassung fehlgeschlagen: ${msg}` }
  }
}
