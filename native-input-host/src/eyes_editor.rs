use super::*;
use windows::Win32::{
    Foundation::{HWND, POINT},
    UI::WindowsAndMessaging::GetForegroundWindow,
};

pub(crate) fn read(element: &IUIAutomationElement) -> Option<String> {
    super::editor_text(element, 32768)
}
pub(crate) fn activate(element: &IUIAutomationElement, fallback: impl FnOnce()->Result<(),String>) -> Result<(),String> {
    unsafe {
        if let Ok(pattern)=element.GetCurrentPattern(UIA_InvokePatternId).and_then(|p|p.cast::<IUIAutomationInvokePattern>()) {
            return pattern.Invoke().map_err(|e|crate::eyes::plan_error("Invoke",e));
        }
    }
    fallback()
}
pub(crate) fn write(
    hwnd: HWND,
    x: i32,
    y: i32,
    key: &str,
    text: &str,
    navigation: bool,
    expected: Option<&str>,
) -> Result<(), String> {
    checked(hwnd, x, y, key, |element| unsafe {
        let err = |e| crate::eyes::plan_error("UIA editor",e);
        if navigation && !focus_within_foreground(hwnd, element) {
            return Err("address focus refused".into());
        }
        crate::eyes::waypoint::element(element,"type",0);
        let before = read(element);
        if expected.is_some() && before.as_deref() != expected {
            return Err("field changed".into());
        }
        let confirmed = || {
            for _ in 0..10 {
                std::thread::sleep(std::time::Duration::from_millis(15));
                if read(element).is_some_and(|v| {
                    if navigation {
                        return v == text
                            && element.CurrentHasKeyboardFocus().is_ok_and(|v| v.as_bool());
                    }
                    v.trim_end_matches(['\r', '\n']) == text
                        || (Some(&v) != before.as_ref()
                            && v.contains(text)
                            && !before.as_ref().is_some_and(|s| s.contains(text)))
                }) {
                    return true;
                }
            }
            false
        };
        if let Ok(pattern) = element
            .GetCurrentPattern(UIA_ValuePatternId)
            .and_then(|p| p.cast::<IUIAutomationValuePattern>())
        {
            if pattern.CurrentIsReadOnly().map_err(err)?.as_bool() {
                return Err("read only".into());
            }
            let sent = pattern.SetValue(&windows::core::BSTR::from(text)).is_ok();
            if confirmed() {
                return Ok(());
            }
            if read(element) != before || (sent && before.is_none()) {
                return Err("uncertain value change".into());
            }
        }
        if navigation || expected.is_some() {
            return Err("verified replacement unavailable".into());
        }
        if !focus_within_foreground(hwnd, element) {
            return Err("editor refused focus".into());
        }
        crate::win32::send_unicode_text(text, 0, || {
            GetForegroundWindow() == hwnd
                && element.CurrentHasKeyboardFocus().is_ok_and(|v| v.as_bool())
        })
        .map_err(|e| e.message)?;
        if confirmed() {
            Ok(())
        } else {
            Err("unverified text input; inspect before retry".into())
        }
    })
}

pub(crate) fn checked(
    hwnd: HWND,
    x: i32,
    y: i32,
    key: &str,
    apply: impl FnOnce(&IUIAutomationElement) -> Result<(), String>,
) -> Result<(), String> {
    let err = |e| crate::eyes::plan_error("UIA editor",e);
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(err)?;
        let _apartment = ComApartment;
        let automation = create_non_focusing_automation().map_err(err)?;
        let walker = automation.ControlViewWalker().map_err(err)?;
        let mut element = automation.ElementFromPoint(POINT { x, y }).map_err(|e|crate::eyes::plan_error("ElementFromPoint",e))?;
        for depth in 0..=64 {
            if element.CurrentIsPassword().map_err(err)?.as_bool() {
                return Err("protected field".into());
            }
            if element_runtime_id(&element).is_some_and(|v| json!(v).to_string() == key) {
                break;
            }
            if depth == 64 {
                return Err("editor moved".into());
            }
            element = walker.GetParentElement(&element).map_err(|e|crate::eyes::plan_error("GetParentElement",e))?;
        }
        if GetForegroundWindow() != hwnd || !element.CurrentIsEnabled().map_err(err)?.as_bool() {
            return Err("editor no longer active".into());
        }
        apply(&element)
    }
}
