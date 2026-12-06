import { describe, expect, it } from 'vitest'
import { decryptBackup, encryptBackup, HMBACKUP_MAGIC, isEncryptedBackup } from '../src/main/backup/crypto'

describe('backup crypto (.hmbackup)', () => {
  it('encrypts and decrypts payloads with HMBK\\x01 header', () => {
    const plain = Buffer.from('Hushmark backup payload with UTF-8: ÄÖÜß', 'utf8')
    const enc = encryptBackup(plain, 'starke-passphrase-123')

    expect(isEncryptedBackup(enc)).toBe(true)
    expect(enc.subarray(0, 5).equals(HMBACKUP_MAGIC)).toBe(true)
    expect(enc.includes(plain)).toBe(false)

    const dec = decryptBackup(enc, 'starke-passphrase-123')
    expect(dec.equals(plain)).toBe(true)
  })

  it('uses fresh random salt and IV for every encryption', () => {
    const plain = Buffer.from('same content')
    const a = encryptBackup(plain, 'pw')
    const b = encryptBackup(plain, 'pw')
    expect(a.equals(b)).toBe(false)
    expect(decryptBackup(a, 'pw').equals(plain)).toBe(true)
    expect(decryptBackup(b, 'pw').equals(plain)).toBe(true)
  })

  it('fails cleanly on wrong passphrase', () => {
    const enc = encryptBackup(Buffer.from('secret'), 'right-password')
    expect(() => decryptBackup(enc, 'wrong-password')).toThrow(/Entschlüsselung fehlgeschlagen/i)
  })

  it('fails cleanly when header, ciphertext, or authTag is tampered', () => {
    const enc = encryptBackup(Buffer.from('secret data payload'), 'pw')

    // Tamper salt in header (covered by AAD)
    const badHeader = Buffer.from(enc)
    badHeader[6] ^= 0x01
    expect(() => decryptBackup(badHeader, 'pw')).toThrow(/Entschlüsselung fehlgeschlagen/i)

    // Tamper ciphertext
    const badCipher = Buffer.from(enc)
    badCipher[35] ^= 0x80
    expect(() => decryptBackup(badCipher, 'pw')).toThrow(/Entschlüsselung fehlgeschlagen/i)

    // Tamper authTag
    const badTag = Buffer.from(enc)
    badTag[badTag.length - 1] ^= 0x01
    expect(() => decryptBackup(badTag, 'pw')).toThrow(/Entschlüsselung fehlgeschlagen/i)
  })

  it('rejects empty passphrase or truncated/non-hmbackup input', () => {
    expect(() => encryptBackup(Buffer.from('a'), '')).toThrow(/Passphrase/i)
    expect(() => decryptBackup(Buffer.from('short'), 'pw')).toThrow(/truncated/i)
    expect(isEncryptedBackup(Buffer.from('PK\x03\x04'))).toBe(false)
  })
})
