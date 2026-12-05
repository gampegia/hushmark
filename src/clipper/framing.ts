// Chrome Native Messaging stdio framing (4-byte UInt32LE length prefix + UTF-8 JSON).
// stdout is reserved exclusively for framed binary messages; never call console.log here.

export const MAX_INPUT_BYTES = 4 * 1024 * 1024
export const MAX_OUTPUT_BYTES = 1024 * 1024

export class FrameError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FrameError'
  }
}

/** Encodes a JSON-serializable payload into a 4-byte UInt32LE length-prefixed buffer. */
export function encodeFrame(message: unknown, maxBytes = MAX_OUTPUT_BYTES): Buffer {
  const json = JSON.stringify(message)
  if (json === undefined) throw new FrameError('Native message payload is not JSON-serializable.')
  const payload = Buffer.from(json, 'utf8')
  if (payload.length === 0) throw new FrameError('Native message payload must not be empty.')
  if (payload.length > maxBytes) {
    throw new FrameError(`Outgoing native message (${payload.length} bytes) exceeds ${maxBytes} byte limit.`)
  }
  const header = Buffer.allocUnsafe(4)
  header.writeUInt32LE(payload.length, 0)
  return Buffer.concat([header, payload])
}

/** Incremental decoder for 4-byte UInt32LE length-prefixed UTF-8 JSON frames. */
export class FrameParser {
  private buffer: Buffer = Buffer.alloc(0)

  constructor(private maxBytes = MAX_INPUT_BYTES) {}

  push(chunk: Buffer): unknown[] {
    if (chunk.length === 0) return []
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    const messages: unknown[] = []

    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0)
      if (length === 0) {
        this.buffer = Buffer.alloc(0)
        throw new FrameError('Empty native message frame.')
      }
      if (length > this.maxBytes) {
        this.buffer = Buffer.alloc(0)
        throw new FrameError(`Incoming native message (${length} bytes) exceeds ${this.maxBytes} byte limit.`)
      }
      if (this.buffer.length < 4 + length) break

      const payload = this.buffer.subarray(4, 4 + length)
      this.buffer = this.buffer.subarray(4 + length)
      try {
        messages.push(JSON.parse(payload.toString('utf8')))
      } catch {
        throw new FrameError('Invalid JSON in native message frame.')
      }
    }

    return messages
  }
}

function writeBuffer(output: NodeJS.WritableStream, buf: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    output.write(buf, (err) => {
      if (err) reject(err)
      else resolve()
    })
  })
}

function idOf(msg: unknown): string | number | undefined {
  if (!msg || typeof msg !== 'object') return undefined
  const id = (msg as { id?: unknown }).id
  return typeof id === 'string' || typeof id === 'number' ? id : undefined
}

/**
 * Reads length-prefixed JSON messages from `input`, invokes `handler` sequentially,
 * and writes length-prefixed JSON replies to `output`. Resolves when `input` ends
 * and all pending responses have been written.
 */
export function serveNativeStdio(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  handler: (msg: unknown) => Promise<unknown> | unknown,
  opts: { maxInputBytes?: number; maxOutputBytes?: number; onError?: (err: unknown) => void } = {}
): Promise<void> {
  const maxIn = opts.maxInputBytes ?? MAX_INPUT_BYTES
  const maxOut = opts.maxOutputBytes ?? MAX_OUTPUT_BYTES
  const onError = opts.onError ?? ((err: unknown) => console.error(err))
  const parser = new FrameParser(maxIn)

  let chain = Promise.resolve()
  let aborted = false

  const enqueue = (msg: unknown): void => {
    chain = chain.then(async () => {
      if (aborted) return
      let reply: unknown
      try {
        reply = await handler(msg)
      } catch (err) {
        onError(err)
        const id = idOf(msg)
        reply = { ok: false, ...(id !== undefined ? { id } : {}), error: 'Internal host error.' }
      }
      try {
        await writeBuffer(output, encodeFrame(reply, maxOut))
      } catch (err) {
        if (err instanceof FrameError) {
          const id = idOf(reply) ?? idOf(msg)
          const fallback = {
            ok: false,
            ...(id !== undefined ? { id } : {}),
            error: 'Response exceeds 1 MB native messaging limit.'
          }
          await writeBuffer(output, encodeFrame(fallback, maxOut))
        } else {
          throw err
        }
      }
    })
  }

  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      input.off('data', onData)
      input.off('end', onEnd)
      input.off('error', onStreamError)
    }

    const onData = (chunk: Buffer | string): void => {
      if (aborted) return
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      try {
        for (const msg of parser.push(buf)) enqueue(msg)
      } catch (err) {
        aborted = true
        onError(err)
        cleanup()
        chain.then(() => reject(err), reject)
      }
    }

    const onEnd = (): void => {
      cleanup()
      chain.then(() => resolve(), reject)
    }

    const onStreamError = (err: unknown): void => {
      aborted = true
      cleanup()
      reject(err)
    }

    input.on('data', onData)
    input.on('end', onEnd)
    input.on('error', onStreamError)
  })
}
