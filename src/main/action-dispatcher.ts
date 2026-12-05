// Pure action dispatcher for named-pipe and CLI `--action` triggers.
import type { AppActionEvent, CreatedNote } from '../shared/api'
import type { PipeAck } from './single-instance'

export interface ActionDeps {
  openCapture(listQuery?: string): void
  showMainWindow(): void
  sendToRenderer(event: AppActionEvent): void
  findOrCreateToday(): CreatedNote & { created?: boolean }
  findOrCreateInbox(): { path: string; created: boolean }
  onNoteCreated?(path: string): void
}

/** Dispatches one external Hushmark action (`capture`, `capture:<list>`, `open-today`, `focus-mode`, `where-was-i`, `inbox-triage`). */
export function dispatchAction(spec: string, deps: ActionDeps): PipeAck {
  const action = spec.trim()
  if (!action) return { ok: false, error: 'Empty action' }

  try {
    if (action === 'capture') {
      deps.openCapture()
      return { ok: true }
    }
    if (action.startsWith('capture:')) {
      const list = action.slice('capture:'.length).trim()
      if (!list) return { ok: false, error: 'Missing list name in capture action' }
      deps.openCapture(list)
      return { ok: true }
    }
    if (action === 'open-today') {
      const note = deps.findOrCreateToday()
      if (note.created) deps.onNoteCreated?.(note.path)
      deps.showMainWindow()
      deps.sendToRenderer({
        type: 'open-note',
        path: note.path,
        hasCursor: note.hasCursor,
        focusTitle: !!note.created && !note.hasCursor
      })
      return { ok: true }
    }
    if (action === 'focus-mode') {
      deps.showMainWindow()
      deps.sendToRenderer({ type: 'focus-mode' })
      return { ok: true }
    }
    if (action === 'where-was-i') {
      deps.showMainWindow()
      deps.sendToRenderer({ type: 'where-was-i' })
      return { ok: true }
    }
    if (action === 'inbox-triage') {
      const inbox = deps.findOrCreateInbox()
      if (inbox.created) deps.onNoteCreated?.(inbox.path)
      deps.showMainWindow()
      deps.sendToRenderer({
        type: 'open-note',
        path: inbox.path,
        hasCursor: false,
        focusTitle: false
      })
      return { ok: true }
    }
    return { ok: false, error: `Unknown action: ${action}` }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
