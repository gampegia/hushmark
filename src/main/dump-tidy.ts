// Local AI tidy-up for dump lists via the user's local `claude` CLI (no API key in app).
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { normalizeOpenText, splitDumpBody } from '../shared/dump'
import { parseNote, splitFrontmatter } from './frontmatter'

export const TIDY_TIMEOUT_MS = 45_000
export const TIDY_MAX_BUFFER = 2 * 1024 * 1024
export const CLAUDE_ARGS = ['-p', '--no-session-persistence', '--tools', '', '--output-format', 'text'] as const

export interface TidyRunnerOptions {
  timeout: number
  maxBuffer: number
  windowsHide: boolean
  cwd?: string
  signal?: AbortSignal
}

export interface TidyRunnerOutput {
  stdout: string
  stderr: string
}

export type TidyRunner = (
  bin: string,
  args: string[],
  stdin: string,
  options: TidyRunnerOptions
) => Promise<TidyRunnerOutput>

export interface TidyOpenOptions {
  bin?: string
  cwd?: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  timeoutMs?: number
  maxBuffer?: number
  runner?: TidyRunner
}

export type TidyRunResult =
  | { ok: true; text: string }
  | { ok: false; canceled?: boolean; error: string }

export function resolveClaudeBin(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.HUSHMARK_CLAUDE_BIN?.trim()
  return override || 'claude'
}

export const defaultTidyRunner: TidyRunner = (bin, args, stdin, options) =>
  new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      const err = new Error('Aborted')
      err.name = 'AbortError'
      reject(err)
      return
    }
    const child = execFile(
      bin,
      args,
      {
        cwd: options.cwd ?? tmpdir(),
        windowsHide: options.windowsHide,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        signal: options.signal,
        encoding: 'utf8'
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as NodeJS.ErrnoException & { stderr?: string; killed?: boolean }
          if (stderr && !enriched.stderr) enriched.stderr = stderr
          reject(enriched)
          return
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '' })
      }
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(stdin)
  })

/** Builds the stdin prompt for tidying the open section of a dump list. */
export function buildTidyPrompt(openMarkdown: string): string {
  return [
    'Du räumst den offenen Bereich einer Hushmark-Dump-Liste (Markdown) auf.',
    'Regeln:',
    '- Gib ausschließlich das aufgeräumte Markdown zurück, ohne Einleitung, Kommentar oder äußeren Code-Zaun (kein ```markdown).',
    '- Erfinde niemals neue Aufgaben und entferne keine Aufgaben (nur eindeutige Duplikate zusammenführen).',
    '- Behalte die Sprache der Einträge bei.',
    '- Füge KEIN YAML-Frontmatter (---) und KEINE Überschrift "## Erledigt" hinzu.',
    '- Behalte alle Markdown-Links ([...](...)), Wiki-Links, Inline-Code (`...`), Codeblöcke, Formeln ($...$, $$...$$), Emoji-Shortcodes (:name:), Markierungen (==...==) und verschachtelte Unterpunkte exakt bei.',
    '- Halte offene Aufgaben als `- [ ] ...` und ordne oder gruppiere zusammengehörige Punkte ruhig mit `##`-Überschriften nur dort, wo es der Übersicht hilft.',
    '',
    'Eingabe:',
    '<<<HUSHMARK_OPEN_LIST>>>',
    openMarkdown,
    '<<<END_HUSHMARK_OPEN_LIST>>>'
  ].join('\n')
}

/**
 * Removes an accidental outer markdown/text fence only when the opening fence stays open until
 * the final line, so multiple inner code blocks are never broken.
 */
function stripOuterFence(text: string): string {
  const lines = text.split('\n')
  if (lines.length < 2) return text
  const openMatch = /^[ \t]*(`{3,}|~{3,})[ \t]*(?:markdown|md|text|txt)?[ \t]*$/i.exec(lines[0])
  if (!openMatch) return text
  const fenceChar = openMatch[1][0]
  const fenceLen = openMatch[1].length
  const closeRe = new RegExp(`^[ \\t]*${fenceChar === '`' ? '`' : '~'}{${fenceLen},}[ \\t]*$`)
  for (let i = 1; i < lines.length - 1; i++) {
    if (closeRe.test(lines[i])) return text
  }
  if (!closeRe.test(lines[lines.length - 1])) return text
  return lines.slice(1, -1).join('\n')
}

/**
 * Normalizes Claude stdout into clean open-section markdown, stripping accidental outer fences
 * and guarding against hallucinated frontmatter or `## Erledigt` sections.
 */
export function cleanTidyOutput(raw: string, beforeOpen: string): { ok: true; text: string } | { ok: false; error: string } {
  let cleaned = normalizeOpenText(stripOuterFence(normalizeOpenText(raw)))

  if (!parseNote(beforeOpen).hadFrontmatter && parseNote(cleaned).hadFrontmatter) {
    cleaned = normalizeOpenText(splitFrontmatter(cleaned).body)
  }

  while (true) {
    const split = splitDumpBody(cleaned)
    if (split.done === '') break
    const afterHeading = split.done.replace(/^##[ \t]+Erledigt[ \t]*#*[ \t]*(?:\r?\n|$)/, '').trim()
    if (afterHeading !== '') {
      return { ok: false, error: 'Claude hat unerlaubt einen „Erledigt“-Abschnitt hinzugefügt.' }
    }
    cleaned = normalizeOpenText(split.open)
  }

  if (beforeOpen.trim() !== '' && cleaned.trim() === '') {
    return { ok: false, error: 'Claude hat eine leere Antwort geliefert.' }
  }

  return { ok: true, text: cleaned }
}

function summarizeStderr(stderr: string | undefined): string {
  const clean = (stderr ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > 240 ? clean.slice(0, 237) + '…' : clean
}

export async function tidyOpenDump(openMarkdown: string, opts: TidyOpenOptions = {}): Promise<TidyRunResult> {
  const beforeOpen = normalizeOpenText(openMarkdown)
  if (beforeOpen.trim() === '') return { ok: true, text: '' }

  const bin = opts.bin?.trim() || resolveClaudeBin(opts.env)
  const runner = opts.runner ?? defaultTidyRunner
  const timeout = opts.timeoutMs ?? TIDY_TIMEOUT_MS
  const maxBuffer = opts.maxBuffer ?? TIDY_MAX_BUFFER
  const stdin = buildTidyPrompt(beforeOpen)

  try {
    const { stdout } = await runner(bin, [...CLAUDE_ARGS], stdin, {
      cwd: opts.cwd ?? tmpdir(),
      timeout,
      maxBuffer,
      windowsHide: true,
      signal: opts.signal
    })
    return cleanTidyOutput(stdout, beforeOpen)
  } catch (err) {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; stderr?: string }) | null
    if (opts.signal?.aborted || e?.name === 'AbortError' || e?.code === 'ABORT_ERR') {
      return { ok: false, canceled: true, error: 'Aufräumen abgebrochen.' }
    }
    if (e?.code === 'ENOENT') {
      return {
        ok: false,
        error: 'Claude CLI („claude“) nicht gefunden. Bitte Claude Code installieren oder HUSHMARK_CLAUDE_BIN setzen.'
      }
    }
    if (e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      return { ok: false, error: 'Antwort von Claude zu groß (max. 2 MB).' }
    }
    if (e?.killed || e?.code === 'ETIMEDOUT') {
      return { ok: false, error: 'Aufräumen abgebrochen (Zeitüberschreitung nach 45 s).' }
    }
    const detail = summarizeStderr(e?.stderr)
    return {
      ok: false,
      error: detail ? `Claude CLI fehlgeschlagen: ${detail}` : 'Claude CLI fehlgeschlagen.'
    }
  }
}
