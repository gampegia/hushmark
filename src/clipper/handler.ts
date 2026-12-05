// Electron-free request handler for the Chrome Native Messaging clipper host.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DumpIndex, buildChooser } from '../main/dump-lists'
import { VaultError, type Vault } from '../main/vault'
import { ToolError, appendToDumpList, createNote, notePath } from '../mcp/notes'
import { GLOBAL_LABEL, entryText } from '../shared/dump'
import { noteHref } from '../shared/links'
import { ClipFormatError, formatClipEntry, formatClipNoteBody, validateHttpUrl } from './format'
import { summarizePage, type SummarizeInput, type SummarizeResult } from './summarize'

export interface ClipperHandlerDeps {
  getVault: () => Vault
  version: string
  getRecent?: () => string[]
  summarizer?: (input: SummarizeInput) => Promise<SummarizeResult>
}

export type ClipperResponse =
  | { ok: true; id?: string | number; [k: string]: unknown }
  | { ok: false; id?: string | number; error: string; permanent?: boolean }

const isKnownError = (err: unknown): err is Error => err instanceof ToolError || err instanceof VaultError
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code

function idField(msg: Record<string, unknown>): { id?: string | number } {
  const id = msg.id
  return typeof id === 'string' || typeof id === 'number' ? { id } : {}
}

/** Reads `capture.recent` from Hushmark's config file (read-only) so chooser order matches Quick Capture. */
export function readRecentFromConfig(env: NodeJS.ProcessEnv = process.env): string[] {
  const appData = env.APPDATA
  if (!appData) return []
  try {
    const raw = readFileSync(join(appData, 'Hushmark', 'config.json'), 'utf8')
    const parsed = JSON.parse(raw) as { capture?: { recent?: unknown } } | null
    const recent = parsed?.capture?.recent
    return Array.isArray(recent) ? recent.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function errorResponse(err: unknown, idObj: { id?: string | number }): ClipperResponse {
  if (err instanceof ClipFormatError) {
    return { ok: false, ...idObj, error: err.message, permanent: true }
  }
  if (isKnownError(err)) {
    const permanent =
      err instanceof ToolError &&
      /not a dump list|Invalid path|Hidden paths|Absolute paths|Path must stay|Not a Markdown note|Note not found|empty/i.test(
        err.message
      )
    return { ok: false, ...idObj, error: err.message, ...(permanent ? { permanent: true } : {}) }
  }
  if (codeOf(err) === 'ENOENT') {
    return { ok: false, ...idObj, error: 'Note or folder not found.' }
  }
  console.error(err)
  const kind = codeOf(err) ?? (err instanceof Error ? err.name : typeof err)
  return { ok: false, ...idObj, error: `Unexpected error: ${kind}` }
}

/** Creates the message handler for `ping`, `list_lists`, and `clip` Native Messaging requests. */
export function createClipperHandler(deps: ClipperHandlerDeps): (raw: unknown) => Promise<ClipperResponse> {
  const summarizer = deps.summarizer ?? ((input: SummarizeInput) => summarizePage(input))

  return async (raw: unknown): Promise<ClipperResponse> => {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'Invalid request payload.', permanent: true }
    }
    const msg = raw as Record<string, unknown>
    const idObj = idField(msg)
    const action = typeof msg.action === 'string' ? msg.action : ''

    try {
      if (action === 'ping') {
        try {
          deps.getVault()
          return { ok: true, ...idObj, version: deps.version, vaultReady: true }
        } catch (err) {
          if (isKnownError(err)) {
            return { ok: true, ...idObj, version: deps.version, vaultReady: false, vaultError: err.message }
          }
          throw err
        }
      }

      if (action === 'list_lists') {
        const vault = deps.getVault()
        const index = new DumpIndex(vault)
        index.rescan()
        const recent = Array.isArray(msg.recent)
          ? msg.recent.filter((r): r is string => typeof r === 'string')
          : (deps.getRecent?.() ?? [])
        return {
          ok: true,
          ...idObj,
          lists: buildChooser(index.lists(), recent)
        }
      }

      if (action === 'clip') {
        const rawUrl = typeof msg.url === 'string' ? msg.url : ''
        const normalizedUrl = validateHttpUrl(rawUrl)
        const rawTitle = typeof msg.title === 'string' ? msg.title : ''
        const note = typeof msg.note === 'string' ? msg.note : undefined
        const list = typeof msg.list === 'string' ? msg.list : ''
        const summarize = msg.summarize === true
        const pageText = typeof msg.pageText === 'string' ? msg.pageText : undefined
        const selection = typeof msg.selection === 'string' ? msg.selection : undefined

        const vault = deps.getVault()
        const key = list.trim()
        const isGlobal = key === '' || key.toLowerCase() === GLOBAL_LABEL.toLowerCase()
        let resolvedListPath: string | null = null
        if (!isGlobal) {
          resolvedListPath = notePath(vault, list)
          if (vault.readDumpInfo(resolvedListPath) === null) {
            throw new ToolError(`${resolvedListPath} is not a dump list.`)
          }
        }

        if (summarize) {
          const sum = await summarizer({ title: rawTitle, url: normalizedUrl, pageText, selection, note })
          if (sum.ok) {
            const targetListPath =
              resolvedListPath ??
              (() => {
                const index = new DumpIndex(vault)
                index.rescan()
                return index.global()?.path ?? vault.createGlobalDumpList()
              })()
            const slash = targetListPath.lastIndexOf('/')
            const folder = slash >= 0 ? targetListPath.slice(0, slash) : ''
            const noteTitle = entryText(rawTitle) || normalizedUrl
            const body = formatClipNoteBody({
              title: rawTitle,
              url: normalizedUrl,
              note,
              summary: sum.summary
            })
            const created = createNote(vault, folder, noteTitle, body)
            const relHref = noteHref(targetListPath, created.path)
            const entry = formatClipEntry({
              title: rawTitle,
              url: normalizedUrl,
              note,
              noteLink: relHref
            })
            const appended = appendToDumpList(vault, targetListPath, entry)
            return {
              ok: true,
              ...idObj,
              path: appended.path,
              entry: appended.entry,
              notePath: created.path
            }
          }

          const fallbackEntry = formatClipEntry({ title: rawTitle, url: normalizedUrl, note })
          const appended = appendToDumpList(vault, resolvedListPath ?? GLOBAL_LABEL, fallbackEntry)
          return {
            ok: true,
            ...idObj,
            path: appended.path,
            entry: appended.entry,
            warning: sum.error
          }
        }

        const entry = formatClipEntry({ title: rawTitle, url: normalizedUrl, note })
        const appended = appendToDumpList(vault, resolvedListPath ?? GLOBAL_LABEL, entry)
        return {
          ok: true,
          ...idObj,
          path: appended.path,
          entry: appended.entry
        }
      }

      return { ok: false, ...idObj, error: `Unknown action: ${action || '(empty)'}`, permanent: true }
    } catch (err) {
      return errorResponse(err, idObj)
    }
  }
}
