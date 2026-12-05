import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import {
  MAX_PAGE_TEXT_CHARS,
  SUMMARIZE_TIMEOUT_MS,
  buildSummaryPrompt,
  summarizePage,
  type ClaudeRunner
} from '../src/clipper/summarize'

describe('clipper local Claude summarizer', () => {
  it('runs claude -p via stdin with cwd=os.tmpdir(), windowsHide=true, and 45s timeout', async () => {
    expect(SUMMARIZE_TIMEOUT_MS).toBe(45_000)

    const runner = vi.fn<ClaudeRunner>(async () => ({
      stdout: '\n- Wichtiger Punkt 1\n- Wichtiger Punkt 2\n',
      stderr: ''
    }))

    const res = await summarizePage(
      {
        title: 'Artikel',
        url: 'https://example.com/article',
        pageText: 'Langer Artikelinhalt über lokales Arbeiten.'
      },
      {
        command: 'claude',
        runner
      }
    )

    expect(res).toEqual({
      ok: true,
      summary: '- Wichtiger Punkt 1\n- Wichtiger Punkt 2'
    })
    expect(runner).toHaveBeenCalledTimes(1)
    const [cmd, args, opts] = runner.mock.calls[0]
    expect(cmd).toBe('claude')
    expect(args).toEqual(['-p'])
    expect(opts.cwd).toBe(tmpdir())
    expect(opts.timeout).toBe(45_000)
    expect(opts.windowsHide).toBe(true)
    expect(opts.input).toContain('https://example.com/article')
    expect(opts.input).toContain('Langer Artikelinhalt über lokales Arbeiten.')
  })

  it('truncates oversized page text when building the prompt', () => {
    const prompt = buildSummaryPrompt({
      title: 'Huge',
      url: 'https://example.com/huge',
      pageText: 'a'.repeat(MAX_PAGE_TEXT_CHARS + 5000)
    })
    expect(prompt.length).toBeLessThan(MAX_PAGE_TEXT_CHARS + 1000)
    expect(prompt).toContain('[... gekürzt ...]')
  })

  it('returns an error when both selection and pageText are empty without calling runner', async () => {
    const runner = vi.fn<ClaudeRunner>()
    const res = await summarizePage(
      { title: 'Empty', url: 'https://example.com', pageText: '   ', selection: '' },
      { command: 'claude', runner }
    )
    expect(res.ok).toBe(false)
    expect(runner).not.toHaveBeenCalled()
  })

  it('returns a setup hint when claude is not found on PATH', async () => {
    const res = await summarizePage(
      { title: 'Test', url: 'https://example.com', pageText: 'Inhalt' },
      { findOnPath: () => null, exists: () => false, env: {} }
    )
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain('Claude CLI')
  })

  it('reports timeout and empty output errors cleanly', async () => {
    const timedOut = await summarizePage(
      { title: 'Slow', url: 'https://example.com', pageText: 'Text' },
      {
        command: 'claude',
        runner: async () => {
          throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT', killed: true })
        }
      }
    )
    expect(timedOut.ok).toBe(false)
    if (!timedOut.ok) expect(timedOut.error).toContain('45 s')

    const emptyOut = await summarizePage(
      { title: 'Quiet', url: 'https://example.com', pageText: 'Text' },
      {
        command: 'claude',
        runner: async () => ({ stdout: '   \n  ', stderr: '' })
      }
    )
    expect(emptyOut.ok).toBe(false)
  })
})
