/** Pure-TypeScript 16 kHz mono 16-bit PCM WAV encoder (no ffmpeg required). */
export const TARGET_SAMPLE_RATE = 16000

/** Concatenate recorded Float32 audio chunks into one contiguous buffer. */
export function mergeFloat32Chunks(chunks: readonly Float32Array[]): Float32Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/** Linearly resample mono PCM samples from `fromRate` to `toRate` (default 16000 Hz). */
export function resampleLinear(
  samples: Float32Array,
  fromRate: number,
  toRate = TARGET_SAMPLE_RATE
): Float32Array {
  if (fromRate <= 0 || toRate <= 0 || fromRate === toRate || samples.length === 0) return samples
  const ratio = fromRate / toRate
  const length = Math.max(1, Math.floor(samples.length / ratio))
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const a = samples[idx] ?? 0
    const b = samples[Math.min(idx + 1, samples.length - 1)] ?? a
    out[i] = a + (b - a) * frac
  }
  return out
}

/** Encode mono Float32 samples in [-1, 1] as a 44-byte RIFF/WAVE 16-bit PCM Uint8Array. */
export function encodeWav(samples: Float32Array, sampleRate = TARGET_SAMPLE_RATE): Uint8Array {
  const rate = Math.max(1, Math.round(sampleRate))
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // PCM subchunk size
  view.setUint16(20, 1, true) // linear PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true) // byte rate: sampleRate * channels * 2
  view.setUint16(32, 2, true) // block align: channels * 2
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataBytes, true)

  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i]
    const clamped = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
    view.setInt16(44 + i * 2, int16, true)
  }

  return new Uint8Array(buffer)
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}
