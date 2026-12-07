// Detects "Ctrl+Alt held, nothing else" as the dictation hold-to-talk hotkey.
//
// Win32's RegisterHotKey -- what tauri-plugin-global-shortcut wraps -- requires a non-modifier
// virtual key; it cannot register a modifier-only chord like Ctrl+Alt on its own (confirmed
// against the crate's `Shortcut` API, which always takes a `Code`). The only way to observe a
// bare-modifier combo system-wide is a WH_KEYBOARD_LL low-level keyboard hook that watches raw
// key state directly, so that is what this module does, reporting through the same
// `report_hold_to_talk` path the old plugin-based handler used.
//
// A low-level hook's callback only fires while the thread that installed it is pumping messages,
// so this owns a dedicated thread for the lifetime of the app (same shape as native_dictation.rs's
// recognizer thread) running a plain GetMessageW loop after SetWindowsHookExW.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::AppHandle;
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_LCONTROL, VK_LMENU, VK_RCONTROL, VK_RMENU,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage,
    UnhookWindowsHookEx, HC_ACTION, KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP,
    WM_SYSKEYDOWN, WM_SYSKEYUP,
};

use crate::{report_hold_to_talk, HoldToTalkState};

static CTRL_DOWN: AtomicBool = AtomicBool::new(false);
static ALT_DOWN: AtomicBool = AtomicBool::new(false);
/// Count, not a flag: multiple non-modifier keys can be down at once (e.g. a fumbled chord), and
/// "no other key held" must mean none of them, not just the last one released.
static OTHER_KEYS_DOWN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
/// The hook's own instantaneous reading of "Ctrl+Alt, nothing else" -- not what gets reported to
/// the frontend. Live-tested 2026-10-31: on at least one real setup, the raw signal for a single
/// physical hold flaps true/false several times a second for its entire duration (keyboard/driver
/// chatter, or a remote-input path that resyncs modifier state periodically rather than holding it
/// continuously) instead of staying steady. Reporting it straight through made every hold look like
/// a rapid burst of presses and releases, so dictation start/stopped too fast to ever capture
/// speech. The debounce poller below turns this raw signal into one clean press-and-hold.
static RAW_PRESSED: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle> = OnceLock::new();
static STATE: OnceLock<Mutex<HoldToTalkState>> = OnceLock::new();
/// How long the raw signal must sit released before a hold is treated as actually let go. Must
/// comfortably exceed the chatter gaps actually observed (up to ~200ms) without making a real
/// release feel laggy.
const DEBOUNCE: Duration = Duration::from_millis(250);

/// Starts the dedicated hook thread. Call once, at app setup.
pub fn spawn(app: AppHandle) {
    if APP.set(app).is_err() {
        eprintln!("M9R: ctrl+alt hold-to-talk hook already started");
        return;
    }
    let _ = STATE.set(Mutex::new(HoldToTalkState::default()));
    std::thread::spawn(|| {
        // SAFETY: hmod=None and threadid=0 install a global low-level keyboard hook, which is the
        // documented form for WH_KEYBOARD_LL; the hinstance argument is ignored for this hook type.
        let hook = match unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), None, 0) } {
            Ok(hook) => hook,
            Err(e) => {
                eprintln!("M9R: could not install the Ctrl+Alt hold-to-talk keyboard hook ({e})");
                return;
            }
        };
        eprintln!("M9R: Ctrl+Alt hold-to-talk hook installed");
        // Low-level hooks are delivered through this thread's message queue; without pumping it,
        // the callback below never fires. This loop runs for the lifetime of the app.
        let mut msg = MSG::default();
        // SAFETY: standard message pump; hwnd=None means "any window or thread message owned by
        // this thread," which is exactly what a hook-only thread needs.
        while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        // SAFETY: hook was installed by this same call above and never shared across threads.
        let _ = unsafe { UnhookWindowsHookEx(hook) };
    });
    std::thread::spawn(debounce_loop);
}

/// Turns the hook's raw, possibly-chattering signal into one clean press-and-hold: committing
/// Pressed the instant the raw signal goes true, but holding off on Released until it has stayed
/// false for the full debounce window, so brief chatter mid-hold never reads as a release.
fn debounce_loop() {
    let mut stable = false;
    let mut last_true_at = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(40));
        reconcile_other_keys();
        let raw = RAW_PRESSED.load(Ordering::SeqCst);
        if raw {
            last_true_at = Instant::now();
            if !stable {
                stable = true;
                if let (Some(app), Some(state)) = (APP.get(), STATE.get()) {
                    report_hold_to_talk(app, state, true);
                }
            }
        } else if stable && last_true_at.elapsed() >= DEBOUNCE {
            stable = false;
            if let (Some(app), Some(state)) = (APP.get(), STATE.get()) {
                report_hold_to_talk(app, state, false);
            }
        }
    }
}

/// Confirmed live 2026-11-22: a real key-up can go missing from the hook's own event stream
/// entirely (observed losing the key-up for a plain letter key while typing elsewhere), which
/// otherwise wedges OTHER_KEYS_DOWN above zero forever -- permanently disabling the hold-to-talk
/// hotkey for the rest of the process's life, however cleanly Ctrl+Alt is pressed afterward,
/// since nothing besides a matching key-up ever decrements the counter. GetAsyncKeyState reads
/// each key's CURRENT hardware state directly from the OS rather than replaying our own event
/// log, so it can't inherit that drift: if it finds nothing but Ctrl/Alt actually held down right
/// now, any stuck non-zero count is corrected back to the truth.
fn reconcile_other_keys() {
    if OTHER_KEYS_DOWN.load(Ordering::SeqCst) == 0 {
        return;
    }
    let is_ctrl_or_alt = |vk: i32| {
        vk == VK_LCONTROL.0 as i32
            || vk == VK_RCONTROL.0 as i32
            || vk == VK_LMENU.0 as i32
            || vk == VK_RMENU.0 as i32
    };
    // SAFETY: GetAsyncKeyState takes a plain virtual-key code and reads global keyboard state; it
    // has no preconditions beyond being called from any thread, which this is.
    let other_actually_down = (1..=254)
        .filter(|&vk| !is_ctrl_or_alt(vk))
        .any(|vk| unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000 != 0);
    if !other_actually_down {
        OTHER_KEYS_DOWN.store(0, Ordering::SeqCst);
    }
}

unsafe extern "system" fn hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: lparam points to a valid KBDLLHOOKSTRUCT for the duration of this call, per the
        // WH_KEYBOARD_LL contract.
        let info = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let vk = info.vkCode;
        let down = matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
        let up = matches!(wparam.0 as u32, WM_KEYUP | WM_SYSKEYUP);
        if down || up {
            match vk {
                v if v == VK_LCONTROL.0 as u32 || v == VK_RCONTROL.0 as u32 => {
                    CTRL_DOWN.store(down, Ordering::SeqCst)
                }
                v if v == VK_LMENU.0 as u32 || v == VK_RMENU.0 as u32 => {
                    ALT_DOWN.store(down, Ordering::SeqCst)
                }
                _ => {
                    if down {
                        OTHER_KEYS_DOWN.fetch_add(1, Ordering::SeqCst);
                    } else {
                        // Never go negative: a key held before the hook was installed would
                        // otherwise report a key-up with no matching key-down.
                        let _ =
                            OTHER_KEYS_DOWN.try_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
                                Some(n.saturating_sub(1))
                            });
                    }
                }
            }
            let pressed = CTRL_DOWN.load(Ordering::SeqCst)
                && ALT_DOWN.load(Ordering::SeqCst)
                && OTHER_KEYS_DOWN.load(Ordering::SeqCst) == 0;
            RAW_PRESSED.store(pressed, Ordering::SeqCst);
            if std::env::var("M9R_DEBUG").as_deref() == Ok("1") {
                eprintln!(
                    "M9R: raw key vk={vk:#x} down={down} ctrl={} alt={} other={} -> pressed={pressed}",
                    CTRL_DOWN.load(Ordering::SeqCst),
                    ALT_DOWN.load(Ordering::SeqCst),
                    OTHER_KEYS_DOWN.load(Ordering::SeqCst)
                );
            }
        }
    }
    // Always pass the event on -- this hook only observes, it never consumes a keystroke.
    // SAFETY: hhk=None is valid for a hook chain installed with SetWindowsHookExW threadid=0.
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
