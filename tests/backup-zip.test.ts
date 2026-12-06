import { describe, expect, it } from 'vitest'
import { readZip, validateZipPath, writeZip } from '../src/main/backup/zip'

describe('backup zip', () => {
  it('round-trips UTF-8 paths, binary data, and empty files', () => {
    const entries = [
      { path: 'Notizen/Übersicht & Prüfung.md', data: Buffer.from('# Hallo Welt\n\nÄÖÜß 🚀\n'.repeat(20), 'utf8') },
      { path: 'Arbeit/_assets/bild.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10]) },
      { path: 'Leer.md', data: Buffer.alloc(0) }
    ]
    const archive = writeZip(entries)
    const parsed = readZip(archive)
    expect(parsed).toHaveLength(3)
    for (let i = 0; i < entries.length; i++) {
      expect(parsed[i].path).toBe(entries[i].path)
      expect(parsed[i].data.equals(entries[i].data)).toBe(true)
    }
  })

  it('rejects Zip-Slip and invalid paths in validateZipPath and writeZip', () => {
    const badPaths = [
      '',
      '../secret.md',
      'a/../../secret.md',
      '/etc/passwd',
      'C:/Windows/win.ini',
      'a\\b\\c.md',
      'a/./b.md',
      'a//b.md',
      'bad\0name.md',
      'dir/'
    ]
    for (const p of badPaths) {
      expect(() => validateZipPath(p)).toThrow()
      expect(() => writeZip([{ path: p, data: Buffer.from('x') }])).toThrow()
    }
  })

  it('rejects Zip-Slip entry names crafted inside a raw ZIP buffer', () => {
    // Build a valid archive with a safe name of identical byte length, then patch the name bytes to "../evil.txt"
    const archive = writeZip([{ path: 'safe123.txt', data: Buffer.from('boom') }])
    const safeBytes = Buffer.from('safe123.txt', 'utf8')
    const evilBytes = Buffer.from('../evil.txt', 'utf8')
    expect(safeBytes.length).toBe(evilBytes.length)

    let idx = archive.indexOf(safeBytes)
    expect(idx).toBeGreaterThan(-1)
    while (idx !== -1) {
      evilBytes.copy(archive, idx)
      idx = archive.indexOf(safeBytes, idx + 1)
    }

    expect(() => readZip(archive)).toThrow(/forbidden segment|Invalid ZIP entry path/i)
  })

  it('rejects corrupted CRC32', () => {
    const archive = writeZip([{ path: 'note.md', data: Buffer.from('hello world') }])
    // Corrupt last byte of stored data inside local entry (header 30 + name 7 = 37)
    archive[37] ^= 0xff
    expect(() => readZip(archive)).toThrow(/CRC32|decompress/i)
  })

  it('enforces maxTotalBytes guard', () => {
    const archive = writeZip([{ path: 'big.md', data: Buffer.alloc(10_000, 0x41) }])
    expect(() => readZip(archive, { maxTotalBytes: 1024 })).toThrow(/maximum uncompressed size/i)
  })

  it('rejects case-insensitive duplicate entry paths', () => {
    expect(() =>
      writeZip([
        { path: 'Note.md', data: Buffer.from('A') },
        { path: 'note.md', data: Buffer.from('B') }
      ])
    ).toThrow(/Duplicate ZIP entry path/i)
  })
})
