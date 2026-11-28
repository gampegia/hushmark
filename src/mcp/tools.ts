// MCP wiring: registers the six Hushmark tools on an McpServer. The logic lives in notes.ts.
import { McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import { VaultError, type Vault } from '../main/vault'
import { ToolError } from './errors'
import { appendToDumpList, createNote, listDumpLists, listFolder, readNote, searchNotes } from './notes'

type ToolResult = {
  content: { type: 'text'; text: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

const isKnownError = (err: unknown): err is Error => err instanceof ToolError || err instanceof VaultError
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code

/** Runs a tool body and turns its result or error into an MCP tool result. */
async function run(body: () => object): Promise<ToolResult> {
  try {
    const result = body() as Record<string, unknown>
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result }
  } catch (err) {
    if (isKnownError(err)) return { content: [{ type: 'text', text: err.message }], isError: true }
    // Node error messages carry absolute paths: give the client a fixed text, log the full error to stderr.
    if (codeOf(err) === 'ENOENT') return { content: [{ type: 'text', text: 'Note or folder not found.' }], isError: true }
    console.error(err)
    const kind = codeOf(err) ?? (err instanceof Error ? err.name : typeof err)
    return { content: [{ type: 'text', text: `Unexpected error: ${kind}` }], isError: true }
  }
}

const readOnly = { readOnlyHint: true } as const
const additive = { readOnlyHint: false, destructiveHint: false, idempotentHint: false } as const

const noteRef = z.object({ path: z.string(), title: z.string() })

export function createHushmarkServer(getVault: () => Vault, version: string): McpServer {
  const server = new McpServer({ name: 'hushmark', version }, { capabilities: { tools: {} } })

  server.registerTool(
    'list_folder',
    {
      title: 'List folder',
      description:
        'Lists the subfolders and Markdown notes directly inside a folder of the Hushmark notes vault. ' +
        'Use an empty path for the vault root; paths are vault-relative and use "/".',
      inputSchema: z.object({ path: z.string().default('') }),
      outputSchema: z.object({ path: z.string(), folders: z.array(z.string()), notes: z.array(noteRef) }),
      annotations: readOnly
    },
    ({ path }) => run(() => listFolder(getVault(), path))
  )

  server.registerTool(
    'search_notes',
    {
      title: 'Search notes',
      description:
        'Searches note titles and bodies in the Hushmark vault for the query text. ' +
        'Title matches come first; limit defaults to 20.',
      inputSchema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }),
      outputSchema: z.object({
        hits: z.array(z.object({ path: z.string(), title: z.string(), snippet: z.string() }))
      }),
      annotations: readOnly
    },
    ({ query, limit }) => run(() => searchNotes(getVault(), query, limit))
  )

  server.registerTool(
    'read_note',
    {
      title: 'Read note',
      description:
        'Returns the metadata and Markdown body (without frontmatter) of one note. ' +
        'The path is vault-relative and must end in .md.',
      inputSchema: z.object({ path: z.string() }),
      outputSchema: z.object({
        path: z.string(),
        id: z.string(),
        title: z.string(),
        created: z.string(),
        updated: z.string(),
        dump: z.enum(['global', 'project']).optional(),
        body: z.string()
      }),
      annotations: readOnly
    },
    ({ path }) => run(() => readNote(getVault(), path))
  )

  server.registerTool(
    'list_dump_lists',
    {
      title: 'List dump lists',
      description:
        'Lists the dump lists (quick capture lists) in the vault. ' +
        'The first entry is the general list Allgemein; use the keys with append_to_dump_list. ' +
        'If Allgemein has path null, the first append_to_dump_list to "Allgemein" creates Inbox/Allgemein.md.',
      outputSchema: z.object({
        lists: z.array(
          z.object({
            key: z.string(),
            label: z.string(),
            path: z.string().nullable(),
            title: z.string(),
            kind: z.enum(['global', 'project'])
          })
        )
      }),
      annotations: readOnly
    },
    () => run(() => listDumpLists(getVault()))
  )

  server.registerTool(
    'append_to_dump_list',
    {
      title: 'Append to dump list',
      description:
        'Adds one entry per call to a dump list as an open checkbox "- [ ] text". ' +
        'Use list_dump_lists for the keys; "Allgemein" is the general list.',
      inputSchema: z.object({ list: z.string(), text: z.string() }),
      outputSchema: z.object({ path: z.string(), entry: z.string() }),
      annotations: additive
    },
    ({ list, text }) => run(() => appendToDumpList(getVault(), list, text))
  )

  server.registerTool(
    'create_note',
    {
      title: 'Create note',
      description:
        'Creates a new Markdown note with the given title and body in a vault folder. ' +
        'Missing folders are created; an empty folder means the vault root.',
      inputSchema: z.object({ folder: z.string().default(''), title: z.string(), body: z.string().default('') }),
      outputSchema: z.object({ path: z.string(), id: z.string() }),
      annotations: additive
    },
    ({ folder, title, body }) => run(() => createNote(getVault(), folder, title, body))
  )

  return server
}
