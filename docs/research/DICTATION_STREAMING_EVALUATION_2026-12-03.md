# Dictation streaming evaluation — 2026-12-03

## Scope and outcome

This closes the item 6 research pass only. No source, model, runtime, build, or
installation was changed. The model choice remains open pending a same-machine
latency and accuracy comparison.

The product goal is push-to-talk dictation where recognition runs while the
owner speaks and the final words are available immediately after release. Keep
the model small, offline, and free to use. "Instant" is a user experience goal,
not a measured M9R result; a useful engineering target is under 200 ms from the
end of speech to final text, measured on the actual Windows machine.

## What LLVM is doing here

- `C:\Program Files\LLVM` occupies 3,202,121,791 bytes (about 2.98 GiB) and
  was created on November 22, 2026.
- The current `whisper-rs-sys` build dependency uses `bindgen` to generate Rust
  FFI bindings from Whisper headers. `bindgen` loads LLVM's `libclang.dll`; this
  installation contains that library. This makes LLVM strongly connected to
  building the current dictation dependency, not to the 31 MiB speech model.
- The dependency build script also has a `WHISPER_DONT_GENERATE_BINDINGS`
  switch to use its checked-in bindings. That suggests LLVM may be avoidable
  for this build, but this was not tested. Whisper's C++ code still has to be
  compiled by the configured CMake toolchain.
- No evidence was found that the shipped M9R runtime needs the LLVM installation
  to transcribe. Do not delete LLVM on this evidence alone: the build switch
  needs a controlled compile check, and other software on this machine may use
  LLVM independently.

## Current M9R path and latency source

The current engine is local `whisper.cpp` through `whisper-rs`, using the
English-only `tiny.en-q5_1` model (about 31 MiB, MIT model card). It loads once
and retains an inference state. During a hold, it can run up to two synchronous
previews, on a 1.25 second polling loop. Each preview uses a trailing four
second window. On release, M9R closes capture, down-mixes/resamples the whole
recording, then performs a final whole-recording decode. A preview already in
progress also blocks the worker from processing the release command.

So the release delay is structurally expected: some decoding is repeated after
release and the worker is serial. Public model file size does not establish
recognition latency. Existing source notes report that the previous `base`
model took about 8–16 seconds for an 8 second clip on this machine; there is no
same-machine, current `tiny.en-q5_1` latency/accuracy measurement in the repo.

## Options worth comparing

| Path | Fit for the goal | Cost / uncertainty |
| --- | --- | --- |
| Stream the current Whisper engine | Best first experiment if current recognition quality is acceptable: process bounded audio increments during speech, track stable partials, and finalize the latest result on release. Avoid replaying the entire clip after release unless the streaming result is incomplete. | Requires careful rolling-context, final-word, silence, and cancellation behavior. Current preview code is not a streaming implementation. Must measure its actual accuracy and CPU cost. |
| Moonshine Tiny Streaming | Strongest alternative candidate found: 34M parameters, English streaming, MIT licensed, published 12.00% WER average across eight Open ASR datasets. Its streaming design does decoding during speech. | Public WER is not directly comparable to M9R Whisper results. The library/runtime and Windows CPU behavior need validation on this exact machine. Quantized and float scores differ. |
| Sherpa-ONNX streaming Zipformer | Offline streaming model/runtime option with Windows and Rust integration paths; published English 20M model is a plausible small candidate. | Different runtime and packaging footprint; the cited model is trained on LibriSpeech, so real dictation/domain accuracy is uncertain. Needs a live Windows integration and benchmark. |
| Vosk small English | Mature offline streaming/API option; small model is about 40 MB and Apache 2.0. | Official table lists 9.85 WER on LibriSpeech test-clean and 10.38 on TED-LIUM, but these are not comparable to Moonshine's aggregate or M9R phrases. The project reports about 300 MB runtime memory for small models. |
| Windows speech API | No-go for the current unpackaged desktop app based on prior live findings: WinRT speech recognition required MSIX identity; SAPI5 returned fluent but unrelated text. | Reconsider only if packaging or OS capabilities change and a verified offline API becomes available. |
| Hosted speech service | Could be a useful external speed/accuracy reference in a controlled comparison. | Internet and audio disclosure; not reliably free without limits. It does not satisfy offline operation. |

Distil-Whisper is not shortlisted for this objective: its `distil-small.en`
checkpoint has 166M parameters, so it is not a small replacement for the
current 31 MiB model and is not itself a streaming solution.

## Recommendation and deferred work

1. Keep the current model and LLVM installation unchanged for now.
2. When item 6 implementation/benchmark work is scheduled, use the same set of
   recorded owner-approved phrases and noise conditions to compare current
   Whisper, a streaming Whisper path, and Moonshine Tiny Streaming. Include
   Sherpa only if the first comparison fails the speed or accuracy target.
3. Measure release-to-final-text latency, word errors (including trailing
   words and names), CPU use, peak memory, model/runtime download size, and
   first-run load cost. Public WER numbers alone cannot select the winner.
4. Test the bundled-bindings switch in a clean, controlled build before
   considering LLVM removal. Do not fold that toolchain experiment into a
   user-facing dictation change.

Implementation is deferred while item 7 (cursor overlay) receives priority.

## Sources

- Current source: `overlay/src-tauri/src/native_dictation.rs`,
  `overlay/src-tauri/Cargo.toml`.
- Resolved `whisper-rs-sys` 0.15.0 build script and manifest in the local Cargo
  registry: `build.rs` invokes bindgen and exposes the bundled-bindings switch;
  its manifest declares bindgen 0.72.
- Whisper model sizes and license: [ggerganov/whisper.cpp model card](https://huggingface.co/ggerganov/whisper.cpp).
- Moonshine available models, license, and accuracy reporting:
  [official model list](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md).
- Moonshine's definition and measurement of end-of-speech latency:
  [official benchmark notes](https://github.com/moonshine-ai/moonshine/blob/main/docs/using/benchmarks.md).
- Vosk model sizes, reported WER, license, and runtime memory:
  [official model list](https://alphacephei.com/vosk/models).
- Sherpa-ONNX streaming Zipformer model and integration references:
  [official model page](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html#csukuangfj-sherpa-onnx-streaming-zipformer-en-20m-2023-02-17),
  [official Rust API install guide](https://k2-fsa.github.io/sherpa/onnx/rust-api/install.html).
