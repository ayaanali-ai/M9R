# Pill dictation implementation checkpoint — 2026-11-28

## Preserved preview

- `http://127.0.0.1:1431/?notch` and `http://127.0.0.1:1458/?notch` still serve the isolated installed-build recovery source documented in [pill-1458-recovery.md](./pill-1458-recovery.md).
- No source edits were made in that isolated preview folder for the dictation changes below. The server previews were left open and unchanged.
- These dictation changes are in the main `pill/` and `overlay/` source tree; they are not part of the 1431/1458 recovery preview or the installed executable yet.

## Source changes

- Windows dictation uses the local `tiny.en-q5_1` model and emits bounded interim recognition updates during recording.
- A session ID ties native interim events to the active composer session.
- The native stop command closes audio collection, waits for the full-capture transcription, and returns the transcript in the command response. This removes the previous race between a final transcript event and a separate ended event.
- The composer handles release while start/listener setup is still pending, and distinguishes starting, listening, and transcribing. Only the full-pass text is inserted into the editable draft.
- Model and microphone errors are retained and shown on the next attempt; the mic tooltip matches the actual `Ctrl+Alt` shortcut.
- Tauri start/stop waits run on the blocking pool so whisper work does not block the async UI runtime.
- The computer-use source review found no missing integration in the scoped structured-first accessibility-tree and fresh-reference paths. No additional speculative changes were made in that pass.

## Verification and remaining acceptance

- No build, install, or tests were run in this pass. `git diff --check` reported no whitespace errors.
- A source checkpoint was saved at [`dirty-source-checkpoint-2026-11-28.zip`](./dirty-source-checkpoint-2026-11-28.zip), SHA-256 `A17BFA60B8B28416CE5A9E05B8B0AE1D382C164CDC093223A921F9D5E8B2AC8D`. It preserves the directory structure for the current pill source, Tauri overlay source/config, native-input-host source, native computer-use source, relevant tests, and local progress notes.
- The repository is dirty; `BUILD_INSTALL_FLOW.md` forbids candidate builds from a dirty tree. These source changes are not installed.
- Live microphone verification remains open: first interim latency, release during start and during an interim pass, repeated holds, final words on recordings longer than four seconds, silence, model download/load failure, missing or blocked input, and editing the resulting draft before sending.
- An interim inference already running when the owner releases can still delay the final-pass start by the remaining inference time. No end-to-end latency or accuracy claim is established.

## Do not confuse these source states

- Installed app: clean commit `c6169a92` per the receipt in [pill-1458-recovery.md](./pill-1458-recovery.md).
- 1431/1458 preview: isolated recovery copy of that installed baseline with the portrait update.
- Current editable checkout: dirty `codex/recovery-build-20261110` with separate pill UI, dictation, native input, and computer-use changes. Do not reset the checkout to make it resemble the installed baseline.
