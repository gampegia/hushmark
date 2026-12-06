// Single-instance guard and CLI action bridge over a Windows named pipe.
import { createHash } from 'node:crypto'
import { connect, createServer, type Server, type Socket } from 'node:net'

export const MAX_PIPE_LINE_BYTES = 4096
const DEFAULT_CLIENT_TIMEOUT_MS = 3000

export type PipeAck = { ok: true } | { ok: false; error: string }

export type PipeMessage = { type: 'show' } | { type: 'action'; action: string }

export interface SingleInstanceOptions {
  pipe: string
  action?: string | null
  timeoutMs?: number
  onShow: () => void
  onAction: (action: string) => Promise<PipeAck> | PipeAck
}

export interface SingleInstanceHandle {
  acquired: boolean
  ack?: PipeAck
  close(): Promise<void>
}

/** Computes the per-userData Windows named pipe path used by Electron and external bridges. */
export function pipeNameForUserData(userDataPath: string): string {
  const id = createHash('sha1').update(userDataPath.toLowerCase()).digest('hex').slice(0, 16)
  return `\\\\.\\pipe\\hushmark-${id}`
}

/** Extracts `--action <name>` or `--action=<name>` from process argv, returning null when absent or empty. */
export function parseActionArg(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') break
    if (arg.startsWith('--action=')) {
      const val = arg.slice('--action='.length).trim()
      return val || null
    }
    if (arg === '--action') {
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) return null
      const val = next.trim()
      return val || null
    }
  }
  return null
}

/** True when the action opens Quick Capture without needing the main window on screen. */
export function isCaptureAction(action: string | null | undefined): boolean {
  if (!action) return false
  const trimmed = action.trim()
  return trimmed === 'capture' || trimmed.startsWith('capture:')
}

/** Parses one incoming pipe line (`show` or JSON message). */
export function parsePipeLine(line: string): { ok: true; msg: PipeMessage } | { ok: false; error: string } {
  const trimmed = line.trim()
  if (trimmed === 'show') return { ok: true, msg: { type: 'show' } }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: 'Invalid JSON pipe message' }
  }
  if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'Pipe message must be a JSON object' }
  const msg = parsed as { type?: unknown; action?: unknown }
  if (msg.type === 'show') return { ok: true, msg: { type: 'show' } }
  if (msg.type === 'action' && typeof msg.action === 'string' && msg.action.trim() !== '') {
    return { ok: true, msg: { type: 'action', action: msg.action.trim() } }
  }
  return { ok: false, error: 'Unsupported pipe message' }
}

function writeAck(sock: Socket, ack: PipeAck): void {
  if (!sock.destroyed && sock.writable) {
    sock.write(JSON.stringify(ack) + '\n')
  }
}

function attachSocket(sock: Socket, opts: SingleInstanceOptions): void {
  let chunks: Buffer[] = []
  let totalBytes = 0
  let overflowed = false

  const handleLine = async (raw: string): Promise<void> => {
    if (!raw.trim()) return
    const parsed = parsePipeLine(raw)
    if (!parsed.ok) {
      writeAck(sock, { ok: false, error: parsed.error })
      return
    }
    if (parsed.msg.type === 'show') {
      try {
        opts.onShow()
      } catch {
        /* ignore show errors from caller */
      }
      writeAck(sock, { ok: true })
      return
    }
    let ack: PipeAck
    try {
      ack = await opts.onAction(parsed.msg.action)
    } catch (err) {
      ack = { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    writeAck(sock, ack)
  }

  sock.on('data', (chunk: Buffer) => {
    if (overflowed) return
    let start = 0
    while (start < chunk.length) {
      const nl = chunk.indexOf(0x0a, start)
      const part = nl === -1 ? chunk.subarray(start) : chunk.subarray(start, nl)
      totalBytes += part.length
      if (totalBytes > MAX_PIPE_LINE_BYTES) {
        overflowed = true
        chunks = []
        totalBytes = 0
        writeAck(sock, { ok: false, error: `Line exceeds ${MAX_PIPE_LINE_BYTES} bytes` })
        sock.end()
        return
      }
      if (nl === -1) {
        if (part.length > 0) chunks.push(part)
        break
      }
      chunks.push(part)
      const line = Buffer.concat(chunks).toString('utf8').replace(/\r$/, '')
      chunks = []
      totalBytes = 0
      void handleLine(line)
      start = nl + 1
    }
  })

  sock.on('end', () => {
    if (!overflowed && totalBytes > 0) {
      const line = Buffer.concat(chunks).toString('utf8').replace(/\r$/, '')
      chunks = []
      totalBytes = 0
      void handleLine(line)
    }
  })

  sock.on('error', () => {})
}

function sendToExisting(pipe: string, action: string | null | undefined, timeoutMs: number): Promise<SingleInstanceHandle | null> {
  return new Promise((resolve) => {
    const client = connect(pipe)
    let settled = false
    let buf = ''
    let timer: ReturnType<typeof setTimeout> | undefined

    const finish = (handle: SingleInstanceHandle | null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(handle)
    }

    client.once('connect', () => {
      if (!action) {
        client.end('show', () => finish({ acquired: false, close: async () => {} }))
        return
      }
      timer = setTimeout(() => {
        client.destroy()
        finish({
          acquired: false,
          ack: { ok: false, error: 'Timed out waiting for pipe acknowledgement' },
          close: async () => {}
        })
      }, timeoutMs)
      client.write(JSON.stringify({ type: 'action', action }) + '\n')
    })

    if (action) {
      client.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8')
        const nl = buf.indexOf('\n')
        if (nl === -1) return
        const line = buf.slice(0, nl).trim()
        client.end()
        try {
          const parsed = JSON.parse(line) as PipeAck
          if (parsed && typeof parsed.ok === 'boolean') {
            finish({ acquired: false, ack: parsed, close: async () => {} })
            return
          }
        } catch {
          /* fall through to generic ack error */
        }
        finish({ acquired: false, ack: { ok: false, error: 'Malformed pipe acknowledgement' }, close: async () => {} })
      })
      client.once('close', () => {
        finish({ acquired: false, ack: { ok: false, error: 'Pipe closed before acknowledgement' }, close: async () => {} })
      })
    }

    client.once('error', () => finish(null))
  })
}

function listenServer(opts: SingleInstanceOptions): Promise<SingleInstanceHandle> {
  return new Promise((resolve) => {
    const server: Server = createServer((sock) => attachSocket(sock, opts))
    server.once('error', () => resolve({ acquired: false, close: async () => {} }))
    server.listen(opts.pipe, () =>
      resolve({
        acquired: true,
        close: () => new Promise<void>((res) => server.close(() => res()))
      })
    )
  })
}

/**
 * Acquires the single-instance named pipe server. If another instance already owns it,
 * forwards `'show'` or `opts.action` to that instance and returns `{ acquired: false }`.
 */
export async function acquireSingleInstance(opts: SingleInstanceOptions): Promise<SingleInstanceHandle> {
  const existing = await sendToExisting(opts.pipe, opts.action, opts.timeoutMs ?? DEFAULT_CLIENT_TIMEOUT_MS)
  if (existing) return existing
  return listenServer(opts)
}
