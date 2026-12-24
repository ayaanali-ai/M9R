// Gated behind the "dictation" Cargo feature (default-on -- see overlay/src-tauri/Cargo.toml) because
// whisper-rs compiles whisper.cpp/ggml from C++ via CMake on every build, the single biggest build-time
// cost in this crate. `cargo build --no-default-features` skips that compile entirely for dev work
// unrelated to dictation, falling back to the stub below so main.rs's three call sites still link.
#[cfg(not(feature = "dictation"))]
pub fn init(_app: tauri::AppHandle) {}
#[cfg(not(feature = "dictation"))]
pub fn start(_session_id: String) -> Result<(), String> {
    Err("Dictation was not compiled into this build (built with --no-default-features)".to_string())
}
#[cfg(not(feature = "dictation"))]
pub fn stop(_session_id: String) -> Result<String, String> {
    Err("Dictation was not compiled into this build (built with --no-default-features)".to_string())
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
// fully offline after model download. One background thread reuses the loaded model for bounded
// previews during capture and a full transcription on release.
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration,Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use tauri::{AppHandle, Emitter};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

// ggerganov's own hosted ggml conversions of the official Whisper weights -- the standard source whisper.cpp
// itself points users to. Started on "base" for accuracy, but CPU-only transcription on this machine ran
// 1-1.5x realtime (8-16s for an 8s clip) even after reusing the inference state and confirming AVX2 was
// already enabled by the build -- neither quantizing nor dropping multilingual support meaningfully helped,
// so this is close to "base"'s real floor without a GPU. Switched to "tiny.en" 2026-11-22 (user's explicit
// choice, trading accuracy for speed) after base's ceiling became clear. Switched to the q5_1 quantized
// tiny.en weights 2026-11-27: 32MB vs 77MB unquantized, and quantized matmuls run meaningfully faster on
// CPU, which is the actual lever still unused for this model size (the earlier "quantizing didn't help"
// note was about base, never retested on tiny.en).
const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin";
const WHISPER_SAMPLE_RATE: u32 = 16_000;
// Preview only a bounded trailing window. The final pass still sees the entire capture.
const PARTIAL_TICK: Duration = Duration::from_millis(1_250);
const PARTIAL_WINDOW_SECS: usize = 4;
const MAX_PREVIEW_PASSES: usize = 2;
const MAX_CAPTURE_SECONDS: usize = 46;
const STOP_REPLY_TIMEOUT: Duration = Duration::from_secs(60);

enum Command_ {
    Voice { samples: Vec<f32>, deadline: Option<Instant>, reply: Sender<Result<String, String>>, slot: VoiceSlot },
    Start { session_id: String, reply: Sender<Result<(), String>> },
    Stop { session_id: String, reply: Sender<Result<String, String>> },
}

#[derive(Clone)]
struct Session {
    id: String,
    accepting_samples: Arc<AtomicBool>,
}

static COMMANDS: OnceLock<Sender<Command_>> = OnceLock::new();
static MODEL_READY: Mutex<Option<Result<(), String>>> = Mutex::new(None);
static ACTIVE_SESSION: Mutex<Option<Session>> = Mutex::new(None);
// A client timeout doesn't stop whisper.cpp. Hold the slot until inference really exits.
static VOICE_BUSY: AtomicBool = AtomicBool::new(false);
struct VoiceSlot;
impl Drop for VoiceSlot {
    fn drop(&mut self) { VOICE_BUSY.store(false, Ordering::Release); }
}

fn model_status(status: Result<(), String>) {
    *MODEL_READY.lock().unwrap_or_else(|e| e.into_inner()) = Some(status);
}

fn recognizer_stopped() -> String {
    let error = "Windows dictation stopped before returning a transcript. Restart M9R to use dictation again.".to_string();
    model_status(Err(error.clone()));
    *ACTIVE_SESSION.lock().unwrap_or_else(|e| e.into_inner()) = None;
    error
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Interim<'a> {
    session_id: &'a str,
    text: &'a str,
}

/// Starts the dedicated recognizer thread. Call once, at app setup.
pub fn init(app: AppHandle) {
    let (tx, rx) = channel::<Command_>();
    if COMMANDS.set(tx).is_err() {
        eprintln!("M9R: native dictation thread already started");
        return;
    }
    thread::spawn(move || run(app, rx));
}

fn ready() -> Result<(), String> {
    MODEL_READY.lock().unwrap_or_else(|e| e.into_inner()).clone()
        .unwrap_or_else(|| Err("The speech model is getting ready. Try again shortly.".to_string()))
}
pub fn start(session_id: String) -> Result<(), String> {
    let tx = COMMANDS.get().ok_or("Windows dictation is not initialized")?;
    ready()?;
    if ACTIVE_SESSION.lock().unwrap_or_else(|e| e.into_inner()).is_some() {
        return Err("Windows dictation is already recording or transcribing.".to_string());
    }
    let (reply, receive) = channel();
    tx.send(Command_::Start { session_id, reply }).map_err(|_| "Windows dictation stopped".to_string())?;
    receive.recv_timeout(Duration::from_secs(4)).map_err(|_| "Windows dictation did not start in time".to_string())?
}

pub fn stop(session_id: String) -> Result<String, String> {
    let tx = COMMANDS.get().ok_or("Windows dictation is not initialized")?;
    {
        let active = ACTIVE_SESSION.lock().unwrap_or_else(|e| e.into_inner());
        let session = active.as_ref().filter(|session| session.id == session_id)
            .ok_or("This dictation session is no longer active.")?;
        // Stop accepting audio even if the recognizer is still finishing a preview pass.
        if !session.accepting_samples.swap(false, Ordering::AcqRel) {
            return Err("This dictation session is already transcribing.".to_string());
        }
    }
    let (reply, receive) = channel();
    tx.send(Command_::Stop { session_id, reply }).map_err(|_| recognizer_stopped())?;
    // The result and completion travel together, so the final words cannot race an ended event.
    // Bound the caller's wait, but let the worker release the session after
    // it finishes. A slow native call may still own capture or inference.
    match receive.recv_timeout(STOP_REPLY_TIMEOUT) {
        Ok(result) => result,
        Err(RecvTimeoutError::Timeout) => Err("Windows dictation did not return a transcript in time. The recognizer is still busy. Try again later or restart M9R if it remains busy.".to_string()),
        Err(RecvTimeoutError::Disconnected) => Err(recognizer_stopped()),
    }
}

fn model_path() -> PathBuf {
    crate::m9r_home().join("models").join("ggml-tiny.en-q5_1.bin")
}

/// Downloads the model into app data on first use via the `curl.exe` bundled with Windows since 1803 --
/// deliberately avoiding adding an HTTP/TLS crate dependency just for a one-time download.
fn ensure_model(debug: bool) -> Result<PathBuf, String> {
    let path = model_path();
    if path.is_file() {
        return Ok(path);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if debug { eprintln!("M9R: downloading speech model to {}", path.display()); }
    model_status(Err("Downloading the local speech model (about 32 MB). Try again when it finishes.".to_string()));
    let tmp = path.with_extension("bin.part");
    let mut cmd = Command::new("curl.exe");
    cmd.args(["-L", "-sS", "--fail", "--connect-timeout", "10", "--max-time", "120", "-o"]).arg(&tmp).arg(MODEL_URL);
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
    fn preview(&self, previous_end: &mut usize) -> Vec<f32> {
        let channels = self.channels.max(1) as usize;
        let raw = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
        let end = raw.len() / channels * channels;
        if end == *previous_end {
            return Vec::new();
        }
        *previous_end = end;
        let start = end.saturating_sub(self.input_rate as usize * channels * PARTIAL_WINDOW_SECS);
        let tail = raw[start..end].to_vec();
        drop(raw);
        resample_to_mono_16k(&tail, self.input_rate, self.channels)
    }

    fn finish(self) -> Result<Vec<f32>, String> {
        drop(self.stream); // stops the callback from pushing any more samples
        let elapsed = self.started.elapsed();
        let raw = std::mem::take(&mut *self.buffer.lock().unwrap_or_else(|e| e.into_inner()));
        let errors = self.error_count.load(std::sync::atomic::Ordering::Relaxed);
        eprintln!(
            "M9R: dictation capture ran {:.2}s, {} raw samples @ {}Hz x{}ch, {errors} stream error(s)",
            elapsed.as_secs_f32(), raw.len(), self.input_rate, self.channels,
        );
        if raw.is_empty() && errors > 0 {
            return Err("The microphone stopped before capturing audio. Check the default input and try again.".to_string());
        }
        Ok(resample_to_mono_16k(&raw, self.input_rate, self.channels))
    }
}

fn push_audio(buffer: &Mutex<Vec<f32>>, accepting: &AtomicBool, samples: impl IntoIterator<Item = f32>, limit: usize) {
    if let Ok(mut buffer) = buffer.lock() {
        if accepting.load(Ordering::Acquire) {
            let remaining = limit.saturating_sub(buffer.len());
            buffer.extend(samples.into_iter().take(remaining));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_keeps_the_accepted_tail_and_caps_the_audio_buffer() {
        let buffer = Mutex::new(Vec::new());
        let accepting = AtomicBool::new(true);
        push_audio(&buffer, &accepting, [0.1, 0.2], 3);
        push_audio(&buffer, &accepting, [0.3, 0.4], 3);
        accepting.store(false, Ordering::Release);
        push_audio(&buffer, &accepting, [0.9], 3);
        assert_eq!(*buffer.lock().unwrap(), vec![0.1, 0.2, 0.3]);
    }
}

/// Opens the default microphone and starts buffering raw samples in memory; released into a flattened,
/// resampled buffer by `Capture::finish` on Stop. Mirrors how SAPI's SpMMAudioIn bound the default mic.
fn start_capture(accepting_samples: Arc<AtomicBool>) -> Result<Capture, String> {
    let host = cpal::default_host();
    let device = host.default_input_device().ok_or("No microphone found")?;
    let config = device.default_input_config().map_err(|e| e.to_string())?;
    let input_rate = config.sample_rate();
    let channels = config.channels();
    let sample_limit = input_rate as usize * channels.max(1) as usize * MAX_CAPTURE_SECONDS;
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
                push_audio(&buf, &accepting_samples, data.iter().copied(), sample_limit);
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            stream_config,
            move |data: &[i16], _: &cpal::InputCallbackInfo| {
                push_audio(&buf, &accepting_samples, data.iter().map(|&s| s as f32 / i16::MAX as f32), sample_limit);
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            stream_config,
            move |data: &[u16], _: &cpal::InputCallbackInfo| {
                push_audio(&buf, &accepting_samples, data.iter().map(|&s| (s as f32 - 32768.0) / 32768.0), sample_limit);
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
fn transcribe(state: &mut whisper_rs::WhisperState, samples: &[f32], deadline: Option<Instant>) -> Result<String, String> {
    if samples.is_empty() {
        return Ok(String::new());
    }
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(Some("en"));
    // Reused compute buffers must not seed a pass with words from an earlier preview or hold.
    params.set_no_context(true);
    params.set_translate(false);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    let threads = std::thread::available_parallelism().map(|n| n.get() as i32).unwrap_or(4);
    params.set_n_threads(threads.min(if deadline.is_some(){6}else{4}));
    if let Some(limit)=deadline.as_ref() {
        if Instant::now()>=*limit {return Err("Local recognition timeout".into());}
        // 50 encoder frames/second plus one second of padding, without trimming any samples.
        params.set_audio_ctx((samples.len().div_ceil(320)+50).clamp(256,1500) as i32);
        unsafe extern "C" fn expired(data:*mut std::ffi::c_void)->bool {
            Instant::now()>=*data.cast::<Instant>()
        }
        // SAFETY: full is synchronous. The read-only Instant lives until all worker callbacks finish.
        unsafe {
            params.set_abort_callback(Some(expired));
            params.set_abort_callback_user_data(std::ptr::from_ref(limit).cast_mut().cast());
        }
    }
    let result=state.full(params, samples);
    if deadline.is_some_and(|limit| Instant::now()>=limit){return Err("Local recognition timeout".into());}
    result.map_err(|e| e.to_string())?;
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
    let model = match ensure_model(debug) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("M9R: could not obtain the speech model: {e}");
            model_status(Err(format!("Couldn't download the speech model: {e}. Restart M9R to retry.")));
            return;
        }
    };
    model_status(Err("The speech model is loading. Try again shortly.".to_string()));
    if debug { eprintln!("M9R: loading whisper model from {}", model.display()); }
    let ctx = match WhisperContext::new_with_params(&model, WhisperContextParameters::default()) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("M9R: could not load the speech model: {e}");
            model_status(Err(format!("Couldn't load the speech model: {e}")));
            return;
        }
    };
    let mut state = match ctx.create_state() {
        Ok(s) => s,
        Err(e) => {
            eprintln!("M9R: could not create a whisper inference state: {e}");
            model_status(Err(format!("Couldn't prepare the speech model: {e}")));
            return;
        }
    };
    if debug { eprintln!("M9R: whisper model loaded, entering command loop"); }
    model_status(Ok(()));

    let mut capture: Option<(Session, Capture)> = None;
    let mut last_partial = String::new();
    let mut previous_end = 0;
    let mut preview_passes = 0;
    loop {
        let command = if capture.is_some() {
            rx.recv_timeout(PARTIAL_TICK)
        } else {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        match command {
            Err(RecvTimeoutError::Timeout) => {
                let Some((session, microphone)) = &capture else { continue };
                if microphone.started.elapsed() > Duration::from_secs(MAX_CAPTURE_SECONDS as u64)
                    && session.accepting_samples.swap(false, Ordering::AcqRel) {
                    capture.take();
                    *ACTIVE_SESSION.lock().unwrap_or_else(|e| e.into_inner()) = None;
                    continue;
                }
                if !session.accepting_samples.load(Ordering::Acquire) {
                    continue;
                }
                if preview_passes >= MAX_PREVIEW_PASSES {
                    continue;
                }
                let samples = microphone.preview(&mut previous_end);
                if samples.len() < WHISPER_SAMPLE_RATE as usize / 3 {
                    continue;
                }
                preview_passes += 1;
                if let Ok(text) = transcribe(&mut state, &samples, None) {
                    if session.accepting_samples.load(Ordering::Acquire) && !text.is_empty() && text != last_partial {
                        last_partial = text;
                        let _ = app.emit("dictation-interim", Interim { session_id: &session.id, text: &last_partial });
                    }
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Ok(Command_::Voice { samples, deadline, reply, slot }) => {
                let result = transcribe(&mut state, &samples, deadline);
                drop(slot);
                let _ = reply.send(result);
            }
            Ok(Command_::Start { session_id, reply }) => {
                if capture.is_some() {
                    let _ = reply.send(Err("Windows dictation is already recording or transcribing.".to_string()));
                    continue;
                }
                let session = Session { id: session_id, accepting_samples: Arc::new(AtomicBool::new(true)) };
                match start_capture(session.accepting_samples.clone()) {
                    Ok(microphone) => {
                        if debug { eprintln!("M9R: dictation capture started"); }
                        last_partial.clear();
                        previous_end = 0;
                        preview_passes = 0;
                        let mut active = ACTIVE_SESSION.lock().unwrap_or_else(|e| e.into_inner());
                        // A request that timed out must not leave a microphone running.
                        if reply.send(Ok(())).is_ok() {
                            *active = Some(session.clone());
                            capture = Some((session, microphone));
                        }
                    }
                    Err(e) => {
                        eprintln!("M9R: dictation capture could not start: {e}");
                        let _ = reply.send(Err(format!("Couldn't open the microphone: {e}. Check your default input and Windows microphone access.")));
                    }
                }
            }
            Ok(Command_::Stop { session_id, reply }) => {
                if !capture.as_ref().is_some_and(|(session, _)| session.id == session_id) {
                    let _ = reply.send(Err("This dictation session is no longer active.".to_string()));
                    continue;
                }
                let (_, microphone) = capture.take().expect("verified active dictation session");
                let transcribe_started = std::time::Instant::now();
                let result = microphone.finish().and_then(|samples| transcribe(&mut state, &samples, None));
                if debug {
                    eprintln!("M9R: final transcription finished in {:.2}s", transcribe_started.elapsed().as_secs_f32());
                }
                *ACTIVE_SESSION.lock().unwrap_or_else(|e| e.into_inner()) = None;
                let _ = reply.send(result.map_err(|error| format!("Dictation could not finish: {error}")));
            }
        }
    }
}

pub fn voice(samples: Vec<f32>, deadline: Option<Instant>) -> Result<String,String> {
    ready()?;
    let tx = COMMANDS.get().ok_or("Local recognizer unavailable")?;
    if VOICE_BUSY.swap(true, Ordering::AcqRel) { return Err("Previous recognition still finishing".into()); }
    let (reply, receive)=channel();
    tx.send(Command_::Voice {samples,deadline,reply,slot:VoiceSlot})
        .map_err(|_| recognizer_stopped())?;
    let timeout=deadline.map(|end|end.saturating_duration_since(Instant::now())).unwrap_or(Duration::from_secs(25));
    receive.recv_timeout(timeout).map_err(|err| match err {
        RecvTimeoutError::Timeout => "Local recognition timeout".to_string(),
        RecvTimeoutError::Disconnected => recognizer_stopped(),
    })?
}
} // mod enabled
#[cfg(not(feature = "dictation"))]
pub fn voice(_: Vec<f32>, _: Option<std::time::Instant>) -> Result<String,String> { Err("Local dictation unavailable".into()) }
#[cfg(feature = "dictation")]
pub use enabled::{init, start, stop, voice};
