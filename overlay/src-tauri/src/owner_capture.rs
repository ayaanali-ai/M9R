use tauri::{AppHandle, Emitter, Manager};
use windows::{core::w, Win32::{Foundation::{HANDLE, HWND}, UI::WindowsAndMessaging::*}};

// The native host checks this HWND property independently of Windows capture affinity.
// Mark both transitions private to agents before allowing any desktop pixels through.
fn apply(hwnd: HWND, include: bool) -> windows::core::Result<()> {
    let mark = w!("M9R.OwnerCapture");
    unsafe {
        SetPropW(hwnd, mark, Some(HANDLE(2 as _)))?;
        if include {
            SetWindowDisplayAffinity(hwnd, WDA_NONE)
        } else {
            SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)?;
            SetPropW(hwnd, mark, Some(HANDLE(1 as _)))
        }
    }
}

// Return the tray state. Never claim privacy when restoring protection failed.
pub fn set(app: &AppHandle, include: bool) -> bool {
    let mut ok = true;
    for label in [super::PILL, super::SCREEN_GLOW, "call"] {
        let hwnd = app.get_webview_window(label).and_then(|window| window.hwnd().ok());
        let result = hwnd.ok_or_else(|| "missing window".to_owned())
            .and_then(|h| apply(HWND(h.0), include).map_err(|error| error.to_string()));
        if let Err(error) = result {
            super::overlay_diagnostics::record("capture-policy-error", serde_json::json!({"label":label,"include":include,"error":error}));
            ok = false;
        }
    }
    if ok { include } else if include { set(app, false) } else { true }
}

pub(super) fn save(app: &AppHandle, mut saved: super::Saved, include: bool) -> Result<(), String> {
    let applied = set(app, include);
    saved.include_notch = applied && include;
    let result = super::save_preferences(app, &saved);
    // Don't leave an unsaved opt-in active. Report actual protection to both controls.
    let actual = if result.is_err() { set(app, false) } else { applied };
    let _ = app.state::<tauri::menu::CheckMenuItem<tauri::Wry>>().set_checked(actual);
    let _ = app.emit_to(super::PILL, "notch-capture", actual);
    result
}

#[test]
fn screenshot_setting_survives_saved_window_round_trip() {
    const KEY: &str = "M9R_TEST_CAPTURE_SETTINGS";
    if let Some(path) = std::env::var_os(KEY) {
        let saved = super::read_preferences(std::path::Path::new(&path));
        assert_eq!(saved.include_notch, std::env::var("M9R_TEST_EXPECTED").unwrap() == "true");
        assert_eq!(saved.cx, Some(123));
        return;
    }
    let path = std::env::temp_dir().join(format!("m9r-capture-{}.json", std::process::id()));
    for value in [None, Some(true), Some(false)] {
        let mut json = serde_json::json!({"cx":123});
        if let Some(flag) = value { json["include_notch"] = flag.into(); }
        let mut saved: super::Saved = serde_json::from_value(json).unwrap();
        saved.y = Some(50);
        super::write_preferences(&path, &saved).unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "owner_capture::screenshot_setting_survives_saved_window_round_trip"])
            .env(KEY, &path).env("M9R_TEST_EXPECTED", value.unwrap_or(false).to_string())
            .status().unwrap();
        assert!(status.success());
    }
    std::fs::remove_file(path).unwrap();
}

#[test]
fn screenshot_opt_in_round_trips_on_a_hidden_window() {
    unsafe {
        let hwnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_NOACTIVATE, w!("STATIC"), w!(""), WS_POPUP,
            0, 0, 1, 1, None, None, None, None).unwrap();
        for (include, expected, mark) in [(false, WDA_EXCLUDEFROMCAPTURE, 1), (true, WDA_NONE, 2), (false, WDA_EXCLUDEFROMCAPTURE, 1)] {
            apply(hwnd, include).unwrap();
            let mut affinity = 0;
            GetWindowDisplayAffinity(hwnd, &mut affinity).unwrap();
            assert_eq!(affinity, expected.0);
            assert_eq!(GetPropW(hwnd, w!("M9R.OwnerCapture")).0 as usize, mark);
        }
        DestroyWindow(hwnd).unwrap();
    }
}
