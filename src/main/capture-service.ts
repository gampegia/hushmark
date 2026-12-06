// Quick capture without Electron: draft and recently used lists in the app config, the append
// itself (open tab first, else the file). Never shows or focuses the main window.
import type { CaptureState, DumpListOption, SubmitResult, TabAppendResult } from '../shared/api'
import { GLOBAL_KEY, GLOBAL_LABEL, entryText } from '../shared/dump'
import type { Config } from './config'
import { buildChooser, type DumpIndex } from './dump-lists'
import type { Vault } from './vault'

export interface CaptureDeps {
  config: { data: Config; save(): void }
  vault(): Vault
  index(): DumpIndex
  /** Offers the entry to a tab that has the list open; see TabAppendResult. */
  appendInOpenTab(path: string, text: string): Promise<TabAppendResult>
}

export const RECENT_MAX = 20

export const MISSING_LIST = 'Diese Liste gibt es nicht mehr. Wähle eine andere.'
/** The restored draft pointed at a list that is no longer in the chooser: Allgemein is selected. */
export const LIST_GONE_NOTICE = 'Liste nicht mehr vorhanden, Allgemein gewählt.'
// The entry is already in the open tab, which retries the save: a second Enter would duplicate it
const TAB_SAVE_FAILED = 'Steht in der offenen Liste, Speichern wird wiederholt. Nicht nochmals senden.'

// Same rule as the DumpIndex keys: Windows paths are case-insensitive.
const sameKey = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

function matchListIndex(lists: readonly DumpListOption[], query: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return -1
  if (q === GLOBAL_LABEL.toLowerCase()) {
    const idx = lists.findIndex((l) => l.key === GLOBAL_KEY)
    if (idx >= 0) return idx
  }
  const exactKey = lists.findIndex((l) => l.key.toLowerCase() === q)
  if (exactKey >= 0) return exactKey
  const exactLabel = lists.findIndex((l) => l.label.toLowerCase() === q)
  if (exactLabel >= 0) return exactLabel
  const prefixLabel = lists.findIndex((l) => l.label.toLowerCase().startsWith(q))
  if (prefixLabel >= 0) return prefixLabel
  const subLabel = lists.findIndex((l) => l.label.toLowerCase().includes(q))
  if (subLabel >= 0) return subLabel
  return lists.findIndex((l) => l.key.toLowerCase().includes(q))
}

export class CaptureService {
  constructor(private deps: CaptureDeps) {}

  private get capture() {
    return this.deps.config.data.capture
  }

  state(listQuery?: string): CaptureState {
    const lists = buildChooser(this.deps.index().lists(), this.capture.recent)
    const draft = this.capture.draft
    const matched = listQuery !== undefined ? matchListIndex(lists, listQuery) : -1
    const draftIndex = draft ? lists.findIndex((l) => sameKey(l.key, draft.list)) : -1
    const selected = matched >= 0 ? matched : Math.max(draftIndex, 0)
    const state: CaptureState = { lists, selected, text: draft?.text ?? '' }
    if (listQuery !== undefined && listQuery.trim() !== '' && matched < 0) {
      state.notice = `Liste „${listQuery.trim()}“ nicht gefunden, ${lists[selected]?.label ?? GLOBAL_LABEL} gewählt.`
    } else if (draft && draftIndex < 0 && matched < 0) {
      state.notice = LIST_GONE_NOTICE
    }
    return state
  }

  /** Blank text → no draft. Always saves the config synchronously. */
  saveDraft(text: string, list: string): void {
    this.capture.draft = text.trim() === '' ? null : { text, list }
    this.deps.config.save()
  }

  discard(): void {
    this.capture.draft = null
    this.deps.config.save()
  }

  /**
   * The order is the "never lost" guarantee: the draft is on disk before anything is written,
   * and cleared only after the entry is saved (file written or the open tab's save succeeded).
   */
  async submit(text: string, list: string): Promise<SubmitResult> {
    const t = entryText(text)
    if (!t) {
      this.discard()
      return { ok: true }
    }
    this.saveDraft(text, list)
    // A later saveDraft (window reopened while this submit waits) must survive this success.
    const mine = this.capture.draft
    let path = ''
    let project = false
    try {
      if (list === GLOBAL_KEY) {
        path = this.deps.index().global()?.path ?? this.createGlobal()
      } else {
        const hit = this.deps.index().lists().find((l) => l.kind === 'project' && sameKey(l.path, list))
        if (!hit) return { ok: false, error: MISSING_LIST }
        path = hit.path
        project = true
      }
      const routed = await this.deps.appendInOpenTab(path, t)
      if (routed === 'save-failed') return { ok: false, error: TAB_SAVE_FAILED }
      if (routed !== 'saved') this.deps.vault().appendDumpEntry(path, t)
    } catch (err) {
      // Renamed or moved before the watcher batch reached the index: drop the stale path
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
        try {
          if (path) this.deps.index().update([path])
        } catch (e) {
          console.warn('Dump-Index nicht aktualisiert:', e)
        }
        return { ok: false, error: MISSING_LIST }
      }
      return { ok: false, error: 'Nicht gespeichert: ' + (err instanceof Error ? err.message : String(err)) }
    }
    // The entry is saved: nothing below may turn that into a failure (a retry would duplicate it).
    try {
      if (project) this.remember(path)
    } catch (err) {
      console.warn('Zuletzt verwendete Listen nicht aktualisiert:', err)
    }
    if (this.capture.draft === mine) this.capture.draft = null
    this.deps.config.save()
    return { ok: true }
  }

  private remember(path: string): void {
    const recent = Array.isArray(this.capture.recent) ? this.capture.recent : []
    this.capture.recent = [path, ...recent.filter((r) => typeof r === 'string' && !sameKey(r, path))].slice(0, RECENT_MAX)
  }

  private createGlobal(): string {
    const path = this.deps.vault().createGlobalDumpList()
    this.deps.index().update([path])
    return path
  }
}
