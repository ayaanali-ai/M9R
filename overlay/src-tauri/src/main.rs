// M9R overlay shell. It shows a feed and nothing else: all logic (routing, approvals, liveness) stays in m9r-cli, which
// writes ~/.m9r/feed.json and the web broker writes ~/.m9r/web-activity.json. This file owns the view-only merge plus
// the window, tray, and local UI events; it never changes either source file.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod native_dictation;
mod synthesis;
#[cfg(windows)]
mod ctrl_alt_hold;
#[cfg(windows)]
mod suppress_alt_menu;
mod overlay_diagnostics;
#[cfg(windows)]
mod owner_capture;
mod render_surface;
mod call_card;
mod notch_shape;
#[cfg(windows)]
mod submit_focus;

use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// The one manual way to show or hide the pill that does not depend on finding the tray icon (Windows tucks a new tray
/// icon into the hidden/overflow drawer by default, so a person can easily have no visible way to reach it otherwise).
// Keep Alt out of hide/show: Ctrl+Alt is the separate modifier-only hold-to-talk gesture, and
// sharing that prefix could start dictation before the hide/show chord is complete.
const TOGGLE_HOTKEY_MODS: Modifiers = Modifiers::CONTROL.union(Modifiers::SHIFT);
const TOGGLE_HOTKEY_CODE: Code = Code::KeyM;
const TOGGLE_HOTKEY_LABEL: &str = "Ctrl+Shift+M";
/// Hold Ctrl+Alt (no letter) to open the message pill and dictate into its draft field.
///
/// Win32's RegisterHotKey -- which tauri-plugin-global-shortcut wraps -- cannot register a
/// modifier-only combination; it requires a non-modifier virtual key. The older Ctrl+Alt+M chord
/// worked around that, but a bare Ctrl+Alt is detected separately via ctrl_alt_hold.rs's
/// low-level keyboard hook instead (see that module for why).
const HOLD_TO_TALK_HOTKEY_LABEL: &str = "Ctrl+Alt";
/// Private single-instance handoff used by the installer to close the running pill cleanly.
const UPDATE_SHUTDOWN_ARGUMENT: &str = "--m9r-update-shutdown";
/// Passed to a second launch to open the app window on the already-running instance, the same
/// as clicking the tray's "Open M9R" item -- lets the app window be opened from the command line
/// instead of needing a click on the user's own desktop.
const OPEN_APP_ARGUMENT: &str = "--m9r-open-app";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum HoldToTalkEvent {
    Pressed,
    Released,
}

impl HoldToTalkEvent {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Pressed => "pressed",
            Self::Released => "released",
        }
    }
}

/// Suppresses OS key-repeat notifications so the frontend sees one start and one end per hold.
#[derive(Default)]
pub(crate) struct HoldToTalkState {
    pressed: bool,
}

impl HoldToTalkState {
    pub(crate) fn transition(&mut self, pressed: bool) -> Option<HoldToTalkEvent> {
        if self.pressed == pressed {
            return None;
        }
        self.pressed = pressed;
        Some(if pressed { HoldToTalkEvent::Pressed } else { HoldToTalkEvent::Released })
    }
}

/// Tells spawn_broker_watchdog's background thread to stop polling/restarting the broker. The overlay
/// never started the broker or m9r-engine as its own children -- those are an intentional background
/// service (the broker is launched by its own Windows Scheduled Task specifically so it survives
/// independent of this pill process, serving MCP for every agent session) -- so this flag only affects
/// this process's own watchdog thread, nothing else keeps running or stops because of it.
static BROKER_WATCHDOG_STOPPING: AtomicBool = AtomicBool::new(false);
static COLD_ENGINE_FALLBACK_USED: AtomicBool = AtomicBool::new(false);
static FULLSCREEN_EVENT_DIRTY: AtomicBool = AtomicBool::new(true);
#[cfg(windows)]
static FOREGROUND_EVENT_DIRTY: AtomicBool = AtomicBool::new(true);
static OWNER_PIPE_SESSION: OnceLock<Mutex<Option<OwnerPipeSession>>> = OnceLock::new();

pub(crate) const PILL: &str = "pill";
const SCREEN_GLOW: &str = "screen-glow";
/// The full-window Clonk-style app, a real OS window (decorations, taskbar entry, resizable) --
/// unlike the pill, closing it must never shut down the engine or the pill overlay.
const APP_WINDOW: &str = "app";
const COLLAPSED_W: f64 = 220.0;
const TOP_MARGIN: f64 = 0.0;

// ── One-pill window (the only packaged desktop frontend) ────────────────────────────────────────────────────────────────────────────
// The new pill UI draws its own island inside a fixed, transparent, top-centre window and tells this side three things:
// where the island is (so everything around it stays click-through), when it has folded away (the window shrinks to a
// wake handle), and when it needs the keyboard (the message field). The old overlay UI does not use any of this.

/// The new UI's panel width (its `PANEL_W`); the island is centred in it, and tall enough for its largest view.
const NEXT_W: f64 = 1440.0;
const NEXT_H: f64 = 900.0;
const NOTCH_LIP_W: f64 = 288.0;
const NOTCH_LIP_H: f64 = 32.0;
#[cfg(windows)] mod pill_hit;
const HIT_MARGIN: f64 = 0.0;

fn next_mode() -> bool {
    // The legacy overlay is no longer a desktop build input. Keep this helper
    // as a small compatibility seam for the existing placement code, but never
    // allow a local flag to select a second frontend.
    true
}

/// WebView2 does not show its own permission prompt for an unhandled `getUserMedia` request from a window this
/// small and chromeless (220x36, no decorations) -- there is nowhere for its default infobar to render, so the
/// request is left pending and the page sees it as a silent, permanent "not-allowed". Confirmed live 2026-10-10:
/// holding Ctrl+Alt+M opened the message view, but no Windows mic prompt ever appeared and the listening meter never
/// moved. Registering our own `PermissionRequested` handler and auto-approving the microphone (our own first-party
/// pill content, never third-party pages) is the standard fix; everything else stays default-denied.
#[cfg(windows)]
fn allow_microphone_permission(window: &WebviewWindow) {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW},
        PermissionRequestedEventHandler,
    };
    let result = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_sender, args| {
            if let Some(args) = args {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND_MICROPHONE;
                kind.0 = 0;
                if args.PermissionKind(&mut kind).is_ok() && kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                    let _ = args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
                }
            }
            Ok(())
        }));
        let mut token: i64 = 0;
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
    if let Err(e) = result {
        eprintln!("M9R: could not install the microphone permission handler ({e})");
    }
}

#[cfg(not(windows))]
fn allow_microphone_permission(_window: &WebviewWindow) {}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
#[cfg_attr(test, derive(Deserialize))]
struct IslandRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    edge: Option<notch_shape::Edge>,
}

impl IslandRect {
    fn startup_lip(window_width: f64) -> Self {
        let w = NOTCH_LIP_W.min(window_width * 0.95);
        Self { x: (window_width - w) / 2.0, y: 0.0, w, h: NOTCH_LIP_H, edge: None }
    }

    /// A rectangle the UI reports must be finite, non-negative, and inside the window; anything else is ignored.
    fn checked(x: f64, y: f64, w: f64, h: f64, window_width: f64, window_height: f64) -> Option<IslandRect> {
        let sane = [x, y, w, h].iter().all(|v| v.is_finite()) && w >= 0.0 && h >= 0.0 && x >= -1.0 && y >= -1.0
            && x + w <= window_width + 1.0 && y + h <= window_height + 1.0;
        sane.then_some(IslandRect { x, y, w, h, edge: None })
    }

    /// Whether a point (logical pixels from the window's top-left) is over the island or its margin. An empty rectangle
    /// (the island is retracted) is never hit.
    fn hit(&self, margin: f64, px: f64, py: f64) -> bool {
        if self.w <= 0.0 || self.h <= 0.0 {
            return false;
        }
        if py < self.y - margin || py >= self.y + self.h + margin { return false; }
        let inset = self.inset(py) - margin;
        px >= self.x + inset && px < self.x + self.w - inset
    }
}

#[derive(Default)]
struct NextPill {
    rect: IslandRect,
    window_x: f64,
    window_y: f64,
    scale: f64,
}

impl NextPill {
    fn position(&mut self, p: PhysicalPosition<i32>, scale: f64) {
        (self.window_x, self.window_y, self.scale) = (p.x as f64, p.y as f64, scale);
    }

    fn position_event(&mut self, event: &WindowEvent) -> Option<PhysicalPosition<i32>> {
        match event {
            WindowEvent::Moved(pos) => { self.position(*pos, self.scale); Some(*pos) }
            WindowEvent::ScaleFactorChanged { scale_factor, .. } => { self.scale = *scale_factor; None }
            _ => None,
        }
    }

    fn hit(&self, x: f64, y: f64) -> bool {
        self.contains(x,y) && RENDERER_PULSE.lock().is_ok_and(|pulse|
            pulse.is_some_and(|p| fresh_at(overlay_diagnostics::now_ms(),p.at)))
    }
    fn contains(&self, x: f64, y: f64) -> bool {
        self.scale.is_finite() && self.scale > 0.0 && self.rect.hit(
            HIT_MARGIN, (x - self.window_x + 0.5) / self.scale, (y - self.window_y + 0.5) / self.scale)
    }
}

static NEXT: Mutex<NextPill> = Mutex::new(NextPill {
    rect: IslandRect { x: 0.0, y: 0.0, w: 0.0, h: 0.0, edge: None },
    window_x: 0.0,
    window_y: 0.0,
    scale: 1.0,
});

// ── One pill at a time ──────────────────────────────────────────────────────────────────────────────────────────
// The background heartbeat, main-thread window sample, and renderer sample
// carry their own timestamps. A live process can still have a stuck window.

const HEARTBEAT_FILE: &str = "pill-desktop.json";
const HEARTBEAT_EVERY: Duration = Duration::from_secs(2);

fn heartbeat_path() -> PathBuf {
    feed_path().parent().unwrap_or_else(|| Path::new(".")).join(HEARTBEAT_FILE)
}

fn heartbeat_json(at_ms: u128, visible: bool, pid: u32, ui_at: u64) -> String {
    if ui_at == 0 {
        format!("{{\"pid\":{pid},\"at\":{at_ms},\"visible\":{visible}}}")
    } else {
        format!("{{\"pid\":{pid},\"at\":{at_ms},\"visible\":{visible},\"uiAt\":{ui_at}}}")
    }
}

#[derive(Clone, Copy, Default)]
struct PillWindowPulse {
    at: u64,
    visible: Option<bool>,
    /// Bottom-centre x and y, width, and scale of the drawn island, in physical pixels.
    cursor_origin: Option<(f64, f64, f64, f64)>,
}

#[derive(Clone, Copy)]
struct PillRendererPulse {
    at: u64,
    frame_at: Option<u64>,
}

static RENDERER_PULSE: Mutex<Option<PillRendererPulse>> = Mutex::new(None);
fn fresh_at(now:u64,at:u64)->bool {
    at!=0 && at<=now.saturating_add(2_000) && now.saturating_sub(at)<=6_000
}

#[tauri::command]
fn pill_renderer_pulse(window: WebviewWindow, at: u64, frame_at: Option<u64>) {
    if window.label() != PILL || at == 0 || at > overlay_diagnostics::now_ms().saturating_add(2_000) {
        return;
    }
    if let Ok(mut pulse) = RENDERER_PULSE.lock() {
        let frame_at = frame_at.filter(|frame| *frame > 0 && *frame <= at);
        *pulse = Some(PillRendererPulse { at, frame_at });
    }
}

#[cfg(windows)]
fn log_pill_webview_failures(window: &WebviewWindow) {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
        },
        ProcessFailedEventHandler,
    };
    let result = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            overlay_diagnostics::record("webview-failure-hook-unavailable", serde_json::Value::Null);
            return;
        };
        let handler = ProcessFailedEventHandler::create(Box::new(|_sender, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND(0);
            let kind = args.and_then(|args| args.ProcessFailedKind(&mut kind).ok().map(|_| kind));
            if matches!(kind, Some(COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
                | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE)) {
                if let Ok(mut pulse) = RENDERER_PULSE.lock() {
                    *pulse = None;
                }
            }
            overlay_diagnostics::record("webview-process-failed", serde_json::json!({ "kind": kind.map(|value| value.0) }));
            Ok(())
        }));
        let mut token: i64 = 0;
        if let Err(error) = core.add_ProcessFailed(&handler, &mut token) {
            overlay_diagnostics::record("webview-failure-hook-unavailable", serde_json::json!({ "error": error.code().0 }));
        }
    });
    if result.is_err() {
        overlay_diagnostics::record("webview-failure-hook-unavailable", serde_json::Value::Null);
    }
}

/// Replace the heartbeat without leaving the previous generation in place.
/// Windows' `rename` refuses to overwrite an existing destination, so a
/// one-time successful write would otherwise age out after six seconds and
/// make the broker hide the pill even though the process is still alive.
fn replace_heartbeat(tmp: &Path, path: &Path) {
    if fs::rename(tmp, path).is_ok() {
        return;
    }
    // The destination is normally the existing heartbeat on Windows. Remove
    // only that exact file, then retry the already-complete temp write. A
    // failed retry leaves the old heartbeat untouched only when the remove
    // itself was refused; the next loop will try again.
    if fs::remove_file(path).is_ok() {
        let _ = fs::rename(tmp, path);
    }
}

fn spawn_heartbeat(app: AppHandle) {
    let generation = overlay_diagnostics::process_generation();
    let window_pulse = Arc::new(Mutex::new(PillWindowPulse::default()));
    let pulse_pending = Arc::new(AtomicBool::new(false));
    let path = heartbeat_path();
    let tmp = path.with_extension("json.tmp");
    let mut previous_sleep_ms = None;
    let mut last_suspend_gap = None;
    std::thread::spawn(move || loop {
        // At most one pulse is queued. A blocked UI thread cannot build up a callback backlog.
        if !pulse_pending.swap(true, Ordering::AcqRel) {
            let window_pulse = Arc::clone(&window_pulse);
            let pending = Arc::clone(&pulse_pending);
            let handle = app.clone();
            if app.run_on_main_thread(move || {
                if let Some(window) = handle.get_webview_window(PILL) {
                    let visible = window.is_visible().ok();
                    let geometry = window.inner_position().ok().zip(window.scale_factor().ok());
                    if let Some((origin, scale)) = geometry.as_ref() {
                        if let Ok(mut next) = NEXT.lock() {
                            next.position(*origin, *scale);
                        }
                    }
                    let cursor_origin = if visible == Some(true) {
                        geometry.as_ref().and_then(|(origin, scale)| {
                            let rect = NEXT.lock().ok()?.rect;
                            (rect.w > 0.0 && rect.h > 0.0).then_some((
                                origin.x as f64 + (rect.x + rect.w / 2.0) * *scale,
                                origin.y as f64 + (rect.y + rect.h) * *scale,
                                rect.w * *scale,
                                *scale,
                            ))
                        })
                    } else { None };
                    if let Ok(mut pulse) = window_pulse.lock() {
                        *pulse = PillWindowPulse { at: overlay_diagnostics::now_ms(), visible, cursor_origin };
                    }
                }
                pending.store(false, Ordering::Release);
            }).is_err() {
                pulse_pending.store(false, Ordering::Release);
            }
        }
        let at = overlay_diagnostics::now_ms();
        if let Some(sleep_ms) = overlay_diagnostics::system_sleep_time_ms() {
            if let Some(previous) = previous_sleep_ms.replace(sleep_ms) {
                let duration_ms = sleep_ms.saturating_sub(previous);
                if duration_ms >= 1_000 {
                    let gap = serde_json::json!({ "observedAt": at, "durationMs": duration_ms });
                    overlay_diagnostics::record("system-suspend-gap", gap.clone());
                    last_suspend_gap = Some(gap);
                }
            }
        }
        let window = window_pulse.lock().map(|pulse| *pulse).unwrap_or_default();
        let renderer = RENDERER_PULSE.lock().ok().and_then(|pulse| *pulse);
        let frame_at = renderer.and_then(|pulse| pulse.frame_at);
        let fresh = |timestamp| fresh_at(at,timestamp);
        let visible = window.visible == Some(true) && fresh(window.at)
            && renderer.is_some_and(|pulse| fresh(pulse.at)) && frame_at.is_some_and(fresh);
        if let Ok(mut beat) = serde_json::from_str::<serde_json::Value>(
            &heartbeat_json(at as u128, visible, std::process::id(), window.at),
        ) {
            beat["windowVisible"] = serde_json::json!(window.visible);
            beat["rendererAt"] = serde_json::json!(renderer.map(|pulse| pulse.at));
            beat["frameAt"] = serde_json::json!(frame_at);
            beat["processGeneration"] = serde_json::json!(generation);
            beat["buildId"] = serde_json::json!(overlay_diagnostics::build_id());
            if let Some(gap) = &last_suspend_gap {
                beat["lastSuspendGap"] = gap.clone();
            }
            if visible {
                if let Some((x, y, width, scale)) = window.cursor_origin {
                    beat["cursorOrigin"] = serde_json::json!({ "x": x, "y": y, "width": width, "scale": scale });
                }
            }
            // Write beside, then rename, so the broker never reads half a file.
            if fs::write(&tmp, beat.to_string()).is_ok() {
                replace_heartbeat(&tmp, &path);
            }
        }
        std::thread::sleep(HEARTBEAT_EVERY);
    });
}

/// The island reports where it is drawn, in logical pixels from the window's top-left.
#[tauri::command]
fn pill_set_rect(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64, edge: Option<notch_shape::Edge>) -> Result<(), String> {
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let window_width = size.width as f64 / scale;
    let window_height = size.height as f64 / scale;
    let mut rect = IslandRect::checked(x, y, width, height, window_width, window_height)
        .ok_or_else(|| format!("pill hit area ({x}, {y}, {width}, {height}) is outside the {window_width} × {window_height} logical window at scale {scale}"))?;
    rect.set_edge(edge)?;
    let position = window.inner_position().map_err(|e| e.to_string())?;
    let mut next = NEXT.lock().map_err(|_| "pill hit-area state is unavailable".to_string())?;
    next.rect = rect;
    next.position(position, scale);
    drop(next);
    render_surface::changed(&window);
    call_card::changed(window.app_handle());
    Ok(())
}

/// Only the message field needs the keyboard. Everywhere else the pill must never pull focus from what you are typing in.
#[tauri::command]
fn pill_set_focus(window: WebviewWindow, focused: bool, submit: Option<bool>) -> Result<(), String> {
    #[cfg(windows)]
    if focused {
        submit_focus::remember_current();
    } else if submit == Some(true) {
        if let Ok(hwnd) = window.hwnd() { submit_focus::restore(hwnd.0 as isize); }
    }
    window.set_focusable(focused).map_err(|e| e.to_string())?;
    if focused {
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Opens the Windows microphone privacy page after speech recognition reports denied permission.
#[tauri::command]
fn open_microphone_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg("ms-settings:privacy-microphone")
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Could not open Windows microphone settings: {error}"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Microphone settings are only available from the Windows desktop pill.".to_string())
    }
}

/// Makes the transparent area around the island click-through, so the pill never blocks the page or app underneath. The
/// window turns solid only while the pointer is over the island.
fn spawn_click_through_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        let mut toggle_failed = false;
        #[cfg(windows)] let mut clipped = None;
        let Some(window) = app.get_webview_window(PILL) else { return };
        // Tauri's setter waits on its event-loop proxy. Isolate that one call on
        // a single worker and keep only one request in flight, so a wedged UI
        // cannot block this watcher or create an unbounded thread per retry.
        let (toggle_tx, toggle_rx) = std::sync::mpsc::sync_channel::<(
            bool,
            std::sync::mpsc::Sender<Result<(), String>>,
        )>(1);
        let toggle_window = window.clone();
        std::thread::spawn(move || {
            while let Ok((ignore, reply)) = toggle_rx.recv() {
                let result = toggle_window.set_ignore_cursor_events(ignore).map_err(|error| error.to_string());
                #[cfg(windows)]
                let result = result.and_then(|_|pill_hit::tool(&toggle_window));
                let _ = reply.send(result);
            }
        });
        let mut pending: Option<(bool, Instant, std::sync::mpsc::Receiver<Result<(), String>>)> = None;
        loop {
            // Keep the lightweight pointer poll, but avoid three Tauri window queries
            // on every tick. Geometry is refreshed by pill_set_rect and the heartbeat.
            std::thread::sleep(Duration::from_millis(16));
            let Some((cursor_x, cursor_y)) = cursor_screen_position(&window) else { continue };
            render_surface::pointer(&app, cursor_x, cursor_y);
            if app.state::<ScreenGlowState>().0.try_lock().is_ok_and(|s| s.annotations) {
                // Shift-drag is passive even over another application's controls.
                #[cfg(windows)]
                let grab = {
                    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_SHIFT};
                    // SAFETY: reads only the current modifier state.
                    unsafe { GetAsyncKeyState(VK_SHIFT.0 as i32) < 0 }
                };
                #[cfg(not(windows))]
                let grab = false;
                let _ = app.emit_to(SCREEN_GLOW, "annotation-pointer", (cursor_x, cursor_y, grab));
            }
            let Ok(next) = NEXT.lock() else { continue };
            let scale = next.scale;
            let inside = next.hit(cursor_x, cursor_y);
            #[cfg(windows)]
            let region=if inside {Some((next.rect,scale))} else {None};
            drop(next);
            if let Some((requested, started, reply_rx)) = pending.as_ref() {
                match reply_rx.try_recv() {
                    Ok(Ok(())) => {
                        ignoring = Some(*requested);
                        pending = None;
                        toggle_failed = false;
                    }
                    Ok(Err(error)) => {
                        if !toggle_failed {
                            eprintln!("M9R pill: could not change click-through: {error}");
                            toggle_failed = true;
                        }
                        pending = None;
                    }
                    Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                        if !toggle_failed {
                            eprintln!("M9R pill: click-through worker stopped unexpectedly.");
                            toggle_failed = true;
                        }
                        pending = None;
                    }
                    Err(std::sync::mpsc::TryRecvError::Empty) if started.elapsed() >= Duration::from_millis(500) => {
                        if !toggle_failed {
                            eprintln!("M9R pill: click-through toggle is still waiting on the UI thread.");
                            toggle_failed = true;
                        }
                    }
                    Err(std::sync::mpsc::TryRecvError::Empty) => {}
                }
            }
            #[cfg(windows)]
            let inside = {
                if region!=clipped && (inside || ignoring==Some(true) && pending.is_none())
                    && pill_hit::clip(&window,region) {clipped=region;}
                inside && clipped==region
            };
            let desired = !inside;
            if pending.is_none() && ignoring != Some(desired) {
                let (reply_tx, reply_rx) = std::sync::mpsc::channel();
                if toggle_tx.try_send((desired, reply_tx)).is_ok() {
                    pending = Some((desired, Instant::now(), reply_rx));
                }
            }
        }
    });
}

#[cfg(windows)]
fn cursor_screen_position(_window: &WebviewWindow) -> Option<(f64, f64)> {
    use windows::Win32::{Foundation::POINT, UI::WindowsAndMessaging::GetCursorPos};
    let mut point = POINT::default();
    // SAFETY: GetCursorPos writes one POINT to the valid stack pointer supplied here.
    unsafe { GetCursorPos(&mut point) }.ok()?;
    Some((point.x as f64, point.y as f64))
}

#[cfg(not(windows))]
fn cursor_screen_position(window: &WebviewWindow) -> Option<(f64, f64)> {
    let cursor = window.cursor_position().ok()?;
    let origin = window.inner_position().ok()?;
    let scale = window.scale_factor().ok()?;
    Some((origin.x as f64 + cursor.x * scale, origin.y as f64 + cursor.y * scale))
}

/// Where the feed lives: `M9R_FEED` (tests and the mock), else `<M9R_HOME or ~/.m9r>/feed.json`.
fn feed_path() -> PathBuf {
    if let Ok(p) = std::env::var("M9R_FEED") {
        return p.into();
    }
    let home = std::env::var("M9R_HOME").map(PathBuf::from).unwrap_or_else(|_| {
        PathBuf::from(std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default()).join(".m9r")
    });
    home.join("feed.json")
}

/// The owner broker's redacted desktop-pill snapshot. The pill reads this
/// before falling back to the legacy merged feed, so it never discovers or
/// selects provider sessions itself.
fn desktop_pill_state_path() -> PathBuf {
    feed_path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("desktop-pill-state.json")
}

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    /// Horizontal centre and top of the pill in physical pixels, so growing the panel keeps it where you put it.
    cx: Option<i32>,
    y: Option<i32>,
    /// Pill settings (sound, auto-close delay). Previously only held in the JS
    /// island's in-memory `State.settings`: the pill called `saveSettings` on
    /// every change but no transport ever implemented it, so a restart always
    /// reset sound/auto-close to their defaults (Package 4, M9R Source of
    /// Truth 5.0 diagnosis). Stored alongside the window position in the same
    /// file so settings persistence does not depend on any provider session.
    cursor_speed: Option<String>,
    #[serde(default)]
    include_notch: bool,
    sound_enabled: Option<bool>,
    sound_volume: Option<f64>,
    auto_close_interval: Option<f64>,
    /// Appearance preferences for the desktop's full-screen, click-through edge light.
    glow_style: Option<String>,
    glow_color: Option<String>,
}

#[derive(Clone, Serialize)]
struct ScreenGlowSnapshot {
    #[serde(skip)]
    annotations: bool,
    revision: u64,
    visible: bool,
    style: String,
    color: String,
    live: bool,
}

impl Default for ScreenGlowSnapshot {
    fn default() -> Self {
        Self { annotations: false, revision: 0, visible: false, style: "status".into(), color: "#FFFFFF".into(), live: false }
    }
}

#[derive(Default)]
struct ScreenGlowState(Mutex<ScreenGlowSnapshot>);

fn saved_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("window.json"))
}

fn load_saved(app: &AppHandle) -> Saved {
    saved_path(app).map(|p| read_preferences(&p)).unwrap_or_default()
}

fn read_preferences(path: &Path) -> Saved {
    fs::read_to_string(path).ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_position(app: &AppHandle, cx: i32, y: i32) {
    if let Some(p) = saved_path(app) {
        if let Some(dir) = p.parent() {
            let _ = fs::create_dir_all(dir);
        }
        // Preserve whatever settings are already on disk; this call only ever moves the pill.
        let mut saved = load_saved(app);
        saved.cx = Some(cx);
        saved.y = Some(y);
        let _ = fs::write(p, serde_json::to_string(&saved).unwrap_or_default());
    }
}

/// Puts the pill at the top centre of the primary monitor, or where the user last left it if that spot is still on a screen.
fn place(window: &WebviewWindow, saved: &Saved) {
    place_with(window, saved, COLLAPSED_W);
}

fn place_next_pill(window: &WebviewWindow, saved: &Saved) {
    let saved_point = saved.cx.zip(saved.y);
    let monitor = window.available_monitors().unwrap_or_default().into_iter().find(|monitor| {
        let pos = monitor.position();
        let size = monitor.size();
        saved_point.is_some_and(|(x, y)| x >= pos.x && x < pos.x + size.width as i32
            && y >= pos.y && y < pos.y + size.height as i32)
    }).or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = window.set_size(LogicalSize::new(NEXT_W, NEXT_H));
        return;
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = ((NEXT_W * scale).round() as u32).min(area.size.width);
    let height = ((NEXT_H * scale).round() as u32).min(area.size.height);
    let left = area.position.x;
    let top = area.position.y;
    let center = saved_point.map_or(left + area.size.width as i32 / 2, |(x, _)| x);
    let desired_top = saved_point.map_or(top + (TOP_MARGIN * scale).round() as i32, |(_, y)| y);
    let x = (center - width as i32 / 2).clamp(left, left + (area.size.width - width) as i32);
    let y = desired_top.clamp(top, top + (area.size.height - height) as i32);
    // Size before position: the WindowEvent::Moved handler below reads outer_size() to save the
    // pill's centre, and Windows delivers that move notification synchronously from inside
    // set_position -- if size were set second, the handler would capture the size from BEFORE
    // this call (last session's, or Tauri's config default), silently drifting the saved centre
    // by half the old/new width difference on every single launch. Confirmed live 2026-11-23:
    // this is why the pill came up off-centre after every restart.
    let _ = window.set_size(tauri::PhysicalSize::new(width, height));
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

fn place_with(window: &WebviewWindow, saved: &Saved, width: f64) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let w = (width * scale).round() as i32;
    let monitors = window.available_monitors().unwrap_or_default();
    if let (Some(cx), Some(y)) = (saved.cx, saved.y) {
        let on_screen = monitors.iter().any(|m| {
            let p = m.position();
            let s = m.size();
            cx >= p.x && cx < p.x + s.width as i32 && y >= p.y && y < p.y + s.height as i32
        });
        if on_screen {
            let _ = window.set_position(PhysicalPosition::new(cx - w / 2, y));
            return;
        }
    }
    if let Ok(Some(m)) = window.primary_monitor() {
        let p = m.position();
        let s = m.size();
        let x = p.x + (s.width as i32 - w) / 2;
        let y = p.y + (TOP_MARGIN * m.scale_factor()).round() as i32;
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// The UI asks for the size that fits its content; the window keeps its horizontal centre and its top edge.
#[tauri::command]
fn resize_pill(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let cx = pos.x + size.width as i32 / 2;
    let new_w = (width * scale).round() as i32;
    window.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    window.set_position(PhysicalPosition::new(cx - new_w / 2, pos.y)).map_err(|e| e.to_string())
}

/// Read only a broker-published, versioned pill state envelope. Returning the
/// inner state JSON keeps the Tauri command transport simple while the broker
/// remains the sole writer and owner of provider/UI state.
#[tauri::command]
fn read_pill_state() -> Option<String> {
    let path = desktop_pill_state_path();
    let modified = fs::metadata(&path).ok()?.modified().ok()?;
    if modified.elapsed().ok()?.as_secs() > 10 {
        return None;
    }
    let text = fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    if value.get("version")?.as_u64()? != 1 || value.get("surface")?.as_str()? != "desktop-pill" {
        return None;
    }
    value.get("state").map(serde_json::Value::to_string)
}

#[cfg(test)]
fn read_view_feed(native_path: &Path, web_path: &Path) -> Option<String> {
    let native = fs::read_to_string(native_path).ok();
    let web = fs::read_to_string(web_path).ok();
    merge_view_feed(native.as_deref(), web.as_deref())
}

/// Compose sources only in memory for the renderer. This never writes back to feed.json, which remains native-only.
#[cfg(test)]
fn merge_view_feed(native_text: Option<&str>, web_text: Option<&str>) -> Option<String> {
    if native_text.is_none() && web_text.is_none() {
        return None;
    }

    let mut native: serde_json::Value = match native_text {
        Some(text) => serde_json::from_str(text).ok()?,
        None => serde_json::json!({
            "surface": "native",
            "version": 1,
            "seq": 0,
            "agents": [],
            "needsYou": [],
            "inProgress": [],
            "recent": [],
            "pings": [],
            "reserved": { "people": [], "channels": [] }
        }),
    };
    let object = native.as_object_mut()?;
    object.insert("surface".into(), serde_json::Value::String("native".into()));
    for key in ["agents", "needsYou", "inProgress", "recent", "pings"] {
        if let Some(items) = object.get_mut(key).and_then(serde_json::Value::as_array_mut) {
            for item in items {
                if let Some(item) = item.as_object_mut() {
                    item.insert("surface".into(), serde_json::Value::String("native".into()));
                    if key == "agents" {
                        if let Some(sessions) = item.get_mut("sessions").and_then(serde_json::Value::as_array_mut) {
                            for session in sessions {
                                if let Some(session) = session.as_object_mut() {
                                    session.insert("surface".into(), serde_json::Value::String("native".into()));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // A malformed or wrong-surface companion file cannot contaminate native data; it simply contributes no web rows.
    let web_items = web_text
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .filter(|value| value.get("surface").and_then(serde_json::Value::as_str) == Some("web"))
        .and_then(|value| value.get("items").and_then(serde_json::Value::as_array).cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|mut item| {
            let object = item.as_object_mut()?;
            object.insert("surface".into(), serde_json::Value::String("web".into()));
            Some(item)
        })
        .collect();
    object.insert("web".into(), serde_json::Value::Array(web_items));
    serde_json::to_string(&native).ok()
}

pub(crate) fn m9r_home() -> PathBuf {
    std::env::var("M9R_HOME").map(PathBuf::from).unwrap_or_else(|_| {
        PathBuf::from(std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default()).join(".m9r")
    })
}

/// The self-contained engine: explicit override, matching adjacent runtime, then user-wide installation.
fn find_engine() -> Option<PathBuf> {
    let name = if cfg!(windows) { "m9r-engine.exe" } else { "m9r-engine" };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("M9R_ENGINE") {
        candidates.push(p.into());
    }
    // A released overlay and its adjacent engine are updated together. An older
    // user-wide installation must not override that matching runtime.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(name));
        }
    }
    candidates.push(m9r_home().join("bin").join(name));
    candidates.into_iter().find(|p| p.is_file())
}

/// Port the resident web broker listens on; must match `DEFAULT_BROKER_PORT` in
/// `src/lib/native/web-broker-paths.ts`.
const BROKER_PORT: u16 = 47821;
/// The owner-launched Windows Scheduled Task that runs `m9r-web-broker.exe` -- the only launch path that
/// passes the broker's own provenance check, so a stuck broker is restarted through this task, never by
/// spawning the exe directly.
const BROKER_TASK_NAME: &str = "M9R Web Broker";

/// A handful of connected agents (Claude, Codex, the pill) can jam the broker's single request thread
/// behind a contested local-state write (see local-store.ts's file lock); when that happens the broker's
/// own /health stops answering, and nothing it owns internally can save it. This watchdog is a second,
/// independent OS process checking the first one from the outside -- the only thing that still works once
/// a process has wedged itself -- and restarts it through the real scheduled task so the restart keeps the
/// same "owner-launched" provenance a manual respawn would fail. Off when `M9R_NO_BROKER_WATCHDOG` is set
/// (tests and spikes that run their own broker on a throwaway port).
fn spawn_broker_watchdog() {
    if std::env::var("M9R_NO_BROKER_WATCHDOG").is_ok() {
        return;
    }
    BROKER_WATCHDOG_STOPPING.store(false, Ordering::SeqCst);
    std::thread::spawn(|| {
        let mut consecutive_failures = 0u32;
        loop {
            if BROKER_WATCHDOG_STOPPING.load(Ordering::SeqCst) {
                return;
            }
            std::thread::sleep(Duration::from_secs(20));
            if BROKER_WATCHDOG_STOPPING.load(Ordering::SeqCst) {
                return;
            }
            if broker_health_ok() {
                consecutive_failures = 0;
                continue;
            }
            consecutive_failures += 1;
            eprintln!("M9R: broker health check failed ({consecutive_failures} in a row)");
            // Three failures 20s apart (~60s of the broker being unreachable) before restarting, so one
            // slow response under a brief burst of agent activity never trips a restart on its own.
            if consecutive_failures >= 3 {
                eprintln!("M9R: restarting the web broker via its scheduled task after sustained health-check failure");
                restart_broker_task();
                consecutive_failures = 0;
                // Give the freshly-restarted broker a moment before the next check, instead of
                // re-polling an exe that is still mid-startup and counting that as a new failure.
                std::thread::sleep(Duration::from_secs(10));
            }
        }
    });
}

/// A raw, dependency-free HTTP/1.1 GET to the broker's own liveness endpoint. Intentionally not the
/// `fetch`/`reqwest` kind of client: a short TCP connect+read timeout here must never depend on anything
/// that could itself be the thing hanging.
fn broker_health_ok() -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], BROKER_PORT)),
        Duration::from_secs(3),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let request = b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
    if stream.write_all(request).is_err() {
        return false;
    }
    let mut response = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                response.extend_from_slice(&buf[..n]);
                if response.len() > 64 * 1024 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&response);
    text.starts_with("HTTP/1.1 200") && text.contains("\"ok\":true")
}

/// True if any `m9r-web-broker.exe` process is still alive. There is supposed to be exactly one such
/// process system-wide (it is the singleton owner-launched broker), so matching by image name here --
/// unlike `m9r-engine.exe`, which legitimately runs several roles at once and must never be bulk-killed
/// by name -- does not risk taking down an unrelated process.
#[cfg(windows)]
fn broker_image_still_running() -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut query = Command::new("tasklist");
    query.args(["/FI", "IMAGENAME eq m9r-web-broker.exe", "/FO", "CSV", "/NH"]).creation_flags(CREATE_NO_WINDOW);
    match query.output() {
        Ok(out) => String::from_utf8_lossy(&out.stdout).to_lowercase().contains("m9r-web-broker.exe"),
        // Could not even ask the process table; do not assume it is gone.
        Err(_) => true,
    }
}

/// Stops then starts the owner-launched broker task. A plain `/Run` on an already-"running" task record
/// is a no-op when the process is wedged but the scheduler still thinks it's up, so the stuck process must
/// be ended first -- and `/End` is only a request to the scheduler, not proof the process actually exited
/// (it can stop the task's own wrapper while the real `m9r-web-broker.exe` survives, orphaned, still holding
/// the port). Confirmed live on 2026-11-10: the scheduled task's last-run time moved while the broker stayed
/// the same pre-existing process. This now verifies the exit instead of assuming it, and force-stops the
/// exact lingering image before ever calling `/Run` again, rather than risking a second broker on the port.
fn restart_broker_task() {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut end = Command::new("schtasks");
        end.args(["/End", "/TN", BROKER_TASK_NAME]).creation_flags(CREATE_NO_WINDOW);
        let _ = end.output();

        // Poll for the real process to disappear instead of trusting `/End` after a fixed sleep.
        let deadline = Instant::now() + Duration::from_secs(10);
        while broker_image_still_running() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(500));
        }

        if broker_image_still_running() {
            eprintln!("M9R: '{BROKER_TASK_NAME}' survived /End; force-stopping the lingering m9r-web-broker.exe image before restart");
            let mut kill = Command::new("taskkill");
            kill.args(["/IM", "m9r-web-broker.exe", "/F"]).creation_flags(CREATE_NO_WINDOW);
            let _ = kill.output();
            let kill_deadline = Instant::now() + Duration::from_secs(5);
            while broker_image_still_running() && Instant::now() < kill_deadline {
                std::thread::sleep(Duration::from_millis(250));
            }
            if broker_image_still_running() {
                eprintln!("M9R: m9r-web-broker.exe is still running after a forced stop; refusing to start a second instance on the same port");
                return;
            }
        }

        let mut run = Command::new("schtasks");
        run.args(["/Run", "/TN", BROKER_TASK_NAME]).creation_flags(CREATE_NO_WINDOW);
        match run.output() {
            Ok(out) if out.status.success() => eprintln!("M9R: '{BROKER_TASK_NAME}' restarted"),
            Ok(out) => eprintln!("M9R: '{BROKER_TASK_NAME}' restart reported failure: {}", String::from_utf8_lossy(&out.stderr)),
            Err(e) => eprintln!("M9R: could not run schtasks to restart '{BROKER_TASK_NAME}': {e}"),
        }
    }
}

fn engine_call(engine: &PathBuf, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(engine);
    // A click on the pill is a person deciding, so the engine is told it is human (the same flag a person's own script may set).
    cmd.args(args).env("M9R_SEND_AS_HUMAN", "1").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    if out.status.success() {
        Ok(text)
    } else {
        Err(format!("{}{}", text, String::from_utf8_lossy(&out.stderr)).trim().to_string())
    }
}

struct OwnerPipeSession {
    reader: BufReader<fs::File>,
}

#[derive(Debug)]
enum OwnerPipeCallError {
    Unavailable(String),
    Request(String),
}

fn owner_pipe_path() -> PathBuf {
    let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
    let safe_user: String = user.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
    let mut normalized = m9r_home().to_string_lossy().replace('/', "\\").to_lowercase();
    while normalized.ends_with('\\') { normalized.pop(); }
    let mut hash = 0x811c9dc5u32;
    for byte in normalized.as_bytes() {
        hash ^= *byte as u32;
        hash = hash.wrapping_mul(0x01000193);
    }
    PathBuf::from(format!(r"\\.\pipe\m9r-owner-{safe_user}-{hash:08x}"))
}

fn read_owner_key() -> Result<String, OwnerPipeCallError> {
    let path = m9r_home().join("web-owner.key");
    let value = fs::read_to_string(path).map_err(|error| OwnerPipeCallError::Request(format!("owner credential is unavailable: {error}")))?;
    let key = value.trim().to_string();
    if key.len() < 32 {
        return Err(OwnerPipeCallError::Request("owner credential is invalid".into()));
    }
    Ok(key)
}

/// Send owner-authorized pill commands over the resident broker's named pipe.
/// A single serialized connection is retained across UI actions. The engine
/// executable is used only once if the broker pipe is absent during cold start.
fn owner_pipe_request(path: &str, body: serde_json::Value) -> Result<String, OwnerPipeCallError> {
    let key = read_owner_key()?;
    // A token request must never hold up pause, barge-in or other owner commands.
    let temporary = Mutex::new(None);
    let mutex = if path == "/web/ui/voice" && body.get("voiceToken").is_some() { &temporary }
        else { OWNER_PIPE_SESSION.get_or_init(|| Mutex::new(None)) };
    let mut guard = mutex.lock().map_err(|_| OwnerPipeCallError::Request("owner broker connection lock was poisoned".into()))?;
    if guard.is_none() {
        let pipe = std::fs::OpenOptions::new().read(true).write(true).open(owner_pipe_path())
            .map_err(|error| {
                if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::WouldBlock) {
                    OwnerPipeCallError::Unavailable(format!("owner broker pipe is not listening: {error}"))
                } else {
                    OwnerPipeCallError::Request(format!("owner broker pipe could not be opened: {error}"))
                }
            })?;
        *guard = Some(OwnerPipeSession { reader: BufReader::new(pipe) });
    }
    let session = guard.as_mut().expect("owner pipe session initialized");
    let request = serde_json::json!({ "method": "POST", "path": path, "body": body, "ownerKey": key });
    let write = session.reader.get_mut().write_all(format!("{}\n", request).as_bytes())
        .and_then(|_| session.reader.get_mut().flush());
    if let Err(error) = write {
        *guard = None;
        return Err(OwnerPipeCallError::Request(format!("owner broker request could not be sent: {error}")));
    }
    let mut line = String::new();
    match session.reader.read_line(&mut line) {
        Ok(0) => {
            *guard = None;
            Err(OwnerPipeCallError::Request("owner broker closed the command connection before acknowledging it".into()))
        }
        Ok(_) => {
            let value: serde_json::Value = match serde_json::from_str(&line) {
                Ok(value) => value,
                Err(error) => {
                    *guard = None;
                    return Err(OwnerPipeCallError::Request(format!("owner broker returned invalid JSON: {error}")));
                }
            };
            if value.get("ok").and_then(serde_json::Value::as_bool) != Some(true) {
                return Err(OwnerPipeCallError::Request(value.get("error").and_then(serde_json::Value::as_str).unwrap_or("owner broker rejected the command").to_string()));
            }
            Ok(value.get("result").and_then(serde_json::Value::as_str)
                .or_else(|| value.get("message").and_then(serde_json::Value::as_str))
                .unwrap_or("Accepted by the M9R owner broker.").to_string())
        }
        Err(error) => {
            *guard = None;
            Err(OwnerPipeCallError::Request(format!("owner broker response could not be read: {error}")))
        }
    }
}

fn pill_owner_action(path: &str, body: serde_json::Value, engine_args: &[&str]) -> Result<String, String> {
    match owner_pipe_request(path, body) {
        Ok(reply) => Ok(reply),
        Err(OwnerPipeCallError::Unavailable(reason)) if !COLD_ENGINE_FALLBACK_USED.swap(true, Ordering::SeqCst) => {
            let engine = find_engine().ok_or_else(|| format!("{reason}; the M9R engine was not found"))?;
            engine_call(&engine, engine_args)
        }
        Err(OwnerPipeCallError::Unavailable(reason)) => Err(format!("{reason}; the cold-start engine fallback was already used")),
        Err(OwnerPipeCallError::Request(reason)) => Err(reason),
    }
}

fn pill_request_id() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    format!("pill-{}-{now}", std::process::id())
}

#[cfg(windows)]
fn spawn_owner_pipe_state_stream(app: AppHandle) {
    std::thread::spawn(move || loop {
        let key = match read_owner_key() {
            Ok(key) => key,
            Err(_) => { std::thread::sleep(Duration::from_secs(1)); continue; }
        };
        let mut pipe = match std::fs::OpenOptions::new().read(true).write(true).open(owner_pipe_path()) {
            Ok(pipe) => pipe,
            Err(_) => { std::thread::sleep(Duration::from_secs(1)); continue; }
        };
        let request = serde_json::json!({ "method": "GET", "path": "/web/ui/state", "ownerKey": key });
        if writeln!(pipe, "{request}").is_err() || pipe.flush().is_err() {
            std::thread::sleep(Duration::from_secs(1));
            continue;
        }
        let mut reader = BufReader::new(pipe);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                        if value.get("ok").and_then(serde_json::Value::as_bool) == Some(true) {
                            if let Some(state) = value.get("state") {
                                let _ = app.emit("pill-state", state.to_string());
                            }
                        }
                    }
                }
            }
        }
        let _ = app.emit("pill-state-disconnected", ());
        std::thread::sleep(Duration::from_millis(500));
    });
}

fn plain_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Sends what the owner typed to the broker-owned UI bridge. The broker owns
/// recipient selection and the managed provider lifecycle; the pill never
/// parses mentions or launches a provider-specific route itself.
#[tauri::command]
async fn send_message(text: String, recipients: Option<Vec<String>>, utterance_id: Option<String>) -> Result<String, String> {
    if text.trim().is_empty() || text.chars().count() > 4000 {
        return Err("That message is empty or too long.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut args = vec!["pill-send".to_string(), text.clone()];
        let id=utterance_id.filter(|v|v.len()==42 && v.starts_with("voice-") && v[6..].bytes().all(|b|b.is_ascii_hexdigit()||b==b'-'));
        let mut body = serde_json::json!({ "text": text, "context": {}, "requestId": id.unwrap_or_else(pill_request_id) });
        if let Some(handles) = recipients.filter(|handles| !handles.is_empty()) {
            args = vec!["pill-send-to".into(), handles.join(","), args[1].clone()];
            body["recipients"] = serde_json::json!(handles);
        }
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        pill_owner_action("/web/ui/command", body, &refs)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Persists and applies a provider-reported model through the resident owner
/// broker. The overlay never talks to a provider process directly.
#[tauri::command]
async fn select_model(handle: String, model: Option<String>, effort: Option<String>) -> Result<String, String> {
    if !plain_id(handle.trim().trim_start_matches('@')) {
        return Err("Bad agent handle".into());
    }
    if model.as_ref().is_some_and(|value| value.trim().is_empty() || value.chars().count() > 160)
        || effort.as_ref().is_some_and(|value| value.trim().is_empty() || value.chars().count() > 160) {
        return Err("Bad provider model selection".into());
    }
    let handle = handle.trim().trim_start_matches('@').to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let mut args = vec!["pill-model".to_string(), format!("@{handle}")];
        if let Some(value) = model.as_ref().filter(|value| !value.trim().is_empty()) { args.push(value.clone()); }
        if let Some(value) = effort.as_ref().filter(|value| !value.trim().is_empty()) {
            if args.len() == 2 { args.push(String::new()); }
            args.push(value.clone());
        }
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        pill_owner_action("/web/ui/model", serde_json::json!({ "handle": handle, "model": model, "effort": effort }), &refs)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn voice_transcribe(window: tauri::WebviewWindow, request: tauri::ipc::Request<'_>) -> Result<String,String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("PCM expected".into()) };
    if window.label()!=PILL || bytes.is_empty() || bytes.len()>16000*30*2 || bytes.len()%2!=0 {
        return Err("Invalid voice frame".into());
    }
    let samples = bytes.chunks_exact(2).map(|x| i16::from_le_bytes([x[0],x[1]]) as f32/32768.0).collect();
    let deadline = request.headers().get("x-m9r-stt-ms").and_then(|h| h.to_str().ok()?.parse::<u64>().ok())
        .map(|ms| std::time::Instant::now() + std::time::Duration::from_millis(ms.min(2900)));
    tauri::async_runtime::spawn_blocking(move || native_dictation::voice(samples, deadline)).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn voice_control(window: tauri::WebviewWindow, body: serde_json::Value) -> Result<String, String> {
    if window.label() != PILL { return Err("Pill only".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        owner_pipe_request("/web/ui/voice", body).map_err(|e| match e {
            OwnerPipeCallError::Unavailable(message) | OwnerPipeCallError::Request(message) => message,
        })
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_owner_work_mode(mode: String) -> Result<String, String> {
    if mode != "working" && mode != "agents-free" { return Err("Invalid owner work mode".into()); }
    tauri::async_runtime::spawn_blocking(move || pill_owner_action("/web/ui/work-mode", serde_json::json!({ "mode": mode }), &["pill-work-mode", &mode]))
        .await.map_err(|error| error.to_string())?
}

/// Approves or denies a broker-owned pill approval. The broker UI contract
/// intentionally has no `allow for a day` route; that legacy grant remains
/// available only through the compatibility feed path.
#[tauri::command]
async fn pill_decide(approval_id: String, decision: String) -> Result<String, String> {
    if !plain_id(&approval_id) || !matches!(decision.as_str(), "allow" | "deny") {
        return Err("Bad desktop pill approval decision".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = if decision == "allow" { "/web/ui/approve" } else { "/web/ui/deny" };
        pill_owner_action(path, serde_json::json!({ "id": approval_id }), &["pill-decide", &approval_id, &decision])
    })
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
fn parse_mentions(text: &str) -> (Vec<String>, String) {
    let mut handles: Vec<String> = Vec::new();
    let mut kept: Vec<&str> = Vec::new();
    for word in text.split_whitespace() {
        let trimmed = word.trim_end_matches(|c: char| ",.:;!?)".contains(c));
        if let Some(h) = trimmed.strip_prefix('@') {
            let h = h.to_lowercase();
            if !h.is_empty() && h.len() <= 39 && h.chars().next().is_some_and(|c| c.is_ascii_alphanumeric()) && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                if !handles.contains(&h) {
                    handles.push(h);
                }
                continue;
            }
        }
        kept.push(word);
    }
    (handles, kept.join(" "))
}

/// Checks for a signed, newer M9R release. Never applies anything -- this only answers the
/// pill's "Update available" button with a verified version comparison (see engine-update-core.ts).
#[tauri::command]
async fn check_for_update() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || pill_owner_action("/web/ui/update-check", serde_json::json!({}), &["update", "check"]))
        .await
        .map_err(|e| e.to_string())?
}

fn plain_version(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

/// Applies a verified update the pill already offered via check_for_update. Re-runs the exact
/// installer that was itself hashed as part of the currently-installed release (persisted to
/// M9R_HOME/tools by install-m9r.ps1), with -Yes standing in for the consent this button's own
/// "Update available" screen already collected. Detached so it survives this process being
/// stopped and relaunched by that same script, the same way it handles a normal install.
#[tauri::command]
async fn apply_update(app: tauri::AppHandle, version: String) -> Result<(), String> {
    if !plain_version(&version) {
        return Err("Bad version".into());
    }
    let installer = m9r_home().join("tools").join("install-m9r.ps1");
    if !installer.is_file() {
        return Err("No local installer was found to apply this update. Reinstall M9R from a current release first.".into());
    }
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ])
    .arg(&installer)
    .args(["-Version", &version, "-Yes"])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW: this installer
        // stops and relaunches the overlay itself, so the update must not be a child of
        // the process it is about to stop.
        cmd.creation_flags(0x0000_0008 | 0x0000_0200 | 0x0800_0000);
    }
    let child = cmd.spawn().map_err(|e| e.to_string())?;
    // Fire-and-forget would otherwise leave the pill's "Updating..." overlay on forever if the
    // installer fails after a successful real-release install (network blip, 404, disk full) --
    // confirmed live: a failed apply left the overlay stuck with no way to tell the owner.
    // The installer itself restarts this process on success, so a successful run never reaches
    // the `wait_with_output` below; a failed run does, and reports back over "update-apply-failed".
    tauri::async_runtime::spawn(async move {
        match tauri::async_runtime::spawn_blocking(move || child.wait_with_output()).await {
            Ok(Ok(output)) if !output.status.success() => {
                let detail = String::from_utf8_lossy(&output.stderr);
                let detail = detail.trim();
                let message = if detail.is_empty() { "The update failed to apply.".to_string() } else { detail.to_string() };
                let _ = app.emit("update-apply-failed", message);
            }
            Ok(Err(e)) => {
                let _ = app.emit("update-apply-failed", e.to_string());
            }
            _ => {}
        }
    });
    Ok(())
}

/// Saves a fact or decision to the shared project memory agents read at session start (`m9r note`).
#[tauri::command]
async fn save_memory(text: String) -> Result<String, String> {
    let text = text.trim().to_string();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err("That note is empty or too long.".into());
    }
    tauri::async_runtime::spawn_blocking(move || pill_owner_action("/web/ui/save-note", serde_json::json!({ "text": text }), &["pill-note", &text]))
        .await
        .map_err(|e| e.to_string())?
}

/// Clears one item from the pill's own lists (an old answer, a stale failed push, an approval you don't want to act
/// on right now) without acting on it -- the task itself is untouched, this only stops the overlay from showing it.
/// Confirmed real complaint 2026-09-22: items with no natural close action (answers shown for up to 10 minutes,
/// failed pushes for longer) had no way to clear them, so they stacked up on screen across a long testing session.
#[tauri::command]
async fn dismiss_task(task_id: String) -> Result<String, String> {
    if !plain_id(&task_id) {
        return Err("Bad task id".into());
    }
    tauri::async_runtime::spawn_blocking(move || pill_owner_action("/web/ui/dismiss", serde_json::json!({ "id": task_id }), &["dismiss", &task_id]))
        .await
        .map_err(|e| e.to_string())?
}

/// Gate 3's rollback engine, surfaced to the pill's activity feed. `apply: false` is a dry run
/// (describes what would be undone, touches nothing); `apply: true` actually reverts the task's
/// git-tracked changes. Mirrors `m9r-cli undo <task-id> [--apply]` one for one -- see
/// `src/lib/native/approval-commands.ts`'s `runUndoTask`.
#[tauri::command]
async fn undo_task(task_id: String, apply: bool) -> Result<String, String> {
    if !plain_id(&task_id) {
        return Err("Bad task id".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let args = if apply { vec!["undo", task_id.as_str(), "--apply", "--yes"] } else { vec!["undo", task_id.as_str()] };
        pill_owner_action("/web/ui/undo", serde_json::json!({ "id": task_id, "apply": apply }), &args)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Pops the provider's own browser OAuth flow back open (`claude auth login` / `codex login` --
/// their own non-interactive-friendly subcommands, distinct from the TUI's `/login`), so a
/// stale/expired sign-in never requires the owner to open a terminal themselves. Fire-and-forget:
/// the engine spawns the provider CLI detached and returns immediately; the flow itself finishes
/// in the provider's browser tab. Mirrors `m9r-cli reconnect <provider>` -- see
/// `src/lib/native/approval-commands.ts`'s `runReconnectProvider`.
#[tauri::command]
async fn reconnect_provider(provider: String) -> Result<String, String> {
    if !plain_id(&provider) {
        return Err("Bad provider name".into());
    }
    tauri::async_runtime::spawn_blocking(move || pill_owner_action("/web/ui/reconnect", serde_json::json!({ "provider": provider }), &["reconnect", &provider]))
        .await
        .map_err(|e| e.to_string())?
}

/// Connects a provider through the shared M9R claim/approve flow. Bundled providers use their
/// native setup; generic ACP providers supply an adapter command and arguments.
#[tauri::command]
async fn connect_provider(provider: String, command: Option<String>, args: Option<Vec<String>>) -> Result<String, String> {
    if !plain_id(&provider) {
        return Err("Bad provider name".into());
    }
    if command.is_some() != args.is_some() {
        return Err("Adapter command and arguments must be provided together".into());
    }
    let command = command.unwrap_or_default();
    let args = args.unwrap_or_default();
    if command.len() > 256 || args.len() > 16 || args.iter().any(|a| a.len() > 200) {
        return Err("Bad adapter command".into());
    }
    let args_json = serde_json::to_string(&args).map_err(|e| e.to_string())?;
    let mut body = serde_json::json!({ "provider": provider.clone() });
    let mut argv = vec!["init".to_string(), "--agent-kind".to_string(), provider];
    if !command.is_empty() {
        body["command"] = serde_json::json!(command.clone());
        body["args"] = serde_json::json!(args);
        argv.extend(["--adapter-command".to_string(), command, "--adapter-args".to_string(), args_json, "--adapter-shell".to_string()]);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let argv_refs = argv.iter().map(String::as_str).collect::<Vec<_>>();
        pill_owner_action("/web/ui/connect", body, &argv_refs)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn valid_glow_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Keep the presentation window on the pill's primary display, click-through, and non-activating.
/// The window is hidden while the pill is hidden or a full-screen app owns that display.
fn apply_screen_glow_window(app: &AppHandle, desired: &ScreenGlowSnapshot) -> Result<(), String> {
    let glow = app.get_webview_window(SCREEN_GLOW).ok_or("the screen-glow window is not registered")?;
    let pill = app.get_webview_window(PILL).ok_or("the pill window is not registered")?;
    let pill_visible = pill.is_visible().unwrap_or(false);
    let pill_hwnd = pill.hwnd().map(|handle| handle.0 as isize).unwrap_or(0);
    if !(desired.visible || desired.annotations) || !pill_visible || fullscreen_app_in_front(pill_hwnd) {
        glow.hide().map_err(|error| error.to_string())?;
        return Ok(());
    }

    let monitor = pill.primary_monitor().map_err(|error| error.to_string())?
        .ok_or("Windows did not report the pill's primary monitor")?;
    let position = monitor.position();
    let size = monitor.size();
    glow.set_position(PhysicalPosition::new(position.x, position.y)).map_err(|error| error.to_string())?;
    glow.set_size(PhysicalSize::new(size.width, size.height)).map_err(|error| error.to_string())?;
    glow.set_focusable(false).map_err(|error| error.to_string())?;
    glow.set_ignore_cursor_events(true).map_err(|error| error.to_string())?;
    glow.set_always_on_top(true).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    unsafe {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};
        let hwnd = HWND(glow.hwnd().map_err(|e| e.to_string())?.0);
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let required = (WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0) as isize;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | required);
        if GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & required != required {
            return Err("Cannot guarantee passive overlay".into());
        }
    }
    glow.show().map_err(|error| error.to_string())?;
    // Keep the interactive pill above the transparent frame without activating it.
    let _ = pill.set_always_on_top(true);
    Ok(())
}

#[tauri::command]
async fn spatial_cursor(window: tauri::WebviewWindow, id: String, x: i32, y: i32, start: bool, bounds: Option<[i32; 4]>) -> Result<(), String> {
    if window.label() != SCREEN_GLOW { return Err("Annotation surface only".into()); }
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let mut body = serde_json::json!({"id":id, "x":origin.x.saturating_add(x), "y":origin.y.saturating_add(y), "start":start});
    if let Some([x,y,w,h]) = bounds {
        body["bounds"] = serde_json::json!([origin.x.saturating_add(x), origin.y.saturating_add(y), w,h]);
    }
    // Presentation samples only use the resident owner pipe. Never launch a CLI per frame.
    tauri::async_runtime::spawn_blocking(move || {
        owner_pipe_request("/web/ui/spatial-cursor", body).map(|_| ()).map_err(|e| match e {
            OwnerPipeCallError::Unavailable(reason) | OwnerPipeCallError::Request(reason) => reason,
        })
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_annotation_layer(app: AppHandle, state: State<'_, ScreenGlowState>, active: bool) -> Result<(), String> {
    let snapshot = {
        let mut current = state.0.lock().map_err(|e| e.to_string())?;
        current.annotations = active;
        current.clone()
    };
    apply_screen_glow_window(&app, &snapshot)
}

#[tauri::command]
fn read_screen_glow(state: State<'_, ScreenGlowState>) -> Result<ScreenGlowSnapshot, String> {
    state.0.lock().map(|snapshot| snapshot.clone()).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_screen_glow(
    app: AppHandle,
    state: State<'_, ScreenGlowState>,
    visible: bool,
    style: String,
    color: String,
    live: bool,
) -> Result<(), String> {
    if style != "status" && style != "rainbow" {
        return Err("Edge glow style must be status or rainbow.".into());
    }
    if !valid_glow_color(&color) {
        return Err("Edge glow color must be a six-digit hexadecimal color.".into());
    }
    let snapshot = {
        let mut current = state.0.lock().map_err(|error| error.to_string())?;
        if current.visible != visible || current.style != style || current.color != color || current.live != live {
            current.revision = current.revision.saturating_add(1);
            current.visible = visible;
            current.style = style;
            current.color = color;
            current.live = live;
        }
        current.clone()
    };
    apply_screen_glow_window(&app, &snapshot)?;
    app.emit_to(SCREEN_GLOW, "screen-glow-update", snapshot).map_err(|error| error.to_string())
}

/// Persists the pill's own settings (sound, auto-close delay) beside its saved window
/// position, so they survive a restart without depending on any provider session.
#[tauri::command]
fn save_settings(app: AppHandle, window: WebviewWindow, include_notch: Option<bool>, cursor_speed: Option<String>, sound_enabled: bool, sound_volume: f64, auto_close_interval: f64,
    glow_style: String, glow_color: Option<String>) -> Result<(), String> {
    if glow_style != "status" && glow_style != "rainbow" && glow_style != "off" {
        return Err("Edge glow style must be status, rainbow, or off.".into());
    }
    if glow_color.as_deref().is_some_and(|color| !valid_glow_color(color)) {
        return Err("Edge glow color must be null or a six-digit hexadecimal color.".into());
    }
    let mut saved = load_saved(&app);
    if let Some(speed) = cursor_speed {
        if !matches!(speed.as_str(), "slow" | "normal" | "fast") { return Err("Invalid cursor speed".into()); }
        saved.cursor_speed = Some(speed);
    }
    saved.sound_enabled = Some(sound_enabled);
    saved.sound_volume = Some(sound_volume);
    saved.auto_close_interval = Some(auto_close_interval);
    saved.glow_style = Some(glow_style);
    saved.glow_color = glow_color;
    #[cfg(windows)]
    if let Some(include) = include_notch {
        if window.label() != PILL { return Err("Only the Notch can change capture settings.".into()); }
        return owner_capture::save(&app, saved, include);
    }
    save_preferences(&app, &saved)
}

fn save_preferences(app: &AppHandle, saved: &Saved) -> Result<(), String> {
    let path = saved_path(app).ok_or("No app config directory is available.")?;
    write_preferences(&path, saved)
}

fn write_preferences(path: &Path, saved: &Saved) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(path, serde_json::to_string(&saved).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Reads back the last saved pill settings, if any. The pill applies its own defaults
/// for any field this returns as `null` (first run, or an older file with none saved).
#[tauri::command]
fn load_settings(app: AppHandle) -> Result<serde_json::Value, String> {
    let saved = load_saved(&app);
    Ok(serde_json::json!({
        "cursorSpeed": saved.cursor_speed,
        "includeNotch": app.try_state::<CheckMenuItem<tauri::Wry>>().and_then(|item| item.is_checked().ok()).unwrap_or(saved.include_notch),
        "soundEnabled": saved.sound_enabled,
        "soundVolume": saved.sound_volume,
        "autoCloseInterval": saved.auto_close_interval,
        "glowStyle": saved.glow_style,
        "glowColor": saved.glow_color,
    }))
}

#[tauri::command]
fn log_debug(msg: String) {
    if std::env::var("M9R_DEBUG").as_deref() == Ok("1") { eprintln!("M9R: [frontend] {msg}"); }
}

#[cfg(windows)]
#[tauri::command]
async fn start_dictation(session_id: String) -> Result<(), String> {
    if !plain_id(&session_id) { return Err("Invalid dictation session.".into()); }
    if std::env::var("M9R_DEBUG").as_deref() == Ok("1") { eprintln!("M9R: start_dictation command received from the pill"); }
    let result = tauri::async_runtime::spawn_blocking(move || native_dictation::start(session_id))
        .await.map_err(|error| error.to_string())?;
    if std::env::var("M9R_DEBUG").as_deref() == Ok("1") { eprintln!("M9R: start_dictation result = {result:?}"); }
    result
}

#[cfg(not(windows))]
#[tauri::command]
async fn start_dictation(session_id: String) -> Result<(), String> {
    let _ = session_id;
    Err("Windows dictation is available only on Windows.".into())
}

#[cfg(windows)]
#[tauri::command]
async fn stop_dictation(session_id: String) -> Result<String, String> {
    if !plain_id(&session_id) { return Err("Invalid dictation session.".into()); }
    tauri::async_runtime::spawn_blocking(move || native_dictation::stop(session_id))
        .await.map_err(|error| error.to_string())?
}

#[cfg(not(windows))]
#[tauri::command]
async fn stop_dictation(session_id: String) -> Result<String, String> {
    let _ = session_id;
    Err("Windows dictation is available only on Windows.".into())
}

/// Is a fullscreen app in front (a game, a video, a presentation)? Heuristic: the foreground window is not this pill, covers
/// its whole monitor (no border), and is not the desktop or the shell. Windows has no single official "is fullscreen" flag.
#[cfg(windows)]
fn fullscreen_app_in_front(pill_hwnd: isize) -> bool {
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowRect(hwnd: isize, rect: *mut [i32; 4]) -> i32;
        fn GetClassNameW(hwnd: isize, buf: *mut u16, max: i32) -> i32;
        fn MonitorFromWindow(hwnd: isize, flags: u32) -> isize;
        fn GetMonitorInfoW(monitor: isize, info: *mut MonitorInfo) -> i32;
    }
    #[repr(C)]
    struct MonitorInfo {
        size: u32,
        monitor: [i32; 4],
        work: [i32; 4],
        flags: u32,
    }
    unsafe {
        let fg = GetForegroundWindow();
        if fg == 0 || fg == pill_hwnd {
            return false;
        }
        let mut buf = [0u16; 64];
        let len = GetClassNameW(fg, buf.as_mut_ptr(), 64).max(0) as usize;
        let class = String::from_utf16_lossy(&buf[..len]);
        // The desktop and the taskbar are always window-sized to the monitor; never treat them as "fullscreen".
        if class == "Progman" || class == "WorkerW" || class == "Shell_TrayWnd" {
            return false;
        }
        let mut rect = [0i32; 4];
        if GetWindowRect(fg, &mut rect) == 0 {
            return false;
        }
        let mon = MonitorFromWindow(fg, 2 /* MONITOR_DEFAULTTONEAREST */);
        let mut info = MonitorInfo { size: std::mem::size_of::<MonitorInfo>() as u32, monitor: [0; 4], work: [0; 4], flags: 0 };
        if mon == 0 || GetMonitorInfoW(mon, &mut info) == 0 {
            return false;
        }
        rect == info.monitor
    }
}

/// Reorder visible overlay HWNDs inside the topmost band after another app
/// becomes foreground. Tao's set_always_on_top(true) may skip the native call
/// when its cached flag is already true, so use SetWindowPos directly here.
#[cfg(windows)]
fn reassert_visible_overlay_z_order(app: &AppHandle) {
    extern "system" {
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn SetWindowPos(hwnd: isize, insert_after: isize, x: i32, y: i32, width: i32, height: i32, flags: u32) -> i32;
    }
    const HWND_TOPMOST: isize = -1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_NOOWNERZORDER: u32 = 0x0200;
    unsafe fn raise(hwnd: isize, flags: u32) {
        if hwnd != 0 && IsWindowVisible(hwnd) != 0 {
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
        }
    }

    let flags = SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    if let Some(glow) = app.get_webview_window(SCREEN_GLOW) {
        if let Ok(hwnd) = glow.hwnd() { unsafe { raise(hwnd.0 as isize, flags); } }
    }
    if let Some(pill) = app.get_webview_window(PILL) {
        if let Ok(hwnd) = pill.hwnd() { unsafe { raise(hwnd.0 as isize, flags); } }
    }
    if let Some(card) = app.get_webview_window("call") {
        if let Ok(hwnd) = card.hwnd() { unsafe { raise(hwnd.0 as isize, flags); } }
    }
}

#[cfg(not(windows))]
fn fullscreen_app_in_front(_pill_hwnd: isize) -> bool {
    false
}

/// Hides the pill while a fullscreen app has focus (a game, a video call, a presentation), and shows it again once that ends.
/// Skips the check entirely when the person hid the pill themselves from the tray menu.
fn spawn_fullscreen_watcher(app: AppHandle) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        type WinEventProc = unsafe extern "system" fn(isize, u32, isize, i32, i32, u32, u32);
        #[repr(C)]
        struct NativeMsg { hwnd: isize, message: u32, wparam: usize, lparam: isize, time: u32, point: [i32; 2], private: u32 }
        extern "system" {
            fn SetWinEventHook(min: u32, max: u32, module: isize, callback: Option<WinEventProc>, process: u32, thread: u32, flags: u32) -> isize;
            fn UnhookWinEvent(hook: isize) -> i32;
            fn GetMessageW(message: *mut NativeMsg, window: isize, min: u32, max: u32) -> i32;
            fn TranslateMessage(message: *const NativeMsg) -> i32;
            fn DispatchMessageW(message: *const NativeMsg) -> isize;
        }
        unsafe extern "system" fn on_win_event(_hook: isize, event: u32, _hwnd: isize, object: i32, child: i32, _thread: u32, _time: u32) {
            // Foreground changes always matter. For location changes, only
            // window-frame changes matter; child accessibility objects are noise.
            if event == 0x0003 {
                submit_focus::remember_current();
                FOREGROUND_EVENT_DIRTY.store(true, Ordering::Release);
                FULLSCREEN_EVENT_DIRTY.store(true, Ordering::Release);
            } else if event == 0x800B && object == -4 && child == 0 {
                FULLSCREEN_EVENT_DIRTY.store(true, Ordering::Release);
            }
        }
        let foreground_hook;
        let location_hook;
        unsafe {
            foreground_hook = SetWinEventHook(0x0003, 0x0003, 0, Some(on_win_event), 0, 0, 0);
            submit_focus::remember_current();
            location_hook = SetWinEventHook(0x800B, 0x800B, 0, Some(on_win_event), 0, 0, 0);
        }
        if foreground_hook == 0 || location_hook == 0 {
            eprintln!("M9R: SetWinEventHook could not watch fullscreen transitions; the pill will remain visible until the next foreground event.");
            unsafe {
                if foreground_hook != 0 { let _ = UnhookWinEvent(foreground_hook); }
                if location_hook != 0 { let _ = UnhookWinEvent(location_hook); }
            }
            return;
        }
        let mut hidden_for_fullscreen = false;
        loop {
            if !FULLSCREEN_EVENT_DIRTY.swap(false, Ordering::AcqRel) {
                let mut message: NativeMsg = unsafe { std::mem::zeroed() };
                let result = unsafe { GetMessageW(&mut message, 0, 0, 0) };
                if result <= 0 { break; }
                unsafe { TranslateMessage(&message); DispatchMessageW(&message); }
                continue;
            }
            let Some(window) = app.get_webview_window(PILL) else { continue };
            let foreground_changed = FOREGROUND_EVENT_DIRTY.swap(false, Ordering::AcqRel);
            let user_hidden = !window.is_visible().unwrap_or(true);
            if user_hidden && !hidden_for_fullscreen {
                continue; // the person hid it on purpose; leave it alone
            }
            let hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
            let fullscreen = fullscreen_app_in_front(hwnd);
            if fullscreen && !hidden_for_fullscreen {
                hidden_for_fullscreen = true;
                let _ = window.hide();
                if let Ok(snapshot) = app.state::<ScreenGlowState>().0.lock().map(|state| state.clone()) {
                    let _ = apply_screen_glow_window(&app, &snapshot);
                }
            } else if !fullscreen && hidden_for_fullscreen {
                hidden_for_fullscreen = false;
                let _ = window.show();
                if let Ok(snapshot) = app.state::<ScreenGlowState>().0.lock().map(|state| state.clone()) {
                    let _ = apply_screen_glow_window(&app, &snapshot);
                }
            }
            if foreground_changed && !fullscreen && !hidden_for_fullscreen {
                reassert_visible_overlay_z_order(&app);
            }
        }
        unsafe { let _ = UnhookWinEvent(foreground_hook); let _ = UnhookWinEvent(location_hook); }
    });
    #[cfg(not(windows))]
    let _ = app;
}

/// Shows the pill if hidden, hides it if shown. The one manual control the person has over it, reachable from the tray
/// menu and from a global hotkey (Ctrl+Shift+M) so it works even if the tray icon is tucked into Windows' overflow drawer,
/// which is where a new icon lands by default and easy to never notice.
fn toggle_pill(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(PILL) {
        if w.is_visible().unwrap_or(true) {
            let _ = w.hide();
        } else {
            let _ = w.show();
        }
        call_card::changed(app);
        if let Ok(snapshot) = app.state::<ScreenGlowState>().0.lock().map(|state| state.clone()) {
            let _ = apply_screen_glow_window(app, &snapshot);
        }
    }
}

/// Create the full app window only when requested. Keeping an unshown WebView2
/// alive for the entire pill session costs memory and CPU even when the owner
/// never opens the full app.
#[tauri::command]
fn open_app_window(app: tauri::AppHandle) -> Result<(), String> {
    let window = if let Some(window) = app.get_webview_window(APP_WINDOW) {
        window
    } else {
        WebviewWindowBuilder::new(&app, APP_WINDOW, WebviewUrl::App("app.html".into()))
            .title("M9R")
            .inner_size(1200.0, 800.0)
            .min_inner_size(760.0, 480.0)
            .resizable(true)
            .decorations(true)
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?
    };
    let _ = window.center();
    window.unminimize().map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    Ok(())
}

/// Window presentation only; never routes into pill or provider lifecycle.
#[tauri::command]
fn app_window_action(app: tauri::AppHandle, action: String) -> Result<(), String> {
    let window = app.get_webview_window(APP_WINDOW).ok_or("the app window is not registered")?;
    match action.as_str() {
        "windowless" => window.set_decorations(false),
        "framed" => window.set_decorations(true),
        "drag" => window.start_dragging(),
        "minimize" => window.minimize(),
        "maximize" => {
            if window.is_maximized().map_err(|e| e.to_string())? { window.unmaximize() } else { window.maximize() }
        }
        "hide" => window.hide(),
        _ => return Err("unsupported app window action".into()),
    }.map_err(|error| error.to_string())
}

/// Explicit owner clicks may reveal an existing local file or open an HTTP(S)
/// result. Never execute a referenced file or pass agent text to a shell.
#[tauri::command]
fn open_output_reference(kind: String, location: String) -> Result<(), String> {
    let argument = output_reference_argument(&kind, &location)?;
    let mut command = Command::new(
        PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("explorer.exe")
    );
    command.arg(argument).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|error| error.to_string())?;
    Ok(())
}

fn output_reference_argument(kind: &str, location: &str) -> Result<String, String> {
    match kind {
        "file" => {
            let bytes = location.as_bytes();
            if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' || ![b'/', b'\\'].contains(&bytes[2]) {
                return Err("Only an absolute local file reference can be revealed.".into());
            }
            let path = fs::canonicalize(&location).map_err(|_| "This referenced file is not available on this computer.")?;
            if !path.is_file() { return Err("This reference is not a file.".into()); }
            // Explorer expects the familiar drive path, not canonicalize's
            // Windows extended-length (\\?\) spelling. Reveal the owner's
            // referenced path after verifying the target exists.
            Ok(format!("/select,{}", location.replace('/', "\\")))
        }
        "link" => {
            let url = tauri::Url::parse(&location).map_err(|_| "Invalid output link.")?;
            if !["http", "https"].contains(&url.scheme()) || !url.username().is_empty() || url.password().is_some() {
                return Err("Only HTTP(S) result links without embedded credentials can be opened.".into());
            }
            Ok(url.to_string())
        }
        _ => Err("Unsupported output reference.".into()),
    }
}

#[cfg(test)]
mod output_reference_tests {
    use super::output_reference_argument;

    #[test]
    fn output_urls_are_http_only_and_never_carry_credentials() {
        for location in ["javascript:alert(1)", "file:///C:/secret.txt", "data:text/html,test", "https://user:pass@example.com/"] {
            assert!(output_reference_argument("link", location).is_err());
        }
        assert_eq!(output_reference_argument("link", "https://example.com/result").unwrap(), "https://example.com/result");
    }

    #[test]
    fn output_files_require_an_existing_local_drive_path() {
        for location in ["relative.txt", "\\\\server\\share\\file", "C:\\m9r-missing-output-fixture\\result.txt"] {
            assert!(output_reference_argument("file", location).is_err());
        }
        assert!(output_reference_argument("execute", "https://example.com").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn output_file_reveal_uses_an_explorer_compatible_path() {
        let location = format!("{}/Cargo.toml", env!("CARGO_MANIFEST_DIR"));
        let argument = output_reference_argument("file", &location).unwrap();
        assert_eq!(argument, format!("/select,{}", location.replace('/', "\\")));
        assert!(!argument.contains("\\\\?\\"));
    }
}

fn stop_engine() {
    BROKER_WATCHDOG_STOPPING.store(true, Ordering::SeqCst);
}

fn has_update_shutdown_argument(args: &[String]) -> bool {
    args.iter().any(|arg| arg == UPDATE_SHUTDOWN_ARGUMENT)
}

fn has_open_app_argument(args: &[String]) -> bool {
    args.iter().any(|arg| arg == OPEN_APP_ARGUMENT)
}

/// Exits this pill overlay process only. The broker/engine keep running in the background for other
/// agent sessions -- that is intentional, not a bug (see BROKER_WATCHDOG_STOPPING's own comment) -- and
/// startDesktopOverlay's own retry loop (desktop-pill-presence.ts) checks this heartbeat removal and
/// deliberately does not relaunch the pill after this call, so an intentional quit stays quit.
fn shutdown_pill(app: &AppHandle, reason: &'static str) {
    // Overlay shutdown also runs during updates. It must never pause the broker.
    overlay_diagnostics::record("shutdown", serde_json::json!({"reason":reason}));
    let _ = fs::remove_file(heartbeat_path());
    stop_engine();
    app.exit(0);
}

/// Shared by the hold-to-talk hotkey, however it was detected (currently only the raw Ctrl+Alt
/// keyboard hook in ctrl_alt_hold.rs, but this stays decoupled from that detection mechanism).
pub(crate) fn report_hold_to_talk(app: &AppHandle, state: &Mutex<HoldToTalkState>, pressed: bool) {
    if std::env::var("M9R_DEBUG").as_deref() == Ok("1") {
        eprintln!("M9R: hold-to-talk raw key state pressed={pressed}");
    }
    let transition = state.lock().unwrap().transition(pressed);
    if let Some(transition) = transition {
        if std::env::var("M9R_DEBUG").as_deref() == Ok("1") {
            eprintln!("M9R: hold-to-talk transition -> {}", transition.as_str());
        }
        if transition == HoldToTalkEvent::Pressed {
            if let Some(window) = app.get_webview_window(PILL) {
                let _ = window.show();
            }
        }
        let _ = app.emit("hold-to-talk", transition.as_str());
    }
}

fn main() {
    let flags = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
    // This overlay reaches the resident owner broker. Never feed it synthetic devices.
    if flags.to_ascii_lowercase().contains("use-fake-device-for-media-stream")
        || flags.to_ascii_lowercase().contains("use-file-for-fake-audio-capture")
    {
        eprintln!("Synthetic media requires a separate test client and isolated broker.");
        std::process::exit(2);
    }
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", format!("{flags} --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"));
    overlay_diagnostics::init(m9r_home());
    let toggle_shortcut = Shortcut::new(Some(TOGGLE_HOTKEY_MODS), TOGGLE_HOTKEY_CODE);
    tauri::Builder::default()
        // Register first: duplicate launches must exit before starting another
        // heartbeat writer, tray, hotkey handler, or engine supervisor.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if has_update_shutdown_argument(&args) {
                shutdown_pill(app, "update-request");
            } else if has_open_app_argument(&args) {
                let _ = open_app_window(app.clone());
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &toggle_shortcut && event.state() == ShortcutState::Pressed {
                        toggle_pill(app);
                    }
                })
                .build(),
        )
        .manage(ScreenGlowState::default())
        // The canonical pill is broker-state based. Do not expose the old
        // merged-feed, provider-session linking, or compatibility decision
        // commands to the production window; those paths could resurrect
        // historical provider/session state after a restart.
        .invoke_handler(tauri::generate_handler![call_card::call_place, render_surface::render_folder, render_surface::render_access, render_surface::render_snap, render_surface::render_window, resize_pill, read_pill_state, send_message, select_model, set_owner_work_mode, voice_control, voice_transcribe, synthesis::voice_synthesize, pill_decide, save_memory, dismiss_task, undo_task, reconnect_provider, connect_provider, start_dictation, stop_dictation, log_debug, pill_set_rect, pill_set_focus, pill_renderer_pulse, open_microphone_settings, open_app_window, app_window_action, open_output_reference, save_settings, load_settings, read_screen_glow, set_screen_glow, set_annotation_layer, spatial_cursor, check_for_update, apply_update])
        .setup(move |app| {
            // If no pill instance exists, the installer handoff can start this process. Exit
            // before creating the tray, heartbeat, feed watcher, or engine supervisor.
            if has_update_shutdown_argument(&std::env::args().collect::<Vec<_>>()) {
                shutdown_pill(app.handle(), "update-launch");
                return Ok(());
            }
            overlay_diagnostics::record("startup", serde_json::Value::Null);
            let window = app.get_webview_window(PILL).expect("pill window");
            #[cfg(windows)]
            if let Some(card) = app.get_webview_window("call") {
                suppress_alt_menu::install(card.hwnd()?);
                pill_hit::tool(&card)?;
            }
            #[cfg(windows)]
            let included = owner_capture::set(app.handle(), load_saved(app.handle()).include_notch);
            #[cfg(not(windows))]
            let included = false;
            if let Some(surface) = app.get_webview_window("render") {
                surface.set_background_color(Some(tauri::window::Color(0,0,0,0)))?;
                surface.set_focusable(false)?;
                surface.set_ignore_cursor_events(true)?;
                surface.show()?;
            }
            if let Some(screen_glow) = app.get_webview_window(SCREEN_GLOW) {
                let _ = screen_glow.set_focusable(false);
                let _ = screen_glow.set_ignore_cursor_events(true);
                let _ = screen_glow.hide();
            }
            // Never take keyboard focus: clicking the pill must not pull you out of the terminal you were typing in.
            let _ = window.set_focusable(false);
            let _ = window.set_always_on_top(true);
            allow_microphone_permission(&window);
            #[cfg(windows)]
            log_pill_webview_failures(&window);
            #[cfg(windows)]
            native_dictation::init(app.handle().clone());
            #[cfg(windows)]
            ctrl_alt_hold::spawn(app.handle().clone());
            // Clicking into the composer gives the pill real OS keyboard focus (pill_set_focus), and a
            // focused window's default WndProc treats a bare Alt press as "open the system menu," freezing
            // this UI thread (and the hold-to-talk event delivery with it) for as long as Ctrl+Alt is held.
            // See suppress_alt_menu.rs.
            #[cfg(windows)]
            if let Ok(hwnd) = window.hwnd() {
                suppress_alt_menu::install(hwnd);
            }
            if next_mode() {
                // The one-pill UI is the root of the single canonical frontend bundle.
                let _ = window.set_ignore_cursor_events(true);
                place_next_pill(&window, &load_saved(app.handle()));
                if let (Ok(size), Ok(scale), Ok(position)) = (window.inner_size(), window.scale_factor(), window.inner_position()) {
                    // The visible lip can receive its first click before WebView reports geometry.
                    if let Ok(mut next) = NEXT.lock() {
                        next.rect = IslandRect::startup_lip(size.width as f64 / scale);
                        next.position(position, scale);
                    }
                }
                match "http://tauri.localhost/index.html".parse() {
                    Ok(url) => { let _ = window.navigate(url); }
                    Err(e) => eprintln!("M9R: could not open the one-pill UI ({e})"),
                }
                spawn_click_through_watcher(app.handle().clone());
                #[cfg(windows)]
                spawn_owner_pipe_state_stream(app.handle().clone());
            } else {
                place(&window, &load_saved(app.handle()));
            }
            // A fresh-boot/login auto-launch can race the display subsystem before it
            // finishes settling; a show() that fails here used to be silently discarded,
            // leaving the process alive (heartbeat, broker connection, everything) with a
            // window that never appears and nothing to retry it. Retry with backoff and
            // record every attempt so a recurrence is diagnosable instead of silent.
            for attempt in 0..5 {
                match window.show() {
                    Ok(()) => {
                        if attempt > 0 {
                            overlay_diagnostics::record("pill-show-retry-recovered", serde_json::json!({ "attempt": attempt }));
                        }
                        break;
                    }
                    Err(error) => {
                        overlay_diagnostics::record("pill-show-failed", serde_json::json!({ "attempt": attempt, "error": error.to_string() }));
                        if attempt == 4 { break; }
                        std::thread::sleep(Duration::from_millis(500 * (attempt as u64 + 1)));
                    }
                }
            }
            // A normal M9R launcher passes --m9r-open-app. The resident tray/pill
            // startup remains unchanged, but a deliberate app launch must present
            // the full native window on the first process, not only on a duplicate
            // launch handled by the single-instance callback.
            if has_open_app_argument(&std::env::args().collect::<Vec<_>>()) {
                let _ = open_app_window(app.handle().clone());
            }
            // Debug aid for a live "the pill shows the wrong thing" report: M9R_DEBUG=1 opens DevTools on the
            // pill's own webview so the actual console/network error is visible instead of guessing from a
            // screenshot. Never on by default -- devtools is a real attack-surface increase to leave open.
            if std::env::var("M9R_DEBUG").as_deref() == Ok("1") {
                window.open_devtools();
            }

            let open = MenuItem::with_id(app, "open-app", "Open M9R", true, None::<&str>)?;
            let show = MenuItem::with_id(app, "toggle", &format!("Show / hide pill ({TOGGLE_HOTKEY_LABEL})"), true, None::<&str>)?;
            let dnd = CheckMenuItem::with_id(app, "dnd", "Do not disturb", true, false, None::<&str>)?;
            // Labeled "Close Pill," not "Quit": this only exits the pill overlay process. The
            // broker/engine background service keeps running for other agent sessions by design
            // (see shutdown_pill's own comment) -- "Quit" would wrongly imply it stops everything.
            let quit = MenuItem::with_id(app, "quit", "Close Pill", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause all agents", true, None::<&str>)?;
            let capture = CheckMenuItem::with_id(app, "capture", "Include Notch in screenshots", cfg!(windows), included, None::<&str>)?;
            app.manage(capture.clone());
            let menu = Menu::with_items(app, &[&open, &show, &dnd, &capture, &pause, &quit])?;
            let mut tray = TrayIconBuilder::new().tooltip("M9R").menu(&menu);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(move |app, event| match event.id.as_ref() {
                "toggle" => toggle_pill(app),
                #[cfg(windows)]
                "capture" => {
                    if let Err(error) = owner_capture::save(app, load_saved(app), capture.is_checked().unwrap_or(false)) {
                        eprintln!("Saving screenshot preference failed: {error}");
                    }
                }
                "open-app" => { let _ = open_app_window(app.clone()); }
                "dnd" => {
                    let _ = app.emit("dnd", dnd.is_checked().unwrap_or(false));
                }
                "pause" => {
                    let _ = owner_pipe_request("/web/ui/stop-all", serde_json::json!({"source":"user-pause"}));
                }
                "quit" => shutdown_pill(app, "tray-quit"),
                _ => {}
            })
            .build(app)?;

            spawn_heartbeat(app.handle().clone());
            spawn_broker_watchdog();
            spawn_fullscreen_watcher(app.handle().clone());
            // Best effort: if something else already holds this chord, the tray menu's "Show / hide" still works.
            // The result is no longer silently discarded -- a failure here was previously invisible even to us.
            match app.global_shortcut().register(toggle_shortcut) {
                Ok(()) => eprintln!("M9R: registered global hotkey {TOGGLE_HOTKEY_LABEL}"),
                Err(e) => eprintln!("M9R: could not register global hotkey {TOGGLE_HOTKEY_LABEL} ({e}); use the tray menu's Show/hide instead"),
            }
            // The dictation hotkey (bare Ctrl+Alt, no letter) is registered by ctrl_alt_hold::spawn
            // above instead -- Win32's RegisterHotKey cannot represent a modifier-only chord.
            eprintln!("M9R: dictation hotkey is {HOLD_TO_TALK_HOTKEY_LABEL} (hold)");
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::Moved(_) | WindowEvent::ScaleFactorChanged { .. } if window.label() == PILL => {
                    let moved = NEXT.lock().ok().and_then(|mut next| next.position_event(event));
                    call_card::changed(window.app_handle());
                    if let Some(pos) = moved {
                        if let Ok(size) = window.outer_size() {
                            save_position(window.app_handle(), pos.x + size.width as i32 / 2, pos.y);
                        }
                    }
                }
                WindowEvent::Moved(_) | WindowEvent::ScaleFactorChanged { .. } if window.label()=="call" => {
                    call_card::changed(window.app_handle());
                }
                WindowEvent::CloseRequested { api, .. } => {
                    if window.label() == PILL {
                        api.prevent_close();
                        overlay_diagnostics::record("pill-hidden", serde_json::json!({"reason":"window-close-request"}));
                        if window.is_visible().unwrap_or(false) { toggle_pill(window.app_handle()); }
                    } else if window.label() == "call" {
                        api.prevent_close();
                        let _ = window.emit_to("call", "call-close", ());
                    } else if window.label() == APP_WINDOW {
                        // Closing the optional full app destroys its renderer;
                        // the tray or a later explicit launch can recreate it.
                    } else {
                        // Auxiliary native windows stay owned by the pill process.
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running the M9R overlay");
}

#[cfg(test)]
mod screen_glow_tests {
    use super::{valid_glow_color, Saved, ScreenGlowSnapshot};

    #[test]
    fn edge_glow_color_accepts_only_rgb_hex_values() {
        assert!(valid_glow_color("#ffffff"));
        assert!(valid_glow_color("#A1b2C3"));
        assert!(!valid_glow_color("white"));
        assert!(!valid_glow_color("#fff"));
        assert!(!valid_glow_color("##112233"));
        assert!(!valid_glow_color("#１２３４５６"));
    }

    #[test]
    fn older_window_settings_keep_defaults_and_custom_glow_round_trips() {
        let old: Saved = serde_json::from_str(r#"{"sound_enabled":true,"auto_close_interval":15.0}"#).unwrap();
        assert_eq!(old.glow_style, None);
        assert_eq!(old.glow_color, None);

        let saved = Saved { glow_style: Some("rainbow".into()), glow_color: Some("#32A8FF".into()), ..Saved::default() };
        let restored: Saved = serde_json::from_str(&serde_json::to_string(&saved).unwrap()).unwrap();
        assert_eq!(restored.glow_style.as_deref(), Some("rainbow"));
        assert_eq!(restored.glow_color.as_deref(), Some("#32A8FF"));
    }

    #[test]
    fn screen_frame_starts_hidden_and_non_live() {
        let state = ScreenGlowSnapshot::default();
        assert!(!state.visible);
        assert!(!state.live);
        assert_eq!(state.style, "status");
    }
}

#[cfg(test)]
mod one_pill_window_tests {
    #[test]
    fn frozen_renderer_releases_notch_input_until_fresh_pulse() {
        let rect = serde_json::from_str(include_str!("../../../scripts/fixtures/notch-expanded.json")).unwrap();
        let pill = super::NextPill { rect, scale:1., ..Default::default() };
        let pulse=|at| *super::RENDERER_PULSE.lock().unwrap()=Some(super::PillRendererPulse{at,frame_at:Some(at)});
        pulse(1);
        let stale=pill.hit(720.,10.);
        pulse(super::overlay_diagnostics::now_ms());
        let fresh=pill.hit(720.,10.);
        *super::RENDERER_PULSE.lock().unwrap()=None;
        assert!(!stale && fresh);
    }
    use super::{has_open_app_argument, has_update_shutdown_argument, heartbeat_json, IslandRect, HIT_MARGIN, NEXT_H, NEXT_W, OPEN_APP_ARGUMENT, UPDATE_SHUTDOWN_ARGUMENT};

    #[test]
    fn notch_moves_to_negative_monitor_before_heartbeat() {
        let rect = serde_json::from_str(include_str!("../../../scripts/fixtures/notch-expanded.json")).unwrap();
        for scale in [1., 1.25, 1.5] {
            let mut pill = super::NextPill { rect, scale, ..Default::default() };
            let pos = super::PhysicalPosition::new(-1920, -180);
            assert!(pill.contains(720.*scale, 10.*scale));
            assert_eq!(pill.position_event(&super::WindowEvent::Moved(pos)), Some(pos));
            assert!(pill.contains(-1920.+720.*scale, -180.+10.*scale));
            assert!(!pill.contains(-1920.+400.*scale, -180.+10.*scale));
            assert!(!pill.contains(720.*scale, 10.*scale));
        }
    }

    #[test]
    fn expanded_notch_shoulders_pass_through_but_neck_body_and_resize_handles_hit() {
        let rect: IslandRect = serde_json::from_str(include_str!("../../../scripts/fixtures/notch-expanded.json")).unwrap();
        for (x,y,expected) in [
            (400.,10.,false),(1040.,10.,false),(560.,18.,false),(880.,18.,false),
            (576.,18.,true),(863.,18.,true),(720.,0.,true),(400.,28.,true),
            (369.,28.,false),(370.,60.,true),(1070.,60.,true),(720.,429.,true),
            (1070.,431.,false),(1060.,420.,true)
        ] {
            assert_eq!(rect.hit(HIT_MARGIN,x,y),expected,"point {x},{y}");
        }
    }

    #[test]
    fn startup_lip_only_accepts_clicks_near_the_visible_notch() {
        for width in [240.0, 720.0, NEXT_W] {
            let lip = IslandRect::startup_lip(width);
            assert!(lip.hit(0.0, width / 2.0, 16.0));
            assert!(!lip.hit(0.0, width / 2.0, 80.0));
            assert!(!lip.hit(0.0, 0.0, 16.0));
            assert!(IslandRect::checked(lip.x, lip.y, lip.w, lip.h, width, NEXT_H).is_some());
        }
    }

    #[test]
    fn only_the_private_installer_argument_requests_shutdown() {
        assert!(has_update_shutdown_argument(&[
            "m9r-overlay.exe".into(),
            UPDATE_SHUTDOWN_ARGUMENT.into(),
        ]));
        assert!(!has_update_shutdown_argument(&["m9r-overlay.exe".into()]));
        assert!(!has_update_shutdown_argument(&["m9r-overlay.exe".into(), "--quit".into()]));
    }

    #[test]
    fn the_app_launcher_argument_is_distinct_from_pill_startup() {
        assert!(has_open_app_argument(&[
            "m9r-overlay.exe".into(),
            OPEN_APP_ARGUMENT.into(),
        ]));
        assert!(!has_open_app_argument(&["m9r-overlay.exe".into()]));
        assert!(!has_open_app_argument(&[
            "m9r-overlay.exe".into(),
            UPDATE_SHUTDOWN_ARGUMENT.into(),
        ]));
    }

    #[test]
    fn the_heartbeat_is_the_json_the_broker_reads() {
        let v: serde_json::Value = serde_json::from_str(&heartbeat_json(1_700_000_000_123, true, 42, 1_700_000_000_120)).unwrap();
        assert_eq!(v["at"], 1_700_000_000_123u64);
        assert_eq!(v["visible"], true);
        assert_eq!(v["pid"], 42);
        assert_eq!(v["uiAt"], 1_700_000_000_120u64);
        let pending: serde_json::Value = serde_json::from_str(&heartbeat_json(1, false, 1, 0)).unwrap();
        assert_eq!(pending["visible"], false);
        assert!(pending.get("uiAt").is_none());
    }

    #[test]
    fn only_a_sane_rectangle_inside_the_window_is_accepted() {
        assert!(IslandRect::checked(216.0, 0.0, 288.0, 32.0, NEXT_W, NEXT_H).is_some());
        assert!(IslandRect::checked(198.0, 0.0, 704.0, 432.0, NEXT_W, NEXT_H).is_some());
        assert!(IslandRect::checked(0.0, 0.0, NEXT_W, NEXT_H, NEXT_W, NEXT_H).is_some());
        assert!(IslandRect::checked(f64::NAN, 0.0, 10.0, 10.0, NEXT_W, NEXT_H).is_none());
        assert!(IslandRect::checked(0.0, 0.0, -1.0, 10.0, NEXT_W, NEXT_H).is_none());
        assert!(IslandRect::checked(100.0, 0.0, NEXT_W, 10.0, NEXT_W, NEXT_H).is_none(), "wider than the window allows");
        assert!(IslandRect::checked(0.0, 0.0, 10.0, 432.0, 720.0, 400.0).is_none());
    }

    #[test]
    fn the_island_and_its_margin_are_solid_and_everything_else_is_click_through() {
        let r = IslandRect::checked(216.0, 0.0, 288.0, 32.0, NEXT_W, NEXT_H).unwrap();
        assert!(r.hit(HIT_MARGIN, 300.0, 10.0));
        assert!(r.hit(HIT_MARGIN, 216.0 - HIT_MARGIN, 0.0), "the left boundary counts");
        assert!(!r.hit(HIT_MARGIN, 216.0 - HIT_MARGIN - 1.0, 10.0));
        assert!(!r.hit(HIT_MARGIN, 300.0, 32.0 + HIT_MARGIN + 1.0));
    }

    #[test]
    fn a_retracted_island_is_never_hit_even_at_its_old_position() {
        let r = IslandRect::checked(268.0, 0.0, 184.0, 0.0, NEXT_W, NEXT_H).unwrap();
        assert!(!r.hit(HIT_MARGIN, 300.0, 0.0));
        assert!(!IslandRect::default().hit(HIT_MARGIN, 0.0, 0.0));
    }

}

#[cfg(test)]
mod hold_to_talk_tests {
    use super::{parse_mentions, HoldToTalkEvent, HoldToTalkState, HOLD_TO_TALK_HOTKEY_LABEL};

    #[test]
    fn hold_to_talk_hotkey_is_bare_ctrl_alt() {
        // No letter: Win32's RegisterHotKey cannot represent this, so it's detected via
        // ctrl_alt_hold.rs's low-level keyboard hook instead of tauri-plugin-global-shortcut.
        assert_eq!(HOLD_TO_TALK_HOTKEY_LABEL, "Ctrl+Alt");
    }

    #[test]
    fn mentions_pick_recipients_and_leave_the_message() {
        assert_eq!(parse_mentions("@claude check the pricing page"), (vec!["claude".to_string()], "check the pricing page".to_string()));
        assert_eq!(parse_mentions("@Claude and @codex, compare notes @claude"), (vec!["claude".to_string(), "codex".to_string()], "and compare notes".to_string()));
        assert_eq!(parse_mentions("mail me@example.com about it").0, Vec::<String>::new());
        assert_eq!(parse_mentions("just words").0.len(), 0);
        assert_eq!(parse_mentions("@claude").1, "");
        assert_eq!(parse_mentions("@bad_name hi").0.len(), 0, "underscores are not part of a handle");
    }

    #[test]
    fn emits_one_press_and_release_for_a_hold() {
        let mut state = HoldToTalkState::default();
        assert_eq!(state.transition(true), Some(HoldToTalkEvent::Pressed));
        assert_eq!(state.transition(false), Some(HoldToTalkEvent::Released));
    }

    #[test]
    fn ignores_repeated_keydown_and_unmatched_keyup() {
        let mut state = HoldToTalkState::default();
        assert_eq!(state.transition(false), None);
        assert_eq!(state.transition(true), Some(HoldToTalkEvent::Pressed));
        assert_eq!(state.transition(true), None);
        assert_eq!(state.transition(true), None);
        assert_eq!(state.transition(false), Some(HoldToTalkEvent::Released));
        assert_eq!(state.transition(false), None);
    }

    #[test]
    fn event_payloads_are_stable_for_the_frontend() {
        assert_eq!(HoldToTalkEvent::Pressed.as_str(), "pressed");
        assert_eq!(HoldToTalkEvent::Released.as_str(), "released");
    }
}

#[cfg(test)]
mod feed_view_tests {
    use super::{merge_view_feed, read_view_feed};
    use serde_json::Value;
    use std::{fs, time::{SystemTime, UNIX_EPOCH}};

    #[test]
    fn merges_split_files_for_the_view_without_losing_surface_identity() {
        let native_source = r#"{"surface":"native","version":1,"seq":4,"agents":[{"handle":"codex","sessions":[{"id":"s1"}]}],"needsYou":[{"kind":"approval","taskId":"t1"}],"inProgress":[],"recent":[{"text":"native item"}],"pings":[{"id":4}],"reserved":{"people":[],"channels":[]}}"#;
        let web_source = r#"{"version":1,"surface":"web","items":[{"surface":"native","agent":"codex","provider":"codex-cli","kind":"action","text":"Read issue"}]}"#;

        let view: Value = serde_json::from_str(&merge_view_feed(Some(native_source), Some(web_source)).unwrap()).unwrap();

        assert_eq!(view["surface"], "native");
        assert_eq!(view["agents"][0]["surface"], "native");
        assert_eq!(view["agents"][0]["sessions"][0]["surface"], "native");
        assert_eq!(view["needsYou"][0]["surface"], "native");
        assert_eq!(view["recent"][0]["surface"], "native");
        assert_eq!(view["pings"][0]["surface"], "native");
        assert_eq!(view["web"][0]["surface"], "web");
        assert_eq!(view["web"][0]["text"], "Read issue");
        assert!(!native_source.contains("\"web\""), "the source feed remains native-only");
    }

    #[test]
    fn web_activity_remains_visible_when_the_native_file_is_absent() {
        let web_source = r#"{"version":1,"surface":"web","items":[{"agent":"claude","provider":"claude-code","kind":"message","text":"Found the issue"}]}"#;

        let view: Value = serde_json::from_str(&merge_view_feed(None, Some(web_source)).unwrap()).unwrap();

        assert_eq!(view["surface"], "native");
        assert!(view["agents"].as_array().unwrap().is_empty());
        assert_eq!(view["web"][0]["surface"], "web");
        assert_eq!(view["web"][0]["agent"], "claude");
    }

    #[test]
    fn wrong_surface_web_documents_are_not_mixed_into_the_view() {
        let native_source = r#"{"version":1,"seq":0,"agents":[],"needsYou":[],"inProgress":[],"recent":[],"pings":[]}"#;
        let wrong_web_source = r#"{"version":1,"surface":"native","items":[{"text":"wrong source"}]}"#;

        let view: Value = serde_json::from_str(&merge_view_feed(Some(native_source), Some(wrong_web_source)).unwrap()).unwrap();

        assert!(view["web"].as_array().unwrap().is_empty());
        assert_eq!(view["surface"], "native");
    }

    #[test]
    fn reader_loads_native_and_web_files_from_distinct_paths() {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("m9r-feed-view-{}-{nonce}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let native_path = dir.join("feed.json");
        let web_path = dir.join("web-activity.json");
        fs::write(&native_path, r#"{"surface":"native","version":1,"seq":1,"agents":[],"needsYou":[],"inProgress":[],"recent":[],"pings":[]}"#).unwrap();
        fs::write(&web_path, r#"{"version":1,"surface":"web","items":[{"agent":"codex","provider":"codex-cli","kind":"action","text":"On web"}]}"#).unwrap();

        let view: Value = serde_json::from_str(&read_view_feed(&native_path, &web_path).unwrap()).unwrap();

        assert_eq!(view["web"][0]["surface"], "web");
        assert_eq!(view["web"][0]["text"], "On web");
        let disk_native: Value = serde_json::from_str(&fs::read_to_string(&native_path).unwrap()).unwrap();
        assert!(disk_native.get("web").is_none(), "merging must not mutate native feed.json");
        fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn transparent_edges_do_not_hit_the_pill(){
    let r=IslandRect{x:300.,y:0.,w:100.,h:32.,edge:None};
    assert!(r.hit(HIT_MARGIN,300.,0.));
    for (x,y) in [(299.,10.),(400.,10.),(350.,32.),(350.,40.)]{
        assert!(!r.hit(HIT_MARGIN,x,y));
    }
}
