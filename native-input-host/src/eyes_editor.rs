use super::*;
use windows::Win32::UI::Accessibility::{TreeScope_Descendants,UIA_DocumentControlTypeId};
use windows::Win32::{
    Foundation::{HWND, POINT},
    UI::WindowsAndMessaging::GetForegroundWindow,
};

fn lf(v:&str)->String{v.replace("\r\n","\n").replace('\r',"\n")}
fn matches_text(v:&str,text:&str)->bool {
    let (actual,wanted)=(lf(v),lf(text));
    actual==wanted || actual.strip_suffix('\n')==Some(wanted.as_str())
}
pub(super) fn has_selection(el:&IUIAutomationElement)->Option<bool>{
    use windows::Win32::UI::Accessibility::{IUIAutomationTextPattern,UIA_TextPatternId};
    unsafe {
        let ranges=el.GetCurrentPattern(UIA_TextPatternId).ok()?.cast::<IUIAutomationTextPattern>().ok()?.GetSelection().ok()?;
        Some(ranges.Length().ok()?==1 && !ranges.GetElement(0).ok()?.GetText(1).ok()?.is_empty())
    }
}
#[test]
fn multiline_editor_evidence(){
    assert!(matches_text("one\rtwo\r","one\r\ntwo"));
    assert!(matches_text("one\r\ntwo","one\ntwo"));
    assert!(!matches_text("one\rtwo","one\ntwo!"));
}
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
                    matches_text(&v,text)
                        || (Some(&v) != before.as_ref()
                            && lf(&v).contains(&lf(text))
                            && !before.as_ref().is_some_and(|s| lf(s).contains(&lf(text))))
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
        if GetForegroundWindow()!=hwnd || !focus_within_foreground(hwnd, element) {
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
        if GetForegroundWindow()!=hwnd {
            // Covered editors must be resolved under the authenticated HWND, never by screen point.
            let root=automation.ElementFromHandle(hwnd).map_err(err)?;
            for ty in [UIA_DocumentControlTypeId,UIA_EditControlTypeId,UIA_ComboBoxControlTypeId] {
                let cond=automation.CreatePropertyCondition(UIA_ControlTypePropertyId,
                    &windows::Win32::System::Variant::VARIANT::from(ty.0)).map_err(err)?;
                let rows=root.FindAll(TreeScope_Descendants,&cond).map_err(err)?;
                for i in 0..rows.Length().map_err(err)?.min(256){
                    let el=rows.GetElement(i).map_err(err)?;
                    if element_runtime_id(&el).is_some_and(|v| json!(v).to_string()==key)
                        && el.CurrentIsEnabled().map_err(err)?.as_bool() && !el.CurrentIsPassword().map_err(err)?.as_bool(){
                        return apply(&el);
                    }
                }
            }
            return Err("covered editor identity changed".into());
        }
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
        if !element.CurrentIsEnabled().map_err(err)?.as_bool() {
            return Err("editor no longer active".into());
        }
        apply(&element)
    }
}
