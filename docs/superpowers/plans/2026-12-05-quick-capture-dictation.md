# Quick capture dictation implementation plan

Spec: `docs/superpowers/specs/2026-12-05-quick-capture-dictation-design.md`
Branch: `feature/quick-capture-dictation`

## Steps

1. **Shared types and config (`src/shared/api.ts`, `src/main/config.ts`)**
   - Add `DictationConfig`, `TranscribeResult`, and `CaptureApi.transcribe(wavBytes: Uint8Array)` to `src/shared/api.ts`.
   - Add optional `dictation?: DictationConfig` to `Config` in `src/main/config.ts` with `normalizeDictation`.

2. **Pure-TS WAV encoder and audio recorder (`src/renderer/src/capture/wav-encoder.ts`, `audio-recorder.ts`)**
   - Write `tests/wav-encoder.test.ts` first (TDD): RIFF/WAVE 44-byte header, 16 kHz mono PCM values, clamping, NaN guard, chunk merging, linear resampling.
   - Implement `wav-encoder.ts` and `audio-recorder.ts`.

3. **Main-process dictation engine (`src/main/dictation.ts`)**
   - Write `tests/dictation.test.ts` first (TDD): temp WAV creation and cleanup in `finally` (on success and error), byte cap and empty input handling, `whisper-cli` and `whisper` auto-detection, model discovery (`modelPath`, `HUSHMARK_WHISPER_MODEL`, `%LOCALAPPDATA%\whisper\`, `~/.cache/whisper/`), custom `argsTemplate` substitution, timeout/error/missing-binary German hints, transcript cleanup, and `ConfigStore` dictation normalization.
   - Implement `src/main/dictation.ts`.

4. **Capture window IPC, permission gate, and preload (`src/main/capture-window.ts`, `src/preload/capture.ts`, `src/main/index.ts`)**
   - Scope `setPermissionRequestHandler` strictly to `webContents === win?.webContents && permission === 'media'`.
   - Add `capture:transcribe` handler gated by `fromCapture(e)` and 10 MB limit, cleaned up in `destroy()`.
   - Expose `transcribe` in `src/preload/capture.ts` and wire `transcribeAudio` in `src/main/index.ts`.

5. **Quick Capture UI and state machine (`src/renderer/capture.html`, `capture.css`, `capture-view.ts`)**
   - Write `tests/capture-dictation-ui.test.ts` first (TDD): `#capture-mic` accessibility attributes and focus preservation, `Ctrl+M` toggle, `'idle' | 'recording' | 'transcribing'` transitions, `Esc` while recording cancels without closing, `Enter` while recording stops and transcribes without submitting, `blur` stops and discards mic stream, transcript insertion at caret with `scheduleDraft()`, error handling.
   - Update `capture.html`, `capture.css` (CSS tokens only), and `capture-view.ts`.

6. **Documentation and verification**
   - Update `SPEC.md` and `README.md` (plain English, zero em dashes).
   - Run `npm run typecheck`, `npm run build`, and `npx vitest run --exclude tests/mcp-notes-write.test.ts`.
   - Commit cleanly on `feature/quick-capture-dictation`.
