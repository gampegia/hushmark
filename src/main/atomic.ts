// Sicheres Schreiben: Datei wird nie halb geschrieben.
// Ablauf: in temporäre Datei schreiben -> auf Platte zwingen (fsync) -> umbenennen.
// Umbenennen ist auf NTFS atomar: es gibt immer entweder die alte oder die neue Version.
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Wiederholt eine Aktion, wenn Windows die Datei kurz sperrt (Virenscanner, OneDrive, Indexer). */
export function withRetry<T>(fn: () => T, attempts = 10): T {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return fn()
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err
      lastErr = err
      sleepSync(30 * (i + 1))
    }
  }
  throw lastErr
}

export function atomicWrite(file: string, data: string | Uint8Array): void {
  const dir = dirname(file)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.${basename(file)}.${process.pid}.${Date.now()}.tmp`)
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, typeof data === 'string' ? Buffer.from(data, 'utf8') : data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    withRetry(() => renameSync(tmp, file))
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}
