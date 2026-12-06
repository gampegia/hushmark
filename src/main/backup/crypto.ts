// Optional .hmbackup encryption envelope:
// HMBK\x01 (5B) + salt (16B) + IV (12B) + AES-256-GCM ciphertext + authTag (16B)
// Key derived via scrypt. Pure Node 22 built-in node:crypto.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

export const HMBACKUP_MAGIC = Buffer.from([0x48, 0x4d, 0x42, 0x4b, 0x01]) // "HMBK\x01"
const SALT_LEN = 16
const IV_LEN = 12
const TAG_LEN = 16
const HEADER_LEN = HMBACKUP_MAGIC.length + SALT_LEN + IV_LEN // 33 bytes
const KEY_LEN = 32
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 } as const

/** Returns true if the buffer starts with the .hmbackup v1 header magic. */
export function isEncryptedBackup(data: Buffer): boolean {
  return Buffer.isBuffer(data) && data.length >= HMBACKUP_MAGIC.length && data.subarray(0, HMBACKUP_MAGIC.length).equals(HMBACKUP_MAGIC)
}

/** Encrypts a backup archive buffer into a .hmbackup AES-256-GCM envelope. */
export function encryptBackup(plaintext: Buffer, passphrase: string): Buffer {
  if (!passphrase || passphrase.length === 0) {
    throw new Error('Passphrase must not be empty')
  }
  const salt = randomBytes(SALT_LEN)
  const iv = randomBytes(IV_LEN)
  const key = scryptSync(passphrase, salt, KEY_LEN, SCRYPT_OPTS)
  const header = Buffer.concat([HMBACKUP_MAGIC, salt, iv])

  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(header)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  return Buffer.concat([header, ciphertext, authTag])
}

/** Decrypts a .hmbackup AES-256-GCM envelope; throws on wrong passphrase or tampering. */
export function decryptBackup(envelope: Buffer, passphrase: string): Buffer {
  if (!passphrase || passphrase.length === 0) {
    throw new Error('Passphrase must not be empty')
  }
  if (!Buffer.isBuffer(envelope) || envelope.length < HEADER_LEN + TAG_LEN) {
    throw new Error('Invalid encrypted backup: file is truncated')
  }
  if (!envelope.subarray(0, HMBACKUP_MAGIC.length).equals(HMBACKUP_MAGIC)) {
    throw new Error('Invalid encrypted backup: unrecognized header')
  }

  const header = envelope.subarray(0, HEADER_LEN)
  const salt = envelope.subarray(HMBACKUP_MAGIC.length, HMBACKUP_MAGIC.length + SALT_LEN)
  const iv = envelope.subarray(HMBACKUP_MAGIC.length + SALT_LEN, HEADER_LEN)
  const authTag = envelope.subarray(envelope.length - TAG_LEN)
  const ciphertext = envelope.subarray(HEADER_LEN, envelope.length - TAG_LEN)

  const key = scryptSync(passphrase, salt, KEY_LEN, SCRYPT_OPTS)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAAD(header)
  decipher.setAuthTag(authTag)

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    throw new Error('Entschlüsselung fehlgeschlagen: Passphrase falsch oder Backup beschädigt.')
  }
}
