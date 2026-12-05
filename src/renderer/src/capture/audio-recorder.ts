import { encodeWav, mergeFloat32Chunks, resampleLinear, TARGET_SAMPLE_RATE } from './wav-encoder'

export interface ActiveRecording {
  stop(): Promise<Uint8Array>
  cancel(): void
}

export interface AudioRecorder {
  start(): Promise<ActiveRecording>
}

/** Browser microphone recorder targeting 16 kHz mono WAV via Web Audio API. */
export function createAudioRecorder(): AudioRecorder {
  return {
    async start(): Promise<ActiveRecording> {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('NO_MEDIA_DEVICES')
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) {
        for (const t of stream.getTracks()) t.stop()
        throw new Error('NO_AUDIO_CONTEXT')
      }

      let ctx: AudioContext
      try {
        ctx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE })
      } catch {
        ctx = new AudioCtx()
      }

      try {
        if (ctx.state === 'suspended') await ctx.resume()
        const source = ctx.createMediaStreamSource(stream)
        const processor = ctx.createScriptProcessor(4096, 1, 1)
        const mute = ctx.createGain()
        mute.gain.value = 0

        const chunks: Float32Array[] = []
        processor.onaudioprocess = (ev) => {
          const channel = ev.inputBuffer.getChannelData(0)
          chunks.push(new Float32Array(channel))
        }

        source.connect(processor)
        processor.connect(mute)
        mute.connect(ctx.destination)

        let closed = false
        const cleanup = (): void => {
          if (closed) return
          closed = true
          processor.onaudioprocess = null
          try {
            processor.disconnect()
          } catch {
            /* ignore */
          }
          try {
            source.disconnect()
          } catch {
            /* ignore */
          }
          try {
            mute.disconnect()
          } catch {
            /* ignore */
          }
          for (const t of stream.getTracks()) t.stop()
          void ctx.close().catch(() => {})
        }

        return {
          async stop(): Promise<Uint8Array> {
            const sampleRate = ctx.sampleRate || TARGET_SAMPLE_RATE
            cleanup()
            const merged = mergeFloat32Chunks(chunks)
            chunks.length = 0
            const resampled = resampleLinear(merged, sampleRate, TARGET_SAMPLE_RATE)
            return encodeWav(resampled, TARGET_SAMPLE_RATE)
          },
          cancel(): void {
            chunks.length = 0
            cleanup()
          }
        }
      } catch (err) {
        for (const t of stream.getTracks()) t.stop()
        void ctx.close().catch(() => {})
        throw err
      }
    }
  }
}
