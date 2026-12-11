//! M9R's own agent-cursor visual overlay: a per-pixel-alpha layered window.
//! M9R's stage driver supplies verified screen positions to this renderer.
//! This module owns only presentation pixels for a custom shape,
//! persistent per-agent color/label, and fading agent-to-agent chatter
//! bubbles -- it never dispatches input and is never on the action path.
//!
//! Driven entirely by newline-delimited JSON commands on stdin so the TS
//! driver layer can feed it real positions without this module knowing
//! anything about Cua, UI Automation, or window targeting.
//!
//! Rendering uses Direct2D (anti-aliased vector geometry, layers, Gaussian
//! blur effect for soft shadows) and DirectWrite (real text layout), drawn
//! into a premultiplied BGRA DIB that is handed to `UpdateLayeredWindow`.

use serde_json::Value;
use std::collections::HashMap;
use std::io::{stdin, BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A submitted command is not a presented frame. Retain work until the
/// compositor accepts it, including the transparent frame after the last hide.
struct PendingFrame(bool);

impl PendingFrame {
    fn invalidate(&mut self, changed: bool) { self.0 |= changed; }
    fn needed(&self, animating: bool) -> bool { self.0 || animating }
    fn presented(&mut self) { self.0 = false; }
}

#[cfg(test)]
fn presentation_snapshot(state: &SharedState, pending: &mut PendingFrame) -> HashMap<String, AgentState> {
    let guard = state.lock().unwrap_or_else(|poison| poison.into_inner());
    let snapshot = guard.clone();
    pending.invalidate(PRESENTATION_DIRTY.swap(false, Ordering::AcqRel));
    snapshot
}

/// Set whenever a command actually changes presentation state (a new/moved
/// marker, a chatter bubble, or a removal) and consumed with the next snapshot.
static PRESENTATION_DIRTY: AtomicBool = AtomicBool::new(true);

pub const MARKER_SIZE: f32 = 30.0;
const CHIP_OFFSET_SCALE: f32 = MARKER_SIZE / 46.0;
const MOVE_MIN_MS: f32 = 140.0;
const MOVE_MAX_MS: f32 = 420.0;
const MOVE_MS_PER_PIXEL: f32 = 0.20;
const MOVE_CURVE_MAX_PX: f32 = 32.0;
const EYE_BLINK_MIN_MS: u64 = 2000;
const EYE_BLINK_MAX_MS: u64 = 5000;
const BUBBLE_FADE_IN_MS: f32 = 220.0;
const BUBBLE_HOLD_MS: f32 = 2900.0;
const BUBBLE_FADE_OUT_MS: f32 = 700.0;
const BUBBLE_TOTAL_MS: f32 = BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS + BUBBLE_FADE_OUT_MS;
const BUBBLE_MAX_CHARS: usize = 48;
const ACTION_CUE_MS: u64 = 280;
const THINKING_DELAY: Duration = Duration::from_millis(650);
const THINKING_FRAME_INTERVAL: Duration = Duration::from_millis(80);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgb(pub u8, pub u8, pub u8);

#[derive(Clone, Debug)]
pub struct Bubble {
    pub text: String,
    pub started_at: Instant,
}

/// Flatten chat text to one compact line and cap it before rendering. DirectWrite
/// applies a second width-aware ellipsis so unusually wide glyphs still fit.
pub fn normalize_bubble_text(text: &str) -> String {
    let line = text.chars().map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = line.chars();
    let bounded = chars.by_ref().take(BUBBLE_MAX_CHARS).collect::<String>();
    if chars.next().is_some() {
        let prefix = bounded.chars().take(BUBBLE_MAX_CHARS - 1).collect::<String>();
        let mut shortened = prefix.rsplit_once(' ')
            .map_or(prefix.as_str(), |(words, _)| words)
            .trim_end().to_string();
        shortened.push('…');
        shortened
    } else { bounded }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BubblePlacement {
    pub left: f32,
    pub top: f32,
    pub tail_tip_x: f32,
    pub tail_tip_y: f32,
}

/// Place the bubble over the marker with its tail aimed at the live marker
/// position. This is evaluated from the animated marker coordinates every frame.
pub fn bubble_placement(cursor_x: f32, cursor_y: f32, bubble_height: f32) -> BubblePlacement {
    BubblePlacement {
        left: cursor_x - 5.0,
        top: cursor_y - bubble_height - 14.0,
        tail_tip_x: cursor_x + 17.0,
        tail_tip_y: cursor_y + 18.0,
    }
}

pub fn bubble_ink_color(fill: Rgb) -> Rgb {
    let linear = |channel: u8| {
        let value = channel as f32 / 255.0;
        if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) }
    };
    let luminance = 0.2126 * linear(fill.0) + 0.7152 * linear(fill.1) + 0.0722 * linear(fill.2);
    if luminance > 0.42 { Rgb(22, 24, 28) } else { Rgb(255, 255, 255) }
}

#[derive(Clone, Debug)]
pub struct AgentState {
    pub x: f32,
    pub y: f32,
    pub target_x: f32,
    pub target_y: f32,
    pub anim_from_x: f32,
    pub anim_from_y: f32,
    pub anim_control_x: f32,
    pub anim_control_y: f32,
    pub anim_duration_ms: f32,
    pub anim_start: Instant,
    pub color: Rgb,
    pub dark: Rgb,
    pub label: String,
    pub next_blink_at: Instant,
    pub blink_until: Option<Instant>,
    pub bubble: Option<Bubble>,
    pub action_cue_at: Option<Instant>,
    pub last_action_at: Instant,
}

fn thinking_start(agent: &AgentState) -> Instant {
    let arrival = agent.anim_start + Duration::from_secs_f32(agent.anim_duration_ms / 1000.0);
    let cue_end = agent.action_cue_at.map_or(arrival, |start| start + Duration::from_millis(ACTION_CUE_MS));
    arrival.max(cue_end).max(agent.last_action_at) + THINKING_DELAY
}

fn thinking_frame_at(agent: &AgentState, last_presented: Instant) -> Instant {
    let starts = thinking_start(agent);
    if last_presented < starts { starts } else { last_presented + THINKING_FRAME_INTERVAL }
}

fn position_frame(agents: &mut HashMap<String, AgentState>, now: Instant) {
    for agent in agents.values_mut() {
        (agent.x, agent.y) = animated_position(agent, now);
    }
}

/// Eased position along the current cursor glide. Uses monotonic time so
/// system-clock changes cannot jump a rendered cursor.
pub fn animated_position(agent: &AgentState, now: Instant) -> (f32, f32) {
    let elapsed_ms = now
        .saturating_duration_since(agent.anim_start)
        .as_secs_f32()
        * 1000.0;
    if elapsed_ms >= agent.anim_duration_ms || agent.anim_duration_ms <= 0.0 {
        return (agent.target_x, agent.target_y);
    }
    let t = ease_out_cubic((elapsed_ms / agent.anim_duration_ms).clamp(0.0, 1.0));
    let inverse = 1.0 - t;
    (
        inverse * inverse * agent.anim_from_x
            + 2.0 * inverse * t * agent.anim_control_x
            + t * t * agent.target_x,
        inverse * inverse * agent.anim_from_y
            + 2.0 * inverse * t * agent.anim_control_y
            + t * t * agent.target_y,
    )
}

fn movement_profile(from_x: f32, from_y: f32, to_x: f32, to_y: f32) -> (f32, f32, f32) {
    let dx = to_x - from_x;
    let dy = to_y - from_y;
    let distance = dx.hypot(dy);
    let duration_ms =
        (MOVE_MIN_MS + distance * MOVE_MS_PER_PIXEL).clamp(MOVE_MIN_MS, MOVE_MAX_MS);
    if distance < 1.0 {
        return ((from_x + to_x) * 0.5, (from_y + to_y) * 0.5, duration_ms);
    }

    // A shallow, deterministic quadratic arc keeps long moves from reading as
    // a straight-line teleport while preserving the exact target endpoint.
    // Choose the side from the target pair so repeat runs remain reproducible.
    let side = if (to_x.round() as i32 ^ to_y.round() as i32) & 1 == 0 {
        1.0
    } else {
        -1.0
    };
    let curve = (distance * 0.055).min(MOVE_CURVE_MAX_PX) * side;
    let midpoint_x = (from_x + to_x) * 0.5;
    let midpoint_y = (from_y + to_y) * 0.5;
    let perpendicular_x = -dy / distance;
    let perpendicular_y = dx / distance;
    (
        midpoint_x + perpendicular_x * curve,
        midpoint_y + perpendicular_y * curve,
        duration_ms,
    )
}

fn ease_out_cubic(t: f32) -> f32 {
    1.0 - (1.0 - t).powi(3)
}

pub type SharedState = Arc<Mutex<HashMap<String, AgentState>>>;

fn darken(c: Rgb, factor: f32) -> Rgb {
    Rgb(
        (c.0 as f32 * factor) as u8,
        (c.1 as f32 * factor) as u8,
        (c.2 as f32 * factor) as u8,
    )
}

fn parse_color(value: Option<&Value>) -> Option<Rgb> {
    let arr = value?.as_array()?;
    if arr.len() != 3 {
        return None;
    }
    let get = |i: usize| arr.get(i)?.as_u64().map(|v| v.min(255) as u8);
    Some(Rgb(get(0)?, get(1)?, get(2)?))
}

/// Apply one parsed stdin command to shared state. Returns true if the
/// command was recognized (used only for diagnostics; malformed/unknown
/// commands are otherwise silently ignored -- this is a presentation-only
/// channel and must never crash the process over a bad line).
pub fn apply_command(state: &SharedState, line: &str) -> bool {
    apply_command_at(state, line, Instant::now())
}

/// Deterministic clock seam for movement tests; production uses `apply_command`.
pub fn apply_command_at(state: &SharedState, line: &str, now: Instant) -> bool {
    let value: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => return false,
    };
    let cmd = value.get("cmd").and_then(Value::as_str).unwrap_or("");
    let id = match value.get("id").and_then(Value::as_str) {
        Some(id) => id.to_string(),
        None => return false,
    };
    let mut guard = state.lock().unwrap_or_else(|poison| poison.into_inner());
    if matches!(cmd, "upsert" | "say" | "pulse" | "hide") {
        PRESENTATION_DIRTY.store(true, Ordering::Release);
    }
    match cmd {
        "upsert" => {
            let coordinate = |key: &str| {
                value.get(key)?.as_f64().map(|number| number as f32).filter(|number| number.is_finite())
            };
            let (Some(x), Some(y)) = (coordinate("x"), coordinate("y")) else {
                return false;
            };
            let color = parse_color(value.get("color")).unwrap_or(Rgb(200, 200, 200));
            let label = value
                .get("label")
                .and_then(Value::as_str)
                .unwrap_or(&id)
                .to_string();
            let dark = darken(color, 0.62);
            let has_action_cue = matches!(value.get("cue").and_then(Value::as_str), Some("edit" | "click"));
            if value.get("prime").and_then(Value::as_bool) == Some(true) && guard.contains_key(&id) {
                return true;
            }
            let drag_sample = value.get("dragSample").and_then(Value::as_bool) == Some(true);
            guard
                .entry(id)
                .and_modify(|a| {
                    if drag_sample || a.target_x != x || a.target_y != y {
                        // Drag samples follow the in-progress stroke at its actual position.
                        let (current_x, current_y) = if drag_sample { (x, y) } else { animated_position(a, now) };
                        let (control_x, control_y, duration_ms) = if drag_sample { (x, y, 0.0) }
                            else { movement_profile(current_x, current_y, x, y) };
                        a.x = current_x;
                        a.y = current_y;
                        a.anim_from_x = current_x;
                        a.anim_from_y = current_y;
                        a.anim_control_x = control_x;
                        a.anim_control_y = control_y;
                        a.anim_duration_ms = duration_ms;
                        a.target_x = x;
                        a.target_y = y;
                        a.anim_start = now;
                        a.action_cue_at = None;
                    }
                    if has_action_cue {
                        let mut arrival = a.anim_start + Duration::from_secs_f32(a.anim_duration_ms / 1000.0);
                        // The action already happened. Finish the visual approach quickly
                        // without jumping from the position shown on the preceding frame.
                        let settle = Duration::from_millis(85);
                        if arrival.saturating_duration_since(now) > settle {
                            let (x, y) = animated_position(a, now);
                            a.anim_from_x = x;
                            a.anim_from_y = y;
                            a.anim_control_x = (x + a.target_x) * 0.5;
                            a.anim_control_y = (y + a.target_y) * 0.5;
                            a.anim_start = now;
                            a.anim_duration_ms = 85.0;
                            arrival = now + settle;
                        }
                        a.action_cue_at = Some(now.max(arrival));
                    }
                    a.color = color;
                    a.dark = dark;
                    a.label = label.clone();
                    a.last_action_at = now;
                })
                .or_insert_with(|| AgentState {
                    x,
                    y,
                    target_x: x,
                    target_y: y,
                    anim_from_x: x,
                    anim_from_y: y,
                    anim_control_x: x,
                    anim_control_y: y,
                    anim_duration_ms: 0.0,
                    anim_start: now,
                    color,
                    dark,
                    label,
                    next_blink_at: now + Duration::from_millis(EYE_BLINK_MIN_MS),
                    blink_until: None,
                    bubble: None,
                    action_cue_at: has_action_cue.then_some(now),
                    last_action_at: now,
                });
        }
        "say" => {
            let text = value
                .get("text")
                .and_then(Value::as_str)
                .map(normalize_bubble_text)
                .unwrap_or_default();
            if let Some(agent) = guard.get_mut(&id) {
                agent.bubble = Some(Bubble {
                    text,
                    started_at: now,
                });
            }
        }
        "pulse" => {
            let Some(agent) = guard.get_mut(&id) else { return false };
            let x = value.get("x").and_then(Value::as_f64).map(|value| value as f32);
            let y = value.get("y").and_then(Value::as_f64).map(|value| value as f32);
            if x.is_some() != y.is_some() || x.is_some_and(|value| !value.is_finite()) || y.is_some_and(|value| !value.is_finite()) {
                return false;
            }
            let cue_at = if let (Some(x), Some(y)) = (x, y) {
                let (control_x, control_y, duration_ms) = movement_profile(agent.x, agent.y, x, y);
                agent.anim_from_x = agent.x;
                agent.anim_from_y = agent.y;
                agent.anim_control_x = control_x;
                agent.anim_control_y = control_y;
                agent.target_x = x;
                agent.target_y = y;
                agent.anim_start = now;
                agent.anim_duration_ms = duration_ms;
                now + Duration::from_secs_f32(duration_ms.max(0.0) / 1000.0)
            } else { now };
            agent.action_cue_at = Some(cue_at);
            agent.last_action_at = now;
        }
        "hide" => {
            guard.remove(&id);
        }
        _ => return false,
    }
    true
}

/// Bubble opacity (0..1) at the given elapsed time since it started speaking,
/// following fade-in / hold / fade-out. Returns None once it should be
/// removed entirely.
pub fn bubble_opacity(elapsed_ms: f32) -> Option<f32> {
    if elapsed_ms >= BUBBLE_TOTAL_MS {
        return None;
    }
    if elapsed_ms < BUBBLE_FADE_IN_MS {
        return Some((elapsed_ms / BUBBLE_FADE_IN_MS).clamp(0.0, 1.0));
    }
    if elapsed_ms < BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS {
        return Some(1.0);
    }
    let into_fade = elapsed_ms - BUBBLE_FADE_IN_MS - BUBBLE_HOLD_MS;
    Some((1.0 - into_fade / BUBBLE_FADE_OUT_MS).clamp(0.0, 1.0))
}

/// A bubble needs continuous frames only while its opacity changes. During
/// the hold interval, the existing frame remains correct unless the marker
/// itself is moving (which is tracked separately by the caller).
fn bubble_animating(bubble: &Bubble, now: Instant, last_presented: Instant) -> bool {
    let elapsed_ms = now.saturating_duration_since(bubble.started_at).as_secs_f32() * 1000.0;
    // Paint the fully opaque endpoint even if the timer skipped the boundary.
    last_presented.saturating_duration_since(bubble.started_at).as_secs_f32() * 1000.0 < BUBBLE_FADE_IN_MS
        || (elapsed_ms >= BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS && elapsed_ms < BUBBLE_TOTAL_MS)
}

/// Raw marker outline in the preview's 100x100 viewBox space. The body is
/// this polygon filled AND stroked 22 units wide with round joins, which is
/// what turns four sharp corners into the thick rounded paper-plane blob.
const FLAG_POINTS: [(f32, f32); 4] = [(20.0, 18.0), (86.0, 50.0), (56.0, 58.0), (42.0, 86.0)];
const FLAG_STROKE: f32 = 22.0;
/// Face tilt in degrees (Direct2D: positive = clockwise in y-down space).
/// The tip points up-left, so the face is rotated counter-clockwise so its
/// "up" leans toward the tip and the eye line follows the body's diagonal.
const FACE_TILT_DEG: f32 = -22.0;
/// Pivot of the face cluster in viewBox space (between eyes and mouth).
const FACE_PIVOT: (f32, f32) = (48.0, 52.0);

/// Window creation, Direct2D/DirectWrite drawing, and the stdin-driven live
/// loop (Windows-only, used by `--spawn-cursor-overlay`). The same
/// `Renderer::render` is used by the live window and by the file-based
/// self-test so the two paths can never visually drift apart.
#[cfg(windows)]
pub mod win {
    use super::*;
    use std::mem::ManuallyDrop;
    use windows::core::{w, BOOL, Interface, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Direct2D::Common::{
        D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_BEZIER_SEGMENT, D2D1_COLOR_F, D2D1_FILL_MODE_ALTERNATE, D2D1_COMPOSITE_MODE_SOURCE_OVER,
        D2D1_FIGURE_BEGIN_FILLED, D2D1_FIGURE_BEGIN_HOLLOW, D2D1_FIGURE_END_CLOSED,
        D2D1_FIGURE_END_OPEN, D2D1_PIXEL_FORMAT, D2D_RECT_F, D2D_SIZE_F,
    };
    use windows::Win32::Graphics::Direct2D::{
        D2D1CreateFactory, ID2D1Brush, ID2D1DCRenderTarget, ID2D1DeviceContext, ID2D1Factory,
        ID2D1Layer, ID2D1PathGeometry, ID2D1RenderTarget, ID2D1StrokeStyle,
        CLSID_D2D1GaussianBlur, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, D2D1_CAP_STYLE_ROUND,
        D2D1_COMPATIBLE_RENDER_TARGET_OPTIONS_NONE, D2D1_DASH_STYLE_SOLID,
        D2D1_DRAW_TEXT_OPTIONS_CLIP, D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_ELLIPSE, D2D1_FACTORY_TYPE_SINGLE_THREADED,
        D2D1_FEATURE_LEVEL_DEFAULT, D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION,
        D2D1_INTERPOLATION_MODE_LINEAR, D2D1_LAYER_OPTIONS_NONE, D2D1_LAYER_PARAMETERS,
        D2D1_LINE_JOIN_ROUND, D2D1_PROPERTY_TYPE_FLOAT, D2D1_QUADRATIC_BEZIER_SEGMENT,
        D2D1_RENDER_TARGET_PROPERTIES, D2D1_RENDER_TARGET_TYPE_DEFAULT,
        D2D1_RENDER_TARGET_USAGE_NONE, D2D1_ROUNDED_RECT, D2D1_STROKE_STYLE_PROPERTIES,
        D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE,
    };
    use windows::Win32::Graphics::DirectWrite::{
        DWriteCreateFactory, IDWriteFactory, IDWriteFontCollection, IDWriteTextFormat,
        IDWriteTextLayout, DWRITE_FACTORY_TYPE_SHARED, DWRITE_FONT_STRETCH_NORMAL,
        DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT, DWRITE_FONT_WEIGHT_NORMAL,
        DWRITE_FONT_WEIGHT_SEMI_BOLD,
        DWRITE_TEXT_METRICS,
        DWRITE_TRIMMING, DWRITE_TRIMMING_GRANULARITY_WORD, DWRITE_WORD_WRAPPING_NO_WRAP,
    };
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, EnumDisplayMonitors, SelectObject, AC_SRC_ALPHA,
        AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, HBITMAP,
        HDC, HGDIOBJ, HMONITOR,
    };
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        GetSystemMetrics, KillTimer, PostQuitMessage, PostThreadMessageW, RegisterClassW, SetTimer, TranslateMessage,
        UpdateLayeredWindow, MSG, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN, ULW_ALPHA, WINEVENT_OUTOFCONTEXT, EVENT_SYSTEM_FOREGROUND,
        WM_DESTROY, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_QUIT, WM_TIMER, WNDCLASSW, WS_EX_LAYERED,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP, WS_VISIBLE,
        GetForegroundWindow, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SWP_NOOWNERZORDER,
    };
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows_numerics::{Matrix3x2, Vector2};

    type R<T> = windows::core::Result<T>;

    fn protocol_line(output: &Arc<Mutex<std::io::Stdout>>, value: serde_json::Value) {
        let mut stdout = output.lock().unwrap_or_else(|poison| poison.into_inner());
        let _ = writeln!(stdout, "{value}");
        let _ = stdout.flush();
    }

    // Palette taken from the approved preview's CSS.
    const PANEL: Rgb = Rgb(0x1c, 0x20, 0x26);
    const WHITE: Rgb = Rgb(255, 255, 255);
    const BLACK: Rgb = Rgb(0, 0, 0);

    fn col(c: Rgb, a: f32) -> D2D1_COLOR_F {
        D2D1_COLOR_F { r: c.0 as f32 / 255.0, g: c.1 as f32 / 255.0, b: c.2 as f32 / 255.0, a }
    }
    fn v2(x: f32, y: f32) -> Vector2 {
        Vector2 { X: x, Y: y }
    }
    fn rect(x: f32, y: f32, w: f32, h: f32) -> D2D_RECT_F {
        D2D_RECT_F { left: x, top: y, right: x + w, bottom: y + h }
    }
    fn rrect(x: f32, y: f32, w: f32, h: f32, r: f32) -> D2D1_ROUNDED_RECT {
        D2D1_ROUNDED_RECT { rect: rect(x, y, w, h), radiusX: r, radiusY: r }
    }
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    // Provider logos (pill/src/assets/providers/*.svg, viewBox 0 0 24 24, evenodd).
    #[allow(dead_code)]
    const LOGO_CLAUDE_D: &str = "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z";
    #[allow(dead_code)]
    const LOGO_CODEX_D: &str = "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z";
    #[allow(dead_code)]
    const LOGO_OPENCODE_D: &str = "M16 6H8v12h8V6zm4 16H4V2h16v20z";

    /// Minimal SVG path-data tokenizer (numbers, single-char arc flags).
    struct PathLexer<'a> {
        s: &'a [u8],
        i: usize,
    }
    impl<'a> PathLexer<'a> {
        fn skip_sep(&mut self) {
            while self.i < self.s.len() && matches!(self.s[self.i], b' ' | b',' | b'\t' | b'\n' | b'\r') {
                self.i += 1;
            }
        }
        /// Next command letter, if one is next (after separators).
        fn peek_cmd(&mut self) -> Option<u8> {
            self.skip_sep();
            self.s.get(self.i).copied().filter(|c| c.is_ascii_alphabetic() && *c != b'e' && *c != b'E')
        }
        fn at_end(&mut self) -> bool {
            self.skip_sep();
            self.i >= self.s.len()
        }
        fn num(&mut self) -> Option<f32> {
            self.skip_sep();
            let start = self.i;
            let s = self.s;
            if self.i < s.len() && matches!(s[self.i], b'+' | b'-') {
                self.i += 1;
            }
            let mut digits = false;
            while self.i < s.len() && s[self.i].is_ascii_digit() {
                self.i += 1;
                digits = true;
            }
            if self.i < s.len() && s[self.i] == b'.' {
                self.i += 1;
                while self.i < s.len() && s[self.i].is_ascii_digit() {
                    self.i += 1;
                    digits = true;
                }
            }
            if !digits {
                self.i = start;
                return None;
            }
            if self.i < s.len() && matches!(s[self.i], b'e' | b'E') {
                let save = self.i;
                self.i += 1;
                if self.i < s.len() && matches!(s[self.i], b'+' | b'-') {
                    self.i += 1;
                }
                let ds = self.i;
                while self.i < s.len() && s[self.i].is_ascii_digit() {
                    self.i += 1;
                }
                if ds == self.i {
                    self.i = save;
                }
            }
            std::str::from_utf8(&s[start..self.i]).ok()?.parse().ok()
        }
        /// Arc flag: exactly one '0' or '1' character.
        fn flag(&mut self) -> Option<bool> {
            self.skip_sep();
            let c = *self.s.get(self.i)?;
            match c {
                b'0' | b'1' => {
                    self.i += 1;
                    Some(c == b'1')
                }
                _ => None,
            }
        }
    }

    /// Elliptical arc (SVG endpoint form) -> cubic Beziers, each <= 90 degrees.
    fn arc_to_beziers(p0: (f32, f32), rx: f32, ry: f32, phi_deg: f32, large: bool, sweep: bool, p1: (f32, f32), out: &mut Vec<[(f32, f32); 3]>) {
        let (x1, y1) = (p0.0 as f64, p0.1 as f64);
        let (x2, y2) = (p1.0 as f64, p1.1 as f64);
        let mut rx = (rx as f64).abs();
        let mut ry = (ry as f64).abs();
        if x1 == x2 && y1 == y2 {
            return;
        }
        if rx == 0.0 || ry == 0.0 {
            out.push([p0, p1, p1]);
            return;
        }
        let phi = (phi_deg as f64).to_radians();
        let (sp, cp) = phi.sin_cos();
        let dx = (x1 - x2) / 2.0;
        let dy = (y1 - y2) / 2.0;
        let x1p = cp * dx + sp * dy;
        let y1p = -sp * dx + cp * dy;
        let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
        if lambda > 1.0 {
            let s = lambda.sqrt();
            rx *= s;
            ry *= s;
        }
        let num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
        let den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
        let mut coef = if den == 0.0 { 0.0 } else { (num / den).max(0.0).sqrt() };
        if large == sweep {
            coef = -coef;
        }
        let cxp = coef * rx * y1p / ry;
        let cyp = -coef * ry * x1p / rx;
        let cx = cp * cxp - sp * cyp + (x1 + x2) / 2.0;
        let cy = sp * cxp + cp * cyp + (y1 + y2) / 2.0;
        let ang = |ux: f64, uy: f64, vx: f64, vy: f64| -> f64 {
            let a = (ux * vy - uy * vx).atan2(ux * vx + uy * vy);
            a
        };
        let ux = (x1p - cxp) / rx;
        let uy = (y1p - cyp) / ry;
        let vx = (-x1p - cxp) / rx;
        let vy = (-y1p - cyp) / ry;
        let theta1 = ang(1.0, 0.0, ux, uy);
        let mut dtheta = ang(ux, uy, vx, vy);
        if !sweep && dtheta > 0.0 {
            dtheta -= std::f64::consts::TAU;
        } else if sweep && dtheta < 0.0 {
            dtheta += std::f64::consts::TAU;
        }
        let segs = (dtheta.abs() / std::f64::consts::FRAC_PI_2 - 1e-9).ceil().max(1.0) as usize;
        let delta = dtheta / segs as f64;
        let k = 4.0 / 3.0 * (delta / 4.0).tan();
        let pt = |t: f64| -> (f64, f64) {
            let (st, ct) = t.sin_cos();
            (cx + rx * ct * cp - ry * st * sp, cy + rx * ct * sp + ry * st * cp)
        };
        let deriv = |t: f64| -> (f64, f64) {
            let (st, ct) = t.sin_cos();
            (-rx * st * cp - ry * ct * sp, -rx * st * sp + ry * ct * cp)
        };
        let mut t = theta1;
        for n in 0..segs {
            let t2 = t + delta;
            let a = pt(t);
            let b = if n + 1 == segs { (x2, y2) } else { pt(t2) };
            let da = deriv(t);
            let db = deriv(t2);
            let c1 = (a.0 + k * da.0, a.1 + k * da.1);
            let c2 = (b.0 - k * db.0, b.1 - k * db.1);
            out.push([(c1.0 as f32, c1.1 as f32), (c2.0 as f32, c2.1 as f32), (b.0 as f32, b.1 as f32)]);
            t = t2;
        }
    }

    /// Build an evenodd-filled path geometry from SVG path data
    /// (supports M L H V C A Z, absolute and relative, implicit repeats).
    fn svg_path_geometry(factory: &ID2D1Factory, d: &str) -> R<ID2D1PathGeometry> {
        unsafe {
            let geom = factory.CreatePathGeometry()?;
            let sink = geom.Open()?;
            sink.SetFillMode(D2D1_FILL_MODE_ALTERNATE);
            let mut lx = PathLexer { s: d.as_bytes(), i: 0 };
            let (mut cur, mut start) = ((0.0f32, 0.0f32), (0.0f32, 0.0f32));
            let mut open = false;
            let mut cmd = 0u8;
            let mut arcs: Vec<[(f32, f32); 3]> = Vec::new();
            macro_rules! n {
                () => {
                    match lx.num() {
                        Some(v) => v,
                        None => break,
                    }
                };
            }
            while !lx.at_end() {
                if let Some(c) = lx.peek_cmd() {
                    cmd = c;
                    lx.i += 1;
                    if c == b'z' || c == b'Z' {
                        if open {
                            sink.EndFigure(D2D1_FIGURE_END_CLOSED);
                            open = false;
                        }
                        cur = start;
                        continue;
                    }
                } else if cmd == 0 || cmd == b'z' || cmd == b'Z' {
                    break; // malformed: numbers without a command
                }
                let rel = cmd.is_ascii_lowercase();
                let (ox, oy) = if rel { cur } else { (0.0, 0.0) };
                match cmd.to_ascii_uppercase() {
                    b'M' => {
                        let x = n!() + ox;
                        let y = n!() + oy;
                        if open {
                            sink.EndFigure(D2D1_FIGURE_END_CLOSED);
                        }
                        sink.BeginFigure(v2(x, y), D2D1_FIGURE_BEGIN_FILLED);
                        open = true;
                        cur = (x, y);
                        start = cur;
                        // Subsequent pairs are implicit lineto.
                        cmd = if rel { b'l' } else { b'L' };
                    }
                    b'L' => {
                        let x = n!() + ox;
                        let y = n!() + oy;
                        sink.AddLine(v2(x, y));
                        cur = (x, y);
                    }
                    b'H' => {
                        let x = n!() + ox;
                        sink.AddLine(v2(x, cur.1));
                        cur.0 = x;
                    }
                    b'V' => {
                        let y = n!() + oy;
                        sink.AddLine(v2(cur.0, y));
                        cur.1 = y;
                    }
                    b'C' => {
                        let (x1, y1, x2, y2, x, y) = (n!() + ox, n!() + oy, n!() + ox, n!() + oy, n!() + ox, n!() + oy);
                        sink.AddBezier(&D2D1_BEZIER_SEGMENT { point1: v2(x1, y1), point2: v2(x2, y2), point3: v2(x, y) });
                        cur = (x, y);
                    }
                    b'A' => {
                        let rx = n!();
                        let ry = n!();
                        let rot = n!();
                        let large = match lx.flag() { Some(f) => f, None => break };
                        let sweep = match lx.flag() { Some(f) => f, None => break };
                        let x = n!() + ox;
                        let y = n!() + oy;
                        arcs.clear();
                        arc_to_beziers(cur, rx, ry, rot, large, sweep, (x, y), &mut arcs);
                        for b in &arcs {
                            sink.AddBezier(&D2D1_BEZIER_SEGMENT { point1: v2(b[0].0, b[0].1), point2: v2(b[1].0, b[1].1), point3: v2(b[2].0, b[2].1) });
                        }
                        cur = (x, y);
                    }
                    _ => break, // unsupported command
                }
            }
            if open {
                sink.EndFigure(D2D1_FIGURE_END_CLOSED);
            }
            sink.Close()?;
            Ok(geom)
        }
    }

    struct TextBox {
        layout: IDWriteTextLayout,
        w: f32,
        h: f32,
    }

    impl TextBox {
        fn ink_bounds(&self, x: f32, y: f32) -> R<D2D_RECT_F> {
            unsafe {
                let overhang = self.layout.GetOverhangMetrics()?;
                Ok(D2D_RECT_F {
                    left: x - overhang.left,
                    top: y - overhang.top,
                    right: x + self.layout.GetMaxWidth() + overhang.right,
                    bottom: y + self.layout.GetMaxHeight() + overhang.bottom,
                })
            }
        }
    }

    const CHIP_OFFSET_X: f32 = 30.0 * CHIP_OFFSET_SCALE;
    const CHIP_OFFSET_Y: f32 = 44.0 * CHIP_OFFSET_SCALE;
    const BUBBLE_PAD_X: f32 = 14.0;
    const BUBBLE_PAD_Y: f32 = 10.0;
    const BUBBLE_MAX_TEXT_W: f32 = 224.0;
    const BUBBLE_TEXT_H: f32 = 22.0;

    struct FrameBubble {
        text: TextBox,
        w: f32,
        h: f32,
        opacity: f32,
    }

    struct FrameAgent<'a> {
        agent: &'a AgentState,
        label: TextBox,
        chip_w: f32,
        chip_h: f32,
        bubble: Option<FrameBubble>,
        bounds: D2D_RECT_F,
    }

    fn union(a: D2D_RECT_F, b: D2D_RECT_F) -> D2D_RECT_F {
        D2D_RECT_F { left: a.left.min(b.left), top: a.top.min(b.top), right: a.right.max(b.right), bottom: a.bottom.max(b.bottom) }
    }

    fn padded(bounds: D2D_RECT_F, inset: f32) -> D2D_RECT_F {
        D2D_RECT_F { left: bounds.left - inset, top: bounds.top - inset, right: bounds.right + inset, bottom: bounds.bottom + inset }
    }

    /// Long-lived Direct2D/DirectWrite state. Geometry, stroke styles and
    /// text formats are device-independent and built once; brushes are
    /// cheap and created per draw against the bound DC render target.
    pub(crate) struct Renderer {
        dwrite: IDWriteFactory,
        rt: ID2D1DCRenderTarget,
        /// Same object as `rt`, queried for the Direct2D 1.1 effect API
        /// (Gaussian blur for soft drop shadows). None on pre-Win8.
        dc: Option<ID2D1DeviceContext>,
        flag: ID2D1PathGeometry,
        highlight: ID2D1PathGeometry,
        mouth: ID2D1PathGeometry,
        bubble_tail: ID2D1PathGeometry,
        round: ID2D1StrokeStyle,
        fmt_chip: IDWriteTextFormat,
        fmt_msg: IDWriteTextFormat,
    }

    impl Renderer {
        pub(crate) fn new() -> R<Self> {
            unsafe {
                let factory: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
                let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
                let props = D2D1_RENDER_TARGET_PROPERTIES {
                    r#type: D2D1_RENDER_TARGET_TYPE_DEFAULT,
                    pixelFormat: D2D1_PIXEL_FORMAT {
                        format: DXGI_FORMAT_B8G8R8A8_UNORM,
                        alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                    },
                    dpiX: 96.0,
                    dpiY: 96.0,
                    usage: D2D1_RENDER_TARGET_USAGE_NONE,
                    minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
                };
                let rt = factory.CreateDCRenderTarget(&props)?;
                let dc = rt.cast::<ID2D1DeviceContext>().ok();

                // Marker body polygon.
                let flag = factory.CreatePathGeometry()?;
                {
                    let sink = flag.Open()?;
                    sink.BeginFigure(v2(FLAG_POINTS[0].0, FLAG_POINTS[0].1), D2D1_FIGURE_BEGIN_FILLED);
                    for p in &FLAG_POINTS[1..] {
                        sink.AddLine(v2(p.0, p.1));
                    }
                    sink.EndFigure(D2D1_FIGURE_END_CLOSED);
                    sink.Close()?;
                }
                // Soft top highlight: "M17 22 Q20 12 30 16 L60 31".
                let highlight = factory.CreatePathGeometry()?;
                {
                    let sink = highlight.Open()?;
                    sink.BeginFigure(v2(17.0, 22.0), D2D1_FIGURE_BEGIN_HOLLOW);
                    sink.AddQuadraticBezier(&D2D1_QUADRATIC_BEZIER_SEGMENT { point1: v2(20.0, 12.0), point2: v2(30.0, 16.0) });
                    sink.AddLine(v2(60.0, 31.0));
                    sink.EndFigure(D2D1_FIGURE_END_OPEN);
                    sink.Close()?;
                }
                // Smile: "M40 58 Q48 68 56 58".
                let mouth = factory.CreatePathGeometry()?;
                {
                    let sink = mouth.Open()?;
                    sink.BeginFigure(v2(40.0, 58.0), D2D1_FIGURE_BEGIN_HOLLOW);
                    sink.AddQuadraticBezier(&D2D1_QUADRATIC_BEZIER_SEGMENT { point1: v2(48.0, 68.0), point2: v2(56.0, 58.0) });
                    sink.EndFigure(D2D1_FIGURE_END_OPEN);
                    sink.Close()?;
                }
                let round = factory.CreateStrokeStyle(
                    &D2D1_STROKE_STYLE_PROPERTIES {
                        startCap: D2D1_CAP_STYLE_ROUND,
                        endCap: D2D1_CAP_STYLE_ROUND,
                        dashCap: D2D1_CAP_STYLE_ROUND,
                        lineJoin: D2D1_LINE_JOIN_ROUND,
                        miterLimit: 10.0,
                        dashStyle: D2D1_DASH_STYLE_SOLID,
                        dashOffset: 0.0,
                    },
                    None,
                )?;

                let fmt = |weight: DWRITE_FONT_WEIGHT, size: f32| -> R<IDWriteTextFormat> {
                    dwrite.CreateTextFormat(
                        w!("Segoe UI"),
                        None::<&IDWriteFontCollection>,
                        weight,
                        DWRITE_FONT_STYLE_NORMAL,
                        DWRITE_FONT_STRETCH_NORMAL,
                        size,
                        w!("en-us"),
                    )
                };
                let fmt_chip = fmt(DWRITE_FONT_WEIGHT_SEMI_BOLD, 12.0)?;
                fmt_chip.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
                let fmt_msg = fmt(DWRITE_FONT_WEIGHT_NORMAL, 13.0)?;
                fmt_msg.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
                let bubble_tail = svg_path_geometry(&factory, "M 0 0 L 30 0 L 14 32 Z")?;

                Ok(Self { dwrite, rt, dc, flag, highlight, mouth, bubble_tail, round, fmt_chip, fmt_msg })
            }
        }

        fn text(&self, s: &str, fmt: &IDWriteTextFormat, max_w: f32, max_h: f32) -> R<TextBox> {
            unsafe {
                let layout = self.dwrite.CreateTextLayout(&wide(s), fmt, max_w, max_h)?;
                let mut m = DWRITE_TEXT_METRICS::default();
                layout.GetMetrics(&mut m)?;
                Ok(TextBox { layout, w: m.width, h: m.height })
            }
        }

        fn prepare_agents<'a>(&self, agents: &'a HashMap<String, AgentState>, now: Instant) -> R<Vec<FrameAgent<'a>>> {
            // Stable z-order regardless of HashMap iteration order.
            let mut ids: Vec<&String> = agents.keys().collect();
            ids.sort();
            ids.into_iter().map(|id| &agents[id]).filter(|agent| agent.x.is_finite() && agent.y.is_finite())
                .map(|agent| self.prepare_agent(agent, now)).collect()
        }

        fn prepare_agent<'a>(&self, agent: &'a AgentState, now: Instant) -> R<FrameAgent<'a>> {
            let (x, y) = (agent.x, agent.y);
            // Cover the full cue ring, marker shadow, and anti-alias fringe.
            let mut bounds = padded(rect(x, y, MARKER_SIZE + 4.0, MARKER_SIZE + 6.0), 40.0);
            let label = self.text(&agent.label, &self.fmt_chip, 400.0, 40.0)?;
            let chip_w = (label.w + 20.0).ceil();
            let chip_h = (label.h + 9.0).round();
            let chip_x = x + CHIP_OFFSET_X;
            let chip_y = y + CHIP_OFFSET_Y;
            // The 7px Gaussian shadow and its offscreen target are larger than
            // the painted chip. Include their padding and drop offset.
            bounds = union(bounds, padded(rect(chip_x, chip_y, chip_w, chip_h), 50.0));
            bounds = union(bounds, padded(label.ink_bounds(chip_x + 10.0, chip_y + (chip_h - label.h) / 2.0)?, 2.0));
            let mut bubble = None;
            if let Some(speech) = &agent.bubble {
                let elapsed = now.saturating_duration_since(speech.started_at).as_millis() as f32;
                if let Some(opacity) = bubble_opacity(elapsed).filter(|alpha| *alpha > 0.0) {
                    let text = self.text(&speech.text, &self.fmt_msg, BUBBLE_MAX_TEXT_W, BUBBLE_TEXT_H)?;
                    unsafe {
                        let ellipsis = self.dwrite.CreateEllipsisTrimmingSign(&self.fmt_msg)?;
                        text.layout.SetTrimming(&DWRITE_TRIMMING {
                            granularity: DWRITE_TRIMMING_GRANULARITY_WORD, delimiter: 0, delimiterCount: 0,
                        }, &ellipsis)?;
                    }
                    let w = (text.w.min(BUBBLE_MAX_TEXT_W) + BUBBLE_PAD_X * 2.0).max(64.0).ceil();
                    let h = BUBBLE_TEXT_H + BUBBLE_PAD_Y * 2.0;
                    let p = bubble_placement(x, y, h);
                    let tail = rect(p.tail_tip_x - 14.0, p.tail_tip_y - 32.0, 30.0, 32.0);
                    let ink = text.ink_bounds(p.left + BUBBLE_PAD_X, p.top + (h - text.h) / 2.0)?;
                    bounds = union(bounds, padded(union(union(rect(p.left, p.top, w, h), tail), ink), 2.0));
                    bubble = Some(FrameBubble { text, w, h, opacity });
                }
            }
            Ok(FrameAgent { agent, label, chip_w, chip_h, bubble, bounds })
        }

        /// Render one complete frame into the selected premultiplied BGRA DIB.
        pub(crate) fn render(&self, hdc: HDC, w: i32, h: i32, agents: &HashMap<String, AgentState>, now: Instant) -> R<()> {
            let agents = self.prepare_agents(agents, now)?;
            self.render_frame(hdc, w, h, (0, 0), &agents, now)
        }

        fn render_frame(&self, hdc: HDC, w: i32, h: i32, origin: (i32, i32), agents: &[FrameAgent<'_>], now: Instant) -> R<()> {
            unsafe {
                self.rt.BindDC(hdc, &RECT { left: 0, top: 0, right: w, bottom: h })?;
                self.rt.BeginDraw();
                self.rt.SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
                // Grayscale text AA: ClearType cannot be composited onto a
                // transparent layered surface without color fringing.
                self.rt.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
                self.rt.SetTransform(&Matrix3x2::identity());
                self.rt.Clear(Some(&col(BLACK, 0.0)));
                let mut result = Ok(());
                for agent in agents {
                    if let Err(e) = self.draw_agent(agent, origin, now) {
                        result = Err(e);
                        break;
                    }
                }
                self.rt.SetTransform(&Matrix3x2::identity());
                let end = self.rt.EndDraw(None, None);
                result.and(end)
            }
        }

        /// Blurred silhouette shadow: draws `shape` in black into a small
        /// offscreen bitmap covering `bounds` (+3 sigma padding), runs the
        /// Direct2D Gaussian blur effect over it, and composites the result
        /// at `offset` under whatever is drawn next.
        fn shadow(&self, bounds: (f32, f32, f32, f32), sigma: f32, offset: (f32, f32), alpha: f32, shape: impl Fn(&ID2D1RenderTarget, Matrix3x2, &ID2D1Brush) -> R<()>) -> R<()> {
            let Some(dc) = &self.dc else { return Ok(()) };
            unsafe {
                let pad = (sigma * 3.0).ceil();
                let (bx, by) = (bounds.0.floor() - pad, bounds.1.floor() - pad);
                let size = D2D_SIZE_F { width: (bounds.2 + pad * 2.0 + 2.0).ceil(), height: (bounds.3 + pad * 2.0 + 2.0).ceil() };
                let bt = self.rt.CreateCompatibleRenderTarget(Some(&size), None, None, D2D1_COMPATIBLE_RENDER_TARGET_OPTIONS_NONE)?;
                bt.BeginDraw();
                bt.Clear(Some(&col(BLACK, 0.0)));
                let brush = bt.CreateSolidColorBrush(&col(BLACK, alpha), None)?;
                let target: &ID2D1RenderTarget = &bt;
                let drawn = shape(target, Matrix3x2::translation(-bx, -by), &brush.cast()?);
                bt.EndDraw(None, None)?;
                drawn?;
                let bitmap = bt.GetBitmap()?;
                let blur = dc.CreateEffect(&CLSID_D2D1GaussianBlur)?;
                blur.SetInput(0, &bitmap, true);
                blur.SetValue(D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION.0 as u32, D2D1_PROPERTY_TYPE_FLOAT, &sigma.to_le_bytes())?;
                let out = blur.GetOutput()?;
                self.rt.SetTransform(&Matrix3x2::identity());
                dc.DrawImage(&out, Some(&v2(bx + offset.0, by + offset.1)), None, D2D1_INTERPOLATION_MODE_LINEAR, D2D1_COMPOSITE_MODE_SOURCE_OVER);
                Ok(())
            }
        }

        fn fill_flag(&self, t: &ID2D1RenderTarget, m: Matrix3x2, brush: &ID2D1Brush) {
            unsafe {
                t.SetTransform(&m);
                t.FillGeometry(&self.flag, brush, None::<&ID2D1Brush>);
                t.DrawGeometry(&self.flag, brush, FLAG_STROKE, &self.round);
            }
        }

        fn draw_agent(&self, frame: &FrameAgent<'_>, origin: (i32, i32), now: Instant) -> R<()> {
            unsafe {
                let rt: &ID2D1RenderTarget = &self.rt;
                let agent = frame.agent;
                let (ox, oy) = (agent.x - origin.0 as f32, agent.y - origin.1 as f32);
                if let Some(start) = agent.action_cue_at.filter(|start| *start <= now) {
                    let t = (now.saturating_duration_since(start).as_secs_f32() * 1000.0 / ACTION_CUE_MS as f32).min(1.0);
                    if t < 1.0 {
                        rt.SetTransform(&Matrix3x2::identity());
                        let ink = rt.CreateSolidColorBrush(&col(agent.color, 0.65 * (1.0 - t)), None)?;
                        let radius = 5.0 + 13.0 * t;
                        rt.DrawEllipse(&D2D1_ELLIPSE { point: v2(ox, oy), radiusX: radius, radiusY: radius },
                            &ink, 2.0, None::<&ID2D1StrokeStyle>);
                    }
                }
                let s = MARKER_SIZE / 100.0;
                let base = Matrix3x2::scale(s, s) * Matrix3x2::translation(ox, oy);
                let under = Matrix3x2::translation(3.0, 6.0) * base;

                // --- marker -------------------------------------------------
                // drop-shadow(0 6px 10px rgba(0,0,0,.35)) of body + underside.
                self.shadow((ox, oy, MARKER_SIZE + 4.0, MARKER_SIZE + 6.0), 5.0, (0.0, 6.0), 0.35, |t, shift, b| {
                    self.fill_flag(t, under * shift, b);
                    self.fill_flag(t, base * shift, b);
                    Ok(())
                })?;
                let dark = rt.CreateSolidColorBrush(&col(agent.dark, 1.0), None)?;
                let body = rt.CreateSolidColorBrush(&col(agent.color, 1.0), None)?;
                self.fill_flag(rt, under, &dark.cast()?);
                self.fill_flag(rt, base, &body.cast()?);
                let hl = rt.CreateSolidColorBrush(&col(WHITE, 0.22), None)?;
                rt.SetTransform(&base);
                rt.DrawGeometry(&self.highlight, &hl, 5.0, &self.round);

                // --- face, tilted along the marker's diagonal ---------------
                let white = rt.CreateSolidColorBrush(&col(WHITE, 1.0), None)?;
                let tilt = Matrix3x2::rotation_around(FACE_TILT_DEG, v2(FACE_PIVOT.0, FACE_PIVOT.1)) * base;
                let blinking = agent.blink_until.map(|u| now < u).unwrap_or(false);
                let squash = if blinking { 0.1 } else { 1.0 };
                rt.SetTransform(&(Matrix3x2::scale_around(1.0, squash, v2(48.0, 45.0)) * tilt));
                for cx in [39.0, 57.0] {
                    rt.FillEllipse(&D2D1_ELLIPSE { point: v2(cx, 45.0), radiusX: 3.6, radiusY: 4.8 }, &white);
                }
                // Talking: while a bubble is visible, the smile's belly
                // drops open and snaps shut (~5.5x/sec), easing out with
                // the bubble's fade. Corners (y=58) stay anchored.
                let talk_scale = agent
                    .bubble
                    .as_ref()
                    .and_then(|b| {
                        let ms = now.saturating_duration_since(b.started_at).as_millis() as f32;
                        bubble_opacity(ms).map(|o| 1.0 + 0.6 * o * (ms * std::f32::consts::PI / 180.0).sin().abs())
                    })
                    .unwrap_or(1.0);
                rt.SetTransform(&(Matrix3x2::scale_around(1.0, talk_scale, v2(48.0, 58.0)) * tilt));
                rt.DrawGeometry(&self.mouth, &white, 4.0, &self.round);
                rt.SetTransform(&Matrix3x2::identity());

                // --- label chip ---------------------------------------------
                let chip_x = ox + CHIP_OFFSET_X;
                let chip_y = oy + CHIP_OFFSET_Y;
                let label = &frame.label;
                let (chip_w, chip_h) = (frame.chip_w, frame.chip_h);
                let chip = rrect(chip_x, chip_y, chip_w, chip_h, chip_h / 2.0);
                self.shadow((chip_x, chip_y, chip_w, chip_h), 7.0, (0.0, 6.0), 0.25, |t, shift, b| {
                    t.SetTransform(&shift);
                    t.FillRoundedRectangle(&chip, b);
                    Ok(())
                })?;
                rt.SetTransform(&Matrix3x2::identity());
                // No backdrop blur is possible on a layered window (we never
                // see the desktop pixels), so a darker panel base under the
                // 30% agent tint stands in for the frosted look and keeps
                // white text legible on any background.
                let chip_base = rt.CreateSolidColorBrush(&col(PANEL, 0.55), None)?;
                let chip_tint = rt.CreateSolidColorBrush(&col(agent.color, 0.34), None)?;
                let chip_edge = rt.CreateSolidColorBrush(&col(agent.color, 0.75), None)?;
                rt.FillRoundedRectangle(&chip, &chip_base);
                rt.FillRoundedRectangle(&chip, &chip_tint);
                let edge = rrect(chip_x + 0.5, chip_y + 0.5, chip_w - 1.0, chip_h - 1.0, (chip_h - 1.0) / 2.0);
                rt.DrawRoundedRectangle(&edge, &chip_edge, 1.0, None::<&ID2D1StrokeStyle>);
                rt.DrawTextLayout(v2(chip_x + 10.0, chip_y + (chip_h - label.h) / 2.0), &label.layout, &white, D2D1_DRAW_TEXT_OPTIONS_NONE);

                // --- chatter bubble -----------------------------------------
                if let Some(bubble) = &frame.bubble {
                    self.draw_bubble(ox, oy, agent.color, bubble)?;
                } else if let Some(elapsed) = now.checked_duration_since(thinking_start(agent)) {
                    let start_x = chip_x + chip_w + 10.0;
                    let y = chip_y + chip_h / 2.0;
                    for index in 0..3 {
                        let phase = elapsed.as_secs_f32() * 5.0 - index as f32 * 0.9;
                        let opacity = 0.52 + phase.cos() * 0.26;
                        let dot = D2D1_ELLIPSE {
                            point: v2(start_x + index as f32 * 7.0, y), radiusX: 2.5, radiusY: 2.5,
                        };
                        rt.FillEllipse(&dot, &rt.CreateSolidColorBrush(&col(agent.color, opacity), None)?);
                        rt.DrawEllipse(&dot, &rt.CreateSolidColorBrush(&col(PANEL, opacity), None)?, 0.7, None::<&ID2D1StrokeStyle>);
                    }
                }
                Ok(())
            }
        }

        fn draw_bubble(&self, x: f32, y: f32, color: Rgb, bubble: &FrameBubble) -> R<()> {
            unsafe {
                let rt: &ID2D1RenderTarget = &self.rt;
                let msg = &bubble.text;
                let (bw, bh) = (bubble.w, bubble.h);
                let placement = bubble_placement(x, y, bh);
                let bx = placement.left;
                let by = placement.top;
                let card = rrect(bx, by, bw, bh, 12.0);

                // One layer carries the whole card's fade so overlapping
                // pieces (shadow, fill, accent, text) fade as a unit.
                let infinite = D2D_RECT_F { left: -f32::MAX, top: -f32::MAX, right: f32::MAX, bottom: f32::MAX };
                let fade = D2D1_LAYER_PARAMETERS {
                    contentBounds: infinite,
                    geometricMask: ManuallyDrop::new(None),
                    maskAntialiasMode: D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
                    maskTransform: Matrix3x2::identity(),
                    opacity: bubble.opacity,
                    opacityBrush: ManuallyDrop::new(None),
                    layerOptions: D2D1_LAYER_OPTIONS_NONE,
                };
                rt.PushLayer(&fade, None::<&ID2D1Layer>);

                let body = (|| -> R<()> {
                    // The speaker's identity color fills both body and tail.
                    // The base is redrawn over the tail seam for one clean shape.
                    let fill = rt.CreateSolidColorBrush(&col(color, 1.0), None)?;
                    rt.SetTransform(&(Matrix3x2::translation(placement.tail_tip_x - 14.0, placement.tail_tip_y - 32.0)));
                    rt.FillGeometry(&self.bubble_tail, &fill, None::<&ID2D1Brush>);
                    rt.SetTransform(&Matrix3x2::identity());
                    rt.FillRoundedRectangle(&card, &fill);
                    let ink = rt.CreateSolidColorBrush(&col(bubble_ink_color(color), 1.0), None)?;
                    rt.DrawTextLayout(v2(bx + BUBBLE_PAD_X, by + (bh - msg.h) / 2.0), &msg.layout, &ink, D2D1_DRAW_TEXT_OPTIONS_CLIP);
                    Ok(())
                })();
                rt.PopLayer();
                body
            }
        }
    }

    pub(crate) struct DibBuffer {
        hbitmap: HBITMAP,
        hdc: HDC,
        bits: *mut u8,
        w: i32,
        h: i32,
    }

    impl DibBuffer {
        fn pixels(&self) -> &[u8] {
            unsafe { std::slice::from_raw_parts(self.bits, (self.w * self.h * 4) as usize) }
        }
    }

    fn create_dib(w: i32, h: i32) -> DibBuffer {
        try_create_dib(w, h).expect("creating the cursor-overlay DIB section")
    }

    fn try_create_dib(w: i32, h: i32) -> R<DibBuffer> {
        unsafe {
            let hdc = CreateCompatibleDC(None);
            if hdc.is_invalid() { return Err(windows::core::Error::from_thread()); }
            let mut bmi = BITMAPINFO::default();
            bmi.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            };
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let hbitmap = match CreateDIBSection(Some(hdc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(bitmap) => bitmap,
                Err(error) => {
                    let _ = DeleteDC(hdc);
                    return Err(error);
                }
            };
            if SelectObject(hdc, HGDIOBJ(hbitmap.0)).is_invalid() {
                let error = windows::core::Error::from_thread();
                let _ = DeleteObject(HGDIOBJ(hbitmap.0));
                let _ = DeleteDC(hdc);
                return Err(error);
            }
            Ok(DibBuffer { hbitmap, hdc, bits: bits as *mut u8, w, h })
        }
    }

    impl Drop for DibBuffer {
        fn drop(&mut self) {
            unsafe {
                let _ = DeleteDC(self.hdc);
                let _ = DeleteObject(HGDIOBJ(self.hbitmap.0));
            }
        }
    }

    fn virtual_screen() -> RECT {
        unsafe {
            // With no HDC, monitor rectangles use the virtual-screen origin.
            // The manifest makes this process per-monitor DPI aware.
            let mut bounds = None;
            if EnumDisplayMonitors(None, None, Some(collect_monitor), LPARAM(&mut bounds as *mut Option<RECT> as isize)).as_bool() {
                if let Some(bounds) = bounds { return bounds; }
            }
            let left = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let top = GetSystemMetrics(SM_YVIRTUALSCREEN);
            RECT { left, top,
                right: left + GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1),
                bottom: top + GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1) }
        }
    }

    unsafe extern "system" fn collect_monitor(_: HMONITOR, _: HDC, rect: *mut RECT, context: LPARAM) -> BOOL {
        let bounds = &mut *(context.0 as *mut Option<RECT>);
        if let Some(rect) = rect.as_ref().copied() {
            *bounds = Some(bounds.map_or(rect, |old| union_screen_rects(old, rect)));
        }
        BOOL(1)
    }

    fn union_screen_rects(a: RECT, b: RECT) -> RECT {
        RECT { left: a.left.min(b.left), top: a.top.min(b.top), right: a.right.max(b.right), bottom: a.bottom.max(b.bottom) }
    }

    fn clipped_rect(bounds: D2D_RECT_F, screen: RECT) -> Option<RECT> {
        let rect = RECT {
            left: (bounds.left.floor() as i32).max(screen.left),
            top: (bounds.top.floor() as i32).max(screen.top),
            right: (bounds.right.ceil() as i32).min(screen.right),
            bottom: (bounds.bottom.ceil() as i32).min(screen.bottom),
        };
        (rect.right > rect.left && rect.bottom > rect.top).then_some(rect)
    }

    fn render_live_frame(renderer: &Renderer, buffer: &mut Option<DibBuffer>, screen: RECT,
        snapshot: &HashMap<String, AgentState>, now: Instant) -> R<RECT> {
        let mut agents = renderer.prepare_agents(snapshot, now)?;
        let mut bounds: Option<RECT> = None;
        agents.retain(|agent| {
            let Some(rect) = clipped_rect(agent.bounds, screen) else { return false; };
            bounds = Some(bounds.map_or(rect, |old| union_screen_rects(old, rect)));
            true
        });
        // Replacing and shrinking the old HWND clears uncovered pixels. When
        // the final marker disappears, present one transparent pixel first.
        let bounds = bounds.unwrap_or(RECT {
            left: screen.left, top: screen.top, right: screen.left + 1, bottom: screen.top + 1,
        });
        let w = bounds.right - bounds.left;
        let h = bounds.bottom - bounds.top;
        // Reuse a rounded-up DIB across nearby sizes while binding and presenting
        // exactly the active rectangle. Drop surplus capacity after a big shrink.
        let capacity = |size: i32| (size + 63) / 64 * 64;
        let cap_w = capacity(w);
        let cap_h = capacity(h);
        if buffer.as_ref().is_none_or(|dib| dib.w < w || dib.h < h
            || i64::from(dib.w) * i64::from(dib.h) > 4 * i64::from(cap_w) * i64::from(cap_h)) {
            *buffer = Some(try_create_dib(cap_w, cap_h)?);
        }
        renderer.render_frame(buffer.as_ref().unwrap().hdc, w, h, (bounds.left, bounds.top), &agents, now)?;
        Ok(bounds)
    }

    fn compose_live_frame(renderer: &mut Option<Renderer>, buffer: &mut Option<DibBuffer>, screen: RECT,
        snapshot: &HashMap<String, AgentState>, now: Instant) -> R<RECT> {
        if renderer.is_none() { *renderer = Some(Renderer::new()?); }
        let first = render_live_frame(renderer.as_ref().unwrap(), buffer, screen, snapshot, now);
        if first.is_ok() { return first; }
        // D2D resources can be lost during a display change. Rebuild once
        // immediately and leave the frame pending if the second try fails.
        *renderer = None;
        let rebuilt = Renderer::new()?;
        let second = render_live_frame(&rebuilt, buffer, screen, snapshot, now);
        if second.is_ok() { *renderer = Some(rebuilt); }
        second
    }

    fn present(hwnd: HWND, dib: &DibBuffer, bounds: RECT) -> R<()> {
        let size = SIZE { cx: bounds.right - bounds.left, cy: bounds.bottom - bounds.top };
        let src_pt = POINT { x: 0, y: 0 };
        let dst_pt = POINT { x: bounds.left, y: bounds.top };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8, BlendFlags: 0,
            SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8,
        };
        unsafe { UpdateLayeredWindow(hwnd, None, Some(&dst_pt), Some(&size), Some(dib.hdc),
            Some(&src_pt), COLORREF(0), Some(&blend), ULW_ALPHA) }
    }

    const CURSOR_WAKE: u32 = 0x8001;
    const CURSOR_FOREGROUND: u32 = 0x8002;
    const CURSOR_DISPLAY_CHANGED: u32 = 0x8003;
    const FRAME_TIMER: usize = 1;
    const FRAME_INTERVAL: Duration = Duration::from_millis(16);

    #[derive(Clone)]
    struct PendingAck {
        request_id: u64,
        marker_id: String,
        command: String,
        queued_at: Instant,
        applied_at: Instant,
    }

    #[derive(Default)]
    struct PendingAcks {
        queued: Vec<PendingAck>,
        outstanding: usize,
    }

    fn arm_frame(hwnd: HWND, armed: &mut Option<Instant>, deadline: Instant) {
        if armed.is_some_and(|current| current <= deadline) { return; }
        let delay = deadline.saturating_duration_since(Instant::now()).as_millis().saturating_add(1)
            .clamp(1, u128::from(u32::MAX)) as u32;
        if unsafe { SetTimer(Some(hwnd), FRAME_TIMER, delay, None) } != 0 {
            *armed = Some(deadline);
        }
    }

    fn advance_animations(agents: &mut HashMap<String, AgentState>, now: Instant) -> bool {
        let mut changed = false;
        for agent in agents.values_mut() {
            if let Some(until) = agent.blink_until {
                if now >= until {
                    agent.blink_until = None;
                    changed = true;
                }
            } else if now >= agent.next_blink_at {
                agent.blink_until = Some(now + Duration::from_millis(100));
                agent.next_blink_at = now + Duration::from_millis(
                    EYE_BLINK_MIN_MS + (rand_u64() % (EYE_BLINK_MAX_MS - EYE_BLINK_MIN_MS)));
                changed = true;
            }
            if agent.bubble.as_ref().is_some_and(|bubble|
                now.saturating_duration_since(bubble.started_at).as_millis() as f32 >= BUBBLE_TOTAL_MS) {
                agent.bubble = None;
                changed = true;
            }
        }
        changed
    }

    fn animation_needs_frame(agents: &HashMap<String, AgentState>, now: Instant, last_presented: Instant) -> bool {
        agents.values().any(|agent| {
            let moving = agent.anim_duration_ms > 0.0
                && last_presented < agent.anim_start + Duration::from_secs_f32(agent.anim_duration_ms / 1000.0);
            let cue = agent.action_cue_at.is_some_and(|start|
                now >= start && last_presented < start + Duration::from_millis(ACTION_CUE_MS));
            moving || cue
                || agent.bubble.as_ref().is_some_and(|bubble| bubble_animating(bubble, now, last_presented))
                || (agent.bubble.is_none() && now >= thinking_frame_at(agent, last_presented))
        })
    }

    fn next_transition(agents: &HashMap<String, AgentState>, now: Instant, last_presented: Instant) -> Option<Instant> {
        agents.values().flat_map(|agent| {
            let bubble_fade = agent.bubble.as_ref().map(|bubble|
                bubble.started_at + Duration::from_millis((BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS) as u64))
                .filter(|fade| *fade > now);
            let cue_start = agent.action_cue_at.filter(|start| *start > now);
            let thinking = agent.bubble.is_none().then(|| thinking_frame_at(agent, last_presented));
            [Some(agent.blink_until.unwrap_or(agent.next_blink_at)), bubble_fade, cue_start, thinking].into_iter().flatten()
        }).min()
    }

    unsafe extern "system" fn foreground_changed(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
        let _ = PostThreadMessageW(GetCurrentThreadId(), CURSOR_FOREGROUND, WPARAM(0), LPARAM(0));
    }

    fn refresh_z_order(hwnd: HWND, last: &mut HWND) {
        unsafe {
            let foreground = GetForegroundWindow();
            if foreground != *last && SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER).is_ok() {
                *last = foreground;
            }
        }
    }

    extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_DESTROY => unsafe {
                PostQuitMessage(0);
                LRESULT(0)
            },
            WM_DISPLAYCHANGE | WM_DPICHANGED => unsafe {
                // The renderer keeps one D2D unit per physical pixel at every
                // DPI. Recompute screen bounds instead of applying a scaled HWND.
                let _ = PostThreadMessageW(GetCurrentThreadId(), CURSOR_DISPLAY_CHANGED, WPARAM(0), LPARAM(0));
                LRESULT(0)
            },
            _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
        }
    }

    /// Live, Windows-only overlay: one borderless layered window covering its
    /// active graphics, driven entirely by stdin commands
    /// read on a background thread. Never receives input (WS_EX_TRANSPARENT
    /// + WS_EX_NOACTIVATE) and never focuses (WS_EX_NOACTIVATE) -- it cannot
    /// interfere with Cua's or anything else's real input dispatch.
    pub fn run() -> ! {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let output = Arc::new(Mutex::new(std::io::stdout()));
        let pending_acks = Arc::new(Mutex::new(PendingAcks::default()));
        let wake_pending = Arc::new(AtomicBool::new(false));

        unsafe {
            let class_name = w!("M9RCursorOverlay");
            let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), lpszClassName: class_name, ..Default::default() };
            RegisterClassW(&wc);
            let mut screen = virtual_screen();
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                class_name, PCWSTR::null(), WS_POPUP | WS_VISIBLE,
                screen.left, screen.top, 1, 1,
                None, None, None, None,
            ).expect("creating the cursor-overlay window");
            let foreground_hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None,
                Some(foreground_changed), 0, 0, WINEVENT_OUTOFCONTEXT);

            let mut renderer = Renderer::new().ok();
            let mut dib = None;
            let mut armed = None;
            arm_frame(hwnd, &mut armed, Instant::now());

            // EOF means the broker has shut down. Wake the UI thread so the
            // window and process do not survive their command pipe.
            let ui_thread_id = GetCurrentThreadId();
            let reader_state = state.clone();
            let reader_output = output.clone();
            let reader_acks = pending_acks.clone();
            let reader_wake = wake_pending.clone();
            std::thread::spawn(move || {
                let stdin = stdin();
                for line in stdin.lock().lines() {
                    let line = match line { Ok(line) => line, Err(_) => break };
                    if line.trim().is_empty() { continue; }
                    let parsed = serde_json::from_str::<serde_json::Value>(&line).ok();
                    let request_id = parsed.as_ref().and_then(|value| value.get("requestId").and_then(serde_json::Value::as_u64));
                    let marker_id = parsed.as_ref().and_then(|value| value.get("id").and_then(serde_json::Value::as_str))
                        .unwrap_or("").chars().take(80).collect::<String>();
                    let command = parsed.as_ref().and_then(|value| value.get("cmd").and_then(serde_json::Value::as_str))
                        .unwrap_or("unknown").chars().take(32).collect::<String>();
                    let queued_at = Instant::now();
                    let ok = {
                        // Both threads take requests before state so a queued
                        // ACK can only cover a snapshot that includes it.
                        let mut requests = reader_acks.lock().unwrap_or_else(|p| p.into_inner());
                        let ok = requests.outstanding < 256 && apply_command(&reader_state, line.trim());
                        if let Some(request_id) = request_id.filter(|_| ok) {
                            requests.queued.push(PendingAck { request_id, marker_id: marker_id.clone(), command: command.clone(),
                                queued_at, applied_at: Instant::now() });
                            requests.outstanding += 1;
                        }
                        ok
                    };
                    if let Some(request_id) = request_id.filter(|_| !ok) {
                        protocol_line(&reader_output, serde_json::json!({ "event": "ack", "requestId": request_id, "ok": false,
                            "markerId": marker_id, "cmd": command }));
                    }
                    if ok && !reader_wake.swap(true, Ordering::AcqRel)
                        && PostThreadMessageW(ui_thread_id, CURSOR_WAKE, WPARAM(0), LPARAM(0)).is_err() {
                        reader_wake.store(false, Ordering::Release);
                    }
                }
                let _ = PostThreadMessageW(ui_thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
            });

            let mut message = MSG::default();
            let mut ready_sent = false;
            let mut frame_requests = Vec::new();
            let mut pending_frame = PendingFrame(true);
            let mut last_presented = Instant::now();
            let mut last_foreground = HWND::default();
            let mut markers_presented = false;
            loop {
                let got = GetMessageW(&mut message, None, 0, 0);
                if got.0 <= 0 { break; }
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
                let now = Instant::now();
                match message.message {
                    CURSOR_WAKE => {
                        wake_pending.store(false, Ordering::Release);
                        arm_frame(hwnd, &mut armed, now + FRAME_INTERVAL);
                        continue;
                    }
                    CURSOR_DISPLAY_CHANGED => {
                        screen = virtual_screen();
                        pending_frame.invalidate(true);
                        arm_frame(hwnd, &mut armed, now + FRAME_INTERVAL);
                        continue;
                    }
                    CURSOR_FOREGROUND => {
                        if markers_presented { refresh_z_order(hwnd, &mut last_foreground); }
                        continue;
                    }
                    WM_TIMER if message.hwnd == hwnd && message.wParam.0 == FRAME_TIMER
                        && armed.is_some_and(|deadline| now >= deadline) => {
                        // Win32 timers repeat by default. Disarm this one and
                        // schedule only the next frame or timed visual change.
                        let _ = KillTimer(Some(hwnd), FRAME_TIMER);
                        armed = None;
                    }
                    _ => continue,
                }

                let mut snapshot = {
                    let mut requests = pending_acks.lock().unwrap_or_else(|p| p.into_inner());
                    let mut agents = state.lock().unwrap_or_else(|p| p.into_inner());
                    pending_frame.invalidate(advance_animations(&mut agents, now));
                    pending_frame.invalidate(PRESENTATION_DIRTY.swap(false, Ordering::AcqRel));
                    frame_requests.append(&mut requests.queued);
                    agents.clone()
                };
                if pending_frame.needed(animation_needs_frame(&snapshot, now, last_presented)) {
                    let frame_started_at = Instant::now();
                    pending_frame.invalidate(true);
                    position_frame(&mut snapshot, now);
                    if !snapshot.is_empty() { refresh_z_order(hwnd, &mut last_foreground); }
                    let presented = compose_live_frame(&mut renderer, &mut dib, screen, &snapshot, now)
                        .and_then(|bounds| present(hwnd, dib.as_ref().unwrap(), bounds));
                    if let Err(error) = presented {
                        eprintln!("[cursor_overlay] frame not presented: {error}");
                        // Keep this snapshot's ACKs pending across render or
                        // compositor failure, and let the reader keep queuing.
                        arm_frame(hwnd, &mut armed, Instant::now() + Duration::from_millis(100));
                        continue;
                    }

                    last_presented = now;
                    let frame_presented_at = Instant::now();
                    markers_presented = !snapshot.is_empty();
                    pending_frame.presented();
                    {
                        let mut requests = pending_acks.lock().unwrap_or_else(|p| p.into_inner());
                        requests.outstanding -= frame_requests.len();
                    }
                    for request in frame_requests.drain(..) {
                        let elapsed_ms = |from: Instant, to: Instant| to.saturating_duration_since(from).as_secs_f64() * 1000.0;
                        protocol_line(&output, serde_json::json!({ "event": "ack", "requestId": request.request_id, "ok": true,
                            "markerId": request.marker_id, "cmd": request.command,
                            "nativeApplyMs": elapsed_ms(request.queued_at, request.applied_at),
                            "nativeFrameWaitMs": elapsed_ms(request.applied_at, frame_started_at),
                            "nativePresentMs": elapsed_ms(frame_started_at, frame_presented_at),
                            "nativeTotalMs": elapsed_ms(request.queued_at, frame_presented_at) }));
                    }
                    if !ready_sent {
                        protocol_line(&output, serde_json::json!({ "event": "ready" }));
                        ready_sent = true;
                    }
                }

                if animation_needs_frame(&snapshot, now, last_presented) {
                    arm_frame(hwnd, &mut armed, now + FRAME_INTERVAL);
                } else if let Some(deadline) = next_transition(&snapshot, now, last_presented) {
                    arm_frame(hwnd, &mut armed, deadline);
                }
            }
            if !foreground_hook.is_invalid() { let _ = UnhookWinEvent(foreground_hook); }
            let _ = DestroyWindow(hwnd);
        }
        std::process::exit(0);
    }

    #[test]
    fn final_hidden_marker_renders_a_transparent_bitmap() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let mut frame = PendingFrame(true);
        let now = Instant::now();
        let dib = create_dib(320, 200);
        let renderer = Renderer::new().expect("Direct2D renderer");
        assert!(apply_command_at(&state,
            r#"{"cmd":"upsert","id":"a","label":"Codex","x":80,"y":80}"#, now));
        let snapshot = presentation_snapshot(&state, &mut frame);
        renderer.render(dib.hdc, 320, 200, &snapshot, now).unwrap();
        let pixels = || unsafe { std::slice::from_raw_parts(dib.bits, 320 * 200 * 4) };
        assert!(pixels().chunks_exact(4).any(|px| px[3] != 0));
        frame.presented();
        assert!(apply_command_at(&state, r#"{"cmd":"hide","id":"a"}"#, now));
        let snapshot = presentation_snapshot(&state, &mut frame);
        assert!(snapshot.is_empty() && frame.needed(false));
        renderer.render(dib.hdc, 320, 200, &snapshot, now).unwrap();
        assert!(pixels().chunks_exact(4).all(|px| px[3] == 0));
    }

    #[test]
    fn cursor_bitmap_travels_through_intermediate_frames_on_each_action() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let renderer = Renderer::new().expect("Direct2D renderer");
        let (width, height) = (480, 240);
        let dib = create_dib(width, height);
        let start = Instant::now();
        let mut pending = PendingFrame(true);
        assert!(apply_command_at(&state, r#"{"cmd":"upsert","id":"a","x":40,"y":80,"prime":true}"#, start));
        let mut previous_left = None;
        for (step, x) in [180, 340].into_iter().enumerate() {
            let action_at = start + Duration::from_millis(1 + step as u64 * 450);
            assert!(apply_command_at(&state, &format!(r#"{{"cmd":"upsert","id":"a","x":{x},"y":80}}"#), action_at));
            assert!(apply_command_at(&state, &format!(r#"{{"cmd":"upsert","id":"a","x":{x},"y":80,"cue":"click"}}"#), action_at));
            let mut painted_left_edges = Vec::new();
            for elapsed in [0, 16, 32, 64] {
                let now = action_at + Duration::from_millis(elapsed);
                let mut snapshot = presentation_snapshot(&state, &mut pending);
                position_frame(&mut snapshot, now);
                assert!(animation_needs_frame(&snapshot, now, now));
                renderer.render(dib.hdc, width, height, &snapshot, now).unwrap();
                let pixels = dib.pixels();
                let left = pixels.chunks_exact(4).enumerate()
                    .filter(|(_, pixel)| pixel[3] > 200)
                    .map(|(index, _)| index % width as usize)
                    .min().expect("a visible cursor in the bitmap");
                painted_left_edges.push(left);
            }
            assert!(painted_left_edges.windows(2).all(|pair| pair[0] < pair[1]), "{painted_left_edges:?}");
            assert!(painted_left_edges[0].abs_diff(previous_left.unwrap_or(40)) <= 4);
            assert!(painted_left_edges[2] < x);
            previous_left = Some(x);
        }
    }

    fn rand_u64() -> u64 {
        // No external RNG dependency for one bounded jitter value: seed from
        // the high-resolution clock, which is more than sufficient entropy
        // for "which second a blink happens on".
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().subsec_nanos() as u64
    }

    /// Writes one deterministic demo frame to a PNG file -- no window, no
    /// real screen, no agent-context concerns. Exists so the rendering logic
    /// can be verified by reading the resulting image file directly, instead
    /// of requiring a live display. Writes the transparent overlay frame to
    /// `out_path`, plus `-on-dark` / `-on-light` composites next to it for
    /// visual inspection against representative desktop backgrounds.
    pub fn self_test(out_path: &str) {
        let w = 760;
        let h = 420;
        let dib = create_dib(w, h);
        let mut agents = HashMap::new();
        let now = Instant::now();
        let claude = Rgb(232, 121, 74);
        let codex = Rgb(62, 142, 240);
        let open = Rgb(52, 184, 106);
        agents.insert(
            "claude".to_string(),
            AgentState {
                x: 60.0, y: 40.0,
                target_x: 60.0, target_y: 40.0,
                anim_from_x: 60.0, anim_from_y: 40.0, anim_start: now,
                anim_control_x: 60.0, anim_control_y: 40.0, anim_duration_ms: 0.0,
                color: claude, dark: darken(claude, 0.62),
                label: "Claude Code".to_string(),
                next_blink_at: now + Duration::from_secs(5), blink_until: None,
                action_cue_at: None,
                last_action_at: now,
                bubble: None,
            },
        );
        agents.insert(
            "codex".to_string(),
            AgentState {
                x: 360.0, y: 50.0,
                target_x: 360.0, target_y: 50.0,
                anim_from_x: 360.0, anim_from_y: 50.0, anim_start: now,
                anim_control_x: 360.0, anim_control_y: 50.0, anim_duration_ms: 0.0,
                color: codex, dark: darken(codex, 0.62),
                label: "Codex".to_string(),
                next_blink_at: now + Duration::from_secs(5), blink_until: None,
                action_cue_at: None,
                last_action_at: now,
                bubble: Some(Bubble {
                    text: "Mind if I grab the sidebar? You've got the API.".to_string(),
                    started_at: now - Duration::from_millis(500),
                }),
            },
        );
        agents.insert(
            "open".to_string(),
            AgentState {
                x: 150.0, y: 220.0,
                target_x: 150.0, target_y: 220.0,
                anim_from_x: 150.0, anim_from_y: 220.0, anim_start: now,
                anim_control_x: 150.0, anim_control_y: 220.0, anim_duration_ms: 0.0,
                color: open, dark: darken(open, 0.62),
                label: "OpenCode".to_string(),
                next_blink_at: now + Duration::from_secs(5), blink_until: Some(now + Duration::from_secs(5)),
                action_cue_at: None,
                last_action_at: now,
                bubble: Some(Bubble {
                    text: "Heads up, I'm touching the config too.".to_string(),
                    started_at: now - Duration::from_millis(500),
                }),
            },
        );
        let renderer = Renderer::new().expect("initializing Direct2D/DirectWrite");
        renderer.render(dib.hdc, w, h, &agents, now).expect("rendering self-test frame");
        let px = dib.pixels();
        write_png(out_path, w, h, px, |_, _| None);
        let stem = out_path.strip_suffix(".png").unwrap_or(out_path);
        // The preview's stage: #14171b with a faint 22px dot grid.
        write_png(&format!("{stem}-on-dark.png"), w, h, px, |x, y| {
            let (dx, dy) = ((x % 22) as i32 - 11, (y % 22) as i32 - 11);
            let dot = dx * dx + dy * dy <= 1;
            Some(if dot { (0x1e, 0x21, 0x25) } else { (0x14, 0x17, 0x1b) })
        });
        write_png(&format!("{stem}-on-light.png"), w, h, px, |x, _| {
            let v = 236u8.saturating_sub((x / 40) as u8);
            Some((v, v, v.saturating_add(4)))
        });
    }

    /// Premultiplied BGRA -> PNG. With a backdrop, composites over it
    /// (opaque RGB); without, un-premultiplies to straight RGBA.
    fn write_png(path: &str, w: i32, h: i32, px: &[u8], backdrop: impl Fn(u32, u32) -> Option<(u8, u8, u8)>) {
        let file = std::fs::File::create(path).expect("creating self-test PNG output file");
        let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), w as u32, h as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().expect("writing PNG header");
        let mut rgba = vec![0u8; px.len()];
        for i in (0..px.len()).step_by(4) {
            let (b, g, r, a) = (px[i], px[i + 1], px[i + 2], px[i + 3]);
            let p = (i / 4) as u32;
            match backdrop(p % w as u32, p / w as u32) {
                Some((br, bg, bb)) => {
                    let over = |c: u8, d: u8| (c as u32 + (d as u32 * (255 - a as u32) + 127) / 255).min(255) as u8;
                    rgba[i] = over(r, br);
                    rgba[i + 1] = over(g, bg);
                    rgba[i + 2] = over(b, bb);
                    rgba[i + 3] = 255;
                }
                None => {
                    let unpremult = |c: u8| if a == 0 { 0 } else { ((c as u32 * 255) / a as u32).min(255) as u8 };
                    rgba[i] = unpremult(r);
                    rgba[i + 1] = unpremult(g);
                    rgba[i + 2] = unpremult(b);
                    rgba[i + 3] = a;
                }
            }
        }
        writer.write_image_data(&rgba).expect("writing PNG image data");
    }
}

#[cfg(test)]
mod movement_tests {
    use super::*;

    fn upsert(state: &SharedState, id: &str, x: f32, y: f32, now: Instant) {
        let line = format!(r#"{{"cmd":"upsert","id":"{id}","x":{x},"y":{y}}}"#);
        assert!(apply_command_at(state, &line, now));
    }

    #[test]
    fn incomplete_cursor_update_never_places_a_marker_at_screen_origin() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let now = Instant::now();
        assert!(!apply_command_at(&state, r#"{"cmd":"upsert","id":"codex","x":12}"#, now));
        assert!(!apply_command_at(&state, r#"{"cmd":"upsert","id":"codex","x":1e100,"y":12}"#, now));
        assert!(state.lock().unwrap().is_empty());
        upsert(&state, "codex", 0.0, 0.0, now);
        assert_eq!(state.lock().unwrap().len(), 1, "an explicitly observed origin is still valid");
    }

    #[test]
    fn chatter_text_is_one_line_and_truncated_with_an_ellipsis() {
        assert_eq!(normalize_bubble_text("  review\nthis\tfirst  "), "review this first");
        let long = normalize_bubble_text(&"word ".repeat(20));
        assert_eq!(long, format!("{}word…", "word ".repeat(8)));
        assert!(long.chars().count() <= BUBBLE_MAX_CHARS);
        assert!(!long.contains('\n'));
    }

    #[test]
    fn bubble_tail_anchor_tracks_the_live_cursor_position() {
        let first = bubble_placement(100.0, 80.0, 42.0);
        let moved = bubble_placement(260.0, 140.0, 42.0);
        assert_eq!(moved.tail_tip_x - first.tail_tip_x, 160.0);
        assert_eq!(moved.tail_tip_y - first.tail_tip_y, 60.0);
        assert_eq!(first.tail_tip_x, 117.0);
        assert_eq!(first.tail_tip_y, 98.0);
        assert_eq!(first.top + 42.0, 66.0, "bubble body stays just above the cursor while its tail points down to it");
        assert!(first.top < 80.0);
    }

    #[test]
    fn bubble_ink_contrasts_with_dark_and_light_agent_identity_fills() {
        assert_eq!(bubble_ink_color(Rgb(20, 40, 80)), Rgb(255, 255, 255));
        assert_eq!(bubble_ink_color(Rgb(240, 180, 70)), Rgb(22, 24, 28));
    }

    #[test]
    fn a_new_agent_message_replaces_the_prior_bubble_and_uses_the_supplied_clock() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let now = Instant::now();
        upsert(&state, "codex", 10.0, 20.0, now);
        assert!(apply_command_at(&state, r#"{"cmd":"say","id":"codex","to":"Claude","toColor":[1,2,3],"text":"first"}"#, now));
        let later = now + Duration::from_millis(500);
        assert!(apply_command_at(&state, r#"{"cmd":"say","id":"codex","to":"Claude","toColor":[1,2,3],"text":"second"}"#, later));
        let guard = state.lock().unwrap();
        let bubble = guard["codex"].bubble.as_ref().unwrap();
        assert_eq!(bubble.text, "second");
        assert_eq!(bubble.started_at, later);
        assert!(bubble_opacity(0.0).is_some());
    }

    #[test]
    fn first_placement_is_immediate() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let t0 = Instant::now();
        upsert(&state, "a", 100.0, 50.0, t0);
        let guard = state.lock().unwrap();
        assert_eq!(animated_position(&guard["a"], t0), (100.0, 50.0));
    }

    #[test]
    fn action_cue_waits_for_arrival_and_survives_same_target_updates() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let start = Instant::now();
        upsert(&state, "a", 0.0, 0.0, start);
        upsert(&state, "a", 300.0, 0.0, start);
        let cue = r#"{"cmd":"upsert","id":"a","x":300,"y":0,"cue":"click"}"#;
        let dispatched = start + Duration::from_millis(20);
        let before = animated_position(&state.lock().unwrap()["a"], dispatched);
        assert!(apply_command_at(&state, cue, dispatched));
        assert_eq!(animated_position(&state.lock().unwrap()["a"], dispatched), before);
        let arrival = state.lock().unwrap()["a"].action_cue_at.unwrap();
        assert_eq!(arrival - dispatched, Duration::from_millis(85));
        assert_eq!(animated_position(&state.lock().unwrap()["a"], arrival), (300.0, 0.0));

        assert!(apply_command_at(&state, r#"{"cmd":"upsert","id":"a","x":300,"y":0,"label":"New label"}"#, dispatched));
        let agent = state.lock().unwrap()["a"].clone();
        assert_eq!(agent.anim_start, dispatched);
        assert_eq!(agent.action_cue_at, Some(arrival));

        upsert(&state, "a", 500.0, 0.0, dispatched);
        assert_eq!(state.lock().unwrap()["a"].action_cue_at, None);
    }

    #[test]
    fn drag_samples_follow_dispatched_points_without_restarting_a_glide() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let now = Instant::now();
        upsert(&state, "a", 0.0, 0.0, now);
        upsert(&state, "a", 100.0, 50.0, now);
        for (x, y) in [(100, 50), (120, 60), (140, 70)] {
            let sample = serde_json::json!({"cmd":"upsert","id":"a","x":x,"y":y,"dragSample":true});
            assert!(apply_command_at(&state, &sample.to_string(), now));
            let guard = state.lock().unwrap();
            assert_eq!(animated_position(&guard["a"], now), (x as f32, y as f32));
            assert_eq!(guard["a"].anim_duration_ms, 0.0);
        }
    }

    #[test]
    fn movement_glides_to_the_new_position() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let t0 = Instant::now();
        upsert(&state, "a", 0.0, 0.0, t0);
        let t1 = t0 + Duration::from_millis(10);
        upsert(&state, "a", 100.0, 0.0, t1);

        let mid = t1 + Duration::from_millis(80);
        let guard = state.lock().unwrap();
        let (x, y) = animated_position(&guard["a"], mid);
        assert!(
            x > 0.0 && x < 100.0,
            "expected an in-flight x position, got {x}"
        );
        assert!(y.abs() > 0.0 && y.abs() < 5.5, "expected a shallow in-flight arc, got {y}");
        let (x, y) = animated_position(&guard["a"], t1 + Duration::from_millis(161));
        assert_eq!((x, y), (100.0, 0.0));
    }

    #[test]
    fn long_moves_get_a_longer_curved_path_and_still_land_on_target() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let t0 = Instant::now();
        upsert(&state, "a", 0.0, 0.0, t0);
        let t1 = t0 + Duration::from_millis(1);
        upsert(&state, "a", 1000.0, 0.0, t1);

        let guard = state.lock().unwrap();
        let agent = &guard["a"];
        assert_eq!(agent.anim_duration_ms, 340.0);
        assert!(
            agent.anim_control_y.abs() > 1.0,
            "long movement should use a shallow arc"
        );
        let middle = animated_position(agent, t1 + Duration::from_millis(170));
        assert!(middle.0 > 0.0 && middle.0 < 1000.0);
        assert!(
            middle.1.abs() > 0.0,
            "movement should follow an eased arc instead of teleporting"
        );
        assert_eq!(animated_position(agent, t1 + Duration::from_millis(341)), (1000.0, 0.0));
    }

    #[test]
    fn distance_scales_duration_without_exceeding_the_safety_cap() {
        let short = movement_profile(0.0, 0.0, 20.0, 0.0).2;
        let long = movement_profile(0.0, 0.0, 10_000.0, 0.0).2;
        assert!(short > MOVE_MIN_MS && short < MOVE_MIN_MS + 10.0);
        assert_eq!(long, MOVE_MAX_MS);
    }

    #[test]
    fn a_retarget_starts_at_the_current_animated_position() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let t0 = Instant::now();
        upsert(&state, "a", 0.0, 0.0, t0);
        let t1 = t0 + Duration::from_millis(10);
        upsert(&state, "a", 100.0, 0.0, t1);
        let retarget_at = t1 + Duration::from_millis(70);
        let current_x = animated_position(&state.lock().unwrap()["a"], retarget_at).0;
        upsert(&state, "a", 300.0, 0.0, retarget_at);

        let guard = state.lock().unwrap();
        let agent = &guard["a"];
        assert!((agent.anim_from_x - current_x).abs() < 0.001);
        assert_eq!(agent.target_x, 300.0);
        assert_ne!(agent.anim_from_x, 0.0);
        assert_ne!(agent.anim_from_x, 100.0);
    }

    #[test]
    fn one_agent_glide_does_not_move_another_agent() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let t0 = Instant::now();
        upsert(&state, "a", 0.0, 0.0, t0);
        upsert(&state, "b", 12.0, 24.0, t0);
        let t1 = t0 + Duration::from_millis(10);
        upsert(&state, "a", 200.0, 0.0, t1);

        let guard = state.lock().unwrap();
        let (ax, _) = animated_position(&guard["a"], t1 + Duration::from_millis(70));
        assert!(ax > 0.0 && ax < 200.0);
        assert_eq!(
            animated_position(&guard["b"], t1 + Duration::from_millis(70)),
            (12.0, 24.0)
        );
    }

    #[test]
    fn hide_clears_cursor_and_animation_state() {
        let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
        let now = Instant::now();
        upsert(&state, "a", 0.0, 0.0, now);
        assert!(apply_command_at(&state, r#"{"cmd":"hide","id":"a"}"#, now));
        assert!(!state.lock().unwrap().contains_key("a"));
    }

    #[test]
    fn final_hide_requires_a_clear_frame_in_both_completion_orders() {
        for order in [["a", "b"], ["b", "a"]] {
            let state: SharedState = Arc::new(Mutex::new(HashMap::new()));
            let now = Instant::now();
            let mut frame = PendingFrame(true);
            upsert(&state, "a", 10.0, 20.0, now);
            upsert(&state, "b", 30.0, 40.0, now);
            assert_eq!(presentation_snapshot(&state, &mut frame).len(), 2);
            frame.presented();
            for (index, id) in order.into_iter().enumerate() {
                assert!(apply_command_at(&state,
                    &serde_json::json!({"cmd": "hide", "id": id}).to_string(), now));
                assert_eq!(presentation_snapshot(&state, &mut frame).len(), 1 - index);
                assert!(frame.needed(false), "hide must submit a frame even with zero agents");
                // A failed render/presentation must remain pending on idle ticks.
                presentation_snapshot(&state, &mut frame);
                assert!(frame.needed(false));
                frame.presented();
                assert!(!frame.needed(false));
            }
            assert!(state.lock().unwrap().is_empty());
            // The next task wakes the renderer after the empty frame went idle.
            upsert(&state, "c", 50.0, 60.0, now);
            assert_eq!(presentation_snapshot(&state, &mut frame).len(), 1);
            assert!(frame.needed(false));
        }
    }

    #[test]
    fn failed_animation_frame_remains_pending_after_animation_ends() {
        let mut frame = PendingFrame(false);
        assert!(frame.needed(true));
        frame.invalidate(true);
        assert!(frame.needed(false));
        frame.presented();
        assert!(!frame.needed(false));
    }
}
