use tauri::{AppHandle, Manager};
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
    for label in [super::PILL, super::SCREEN_GLOW] {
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
