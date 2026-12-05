import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { joinDumpBody, normalizeOpenText, splitDumpBody } from '../src/shared/dump'
import {
  buildTidyPrompt,
  CLAUDE_ARGS,
  cleanTidyOutput,
  resolveClaudeBin,
  TIDY_MAX_BUFFER,
  TIDY_TIMEOUT_MS,
  tidyOpenDump,
  type TidyRunner
} from '../src/main/dump-tidy'
import { Vault } from '../src/main/vault'

let dir: string
let vault: Vault

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hushmark-dump-tidy-'))
  vault = new Vault(dir, async (p) => rmSync(p, { recursive: true, force: true }))
  mkdirSync(join(dir, 'P'), { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const historyFiles = (id: string) => {
  const d = join(dir, '.notes', 'history', id)
  return existsSync(d) ? readdirSync(d) : []
}

describe('splitDumpBody and joinDumpBody', () => {
  it('returns entire body as open when no Erledigt heading exists', () => {
    const body = '- [ ] eins\n- [ ] zwei\n'
    expect(splitDumpBody(body)).toEqual({ open: body, done: '' })
    expect(splitDumpBody('')).toEqual({ open: '', done: '' })
  })

  it('splits losslessly at the last Erledigt heading outside code fences', () => {
    const body = '```\n## Erledigt\n```\n\n- [ ] eins\n\n## Erledigt\n\n- [x] alt\n'
    const split = splitDumpBody(body)
    expect(split.open).toBe('```\n## Erledigt\n```\n\n- [ ] eins\n\n')
    expect(split.done).toBe('## Erledigt\n\n- [x] alt\n')
    expect(split.open + split.done).toBe(body)

    const multi = '- [ ] a\n\n## Erledigt\n- [x] 1\n\n## Erledigt\n- [x] 2\n'
    const s2 = splitDumpBody(multi)
    expect(s2.done).toBe('## Erledigt\n- [x] 2\n')
    expect(s2.open + s2.done).toBe(multi)

    const fencedOnly = '- [ ] a\n\n~~~\n## Erledigt\n~~~\n'
    expect(splitDumpBody(fencedOnly)).toEqual({ open: fencedOnly, done: '' })
  })

  it('handles empty open region before Erledigt', () => {
    const body = '\n\n## Erledigt\n\n- [x] erledigt\n'
    const split = splitDumpBody(body)
    expect(split.open).toBe('\n\n')
    expect(normalizeOpenText(split.open)).toBe('')
    expect(split.done).toBe('## Erledigt\n\n- [x] erledigt\n')
  })

  it('reconstructs body with dominant CRLF and preserves done section byte-for-byte', () => {
    const done = '## Erledigt\n\n- [x] gemischtes Zeilenende\n'
    const original = `- [ ] b\r\n- [ ] a\r\n\r\n${done}`
    const rebuilt = joinDumpBody(original, '- [ ] a\n- [ ] b')
    expect(rebuilt).toBe(`- [ ] a\r\n- [ ] b\r\n\r\n${done}`)
    expect(rebuilt.endsWith(done)).toBe(true)
  })
})

describe('cleanTidyOutput and tidyOpenDump', () => {
  it('resolves claude binary with HUSHMARK_CLAUDE_BIN override', () => {
    expect(resolveClaudeBin({})).toBe('claude')
    expect(resolveClaudeBin({ HUSHMARK_CLAUDE_BIN: '  C:\\tools\\claude.exe  ' })).toBe('C:\\tools\\claude.exe')
  })

  it('strips an accidental outer markdown fence without breaking inner code blocks', () => {
    const wrapped = '```markdown\n## Arbeit\n- [ ] Bug fixen\n```'
    expect(cleanTidyOutput(wrapped, '- [ ] Bug fixen')).toEqual({
      ok: true,
      text: '## Arbeit\n- [ ] Bug fixen'
    })

    const twoBlocks = '```js\na()\n```\n\n```ts\nb()\n```'
    expect(cleanTidyOutput(twoBlocks, twoBlocks)).toEqual({
      ok: true,
      text: twoBlocks
    })
  })

  it('preserves links, inline code, math, emoji shortcodes, and nested sub-items', () => {
    const rich = [
      '- [ ] Siehe [Spezifikation](../SPEC.md) und `npm test` :rocket:',
      '  - [ ] Formel $x^2 + y^2$ prüfen',
      '  - [ ] Block $$\\int_0^1 x\\,dx$$ testen'
    ].join('\n')
    expect(cleanTidyOutput(rich, rich)).toEqual({ ok: true, text: rich })
  })

  it('strips hallucinated frontmatter and empty Erledigt, rejects Erledigt with items or empty result', () => {
    const withFm = '---\ntitle: Neu\n---\n\n- [ ] A'
    expect(cleanTidyOutput(withFm, '- [ ] A')).toEqual({ ok: true, text: '- [ ] A' })

    const withEmptyDone = '- [ ] A\n\n## Erledigt\n'
    expect(cleanTidyOutput(withEmptyDone, '- [ ] A')).toEqual({ ok: true, text: '- [ ] A' })

    const withMovedDone = '- [ ] A\n\n## Erledigt\n- [x] B'
    expect(cleanTidyOutput(withMovedDone, '- [ ] A\n- [ ] B').ok).toBe(false)

    expect(cleanTidyOutput('   \n  ', '- [ ] A').ok).toBe(false)
  })

  it('passes prompt and open markdown via stdin with exact CLI flags and runner options', async () => {
    const runner = vi.fn<TidyRunner>(async (_bin, args, stdin, options) => {
      expect(args).toEqual([...CLAUDE_ARGS])
      expect(stdin).toContain('- [ ] Milch kaufen')
      expect(options.windowsHide).toBe(true)
      expect(options.timeout).toBe(TIDY_TIMEOUT_MS)
      expect(options.maxBuffer).toBe(TIDY_MAX_BUFFER)
      return { stdout: '```markdown\n- [ ] Milch kaufen\n```', stderr: '' }
    })

    const res = await tidyOpenDump('- [ ] Milch kaufen', {
      env: { HUSHMARK_CLAUDE_BIN: 'custom-claude' },
      runner
    })
    expect(res).toEqual({ ok: true, text: '- [ ] Milch kaufen' })
    expect(runner).toHaveBeenCalledTimes(1)
    expect(runner.mock.calls[0][0]).toBe('custom-claude')
    expect(buildTidyPrompt('- [ ] Test')).toContain('- [ ] Test')
  })

  it('skips runner when open section is empty', async () => {
    const runner = vi.fn<TidyRunner>()
    expect(await tidyOpenDump('  \n\t ', { runner })).toEqual({ ok: true, text: '' })
    expect(runner).not.toHaveBeenCalled()
  })

  it('maps ENOENT, timeout, maxBuffer, abort, and stderr to clean German errors', async () => {
    const enoent: TidyRunner = async () => {
      const err = new Error('missing') as NodeJS.ErrnoException
      err.code = 'ENOENT'
      throw err
    }
    expect(await tidyOpenDump('- [ ] A', { runner: enoent })).toEqual({
      ok: false,
      error: 'Claude CLI („claude“) nicht gefunden. Bitte Claude Code installieren oder HUSHMARK_CLAUDE_BIN setzen.'
    })

    const timedOut: TidyRunner = async () => {
      const err = new Error('timeout') as NodeJS.ErrnoException & { killed?: boolean }
      err.killed = true
      throw err
    }
    expect(await tidyOpenDump('- [ ] A', { runner: timedOut })).toEqual({
      ok: false,
      error: 'Aufräumen abgebrochen (Zeitüberschreitung nach 45 s).'
    })

    const tooBig: TidyRunner = async () => {
      const err = new Error('maxBuffer') as NodeJS.ErrnoException
      err.code = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      throw err
    }
    expect(await tidyOpenDump('- [ ] A', { runner: tooBig })).toEqual({
      ok: false,
      error: 'Antwort von Claude zu groß (max. 2 MB).'
    })

    const controller = new AbortController()
    const abortRunner: TidyRunner = async (_bin, _args, _stdin, opts) => {
      controller.abort()
      const err = new Error('aborted') as NodeJS.ErrnoException & { killed?: boolean }
      err.name = 'AbortError'
      err.killed = true
      if (opts.signal?.aborted) throw err
      return { stdout: '', stderr: '' }
    }
    expect(await tidyOpenDump('- [ ] A', { signal: controller.signal, runner: abortRunner })).toEqual({
      ok: false,
      canceled: true,
      error: 'Aufräumen abgebrochen.'
    })

    const stderrRunner: TidyRunner = async () => {
      const err = new Error('exit 1') as NodeJS.ErrnoException & { stderr?: string }
      err.stderr = '  Not logged   in to Claude \n'
      throw err
    }
    expect(await tidyOpenDump('- [ ] A', { runner: stderrRunner })).toEqual({
      ok: false,
      error: 'Claude CLI fehlgeschlagen: Not logged in to Claude'
    })
  })
})

describe('Vault tidy helpers', () => {
  it('checks dump lists cleanly and rejects normal or hidden notes', () => {
    writeFileSync(join(dir, 'P', 'Dump.md'), '---\nid: D1\ndump: true\n---\n\n- [ ] eins\n')
    writeFileSync(join(dir, 'P', 'Normal.md'), '---\nid: N1\n---\n\nText\n')
    mkdirSync(join(dir, '.templates'), { recursive: true })
    writeFileSync(join(dir, '.templates', 'T.md'), '---\nid: T1\ndump: true\n---\n\n- [ ] x\n')

    expect(vault.isDumpList('P/Dump.md')).toBe(true)
    expect(vault.isDumpList('P/Normal.md')).toBe(false)
    expect(vault.isDumpList('.templates/T.md')).toBe(false)
    expect(vault.isDumpList('P/Missing.md')).toBe(false)
  })

  it('prepareDumpTidy computes sha256 baseHash and splits open vs done without touching known', () => {
    const src = '---\nid: D1\ntitle: Projekt\ndump: true\n---\n\n- [ ] eins\n\n## Erledigt\n\n- [x] fertig\n'
    writeFileSync(join(dir, 'P', 'Dump.md'), src)

    const target = vault.prepareDumpTidy('P/Dump.md')
    expect(target.path).toBe('P/Dump.md')
    expect(target.id).toBe('D1')
    expect(target.title).toBe('Projekt')
    expect(target.kind).toBe('project')
    expect(target.open).toBe('- [ ] eins\n\n')
    expect(target.done).toBe('## Erledigt\n\n- [x] fertig\n')
    expect(target.baseHash).toBe(createHash('sha256').update(src, 'utf8').digest('hex'))

    expect(() => vault.prepareDumpTidy('P/Normal.md')).toThrow()
  })

  it('applyDumpTidy verifies baseHash, takes unconditional snapshot, preserves frontmatter/Erledigt bytes, and updates known', () => {
    const head =
      '\uFEFF---\r\nid: D2\r\n# eigener Kommentar\r\nfremd: "wert"\r\nupdated: 2026-01-01T00:00:00+01:00\r\ndump: true\r\n---\r\n\r\n'
    const done = '## Erledigt\r\n\r\n- [x] alt :rocket:\r\n'
    const src = `${head}- [ ] b\r\n- [ ] a\r\n\r\n${done}`
    writeFileSync(join(dir, 'P', 'Dump.md'), src)

    // Pre-populate known and trigger a regular save snapshot first (< 5 min ago).
    vault.readNote('P/Dump.md')
    vault.appendDumpEntry('P/Dump.md', 'c')
    expect(historyFiles('D2')).toHaveLength(1)

    const prep = vault.prepareDumpTidy('P/Dump.md')
    const staleHash = '0'.repeat(64)
    expect(() =>
      vault.applyDumpTidy({ path: 'P/Dump.md', tidiedOpen: '- [ ] a', baseHash: staleHash })
    ).toThrow(/zwischenzeitlich geändert/)

    const res = vault.applyDumpTidy({
      path: 'P/Dump.md',
      tidiedOpen: '## Fokus\n- [ ] a\n- [ ] b\n- [ ] c',
      baseHash: prep.baseHash
    })

    // Unconditional snapshot taken even though appendDumpEntry just snapshotted < 5 min ago.
    expect(historyFiles('D2')).toHaveLength(2)

    const written = readFileSync(join(dir, 'P', 'Dump.md'), 'utf8')
    const expectedHead = head.replace('2026-01-01T00:00:00+01:00', res.updated)
    expect(written).toBe(`${expectedHead}## Fokus\r\n- [ ] a\r\n- [ ] b\r\n- [ ] c\r\n\r\n${done}`)
    expect(vault.changedOutside('P/Dump.md')).toBe(false)
  })
})
