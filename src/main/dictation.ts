// Local speech-to-text for Quick Capture: no API keys, no network, no ffmpeg.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, extname, join } from 'node:path'
import type { DictationConfig, TranscribeResult } from '../shared/api'

export const MAX_AUDIO_BYTES = 10 * 1024 * 1024
export const DICTATION_TIMEOUT_MS = 30_000
export const DEFAULT_LANGUAGE = 'de'

export const SETUP_HINT_NO_COMMAND =
  'Kein lokaler Spracherkenner (whisper-cli / whisper) gefunden. Einrichtung in config.json oder PATH.'
export const SETUP_HINT_NO_MODEL =
  'Kein Whisper-Modell gefunden (modelPath, HUSHMARK_WHISPER_MODEL oder %LOCALAPPDATA%\\whisper).'

const KNOWN_GGML_MODELS = [
  'ggml-large-v3-turbo.bin',
  'ggml-medium.bin',
  'ggml-small.bin',
  'ggml-base.bin',
  'ggml-tiny.bin'
]

export interface RunnerResult {
  stdout: string
  stderr: string
}

export type ExecRunner = (
  command: string,
  args: string[],
  options: { timeout: number; windowsHide: boolean }
) => Promise<RunnerResult>

export interface TranscribeOptions extends DictationConfig {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  homeDir?: string
  tempDir?: string
  exists?: (path: string) => boolean
  findOnPath?: (cmd: string) => string | null
}

const defaultRunner: ExecRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { ...options, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(error)
          return
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '' })
      }
    )
  })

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
      ? [
          '',
          ...(env.PATHEXT ?? '.EXE;.COM')
            .split(';')
            .filter((e) => e && !/^\.(?:cmd|bat)$/i.test(e))
        ]
      : ['']

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = ext && extname(cmd) ? join(dir, cmd) : join(dir, cmd + ext)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

function findModelInDir(dir: string, exists: (path: string) => boolean): string | null {
  for (const name of KNOWN_GGML_MODELS) {
    const candidate = join(dir, name)
    if (exists(candidate)) return candidate
  }
  try {
    const entries = readdirSync(dir)
    const ggml = entries.find((f) => /^ggml-.*\.(?:bin|gguf)$/i.test(f))
    if (ggml) return join(dir, ggml)
    const anyModel = entries.find((f) => /\.(?:bin|gguf)$/i.test(f))
    if (anyModel) return join(dir, anyModel)
  } catch {
    /* directory missing or unreadable */
  }
  return null
}

function resolveModelPath(
  opts: TranscribeOptions,
  env: NodeJS.ProcessEnv,
  home: string,
  exists: (path: string) => boolean
): string | null {
  if (opts.modelPath) return exists(opts.modelPath) ? opts.modelPath : null
  const envModel = env.HUSHMARK_WHISPER_MODEL?.trim()
  if (envModel && exists(envModel)) return envModel

  const candidates: string[] = []
  if (env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'whisper'))
  candidates.push(join(home, '.cache', 'whisper'))

  for (const dir of candidates) {
    const hit = findModelInDir(dir, exists)
    if (hit) return hit
  }
  return null
}

function resolveCommand(
  opts: TranscribeOptions,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  exists: (path: string) => boolean,
  findOnPath: (cmd: string) => string | null
): { command: string; kind: 'whisper-cli' | 'whisper' | 'custom' } | null {
  if (opts.command) {
    const base = basename(opts.command, extname(opts.command)).toLowerCase()
    const kind = opts.argsTemplate?.length
      ? 'custom'
      : base === 'whisper'
        ? 'whisper'
        : 'whisper-cli'
    return { command: opts.command, kind }
  }

  const cli = findOnPath('whisper-cli')
  if (cli) return { command: cli, kind: 'whisper-cli' }
  if (platform === 'win32' && env.LOCALAPPDATA) {
    const localCli = join(env.LOCALAPPDATA, 'whisper', 'whisper-cli.exe')
    if (exists(localCli)) return { command: localCli, kind: 'whisper-cli' }
  }

  const pyWhisper = findOnPath('whisper')
  if (pyWhisper) return { command: pyWhisper, kind: 'whisper' }

  return null
}

function buildArgsFromTemplate(
  template: string[],
  vars: { file: string; model: string; language: string; outDir: string }
): string[] {
  let hasFile = false
  const out = template.map((part) => {
    if (part.includes('{file}') || part.includes('{wav}')) hasFile = true
    return part
      .replace(/\{file\}/g, vars.file)
      .replace(/\{wav\}/g, vars.file)
      .replace(/\{model\}/g, vars.model)
      .replace(/\{language\}/g, vars.language)
      .replace(/\{outDir\}/g, vars.outDir)
  })
  if (!hasFile) out.push(vars.file)
  return out
}

/** Normalize recognizer stdout/file output to a single line for Quick Capture. */
export function cleanTranscript(raw: string): string {
  return raw
    .replace(/\[\d{2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->\s*\d{2}:\d{2}(?::\d{2})?[.,]\d{3}\]\s*/g, ' ')
    .replace(/\[BLANK_AUDIO\]|\(silence\)|\[Pause\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function safeUnlink(filePath: string): void {
  try {
    unlinkSync(filePath)
  } catch {
    /* already removed or never created */
  }
}

export async function transcribeAudio(
  wav: Uint8Array,
  opts: TranscribeOptions = {},
  runner: ExecRunner = defaultRunner
): Promise<TranscribeResult> {
  if (wav.byteLength === 0) return { ok: false, error: 'Keine Aufnahme vorhanden.' }
  if (wav.byteLength > MAX_AUDIO_BYTES) return { ok: false, error: 'Aufnahme zu groß (max. 10 MB).' }

  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  const home = opts.homeDir ?? homedir()
  const tempDir = opts.tempDir ?? tmpdir()
  const exists = opts.exists ?? existsSync
  const findOnPath = opts.findOnPath ?? ((cmd: string) => defaultFindOnPath(cmd, env, platform, exists))

  const resolved = resolveCommand(opts, env, platform, exists, findOnPath)
  if (!resolved) return { ok: false, error: SETUP_HINT_NO_COMMAND }

  const language = opts.language?.trim() || DEFAULT_LANGUAGE
  let args: string[]
  let txtPath: string | null = null

  if (resolved.kind === 'custom' && opts.argsTemplate?.length) {
    // Wait to build until wavPath is generated below
    args = []
  } else if (resolved.kind === 'whisper-cli') {
    const model = resolveModelPath(opts, env, home, exists)
    if (!model) return { ok: false, error: SETUP_HINT_NO_MODEL }
    args = ['-m', model]
  } else {
    args = []
  }

  const wavPath = join(tempDir, `hushmark-dictation-${randomUUID()}.wav`)
  if (resolved.kind === 'custom' && opts.argsTemplate?.length) {
    args = buildArgsFromTemplate(opts.argsTemplate, {
      file: wavPath,
      model: opts.modelPath ?? env.HUSHMARK_WHISPER_MODEL ?? resolveModelPath(opts, env, home, exists) ?? '',
      language,
      outDir: tempDir
    })
  } else if (resolved.kind === 'whisper-cli') {
    args.push('-f', wavPath, '-nt', '-np', '-l', language)
  } else {
    if (opts.modelPath) args.push('--model', opts.modelPath)
    args.push('--language', language, '--output_format', 'txt', '--output_dir', tempDir, wavPath)
    txtPath = join(tempDir, basename(wavPath, '.wav') + '.txt')
  }

  try {
    writeFileSync(wavPath, wav)
    const { stdout } = await runner(resolved.command, args, {
      timeout: DICTATION_TIMEOUT_MS,
      windowsHide: true
    })
    let raw = stdout
    if (txtPath && exists(txtPath)) {
      raw = readFileSync(txtPath, 'utf8')
    }
    const text = cleanTranscript(raw)
    if (!text) return { ok: false, error: 'Keine Sprache erkannt.' }
    return { ok: true, text }
  } catch (err) {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null
    if (e?.code === 'ENOENT') return { ok: false, error: SETUP_HINT_NO_COMMAND }
    if (e?.killed || e?.code === 'ETIMEDOUT') {
      return { ok: false, error: 'Diktat abgebrochen (Zeitüberschreitung).' }
    }
    console.warn('Diktat fehlgeschlagen:', err)
    return { ok: false, error: 'Diktat fehlgeschlagen.' }
  } finally {
    safeUnlink(wavPath)
    if (txtPath) safeUnlink(txtPath)
  }
}
