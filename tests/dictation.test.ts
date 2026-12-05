import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfigStore } from '../src/main/config'
import {
  cleanTranscript,
  DICTATION_TIMEOUT_MS,
  MAX_AUDIO_BYTES,
  SETUP_HINT_NO_COMMAND,
  SETUP_HINT_NO_MODEL,
  transcribeAudio,
  type ExecRunner
} from '../src/main/dictation'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-dictation-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('ConfigStore dictation normalization', () => {
  it('omits dictation when missing or malformed and keeps valid fields', () => {
    const empty = new ConfigStore(join(dir, 'c1'), 'D:/v').data
    expect(empty.dictation).toBeUndefined()

    const badDir = join(dir, 'c2')
    mkdirSync(badDir, { recursive: true })
    writeFileSync(join(badDir, 'config.json'), JSON.stringify({ vaultPath: 'D:/v', dictation: 'broken' }))
    expect(new ConfigStore(badDir, 'D:/v').data.dictation).toBeUndefined()

    const goodDir = join(dir, 'c3')
    mkdirSync(goodDir, { recursive: true })
    writeFileSync(
      join(goodDir, 'config.json'),
      JSON.stringify({
        vaultPath: 'D:/v',
        dictation: {
          command: ' whisper-cli.exe ',
          modelPath: 'C:/models/ggml-base.bin',
          language: 'de',
          argsTemplate: ['-m', '{model}', '-f', '{file}', 42]
        }
      })
    )
    expect(new ConfigStore(goodDir, 'D:/v').data.dictation).toEqual({
      command: 'whisper-cli.exe',
      modelPath: 'C:/models/ggml-base.bin',
      language: 'de',
      argsTemplate: ['-m', '{model}', '-f', '{file}']
    })
  })
})

describe('cleanTranscript', () => {
  it('collapses lines, removes Whisper timestamps and blank markers', () => {
    expect(cleanTranscript('  [00:00.000 --> 00:02.100]  Hallo\n  Welt  \n')).toBe('Hallo Welt')
    expect(cleanTranscript('[BLANK_AUDIO]')).toBe('')
    expect(cleanTranscript('  (silence)  ')).toBe('')
  })
})

describe('transcribeAudio', () => {
  const sampleWav = new Uint8Array(64).fill(1)

  it('rejects empty or oversized audio without running an external process', async () => {
    const runner = vi.fn<ExecRunner>()
    expect(await transcribeAudio(new Uint8Array(0), { tempDir: dir }, runner)).toEqual({
      ok: false,
      error: 'Keine Aufnahme vorhanden.'
    })
    expect(await transcribeAudio(new Uint8Array(MAX_AUDIO_BYTES + 1), { tempDir: dir }, runner)).toEqual({
      ok: false,
      error: 'Aufnahme zu groß (max. 10 MB).'
    })
    expect(runner).not.toHaveBeenCalled()
  })

  it('returns a clear German setup hint when no local recognizer is installed', async () => {
    const runner = vi.fn<ExecRunner>()
    const res = await transcribeAudio(
      sampleWav,
      { tempDir: dir, findOnPath: () => null, exists: () => false, env: {} },
      runner
    )
    expect(res).toEqual({ ok: false, error: SETUP_HINT_NO_COMMAND })
    expect(runner).not.toHaveBeenCalled()
    expect(readdirSync(dir)).toEqual([])
  })

  it('auto-detects whisper-cli and model in %LOCALAPPDATA%\\whisper, runs with windowsHide and 30s timeout, and cleans temp WAV', async () => {
    const localAppData = join(dir, 'localappdata')
    const whisperDir = join(localAppData, 'whisper')
    mkdirSync(whisperDir, { recursive: true })
    const modelFile = join(whisperDir, 'ggml-base.bin')
    writeFileSync(modelFile, 'model')
    const tmp = join(dir, 'tmp')
    mkdirSync(tmp, { recursive: true })

    let seenWavPath = ''
    let existedDuringRun = false
    const runner = vi.fn<ExecRunner>(async (_cmd, args) => {
      seenWavPath = args[args.indexOf('-f') + 1]
      existedDuringRun = existsSync(seenWavPath)
      return { stdout: '  Milch und Brot kaufen \n', stderr: '' }
    })

    const res = await transcribeAudio(
      sampleWav,
      {
        tempDir: tmp,
        env: { LOCALAPPDATA: localAppData },
        findOnPath: (name) => (name === 'whisper-cli' ? 'C:\\tools\\whisper-cli.exe' : null)
      },
      runner
    )

    expect(res).toEqual({ ok: true, text: 'Milch und Brot kaufen' })
    expect(existedDuringRun).toBe(true)
    expect(seenWavPath.startsWith(tmp)).toBe(true)
    expect(existsSync(seenWavPath)).toBe(false)
    expect(runner).toHaveBeenCalledWith(
      'C:\\tools\\whisper-cli.exe',
      ['-m', modelFile, '-f', seenWavPath, '-nt', '-np', '-l', 'de'],
      { timeout: DICTATION_TIMEOUT_MS, windowsHide: true }
    )
  })

  it('prefers HUSHMARK_WHISPER_MODEL and ~/.cache/whisper/ when explicit modelPath is omitted', async () => {
    const envModel = join(dir, 'custom.bin')
    writeFileSync(envModel, 'model')
    const tmp = join(dir, 'tmp')
    mkdirSync(tmp, { recursive: true })

    const runner = vi.fn<ExecRunner>(async () => ({ stdout: 'Test', stderr: '' }))
    await transcribeAudio(
      sampleWav,
      {
        tempDir: tmp,
        env: { HUSHMARK_WHISPER_MODEL: envModel },
        findOnPath: (name) => (name === 'whisper-cli' ? 'whisper-cli' : null)
      },
      runner
    )
    expect(runner.mock.calls[0][1][1]).toBe(envModel)

    // Fallback to ~/.cache/whisper/
    const home = join(dir, 'home')
    const cacheDir = join(home, '.cache', 'whisper')
    mkdirSync(cacheDir, { recursive: true })
    const cacheModel = join(cacheDir, 'ggml-small.bin')
    writeFileSync(cacheModel, 'model')

    await transcribeAudio(
      sampleWav,
      {
        tempDir: tmp,
        homeDir: home,
        env: {},
        findOnPath: (name) => (name === 'whisper-cli' ? 'whisper-cli' : null)
      },
      runner
    )
    expect(runner.mock.calls[1][1][1]).toBe(cacheModel)
  })

  it('returns model setup hint when whisper-cli is found but no model exists', async () => {
    const runner = vi.fn<ExecRunner>()
    const res = await transcribeAudio(
      sampleWav,
      {
        tempDir: dir,
        homeDir: join(dir, 'nohome'),
        env: {},
        findOnPath: (name) => (name === 'whisper-cli' ? 'whisper-cli' : null)
      },
      runner
    )
    expect(res).toEqual({ ok: false, error: SETUP_HINT_NO_MODEL })
    expect(runner).not.toHaveBeenCalled()
  })

  it('supports OpenAI whisper CLI without a ggml file and reads generated txt output', async () => {
    const tmp = join(dir, 'tmp')
    mkdirSync(tmp, { recursive: true })

    const runner = vi.fn<ExecRunner>(async (_cmd, args) => {
      const wavPath = args[args.length - 1]
      const txtPath = join(tmp, basename(wavPath, '.wav') + '.txt')
      writeFileSync(txtPath, 'Notiz per Sprache\n', 'utf8')
      return { stdout: '[00:00.000 --> 00:01.500]  Notiz per Sprache\n', stderr: '' }
    })

    const res = await transcribeAudio(
      sampleWav,
      {
        tempDir: tmp,
        env: {},
        findOnPath: (name) => (name === 'whisper' ? 'C:\\Python\\Scripts\\whisper.exe' : null)
      },
      runner
    )

    expect(res).toEqual({ ok: true, text: 'Notiz per Sprache' })
    expect(readdirSync(tmp)).toEqual([])
  })

  it('supports custom argsTemplate placeholders and cleans temp WAV even when runner throws', async () => {
    const tmp = join(dir, 'tmp')
    mkdirSync(tmp, { recursive: true })

    const runner = vi.fn<ExecRunner>(async () => {
      const err = new Error('boom') as Error & { killed?: boolean; code?: string }
      err.killed = true
      throw err
    })

    const res = await transcribeAudio(
      sampleWav,
      {
        tempDir: tmp,
        command: 'custom-stt',
        modelPath: 'M:/model.bin',
        language: 'en',
        argsTemplate: ['--model', '{model}', '--lang', '{language}', '--input', '{file}']
      },
      runner
    )

    expect(res).toEqual({ ok: false, error: 'Diktat abgebrochen (Zeitüberschreitung).' })
    const passedArgs = runner.mock.calls[0][1]
    expect(passedArgs.slice(0, 5)).toEqual(['--model', 'M:/model.bin', '--lang', 'en', '--input'])
    expect(passedArgs[5].startsWith(tmp)).toBe(true)
    expect(readdirSync(tmp)).toEqual([])
  })

  it('maps ENOENT from runner to the setup hint and empty output to Keine Sprache erkannt', async () => {
    const tmp = join(dir, 'tmp')
    mkdirSync(tmp, { recursive: true })

    const enoentRunner: ExecRunner = async () => {
      const err = new Error('not found') as NodeJS.ErrnoException
      err.code = 'ENOENT'
      throw err
    }
    expect(
      await transcribeAudio(sampleWav, { tempDir: tmp, command: 'missing-cmd', argsTemplate: ['{file}'] }, enoentRunner)
    ).toEqual({ ok: false, error: SETUP_HINT_NO_COMMAND })

    const emptyRunner: ExecRunner = async () => ({ stdout: ' [BLANK_AUDIO] ', stderr: '' })
    expect(
      await transcribeAudio(sampleWav, { tempDir: tmp, command: 'ok-cmd', argsTemplate: ['{file}'] }, emptyRunner)
    ).toEqual({ ok: false, error: 'Keine Sprache erkannt.' })
    expect(readdirSync(tmp)).toEqual([])
  })

  it('ignores .cmd and .bat shims on Windows PATH and falls back to resolveModelPath in argsTemplate', async () => {
    const binDir = join(dir, 'bin')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'whisper-cli.cmd'), '@echo off')
    writeFileSync(join(binDir, 'whisper-cli.bat'), '@echo off')

    const localAppData = join(dir, 'local')
    const whisperDir = join(localAppData, 'whisper')
    mkdirSync(whisperDir, { recursive: true })
    const modelFile = join(whisperDir, 'ggml-base.bin')
    writeFileSync(modelFile, 'model')

    const tmp = join(dir, 'tmp')
    mkdirSync(tmp, { recursive: true })

    // Only .cmd and .bat exist on PATH -> ignored (returns setup hint instead of EINVAL)
    const runner = vi.fn<ExecRunner>(async () => ({ stdout: 'Hallo', stderr: '' }))
    expect(
      await transcribeAudio(
        sampleWav,
        {
          tempDir: tmp,
          platform: 'win32',
          homeDir: join(dir, 'empty-home'),
          env: { PATH: binDir, PATHEXT: '.CMD;.BAT;.EXE', LOCALAPPDATA: localAppData }
        },
        runner
      )
    ).toEqual({ ok: false, error: SETUP_HINT_NO_COMMAND })
    expect(runner).not.toHaveBeenCalled()

    // argsTemplate {model} resolves via %LOCALAPPDATA%\whisper when modelPath/env are unset
    const res = await transcribeAudio(
      sampleWav,
      {
        tempDir: tmp,
        command: 'custom-stt',
        argsTemplate: ['-m', '{model}', '-f', '{file}'],
        env: { LOCALAPPDATA: localAppData }
      },
      runner
    )
    expect(res).toEqual({ ok: true, text: 'Hallo' })
    expect(runner.mock.calls[0][1].slice(0, 2)).toEqual(['-m', modelFile])
  })
})
