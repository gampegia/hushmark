import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TAB_APPEND_TIMEOUT, TabAppendBridge } from '../src/main/tab-append'

describe('TabAppendBridge', () => {
  let sent: { id: number; path: string; text: string }[]
  let log: ReturnType<typeof vi.fn<(msg: string) => void>>
  let ready: boolean
  let bridge: TabAppendBridge

  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    log = vi.fn()
    ready = true
    bridge = new TabAppendBridge(
      (id, path, text) => {
        if (!ready) return false
        sent.push({ id, path, text })
        return true
      },
      { log }
    )
  })
  afterEach(() => vi.useRealTimers())

  it('keeps the 2000 ms timeout', () => {
    expect(TAB_APPEND_TIMEOUT).toBe(2000)
  })

  it('no renderer ready: not-open without sending', async () => {
    ready = false
    expect(await bridge.request('P/Dump.md', 'x')).toBe('not-open')
    expect(sent).toEqual([])
  })

  it('send throwing counts as not-open', async () => {
    bridge = new TabAppendBridge(
      () => {
        throw new Error('destroyed')
      },
      { log }
    )
    expect(await bridge.request('P/Dump.md', 'x')).toBe('not-open')
  })

  it.each(['saved', 'not-open', 'save-failed'] as const)('passes the reply %s through', async (r) => {
    const p = bridge.request('P/Dump.md', 'x')
    bridge.reply(sent[0].id, r)
    expect(await p).toBe(r)
  })

  it('matches replies by id, also out of order', async () => {
    const a = bridge.request('A/Dump.md', 'a')
    const b = bridge.request('B/Dump.md', 'b')
    expect(sent[0].id).not.toBe(sent[1].id)
    bridge.reply(sent[1].id, 'save-failed')
    bridge.reply(sent[0].id, 'saved')
    expect(await a).toBe('saved')
    expect(await b).toBe('save-failed')
  })

  it('an unknown reply value counts as save-failed (never write a second copy)', async () => {
    const p = bridge.request('P/Dump.md', 'x')
    bridge.reply(sent[0].id, true)
    expect(await p).toBe('save-failed')
  })

  it('timeout resolves not-open and logs it; a late reply is ignored', async () => {
    const p = bridge.request('P/Dump.md', 'x')
    vi.advanceTimersByTime(TAB_APPEND_TIMEOUT - 1)
    let done = false
    void p.then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    vi.advanceTimersByTime(1)
    expect(await p).toBe('not-open')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('P/Dump.md'))
    bridge.reply(sent[0].id, 'saved') // no throw, no effect
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('a reply clears the timer (no timeout log afterwards)', async () => {
    const p = bridge.request('P/Dump.md', 'x')
    bridge.reply(sent[0].id, 'saved')
    await p
    vi.advanceTimersByTime(TAB_APPEND_TIMEOUT * 2)
    expect(log).not.toHaveBeenCalled()
  })
})
