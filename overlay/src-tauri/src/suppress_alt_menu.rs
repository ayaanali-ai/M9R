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
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, GWL_STYLE, SC_KEYMENU, STYLESTRUCT,
    WM_NCACTIVATE, WM_NCPAINT, WM_STYLECHANGING, WM_SYSCOMMAND, WM_SYSKEYDOWN, WS_CAPTION, WS_EX_APPWINDOW,
    WS_EX_TOOLWINDOW, WS_EX_WINDOWEDGE,
};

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
    unsafe {
        if !SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, 0).as_bool() {
            eprintln!("M9R: could not install the Notch frame and Alt handler");
            return;
        }
        // Apply the same rules to the initial window before it becomes visible.
        for index in [GWL_STYLE, GWL_EXSTYLE] {
            SetWindowLongPtrW(hwnd, index, GetWindowLongPtrW(hwnd, index));
        }
    }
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
    if eat || msg == WM_NCPAINT {
        return LRESULT(0);
    }
    // Clearing the hover clip can also request a caption redraw on deactivation.
    // -1 keeps Tao's activation handling but tells DefWindowProc to skip painting.
    let lparam = if msg == WM_NCACTIVATE { LPARAM(-1) } else { lparam };
    // Tao rewrites both styles before SWP_FRAMECHANGED on hover and focus.
    // A rectangular region exposed the resulting caption through the shoulders.
    // Filter only this frameless HWND. Preserve activation and layered input flags.
    if msg == WM_STYLECHANGING && lparam.0 != 0 {
        // SAFETY: Windows supplies a writable STYLESTRUCT during this message.
        let style = unsafe { &mut (*(lparam.0 as *mut STYLESTRUCT)).styleNew };
        if wparam.0 as i32 == GWL_STYLE.0 {
            *style &= !WS_CAPTION.0;
        } else if wparam.0 as i32 == GWL_EXSTYLE.0 {
            *style = (*style | WS_EX_TOOLWINDOW.0) & !(WS_EX_APPWINDOW | WS_EX_WINDOWEDGE).0;
        }
    }
    // SAFETY: called from inside the window's own message dispatch with a live hwnd/msg/wparam/
    // lparam; DefSubclassProc forwards to whatever is currently next in the subclass chain
    // (WebView2's handler, or the original WndProc if none), never a pointer we cached ourselves.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

#[test]
fn notch_frame_stays_captionless_after_hover_focus_and_resize() {
    use windows::{core::w, Win32::UI::WindowsAndMessaging::*};
    // An isolated, never-shown HWND. Replay the full style writes made by
    // Tao's apply_diff without touching a running overlay or activating apps.
    unsafe {
        let base = WS_CAPTION | WS_CLIPSIBLINGS | WS_SYSMENU;
        let hwnd = CreateWindowExW(WS_EX_WINDOWEDGE, w!("STATIC"), w!(""), base,
            0, 0, 720, 432, None, None, None, None).unwrap();
        struct Hidden(HWND);
        impl Drop for Hidden {
            fn drop(&mut self) { unsafe { DestroyWindow(self.0).unwrap(); } }
        }
        let mut paint = 123isize;
        let _window = Hidden(hwnd);
        // Keep activation flowing to the next handler without letting it repaint
        // a system caption when the pointer leaves and the region is removed.
        unsafe extern "system" fn trace(
            hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM, _: usize, data: usize,
        ) -> LRESULT {
            if msg == WM_NCACTIVATE {
                unsafe { *(data as *mut isize) = l.0; }
            }
            unsafe { DefSubclassProc(hwnd, msg, w, l) }
        }
        assert!(SetWindowSubclass(hwnd, Some(trace), 1, (&raw mut paint) as usize).as_bool());
        super::suppress_alt_menu::install(hwnd);
        for flags in [WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED,
                      WS_EX_NOACTIVATE, WINDOW_EX_STYLE(0), WS_EX_NOACTIVATE] {
            SetWindowLongPtrW(hwnd, GWL_STYLE, base.0 as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (WS_EX_WINDOWEDGE | flags).0 as isize);
            SetWindowPos(hwnd, None, 0, 0, 704, 432, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED).unwrap();
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
            assert_eq!(style & WS_CAPTION.0, 0, "native caption restored by frame change");
            assert_eq!(style & WS_CLIPSIBLINGS.0, WS_CLIPSIBLINGS.0);
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            assert_eq!(ex & (WS_EX_TOOLWINDOW | WS_EX_APPWINDOW | WS_EX_WINDOWEDGE).0, WS_EX_TOOLWINDOW.0);
            assert_eq!(ex & (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED).0, flags.0);
            paint = 123;
            SendMessageW(hwnd, WM_NCACTIVATE, Some(WPARAM((flags.0 == 0) as usize)), Some(LPARAM(0)));
            assert_eq!(paint, -1, "activation requested native frame painting");
        }
    }
}
