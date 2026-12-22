use super::*;
use windows::core::Interface;
use windows::Win32::UI::Accessibility::*;

pub(super) fn confirm_address(url:&str,read:impl Fn()->Option<String>,enter:impl FnOnce()->Result<(),String>)->Result<(),String>{
    for _ in 0..20 {
        if read().is_some_and(|s|s.trim_end_matches(' ')==url){return enter();}
        std::thread::sleep(Duration::from_millis(12));
    }
    Err("navigation cancelled: omnibox readback differs from requested URL; Enter withheld".into())
}

pub(super) fn navigate_omnibox(hwnd: HWND,pid:u32,url:&str,epoch:u64)->Result<(),String>{
    let ready=|| focus(hwnd,pid).is_some() && crate::win32::physical_input_epoch().ok()==Some(epoch);
    let chord=|keys:&[&str]| {
        if !ready(){return Err("browser lost focus or owner input".to_string());}
        crate::win32::send_key_combo(&crate::win32::key_specs_for_names(keys)?).map_err(|e|e.message)
    };
    let client=crate::shell_accessibility::create_non_focusing_automation().map_err(|e|plan_error("omnibox UIA",e))?;
    chord(&["Ctrl","L"])?;
    for _ in 0..24 {
        if !ready(){return Err("navigation interrupted after Ctrl+L".into());}
        if let Ok(el)=unsafe{client.GetFocusedElement()}{
            let class=unsafe{el.CurrentClassName()}.unwrap_or_default().to_string();
            let focused=||ready() && unsafe{el.CurrentHasKeyboardFocus()}.is_ok_and(|b|b.as_bool());
            if matches!(class.as_str(),"Chrome_OmniboxView"|"OmniboxViewViews") && focused(){
                let pattern=unsafe{el.GetCurrentPattern(UIA_ValuePatternId)}
                    .and_then(|p|p.cast::<IUIAutomationValuePattern>()).map_err(|e|plan_error("omnibox value",e))?;
                waypoint::element(&el,"type",0);
                // A final space suppresses inline completion. Never retry a partial write.
                if !focused(){return Err("omnibox lost focus".into());}
                crate::win32::send_unicode_text(&format!("{url} "),0,ready).map_err(|e|e.message)?;
                confirm_address(url,||{
                    let value=unsafe{pattern.CurrentValue()}.ok()?.to_string();
                    focused().then_some(value)
                },||chord(&["Enter"]))?;
                // Do not transfer focus to a competing browser until the browser consumes Enter.
                for _ in 0..20 {
                    if !unsafe{el.CurrentHasKeyboardFocus()}.is_ok_and(|b|b.as_bool()){return Ok(());}
                    std::thread::sleep(Duration::from_millis(12));
                }
                // Chromium can retain address focus through a real navigation.
                // The receiving document, not blur, proves the destination.
                return Ok(());
            }
        }
        std::thread::sleep(Duration::from_millis(12));
    }
    Err("navigation cancelled: browser address focus did not settle".into())
}
