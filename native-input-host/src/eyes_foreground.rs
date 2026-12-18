//! Passive accessibility events only. No WGC, input or provider calls on this path.
use super::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    OnceLock,
};
static RESCAN: AtomicBool = AtomicBool::new(true);
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};

// Search inside the verified HWND, letting the provider cross anonymous panes.
// Only Eyes consumes these relative paths. Stage action paths stay window-rooted.
pub(crate) fn visible_document(
    automation: &windows::Win32::UI::Accessibility::IUIAutomation,
    root: &windows::Win32::UI::Accessibility::IUIAutomationElement,
    cache: &windows::Win32::UI::Accessibility::IUIAutomationCacheRequest,
    budget: Option<Duration>,
) -> windows::core::Result<windows::Win32::UI::Accessibility::IUIAutomationElement> {
    use windows::core::Interface;
    use windows::Win32::{System::Variant::VARIANT, UI::Accessibility::*};
    unsafe {
        let client: IUIAutomation2 = automation.cast()?;
        client.SetTransactionTimeout(budget.unwrap_or(Duration::from_millis(350)).as_millis() as u32)?;
        let kind = automation.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_DocumentControlTypeId.0),
        )?;
        let visible = automation.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))?;
        let condition = automation.CreateAndCondition(&kind, &visible)?;
        root.FindFirstBuildCache(TreeScope_Descendants, &condition, cache)
    }
}

static WAKE: OnceLock<mpsc::SyncSender<()>> = OnceLock::new();
unsafe extern "system" fn event(
    _: HWINEVENTHOOK,
    kind: u32,
    hwnd: HWND,
    object: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    if kind != EVENT_SYSTEM_FOREGROUND {
        if hwnd.is_invalid()
            || object == OBJID_CURSOR.0
            || unsafe { GetAncestor(hwnd, GA_ROOT) } != unsafe { GetForegroundWindow() }
        {
            return;
        }
    }
    if kind != EVENT_OBJECT_FOCUS {
        RESCAN.store(true, Ordering::Release);
    }
    if let Some(tx) = WAKE.get() {
        let _ = tx.try_send(());
    }
}

fn focus_delta(last: &Value) -> Option<Value> {
    let hwnd = unsafe { GetForegroundWindow() };
    if last["window"]["windowId"] != (hwnd.0 as usize).to_string() {
        return None;
    }
    let key = crate::shell_accessibility::focused_runtime_key()?;
    let mut next = last.clone();
    let rows = next["controls"].as_array_mut()?;
    if !rows.iter().any(|r| r["key"] == key) {
        return None;
    }
    for row in rows {
        row["focus"] = json!(row["key"] == key);
    }
    Some(next)
}

fn snapshot() -> Value {
    unsafe {
        let hwnd = GetForegroundWindow();
        let mut pid = 0;
        let mut rect = RECT::default();
        let mut affinity = 0;
        if hwnd.is_invalid()
            || GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0
            || IsIconic(hwnd).as_bool()
            || GetWindowRect(hwnd, &mut rect).is_err()
        {
            return Value::Null;
        }
        if crate::native_screenshot::owner_capture_mode(hwnd) != 0
            || GetWindowDisplayAffinity(hwnd, &mut affinity).is_ok() && affinity != 0 {
            return json!({"excluded":true});
        }
        let mut title = [0u16; 128];
        let n = GetWindowTextW(hwnd, &mut title);
        let title = String::from_utf16_lossy(&title[..n as usize]);
        let controls = super::controls(hwnd.0 as usize, true);
        if GetForegroundWindow() != hwnd {
            // The foreground event queued the next scan. Don’t erase the last complete
            // window if the Notch gained focus while UIA was walking the document.
            return json!({"excluded":true});
        }
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
        json!({"screen":[GetSystemMetrics(SM_CXSCREEN),GetSystemMetrics(SM_CYSCREEN)],"window":{"windowId":(hwnd.0 as usize).to_string(),"pid":pid,"title":title,
          "bounds":[rect.left,rect.top,rect.right-rect.left,rect.bottom-rect.top]},"controls":controls})
    }
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let (tx, rx) = mpsc::sync_channel(1);
    WAKE.set(tx.clone())
        .map_err(|_| "duplicate foreground watcher")?;
    std::thread::spawn(|| {
        let mut s = String::new();
        let _ = std::io::stdin().read_line(&mut s);
        std::process::exit(0)
    });
    std::thread::spawn(move || {
        let mut last = None;
        while rx.recv().is_ok() {
            let next = if RESCAN.swap(false, Ordering::AcqRel) {
                snapshot()
            } else {
                last.as_ref().and_then(focus_delta).unwrap_or_else(snapshot)
            };
            if next["excluded"] == true { continue; }
            if last.as_ref() != Some(&next) {
                println!("{}", next);
                last = Some(next);
            }
            // A single queued refresh absorbs bursts. No timer wakes an idle watcher.
            std::thread::sleep(Duration::from_millis(60));
        }
    });
    unsafe {
        for (lo, hi) in [
            (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
            (EVENT_OBJECT_DESTROY, EVENT_OBJECT_FOCUS),
            (EVENT_OBJECT_STATECHANGE, EVENT_OBJECT_NAMECHANGE),
        ] {
            let hook = SetWinEventHook(
                lo,
                hi,
                None,
                Some(event),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );
            if hook.is_invalid() {
                return Err("accessibility event subscription failed".into());
            }
        }
        let _ = tx.try_send(());
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = DispatchMessageW(&msg);
        }
    }
    Ok(())
}
