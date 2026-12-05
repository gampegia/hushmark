# Quick capture dictation: design

Status: approved 2026-12-05 (manager calls below) · Branch: `feature/quick-capture-dictation`

## Intent

Users often open Quick Capture (`Ctrl+Alt+N`) to jot down a thought quickly without switching windows. Adding optional local speech-to-text lets them dictate directly into the capture field using a local `whisper-cli` or `whisper` installation with zero API keys, zero network calls, and zero `ffmpeg` dependency.

## Goals

1. **Pure-TypeScript 16 kHz mono WAV capture in the renderer (`src/renderer/src/capture/wav-encoder.ts`, `audio-recorder.ts`).**
   - Manager call: capture microphone audio via `navigator.mediaDevices.getUserMedia({ audio: true })` and Web Audio `AudioContext` targeting `16000 Hz` mono, resampling linearly if the audio device runs at another rate.
   - Encode samples as a standard 44-byte RIFF/WAVE 16-bit signed little-endian PCM `Uint8Array` directly in TypeScript so no `ffmpeg` or external transcoding binary is required.
2. **Strict media permission and bounded IPC (`src/main/capture-window.ts`, `src/preload/capture.ts`, `src/shared/api.ts`).**
   - Manager call: grant the `'media'` permission strictly to the capture window (`webContents === win?.webContents && permission === 'media'`), denying all other windows and permission types.
   - Add `TranscribeResult` (`{ ok: true; text: string } | { ok: false; error: string }`) and `CaptureApi.transcribe(wavBytes: Uint8Array)` over `capture:transcribe`, gated by `fromCapture(e)` and a `10 MB` byte cap.
3. **Local recognizer execution in main (`src/main/dictation.ts`, `src/main/config.ts`).**
   - Manager call: support optional `dictation?: { command?: string; modelPath?: string; language?: string; argsTemplate?: string[] }` in `Config`, normalized defensively on load.
   - `transcribeAudio(wav, opts, runner)` writes a temporary `.wav` file to `os.tmpdir()` (always removed in `finally`), resolves `whisper-cli` or `whisper` from `opts.command` or `PATH` (plus common local model locations `%LOCALAPPDATA%\whisper\`, `~/.cache/whisper/`, and `HUSHMARK_WHISPER_MODEL`), and runs it via `execFile` (`windowsHide: true`, 30 s timeout, injectable runner for tests).
   - Default language is `'de'` when omitted; output is normalized to a single line (stripping Whisper timestamps and blank-audio markers) and returns a clear German setup hint if no local recognizer or model is found.
4. **Quick Capture UI and state machine (`src/renderer/capture.html`, `capture.css`, `capture-view.ts`).**
   - Manager call: keep `CAPTURE_SIZE` fixed at `560 x 96` px and style solely with existing design tokens in `styles.css` (zero hardcoded colors in `capture.css`).
   - Wrap `#capture-input` and `#capture-mic` (`tabIndex=-1`, `mousedown` `preventDefault()`, `aria-label="Diktieren (Ctrl+M)"`, `aria-pressed`) in `.capture-input-row` so the input never loses focus.
   - `Ctrl+M` or clicking `#capture-mic` drives the `'idle' | 'recording' | 'transcribing'` state machine:
     - `Esc` while recording cancels recording without closing the window.
     - `Enter` while recording stops recording and transcribes without blindly submitting.
     - Window `blur`, `show()`, and `dispose()` stop and discard any active microphone stream and invalidate pending transcriptions.
     - Transcripts insert at the input caret with smart spacing and trigger `scheduleDraft()`.

## Non-goals

- Bundling Whisper binaries or large GGML models in the Electron installer.
- Cloud speech-to-text APIs or API key settings UI.
- Dictation inside the main TipTap editor window (this covers Quick Capture only).

## Architecture

- `src/shared/api.ts`: `TranscribeResult`, `CaptureApi.transcribe`, `DictationConfig`.
- `src/main/config.ts`: optional `dictation?: DictationConfig` field on `Config` and `normalizeDictation`.
- `src/main/dictation.ts`: `transcribeAudio`, temp file lifecycle, binary/model detection, transcript cleanup, injectable `ExecRunner`.
- `src/main/capture-window.ts`: `'media'` permission request handler scoped to capture window, `capture:transcribe` IPC handler with sender and 10 MB size guards.
- `src/preload/capture.ts`: expose `transcribe(wavBytes)` on `window.capture`.
- `src/renderer/src/capture/wav-encoder.ts`: `mergeFloat32Chunks`, `resampleLinear`, `encodeWav`.
- `src/renderer/src/capture/audio-recorder.ts`: `createAudioRecorder` wrapping `getUserMedia` and `AudioContext`.
- `src/renderer/capture.html`, `src/renderer/src/capture/capture.css`, `src/renderer/src/capture/capture-view.ts`: `.capture-input-row`, `#capture-mic`, `Ctrl+M` shortcut, dictation state machine, caret insertion.
- `src/main/index.ts`: wire `transcribeAudio` with `config.data.dictation` into `createCaptureWindow`.

## Docs to update

- `SPEC.md`: document Quick Capture dictation shortcut, state machine, local `whisper-cli` / `whisper` execution, and config options under Tray & quick capture.
- `README.md`: document `Ctrl+M` dictation in Quick Capture and list the new modules in Project layout.
