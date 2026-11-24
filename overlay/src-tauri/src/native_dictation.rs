// Gated behind the "dictation" Cargo feature (default-on -- see overlay/src-tauri/Cargo.toml) because
// whisper-rs compiles whisper.cpp/ggml from C++ via CMake on every build, the single biggest build-time
// cost in this crate. `cargo build --no-default-features` skips that compile entirely for dev work
// unrelated to dictation, falling back to the stub below so main.rs's three call sites still link.
#[cfg(not(feature = "dictation"))]
pub fn init(_app: tauri::AppHandle) {}
#[cfg(not(feature = "dictation"))]
pub fn start() -> Result<(), String> {
    Err("Dictation was not compiled into this build (built with --no-default-features)".to_string())
}
#[cfg(not(feature = "dictation"))]
pub fn stop() -> Result<(), String> {
    Ok(())
}

#[cfg(feature = "dictation")]
mod enabled {

// Native Windows dictation. WebView2 cannot run the Web Speech API's cloud recognizer -- confirmed live
// 2026-10-10: `new webkitSpeechRecognition().start()` fires onstart then immediately onerror "network", every
// time, regardless of microphone permission. WinRT's Windows.Media.SpeechRecognition requires MSIX package
// identity, which this unpackaged NSIS-only app doesn't have. Classic SAPI5 (the COM ISpRecognizer/
// ISpRecoContext/ISpRecoGrammar interfaces) ran without those constraints, but its untrained acoustic model
// produced confidently fluent, essentially unrelated output -- confirmed live 2026-11-22 against real speech
// -- with no way to retrain it (the Windows "Set up Speech Recognition" wizard that used to do this was
// removed in recent builds). This module replaces all of that with a local whisper.cpp model via whisper-rs:
// fully offline, MIT-licensed like the model weights, and push-to-talk means a single-shot transcription on
// release is enough, so no real-time streaming is needed. It owns a single background thread for the
// lifetime of the app; the model is downloaded once (if missing) and loaded once, then reused across every
// Ctrl+Alt press.
use std::path::PathBuf;
use std::process::Command;
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use tauri::{AppHandle, Emitter};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

// ggerganov's own hosted ggml conversions of the official Whisper weights -- the standard source whisper.cpp
// itself points users to. Started on "base" for accuracy, but CPU-only transcription on this machine ran
// 1-1.5x realtime (8-16s for an 8s clip) even after reusing the inference state and confirming AVX2 was
// already enabled by the build -- neither quantizing nor dropping multilingual support meaningfully helped,
// so this is close to "base"'s real floor without a GPU. Switched to "tiny.en" 2026-11-22 (user's explicit
// choice, trading accuracy for speed) after base's ceiling became clear.
const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin";
const WHISPER_SAMPLE_RATE: u32 = 16_000;

enum Command_ {
    Start(Sender<Result<(), String>>),
    Stop(Sender<Result<(), String>>),
}

static COMMANDS: OnceLock<Sender<Command_>> = OnceLock::new();

/// Starts the dedicated recognizer thread. Call once, at app setup.
pub fn init(app: AppHandle) {
    let (tx, rx) = channel::<Command_>();
    if COMMANDS.set(tx).is_err() {
        eprintln!("M9R: native dictation thread already started");
        return;
    }
    thread::spawn(move || run(app, rx));
}

pub fn start() -> Result<(), String> {
    let tx = COMMANDS.get().ok_or("Windows dictation is not initialized")?;
    let (reply, receive) = channel();
    tx.send(Command_::Start(reply)).map_err(|_| "Windows dictation stopped".to_string())?;
    receive.recv_timeout(Duration::from_secs(4)).map_err(|_| "Windows dictation did not start in time".to_string())?
}

pub fn stop() -> Result<(), String> {
    let tx = COMMANDS.get().ok_or("Windows dictation is not initialized")?;
    let (reply, receive) = channel();
    tx.send(Command_::Stop(reply)).map_err(|_| "Windows dictation stopped".to_string())?;
    // Transcription runs before this replies, so give it real headroom on top of the capture itself.
    receive.recv_timeout(Duration::from_secs(30)).map_err(|_| "Windows dictation did not stop in time".to_string())?
}

fn model_path() -> PathBuf {
    crate::m9r_home().join("models").join("ggml-tiny.en.bin")
}

/// Downloads the model into app data on first use via the `curl.exe` bundled with Windows since 1803 --
/// deliberately avoiding adding an HTTP/TLS crate dependency just for a one-time download.
fn ensure_model(app: &AppHandle, debug: bool) -> Result<PathBuf, String> {
    let path = model_path();
    if path.is_file() {
        return Ok(path);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if debug { eprintln!("M9R: downloading speech model to {}", path.display()); }
    let _ = app.emit("dictation-unavailable", "Downloading the speech model for the first time (about 140MB). Try again in a minute.");
    let tmp = path.with_extension("bin.part");
    let mut cmd = Command::new("curl.exe");
    cmd.args(["-L", "-sS", "--fail", "-o"]).arg(&tmp).arg(MODEL_URL);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let status = cmd.status().map_err(|e| format!("Couldn't run curl to fetch the speech model: {e}"))?;
    if !status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Speech model download failed (curl exit {status})"));
    }
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    if debug { eprintln!("M9R: speech model downloaded"); }
    Ok(path)
}

struct Capture {
    stream: cpal::Stream,
    buffer: Arc<Mutex<Vec<f32>>>,
    input_rate: u32,
    channels: u16,
    started: std::time::Instant,
    error_count: Arc<std::sync::atomic::AtomicUsize>,
}

impl Capture {
    fn finish(self) -> Vec<f32> {
        drop(self.stream); // stops the callback from pushing any more samples
        let elapsed = self.started.elapsed();
        let raw = std::mem::take(&mut *self.buffer.lock().unwrap_or_else(|e| e.into_inner()));
        let errors = self.error_count.load(std::sync::atomic::Ordering::Relaxed);
        eprintln!(
            "M9R: dictation capture ran {:.2}s, {} raw samples @ {}Hz x{}ch, {errors} stream error(s)",
            elapsed.as_secs_f32(), raw.len(), self.input_rate, self.channels,
        );
        resample_to_mono_16k(&raw, self.input_rate, self.channels)
    }
}

/// Opens the default microphone and starts buffering raw samples in memory; released into a flattened,
/// resampled buffer by `Capture::finish` on Stop. Mirrors how SAPI's SpMMAudioIn bound the default mic.
fn start_capture() -> Result<Capture, String> {
    let host = cpal::default_host();
    let device = host.default_input_device().ok_or("No microphone found")?;
    let config = device.default_input_config().map_err(|e| e.to_string())?;
    let input_rate = config.sample_rate();
    let channels = config.channels();
    let sample_format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();
    let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
    let buf = buffer.clone();
    let error_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let err_count_for_fn = error_count.clone();
    let err_fn = move |e: cpal::Error| {
        err_count_for_fn.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        eprintln!("M9R: dictation audio stream error: {e}");
    };
    let stream = match sample_format {
        cpal::SampleFormat::F32 => device.build_input_stream(
            stream_config,
            move |data: &[f32], _: &cpal::InputCallbackInfo| {
                if let Ok(mut b) = buf.lock() { b.extend_from_slice(data); }
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            stream_config,
            move |data: &[i16], _: &cpal::InputCallbackInfo| {
                if let Ok(mut b) = buf.lock() { b.extend(data.iter().map(|&s| s as f32 / i16::MAX as f32)); }
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            stream_config,
            move |data: &[u16], _: &cpal::InputCallbackInfo| {
                if let Ok(mut b) = buf.lock() { b.extend(data.iter().map(|&s| (s as f32 - 32768.0) / 32768.0)); }
            },
            err_fn,
            None,
        ),
        other => return Err(format!("Unsupported microphone sample format: {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok(Capture { stream, buffer, input_rate, channels, started: std::time::Instant::now(), error_count })
}

/// Down-mixes to mono and linearly resamples to the 16kHz whisper.cpp requires -- the default mic is
/// typically 44.1/48kHz stereo, never 16kHz mono on its own.
fn resample_to_mono_16k(raw: &[f32], input_rate: u32, channels: u16) -> Vec<f32> {
    let channels = channels.max(1) as usize;
    let mono: Vec<f32> = if channels == 1 {
        raw.to_vec()
    } else {
        raw.chunks(channels).map(|frame| frame.iter().sum::<f32>() / channels as f32).collect()
    };
    if mono.is_empty() || input_rate == WHISPER_SAMPLE_RATE {
        return mono;
    }
    let ratio = input_rate as f64 / WHISPER_SAMPLE_RATE as f64;
    let out_len = ((mono.len() as f64) / ratio).round() as usize;
    (0..out_len)
        .map(|i| {
            let src = i as f64 * ratio;
            let idx = src as usize;
            let frac = (src - idx as f64) as f32;
            let a = mono.get(idx).copied().unwrap_or(0.0);
            let b = mono.get(idx + 1).copied().unwrap_or(a);
            a + (b - a) * frac
        })
        .collect()
}

/// Reuses the one long-lived `WhisperState` across every hold instead of calling `ctx.create_state()`
/// per transcription -- that allocates ~220MB of fresh compute buffers every time (see the
/// `whisper_init_state` log lines), which was most of the "couple seconds" lag the user felt between
/// release and getting text back. Confirmed live 2026-11-22.
fn transcribe(state: &mut whisper_rs::WhisperState, samples: &[f32]) -> Result<String, String> {
    if samples.is_empty() {
        return Ok(String::new());
    }
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(Some("en"));
    params.set_translate(false);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    let threads = std::thread::available_parallelism().map(|n| n.get() as i32).unwrap_or(4);
    params.set_n_threads(threads);
    state.full(params, samples).map_err(|e| e.to_string())?;
    let n = state.full_n_segments();
    let mut text = String::new();
    for i in 0..n {
        if let Some(segment) = state.get_segment(i) {
            if let Ok(piece) = segment.to_str_lossy() {
                let piece = piece.trim();
                // Whisper emits bracketed/parenthesized tags like "[BLANK_AUDIO]" or "(silence)" for
                // non-speech instead of leaving the segment empty -- confirmed live 2026-11-22 on a short,
                // mostly-silent capture. These are never real dictated words, so they're dropped here
                // rather than surfacing as if the user had said them.
                let is_tag = !piece.is_empty()
                    && ((piece.starts_with('[') && piece.ends_with(']')) || (piece.starts_with('(') && piece.ends_with(')')));
                if !piece.is_empty() && !is_tag {
                    if !text.is_empty() { text.push(' '); }
                    text.push_str(piece);
                }
            }
        }
    }
    Ok(text)
}

fn run(app: AppHandle, rx: std::sync::mpsc::Receiver<Command_>) {
    let debug = std::env::var("M9R_DEBUG").as_deref() == Ok("1");
    let model = match ensure_model(&app, debug) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("M9R: could not obtain the speech model: {e}");
            let _ = app.emit("dictation-unavailable", format!("Couldn't download the speech model: {e}"));
            return;
        }
    };
    if debug { eprintln!("M9R: loading whisper model from {}", model.display()); }
    let ctx = match WhisperContext::new_with_params(&model, WhisperContextParameters::default()) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("M9R: could not load the speech model: {e}");
            let _ = app.emit("dictation-unavailable", format!("Couldn't load the speech model: {e}"));
            return;
        }
    };
    let mut state = match ctx.create_state() {
        Ok(s) => s,
        Err(e) => {
            eprintln!("M9R: could not create a whisper inference state: {e}");
            let _ = app.emit("dictation-unavailable", format!("Couldn't prepare the speech model: {e}"));
            return;
        }
    };
    if debug { eprintln!("M9R: whisper model loaded, entering command loop"); }

    let mut capture: Option<Capture> = None;
    loop {
        match rx.recv() {
            Ok(Command_::Start(reply)) => {
                if capture.is_some() {
                    let _ = reply.send(Ok(()));
                    continue;
                }
                match start_capture() {
                    Ok(c) => {
                        if debug { eprintln!("M9R: dictation capture started"); }
                        capture = Some(c);
                        let _ = reply.send(Ok(()));
                    }
                    Err(e) => {
                        eprintln!("M9R: dictation capture could not start: {e}");
                        let _ = reply.send(Err(e));
                    }
                }
            }
            Ok(Command_::Stop(reply)) => {
                let Some(c) = capture.take() else {
                    let _ = reply.send(Ok(()));
                    continue;
                };
                let samples = c.finish();
                let _ = reply.send(Ok(()));
                // Capture stops instantly on release, but whisper's own inference over that audio takes a
                // visible moment (seconds, not milliseconds, even for a short phrase on CPU) -- without this,
                // the pill just sat on "Listening..." with no sign it was doing anything. Reuses the existing
                // interim-text event so the frontend needs no changes to show it.
                let _ = app.emit("dictation-interim", "Transcribing…");
                if debug { eprintln!("M9R: captured {} samples at 16kHz, transcribing...", samples.len()); }
                let transcribe_started = std::time::Instant::now();
                match transcribe(&mut state, &samples) {
                    Ok(text) if !text.trim().is_empty() => {
                        if debug { eprintln!("M9R: transcribed in {:.2}s: {text:?}", transcribe_started.elapsed().as_secs_f32()); }
                        let _ = app.emit("dictation-final", text.trim().to_string());
                    }
                    Ok(_) => { if debug { eprintln!("M9R: transcription produced no text"); } }
                    Err(e) => {
                        eprintln!("M9R: transcription failed: {e}");
                        let _ = app.emit("dictation-error", e);
                    }
                }
                let _ = app.emit("dictation-ended", ());
            }
            Err(_) => break,
        }
    }
}

} // mod enabled
#[cfg(feature = "dictation")]
pub use enabled::{init, start, stop};
