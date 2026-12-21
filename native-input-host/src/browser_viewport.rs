//! Keep the real control-view paths so later rooted dispatch can verify identity.
use super::*;
use std::{sync::{atomic::{AtomicBool,Ordering},mpsc},time::Duration};
use windows::Win32::{Foundation::RECT,UI::WindowsAndMessaging::GetWindowRect};

pub(super) fn cache(client:&IUIAutomation)->windows::core::Result<IUIAutomationCacheRequest>{
    let request=build_structure_cache_request(client,true)?;
    unsafe {
        request.AddProperty(UIA_IsPasswordPropertyId)?;
        request.AddProperty(UIA_ValueIsReadOnlyPropertyId)?;
        request.AddPattern(UIA_ValuePatternId)?;
        request.AddPattern(UIA_InvokePatternId)?;
    }
    Ok(request)
}

pub(super) fn bounds(hwnd: HWND) -> Result<RECT,String> {
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd,&mut rect) }.map_err(|e|crate::eyes::plan_error("GetWindowRect",e))?;
    Ok(rect)
}

pub(super) fn intersects(view: RECT, rect: RECT) -> bool {
    rect.left < view.right && rect.top < view.bottom && rect.right > view.left && rect.bottom > view.top
}
pub(super) fn interactive(role:&str) -> bool {
    matches!(role,"button"|"edit"|"document"|"combo box"|"combobox"|"hyperlink"|"link"|"slider"|
        "check box"|"radio button"|"tab"|"tab item"|"menu item"|"list item"|"tree item"|"split button")
}

// A provider may block inside a single COM transaction. Return partial coverage even then.
// Never accumulate waiting work behind a stalled provider.
static BUSY: AtomicBool = AtomicBool::new(false);
pub(super) fn collect(value:&Value) -> Result<Value,String> {
    let budget=value["maxDurationMs"].as_u64().unwrap_or(500).clamp(10,550);
    let partial=|| Ok(json!({"scope":"window","rooted":false,"windowId":value["windowId"],
        "status":"partial","elements":[],"truncated":true,"budgetExceeded":true}));
    if BUSY.swap(true,Ordering::AcqRel){return partial();}
    let (tx,rx)=mpsc::sync_channel(1);
    let mut request=value.clone();
    request["maxDurationMs"]=json!(budget.saturating_sub(65).max(10));
    request["maxElements"]=json!(request["maxElements"].as_u64().unwrap_or(144).min(144));
    std::thread::spawn(move || {
        struct Release;
        impl Drop for Release { fn drop(&mut self){ BUSY.store(false,Ordering::Release); } }
        let _release=Release;
        let _=tx.send(window_structure_from(&request,false));
    });
    rx.recv_timeout(Duration::from_millis(budget)).unwrap_or_else(|_|partial())
}
