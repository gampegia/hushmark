// Round trip main → renderer for an entry whose list may be open in a tab (`dump-append` /
// `dump-append-done`). Electron-free so the id and timeout logic can be unit-tested.
import type { TabAppendResult } from '../shared/api'

export const TAB_APPEND_TIMEOUT = 2000

/** Sends `dump-append` to the renderer; false = no renderer that can answer (missing, destroyed, loading). */
export type TabAppendSend = (id: number, path: string, text: string) => boolean

const RESULTS: readonly string[] = ['not-open', 'saved', 'save-failed'] satisfies TabAppendResult[]

export class TabAppendBridge {
  private nextId = 1
  private pending = new Map<number, { resolve: (r: TabAppendResult) => void; timer: ReturnType<typeof setTimeout> }>()
  private timeoutMs: number
  private log: (msg: string) => void

  constructor(
    private send: TabAppendSend,
    opts: { timeoutMs?: number; log?: (msg: string) => void } = {}
  ) {
    this.timeoutMs = opts.timeoutMs ?? TAB_APPEND_TIMEOUT
    this.log = opts.log ?? ((msg) => console.warn(msg))
  }

  /**
   * Resolves with the renderer's reply. No renderer or a failed send → `not-open`.
   * No reply within the timeout → `not-open` (main then writes the file; if the tab inserts the
   * entry later, its save overwrites main's write, so the file ends with one entry).
   * Accepted race: if the tab's save lands just before the timeout but its `saved` reply arrives
   * just after, main also writes the entry, so the list can end with a duplicate entry. A
   * duplicate is accepted, a lost entry is not.
   */
  request(path: string, text: string): Promise<TabAppendResult> {
    const id = this.nextId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.log(`dump-append ${id} (${path}): no reply after ${this.timeoutMs} ms, writing the file directly`)
        resolve('not-open')
      }, this.timeoutMs)
      this.pending.set(id, { resolve, timer })
      let sent = false
      try {
        sent = this.send(id, path, text)
      } catch {
        sent = false
      }
      if (!sent) this.settle(id, 'not-open')
    })
  }

  /** `dump-append-done` from the renderer. Unknown values count as `save-failed` (no second copy). */
  reply(id: unknown, result: unknown): void {
    if (typeof id !== 'number' || !this.pending.has(id)) {
      this.log(`dump-append ${String(id)}: late or unknown reply ignored`)
      return
    }
    this.settle(id, RESULTS.includes(result as string) ? (result as TabAppendResult) : 'save-failed')
  }

  private settle(id: number, result: TabAppendResult): void {
    const p = this.pending.get(id)
    if (!p) return
    clearTimeout(p.timer)
    this.pending.delete(id)
    p.resolve(result)
  }
}
