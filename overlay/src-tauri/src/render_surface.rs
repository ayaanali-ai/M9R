use std::sync::atomic::{AtomicU8, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};

// 0 closed, 1 passive reel, 2 explicitly interactive, 3 transparent desktop. Reuse the pill's pointer watcher.
static MODE: AtomicU8 = AtomicU8::new(0);
static HOT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[tauri::command]
pub async fn render_access(window: WebviewWindow) -> Result<String, String> {
    if !matches!(window.label(), "render" | "pill") {
        return Err("Unknown surface".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        super::owner_pipe_request("/web/render-access", serde_json::json!({}))
            .map_err(|_| "Render broker unavailable".to_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn render_window(window: WebviewWindow, mode: u8, dock: Option<bool>) -> Result<(), String> {
    if window.label() != "render" || mode > 3 {
        return Err("Invalid surface".into());
    }
    let err = |e: tauri::Error| e.to_string();
    window.set_focusable(false).map_err(err)?;
    window.set_ignore_cursor_events(true).map_err(err)?;
    #[cfg(windows)]
    unsafe {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};
        let hwnd = HWND(window.hwnd().map_err(err)?.0);
        let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
        let flags = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(
            hwnd,
            GWL_EXSTYLE,
            flags | (WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0) as isize,
        );
    }
    if mode == 3 {
        if MODE.load(Ordering::Acquire) != 3 {
            if let Some(m) = window.primary_monitor().map_err(err)? {
                window.set_position(*m.position()).map_err(err)?;
                window.set_size(*m.size()).map_err(err)?;
            }
        }
    } else if let Some(docked) = dock {
        if let Some(m) = window.primary_monitor().map_err(err)? {
            let scale = m.scale_factor();
            let w = (if docked { 364. } else { 640. } * scale) as u32;
            window
                .set_size(tauri::PhysicalSize::new(w, w * 9 / 16))
                .map_err(err)?;
            if docked {
                render_snap(window.clone(), true)?;
            } else {
                window
                    .set_position(tauri::PhysicalPosition::new(60, (120. * scale) as i32))
                    .map_err(err)?;
            }
        }
    }
    HOT.store(false, Ordering::Release);
    MODE.store(mode, Ordering::Release);
    if mode != 0 {
        window.show().map_err(err)?;
    }
    Ok(())
}

// NEXT is the same physical anchor and logical hit area used by the pill.
#[tauri::command]
pub fn render_snap(window: WebviewWindow, force: bool) -> Result<bool, String> {
    if window.label() != "render" {
        return Err("Invalid surface".into());
    }
    let (center, bottom, scale) = {
        let next = super::NEXT.lock().map_err(|_| "Notch unavailable")?;
        let r = &next.rect;
        (
            next.window_x + (r.x + r.w / 2.) * next.scale,
            next.window_y + (r.y + r.h) * next.scale,
            next.scale,
        )
    };
    let err = |e: tauri::Error| e.to_string();
    let Some(m) = window.primary_monitor().map_err(err)? else {
        return Ok(false);
    };
    let p = window.outer_position().map_err(err)?;
    let size = window.outer_size().map_err(err)?;
    let x = (center - size.width as f64 / 2.)
        .round()
        .clamp(0., m.size().width.saturating_sub(size.width) as f64) as i32;
    let y = bottom
        .round()
        .clamp(0., m.size().height.saturating_sub(size.height) as f64) as i32;
    if force {
        if p.x != x || p.y != y {
            window
                .set_position(tauri::PhysicalPosition::new(x, y))
                .map_err(err)?;
        }
        return Ok(true);
    }
    Ok(((p.x - x).abs() as f64) < 96. * scale && ((p.y - y).abs() as f64) < 72. * scale)
}

#[tauri::command]
pub async fn render_folder(window: WebviewWindow, session_id: String) -> Result<(), String> {
    if window.label() != "render"
        || session_id.is_empty()
        || session_id.len() > 48
        || !session_id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'-' | b'_'))
    {
        return Err("Invalid render session".into());
    }
    let root = super::m9r_home().join("renders");
    let path = root.join(session_id);
    let err = |e: std::io::Error| e.to_string();
    if !path.join("session.json").is_file()
        || path.canonicalize().map_err(err)?.parent()
            != Some(root.canonicalize().map_err(err)?.as_path())
    {
        return Err("Unknown render session".into());
    }
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(err)
}

pub fn changed(window: &WebviewWindow) {
    if MODE.load(Ordering::Acquire) != 0 {
        use tauri::Emitter;
        let _ = window.emit_to("render", "notch-bounds", ());
    }
}

pub fn pointer(app: &AppHandle, x: f64, y: f64) {
    let mode = MODE.load(Ordering::Acquire);
    if mode == 0 || mode == 3 {
        return;
    }
    let Some(w) = app.get_webview_window("render") else {
        return;
    };
    let (Ok(p), Ok(size), Ok(scale)) = (w.outer_position(), w.outer_size(), w.scale_factor())
    else {
        return;
    };
    let (dx, dy) = (x - p.x as f64, y - p.y as f64);
    let (width, height) = (size.width as f64, size.height as f64);
    let hot = dx >= 0.
        && dx < width
        && dy >= 0.
        && dy < height
        && (mode == 2
            || dy < (if width / scale <= 560. { 78. } else { 46. }) * scale
            || dy >= height - 54. * scale
            || dx < 7. * scale
            || dx >= width - 7. * scale);
    if hot != HOT.load(Ordering::Acquire) && w.set_ignore_cursor_events(!hot).is_ok() {
        HOT.store(hot, Ordering::Release);
    }
}
