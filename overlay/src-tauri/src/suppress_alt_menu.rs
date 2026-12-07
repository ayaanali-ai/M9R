// Clicking into the composer's text field grants the pill window real OS keyboard focus (see
// pill_set_focus in main.rs, invoked by composer.ts's input pointerdown handler) so typing
// actually reaches it. Once it is a real focused top-level window, Windows' default WndProc
// treats a bare Alt press -- half of the Ctrl+Alt hold-to-talk chord -- as SC_KEYMENU, the
// classic "invoke the (nonexistent) system menu" accelerator, and enters its own modal
// menu-tracking loop on this window's UI thread. That loop owns the thread's message pump until
// Alt is released (or Escape pressed), which freezes the webview's JS -- including Tauri's event
// delivery for hold-to-talk -- for as long as the user holds the chord. ctrl_alt_hold.rs's
// keyboard hook runs on its own dedicated thread and keeps reporting press/release just fine,
// which is why a live debug log always showed a clean transition pair with nothing wrong in the
// hook itself: the freeze is entirely on the pill's own UI thread, downstream of the hook.
// Confirmed live 2026-11-22: the hotkey only breaks after clicking into the composer -- the one
// interaction that calls pill_set_focus(true) -- matching this exactly.
//
// This uses Comctl32's SetWindowSubclass/DefSubclassProc, NOT raw SetWindowLongPtrW(GWLP_WNDPROC)
// replacement. Tauri's WebView2 host already subclasses this same HWND, and WebView2 is known to
// re-subclass it again later in its own lifecycle (first paint, focus transitions, GPU process
// events) -- not just once at creation. A raw GWLP_WNDPROC swap caches "the previous proc" ONCE
// at install time; if WebView2 re-subclasses afterward, that cached pointer goes stale and our
// fallback silently drops WebView2 out of its own chain, which can livelock its message handling
// some time after launch -- a plausible cause of the daily "Not Responding" freeze reported
// 2026-11-23 (fine at launch, breaks a few minutes in). SetWindowSubclass is Microsoft's
// documented mechanism for exactly this: any number of independent subclassers can coexist on
// one window regardless of install order, because each one calls DefSubclassProc to reach
// whatever is CURRENTLY next in the chain, never a cached pointer.
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{SC_KEYMENU, WM_SYSCOMMAND, WM_SYSKEYDOWN};

/// VK_MENU -- the Alt key. Not worth pulling in the whole keyboard-and-mouse constant set for one value.
const VK_MENU: usize = 0x12;

/// Arbitrary, just needs to be unique among this window's subclasses (we only ever install one).
const SUBCLASS_ID: usize = 0xA17_BEA7;

/// Subclasses the pill window so a bare Alt press never arms Windows' own system-menu mode on it.
/// Call once, right after the pill window is created. Safe to coexist with WebView2's own
/// subclassing of the same HWND, installed in either order, including WebView2 re-subclassing
/// later -- see the module comment above.
pub fn install(hwnd: HWND) {
    // SAFETY: hwnd is the pill's own top-level window, valid for the app's lifetime; subclass_proc
    // below has the exact SUBCLASSPROC signature SetWindowSubclass requires.
    let _ = unsafe { SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, 0) };
}

unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    _ref_data: usize,
) -> LRESULT {
    // The low 4 bits of a WM_SYSCOMMAND wparam are reserved for the system; masking them off is
    // the documented way to compare against SC_* constants.
    let eat = (msg == WM_SYSCOMMAND && (wparam.0 as u32 & 0xFFF0) == SC_KEYMENU)
        || (msg == WM_SYSKEYDOWN && wparam.0 == VK_MENU);
    if eat {
        return LRESULT(0);
    }
    // SAFETY: called from inside the window's own message dispatch with a live hwnd/msg/wparam/
    // lparam; DefSubclassProc forwards to whatever is currently next in the subclass chain
    // (WebView2's handler, or the original WndProc if none), never a pointer we cached ourselves.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}
