#[test]
fn equivalent_browser_urls_submit_once_without_accepting_lookalikes(){
    let requested="https://example.org";
    let sent=std::cell::Cell::new(0);
    for read in ["https://example.org.evil/", "http://example.org/", "https://example.org/?q=1","https://example.org@evil.org/","https://EXAMPLE.org:443/ "] {
        let result=confirm_address(requested,||Some(read.into()),||{sent.set(sent.get()+1);Ok(())});
        assert_eq!(result.is_ok(),read.ends_with(' '));
    }
    assert_eq!(sent.get(),1);
}
use super::*;
use windows::core::Interface;
use windows::Win32::UI::Accessibility::*;

// Only normalize scheme/host casing, the default port and the empty root path.
// Never equate a partial write, another origin or a changed path/query.
pub(super) fn same_destination(expected:&str,actual:&str)->bool{
    fn parts(url:&str)->Option<(bool,&str,&str)>{
        let (scheme,rest)=url.split_once("://")?;
        let tls=scheme.eq_ignore_ascii_case("https");
        if !tls && !scheme.eq_ignore_ascii_case("http"){return None;}
        let end=rest.find(['/', '?', '#']).unwrap_or(rest.len());
        let (authority,tail)=rest.split_at(end);
        let host=authority.strip_suffix(if tls {":443"}else{":80"}).unwrap_or(authority);
        if host.is_empty()||!host.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'.'|b'-')){return None;}
        Some((tls,host,if tail.is_empty(){"/"}else{tail}))
    }
    expected==actual || matches!((parts(expected),parts(actual)),(Some((a,b,c)),Some((x,y,z))) if a==x&&b.eq_ignore_ascii_case(y)&&c==z)
}
pub(super) fn confirm_address(url:&str,read:impl Fn()->Option<String>,enter:impl FnOnce()->Result<(),String>)->Result<(),String>{
    for _ in 0..20 {
        if read().is_some_and(|s|same_destination(url,s.trim_end_matches(' '))){return enter();}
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
