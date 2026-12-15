use super::{range_edge, create_non_focusing_automation, editor_caret_point, text_range_point};
use serde_json::{json, Value};
use windows::{core::Interface, Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::ClientToScreen,
    UI::{Accessibility::{IUIAutomationTextPattern, UIA_TextPatternId, TextPatternRangeEndpoint_Start as Start, TextPatternRangeEndpoint_End as End, TextUnit_Character},
        WindowsAndMessaging::{GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, IsChild, GUITHREADINFO}},
}};

fn midpoint(rect: RECT, origin: POINT) -> Option<Value> {
    (rect.bottom > rect.top && rect.right >= rect.left).then(|| json!({
        "x": i64::from(origin.x) + i64::from(rect.right),
        "y": i64::from(origin.y) + (i64::from(rect.top) + i64::from(rect.bottom)) / 2
    }))
}

pub(super) fn range_x(left: f64, width: f64, preceding_glyph: bool) -> f64 {
    if preceding_glyph { left + width } else { left }
}

#[test]
fn caret_rect_preceding_glyph_uses_physical_right_edge() {
    assert_eq!(range_x(-320.5, 10.25, true), -310.25);
    assert_eq!(range_x(122.0, 0.0, false), 122.0);
}

fn accessible_point(range: Option<Value>, bounds: impl FnOnce() -> Option<RECT>) -> Option<Value> {
    range.or_else(|| midpoint(bounds()?, POINT::default()))
}

// Only geometry leaves the helper. Never focus the element or read its text.
pub fn point(target: HWND) -> Option<Value> {
    unsafe {
        let belongs = |w: HWND| w == target || IsChild(target, w).as_bool();
        let thread = GetWindowThreadProcessId(target, None);
        if thread == 0 { return None; }
        let mut info = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        if GetGUIThreadInfo(thread, &mut info).is_ok() && belongs(info.hwndCaret) {
            // rcCaret is in the target's logical client units, not the observer's DPI space.
            #[link(name = "user32")]
            extern "system" {
                fn GetWindowDpiAwarenessContext(hwnd: HWND) -> isize;
                fn SetThreadDpiAwarenessContext(context: isize) -> isize;
                fn LogicalToPhysicalPointForPerMonitorDPI(hwnd: HWND, point: *mut POINT) -> i32;
            }
            let old = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(info.hwndCaret));
            let mut origin = POINT { x: info.rcCaret.right, y: info.rcCaret.top.saturating_add(info.rcCaret.bottom.saturating_sub(info.rcCaret.top) / 2) };
            let mapped = old != 0 && info.rcCaret.bottom > info.rcCaret.top
                && ClientToScreen(info.hwndCaret, &mut origin).as_bool()
                && LogicalToPhysicalPointForPerMonitorDPI(info.hwndCaret, &mut origin) != 0;
            if old != 0 { SetThreadDpiAwarenessContext(old); }
            if mapped { return Some(json!({"x":origin.x,"y":origin.y,"source":"win32"})); }
        }
        let automation = create_non_focusing_automation().ok()?;
        let field = if GetForegroundWindow() == target {
            automation.GetFocusedElement().ok()?
        } else {
            // WM_CHAR can reach Notepad while another process owns desktop focus.
            let edit = crate::win32::find_edit_child_window(target.0 as usize).ok()??;
            let hwnd = HWND(edit as _);
            if !belongs(hwnd) { return None; }
            automation.ElementFromHandle(hwnd).ok()?
        };
        let walker = automation.RawViewWalker().ok()?;
        let mut node = field.clone();
        for _ in 0..32 {
            if node.CurrentNativeWindowHandle().is_ok_and(belongs) {
                let mut source = "uia-caret";
                let mut selection = || {
                    source = "uia-selection";
                    let pattern = field.GetCurrentPattern(UIA_TextPatternId).ok()?.cast::<IUIAutomationTextPattern>().ok()?;
                    let range = pattern.GetSelection().ok()?.GetElement(0).ok()?;
                    if let Some(p) = text_range_point(&field, &range) { return Some(p); }
                    // Move a cloned endpoint only. Never change the user's selection.
                    if range.CompareEndpoints(Start, &range, End).ok()? != 0 { return None; }
                    let glyph = range.Clone().ok()?;
                    if glyph.MoveEndpointByUnit(Start, TextUnit_Character, -1).ok()? != -1 { return None; }
                    source = "preceding-glyph";
                    range_edge(&field, &glyph, true)
                };
                let range = editor_caret_point(&field).or_else(&mut selection);
                if range.is_none() { source = "element-bounds"; }
                let mut p = accessible_point(range, || field.CurrentBoundingRectangle().ok())?;
                p["source"] = json!(source);
                return Some(p);
            }
            node = walker.GetParentElement(&node).ok()?;
        }
        None
    }
}

#[test]
fn caret_rect_accepts_zero_width_and_negative_monitor_origins() {
    let r = RECT { left: 30, right: 30, top: 10, bottom: 28 };
    assert_eq!(midpoint(r, POINT { x: -900, y: 40 }), Some(json!({"x":-870,"y":59})));
    assert_eq!(midpoint(RECT::default(), POINT::default()), None);
}

#[test]
fn caret_rect_falls_back_to_focused_bounds_only_without_a_text_range() {
    let bounds = RECT { left: -500, top: 30, right: -320, bottom: 70 };
    assert_eq!(accessible_point(None, || Some(bounds)), Some(json!({"x":-320,"y":50})));
    let range = Some(json!({"x":-411,"y":42}));
    assert_eq!(accessible_point(range.clone(), || panic!("unnecessary field query")), range);
}
