import { describe, expect, it } from 'vitest'
import { encodeWav, mergeFloat32Chunks, resampleLinear, TARGET_SAMPLE_RATE } from '../src/renderer/src/capture/wav-encoder'

function ascii(bytes: Uint8Array, start: number, len: number): string {
  return String.fromCharCode(...bytes.slice(start, start + len))
}

describe('wav-encoder', () => {
  it('writes a valid 44-byte RIFF/WAVE header for 16 kHz mono 16-bit PCM', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1])
    const wav = encodeWav(samples)
    expect(wav.byteLength).toBe(44 + samples.length * 2)

    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(ascii(wav, 0, 4)).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2)
    expect(ascii(wav, 8, 4)).toBe('WAVE')
    expect(ascii(wav, 12, 4)).toBe('fmt ')
    expect(view.getUint32(16, true)).toBe(16) // PCM subchunk size
    expect(view.getUint16(20, true)).toBe(1) // PCM format
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(TARGET_SAMPLE_RATE)
    expect(view.getUint32(28, true)).toBe(TARGET_SAMPLE_RATE * 2) // byte rate
    expect(view.getUint16(32, true)).toBe(2) // block align
    expect(view.getUint16(34, true)).toBe(16) // bits per sample
    expect(ascii(wav, 36, 4)).toBe('data')
    expect(view.getUint32(40, true)).toBe(samples.length * 2)
  })

  it('encodes 16-bit signed PCM samples and clamps out-of-range or NaN values', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 1.5, -1.5, Number.NaN]))
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(view.getInt16(44, true)).toBe(0)
    expect(view.getInt16(46, true)).toBe(32767)
    expect(view.getInt16(48, true)).toBe(-32768)
    expect(view.getInt16(50, true)).toBe(32767)
    expect(view.getInt16(52, true)).toBe(-32768)
    expect(view.getInt16(54, true)).toBe(0)
  })

  it('merges Float32 chunks in order', () => {
    const merged = mergeFloat32Chunks([
      new Float32Array([0.1, 0.2]),
      new Float32Array([]),
      new Float32Array([0.3])
    ])
    expect(Array.from(merged).map((v) => Number(v.toFixed(4)))).toEqual([0.1, 0.2, 0.3])
  })

  it('resamples linearly when device sample rate differs from 16 kHz', () => {
    const input = new Float32Array([0, 0.5, 1, 0.5, 0, -0.5])
    expect(resampleLinear(input, 16000, 16000)).toBe(input)

    // 48 kHz -> 16 kHz (3:1 ratio): 6 samples -> 2 samples
    const down = resampleLinear(input, 48000, 16000)
    expect(down.length).toBe(2)
    expect(down[0]).toBeCloseTo(0, 5)
    expect(down[1]).toBeCloseTo(0.5, 5)
  })
})
