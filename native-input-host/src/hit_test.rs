//! UIA can see the notch WebView even with HTTRANSPARENT. Anchor to Win32.
use super::*;
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor,GetWindowThreadProcessId,WindowFromPoint,GA_ROOT};
use crate::native_screenshot::owner_capture_mode;

fn trusted(expected:HWND,root:HWND,marked:usize,pid:u32,owner:u32)->bool{
    marked==0 && root==expected && pid!=0 && pid==owner
}

pub(super) fn underlying(client:&IUIAutomation,p:POINT,expected:HWND)->Result<IUIAutomationElement,String>{
    let err=|e|crate::eyes::plan_error("UIA hit test",e);
    unsafe{
        if expected.0.is_null() || owner_capture_mode(expected)!=0 || GetAncestor(WindowFromPoint(p),GA_ROOT)!=expected{
            return Err("input window changed or private".into());
        }
        let mut pid=0;
        GetWindowThreadProcessId(expected,Some(&mut pid));
        let walker=client.RawViewWalker().map_err(err)?;
        let hit=client.ElementFromPoint(p).map_err(err)?;
        let mut ancestor=hit.clone();
        for _ in 0..64{
            if let Ok(hwnd)=ancestor.CurrentNativeWindowHandle(){
                if !hwnd.0.is_null(){
                    if trusted(expected,GetAncestor(hwnd,GA_ROOT),owner_capture_mode(hwnd),hit.CurrentProcessId().unwrap_or(0) as u32,pid){return Ok(hit);}
                    break;
                }
            }
            let Ok(parent)=walker.GetParentElement(&ancestor) else{break};
            ancestor=parent;
        }
        // WebView2 may expose a zero-HWND leaf under a different provider PID.
        let mut el=client.ElementFromHandle(expected).map_err(err)?;
        let mut left=384;
        'depth: for _ in 0..64{
            let mut child=walker.GetFirstChildElement(&el);
            while let Ok(next)=child{
                if left==0{return Err("underlying control ambiguous".into());}
                left-=1;
                if next.CurrentProcessId().ok()==Some(pid as i32) &&
                    next.CurrentNativeWindowHandle().is_ok_and(|h|h.0.is_null() || (GetAncestor(h,GA_ROOT)==expected && owner_capture_mode(h)==0)) &&
                    next.CurrentBoundingRectangle().is_ok_and(|b|b.left<=p.x && p.x<b.right && b.top<=p.y && p.y<b.bottom){
                    el=next;
                    continue 'depth;
                }
                child=walker.GetNextSiblingElement(&next);
            }
            return Ok(el);
        }
        Err("underlying control too deep".into())
    }
}

#[test]
fn cut7_overlay_hwnd_or_webview_pid_is_never_trusted(){
    let app=HWND(10 as _);
    assert!(trusted(app,app,0,11,11));
    assert!(!trusted(app,app,1,11,11));
    assert!(!trusted(app,app,2,11,11));
    assert!(!trusted(app,app,0,15672,11));
    assert!(!trusted(app,HWND(20 as _),0,11,11));
}
