// Pure UTF-8 ZIP writer and reader using Node 22 built-in node:zlib.
// Enforces strict Zip-Slip protection and uncompressed size limits.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  /** Forward-slash relative path inside the archive (e.g. "Work/Note.md") */
  path: string
  data: Buffer
  mtime?: Date
}

export interface ReadZipOptions {
  /** Maximum total uncompressed bytes across all entries (default 512 MiB) */
  maxTotalBytes?: number
  /** Maximum number of entries allowed (default 50,000) */
  maxEntries?: number
}

const DEFAULT_MAX_TOTAL_BYTES = 512 * 1024 * 1024
const DEFAULT_MAX_ENTRIES = 50_000

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50
const FLAG_UTF8 = 0x0800
const METHOD_STORE = 0
const METHOD_DEFLATE = 8

/**
 * Validates a ZIP entry path against Zip-Slip and malformed path attacks.
 * Rejects empty paths, NUL bytes, backslashes, absolute paths, drive letters, and `.` / `..` segments.
 */
export function validateZipPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new Error('Invalid ZIP entry path: empty path')
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Invalid ZIP entry path: NUL byte in "${rawPath}"`)
  }
  if (rawPath.includes('\\')) {
    throw new Error(`Invalid ZIP entry path: backslash not allowed in "${rawPath}"`)
  }
  if (rawPath.startsWith('/') || rawPath.endsWith('/')) {
    throw new Error(`Invalid ZIP entry path: leading or trailing slash in "${rawPath}"`)
  }
  if (/^[A-Za-z]:/.test(rawPath)) {
    throw new Error(`Invalid ZIP entry path: drive letter not allowed in "${rawPath}"`)
  }
  const segments = rawPath.split('/')
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new Error(`Invalid ZIP entry path: forbidden segment in "${rawPath}"`)
    }
  }
  return rawPath
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  const dosTime = (hours << 11) | (minutes << 5) | seconds
  const dosDate = ((year - 1980) << 9) | (month << 5) | day
  return { dosTime, dosDate }
}

function fromDosTimeDate(dosTime: number, dosDate: number): Date {
  const year = ((dosDate >> 9) & 0x7f) + 1980
  const month = ((dosDate >> 5) & 0x0f) - 1
  const day = dosDate & 0x1f
  const hours = (dosTime >> 11) & 0x1f
  const minutes = (dosTime >> 5) & 0x3f
  const seconds = (dosTime & 0x1f) * 2
  return new Date(year, Math.max(0, month), Math.max(1, day), hours, minutes, seconds)
}

/** Creates a standard UTF-8 ZIP archive buffer from the given entries. */
export function writeZip(entries: readonly ZipEntry[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  const seen = new Set<string>()
  let offset = 0

  for (const entry of entries) {
    const cleanPath = validateZipPath(entry.path)
    const lowerKey = cleanPath.toLowerCase()
    if (seen.has(lowerKey)) {
      throw new Error(`Duplicate ZIP entry path: "${cleanPath}"`)
    }
    seen.add(lowerKey)

    const nameBuf = Buffer.from(cleanPath, 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
    const crc = crc32(raw) >>> 0
    const deflated = deflateRawSync(raw, { level: 6 })
    const useDeflate = deflated.length < raw.length
    const method = useDeflate ? METHOD_DEFLATE : METHOD_STORE
    const payload = useDeflate ? deflated : raw
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime ?? new Date())

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(SIG_LOCAL, 0)
    localHeader.writeUInt16LE(20, 4) // version needed: 2.0
    localHeader.writeUInt16LE(FLAG_UTF8, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // extra length

    localParts.push(localHeader, nameBuf, payload)

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(SIG_CENTRAL, 0)
    centralHeader.writeUInt16LE(20, 4) // version made by
    centralHeader.writeUInt16LE(20, 6) // version needed
    centralHeader.writeUInt16LE(FLAG_UTF8, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra length
    centralHeader.writeUInt16LE(0, 32) // comment length
    centralHeader.writeUInt16LE(0, 34) // disk number start
    centralHeader.writeUInt16LE(0, 36) // internal file attrs
    centralHeader.writeUInt32LE(0, 38) // external file attrs
    centralHeader.writeUInt32LE(offset, 42) // local header offset

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + payload.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(SIG_EOCD, 0)
  eocd.writeUInt16LE(0, 4) // disk number
  eocd.writeUInt16LE(0, 6) // central dir start disk
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20) // comment length

  return Buffer.concat([...localParts, centralDir, eocd])
}

function findEocd(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 22 - 65535)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buf.length) return i
    }
  }
  return -1
}

/** Reads and validates a ZIP archive buffer, returning all file entries. */
export function readZip(buf: Buffer, opts: ReadZipOptions = {}): ZipEntry[] {
  const maxTotalBytes = opts.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES

  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Invalid ZIP archive: buffer too small')
  }

  const eocdOffset = findEocd(buf)
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: end of central directory not found')
  }

  const entryCount = buf.readUInt16LE(eocdOffset + 10)
  const centralSize = buf.readUInt32LE(eocdOffset + 12)
  const centralOffset = buf.readUInt32LE(eocdOffset + 16)

  if (entryCount > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry count (${maxEntries})`)
  }
  if (centralOffset + centralSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory out of bounds')
  }

  const entries: ZipEntry[] = []
  const seen = new Set<string>()
  let cursor = centralOffset
  let totalUncompressed = 0

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new Error('Invalid ZIP archive: truncated central directory entry')
    }
    if (buf.readUInt32LE(cursor) !== SIG_CENTRAL) {
      throw new Error('Invalid ZIP archive: bad central directory signature')
    }

    const method = buf.readUInt16LE(cursor + 10)
    const dosTime = buf.readUInt16LE(cursor + 12)
    const dosDate = buf.readUInt16LE(cursor + 14)
    const expectedCrc = buf.readUInt32LE(cursor + 16)
    const compSize = buf.readUInt32LE(cursor + 20)
    const uncompSize = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)

    const nameStart = cursor + 46
    const nameEnd = nameStart + nameLen
    if (nameEnd + extraLen + commentLen > centralOffset + centralSize) {
      throw new Error('Invalid ZIP archive: truncated central directory metadata')
    }

    const rawName = buf.subarray(nameStart, nameEnd).toString('utf8')
    cursor = nameEnd + extraLen + commentLen

    // Skip explicit directory entries safely, but still reject unsafe directory names
    if (rawName.endsWith('/')) {
      validateZipPath(rawName.slice(0, -1))
      continue
    }

    const cleanPath = validateZipPath(rawName)
    const lowerKey = cleanPath.toLowerCase()
    if (seen.has(lowerKey)) {
      throw new Error(`Invalid ZIP archive: duplicate entry "${cleanPath}"`)
    }
    seen.add(lowerKey)

    if (totalUncompressed + uncompSize > maxTotalBytes) {
      throw new Error(`ZIP archive exceeds maximum uncompressed size (${maxTotalBytes} bytes)`)
    }

    if (localOffset + 30 > centralOffset) {
      throw new Error('Invalid ZIP archive: local file header out of bounds')
    }
    if (buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new Error('Invalid ZIP archive: bad local file header signature')
    }

    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compSize
    if (dataEnd > centralOffset) {
      throw new Error('Invalid ZIP archive: entry data out of bounds')
    }

    const compressed = buf.subarray(dataStart, dataEnd)
    let data: Buffer
    if (method === METHOD_STORE) {
      if (compSize !== uncompSize) {
        throw new Error(`ZIP entry size mismatch for "${cleanPath}": stored size ${compSize} !== uncompressed size ${uncompSize}`)
      }
      data = Buffer.from(compressed)
    } else if (method === METHOD_DEFLATE) {
      const remaining = maxTotalBytes - totalUncompressed
      try {
        data = inflateRawSync(compressed, { maxOutputLength: remaining })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        throw new Error(`Failed to decompress ZIP entry "${cleanPath}": ${msg}`)
      }
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${cleanPath}"`)
    }

    if (data.length !== uncompSize) {
      throw new Error(`ZIP entry size mismatch for "${cleanPath}": expected ${uncompSize}, got ${data.length}`)
    }
    const actualCrc = crc32(data) >>> 0
    if (actualCrc !== expectedCrc) {
      throw new Error(`ZIP CRC32 mismatch for "${cleanPath}"`)
    }

    totalUncompressed += data.length
    entries.push({
      path: cleanPath,
      data,
      mtime: fromDosTimeDate(dosTime, dosDate)
    })
  }

  return entries
}
