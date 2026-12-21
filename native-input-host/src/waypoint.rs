//! The input thread never waits for the cursor process. The completion follows all
//! submitted points on the same stdout writer. A congested pipe drops motion only.
use super::*;
use std::cell::RefCell;
use windows::Win32::UI::Accessibility::IUIAutomationElement;

thread_local! {
    static OUTPUT: RefCell<Option<mpsc::SyncSender<Value>>> = const { RefCell::new(None) };
    static LOCAL: RefCell<Option<Value>> = const { RefCell::new(None) };
}

pub(super) fn start(){
    let (tx,rx)=mpsc::sync_channel::<Value>(128);
    std::thread::spawn(move||{
        use std::io::Write;
        for message in rx {
            if writeln!(std::io::stdout(),"{message}").is_err(){break;}
        }
    });
    OUTPUT.set(Some(tx));
}
pub(super) fn complete(message:Value){
    OUTPUT.with_borrow(|out|if let Some(tx)=out {let _=tx.send(message);});
}
pub(super) fn local()->Option<Value>{LOCAL.take()}

fn send(message:Value){
    OUTPUT.with_borrow(|out|if let Some(tx)=out {let _=tx.try_send(message);}
        else if message["action"]=="reflex" {LOCAL.set(Some(message));});
}
fn target(r:RECT,action:&str,lines:i32)->Option<Value>{
    let (w,h)=(r.right.checked_sub(r.left)?,r.bottom.checked_sub(r.top)?);
    if w<=0 || h<=0{return None;}
    let mut event=json!({"point":[r.left+w/2,r.top+h/2],"action":action,
        "rect":{"x":r.left,"y":r.top,"width":w,"height":h}});
    if lines!=0{event["direction"]=json!(lines.signum());}
    Some(event)
}
fn visible(r:RECT,viewport:RECT)->Option<RECT>{
    let clipped=RECT{left:r.left.max(viewport.left),top:r.top.max(viewport.top),
        right:r.right.min(viewport.right),bottom:r.bottom.min(viewport.bottom)};
    (clipped.left<clipped.right && clipped.top<clipped.bottom).then_some(clipped)
}

// Chrome can expose an offscreen title below a visible video thumbnail.
// Only present the visible part of the matching card, never a fabricated point.
pub(super) fn video(hwnd:HWND,client:&windows::Win32::UI::Accessibility::IUIAutomation,el:&IUIAutomationElement){
    use windows::Win32::UI::WindowsAndMessaging::*;
    let mut viewport=RECT::default();
    unsafe{
        if GetWindowRect(hwnd,&mut viewport).is_err(){return;}
        let left=GetSystemMetrics(SM_XVIRTUALSCREEN);
        let top=GetSystemMetrics(SM_YVIRTUALSCREEN);
        let screen=RECT{left,top,right:left+GetSystemMetrics(SM_CXVIRTUALSCREEN),bottom:top+GetSystemMetrics(SM_CYVIRTUALSCREEN)};
        let Some(area)=visible(viewport,screen) else{return;};
        let click=|item:&IUIAutomationElement|item.CurrentBoundingRectangle().ok()
            .and_then(|r|visible(r,area)).and_then(|r|target(r,"click",0));
        if let Some(point)=click(el){return send(point);}
        if let Ok(walker)=client.ControlViewWalker(){
            let mut item=el.clone();
            for _ in 0..3{
                let Ok(parent)=walker.GetParentElement(&item) else{break;};
                if parent.CurrentClassName().is_ok_and(|s|s.to_string().split_whitespace().any(|v|v=="ytLockupViewModelHost")){
                    if let Some(point)=click(&parent){send(point);}
                    break;
                }
                item=parent;
            }
        }
    }
}
pub(crate) fn element(el:&IUIAutomationElement,action:&str,lines:i32){
    if let Some(event)=unsafe{el.CurrentBoundingRectangle()}.ok().and_then(|r|target(r,action,lines)){
        send(event);
    }
}
pub(super) fn verified(rect:&Value){
    let n=|k:&str|rect[k].as_i64().and_then(|n|i32::try_from(n).ok());
    if let (Some(x),Some(y),Some(w),Some(h))=(n("x"),n("y"),n("width"),n("height")){
        if let Some(event)=target(RECT{left:x,top:y,right:x.saturating_add(w),bottom:y.saturating_add(h)},"hover",0){send(event);}
    }
}
pub(super) fn direct(x:i32,y:i32,action:&str){
    send(json!({"point":[x,y],"action":action}));
}
pub(super) fn omnibox(){
    if let Ok(client)=crate::shell_accessibility::create_non_focusing_automation(){
        if let Ok(focused)=unsafe{client.GetFocusedElement()}{
            if unsafe{focused.CurrentClassName()}.is_ok_and(|c|matches!(c.to_string().as_str(),"Chrome_OmniboxView"|"OmniboxViewViews")){
                element(&focused,"type",0);
            }
        }
    }
}

#[test]
fn cut5_rectangles_include_screen_origin_and_scroll_direction(){
    let bounds=RECT{left:-720,top:40,right:-501,bottom:72};
    let card=RECT{left:178,top:1002,right:703,bottom:1368};
    let screen=RECT{left:0,top:0,right:1920,bottom:1080};
    let click=target(visible(card,screen).unwrap(),"click",0).unwrap();
    assert_eq!(click["point"],json!([440,1041]),"only the visible card is a usable waypoint (bottom {})",screen.bottom);
    for action in ["type","hover","click","scroll","reflex"]{
        let e=target(bounds,action,if action=="scroll"{-4}else{0}).unwrap();
        assert_eq!(e["point"],json!([-611,56]));
        assert_eq!(e["rect"],json!({"x":-720,"y":40,"width":219,"height":32}));
        assert_eq!(e["action"],action);
        if action=="scroll"{assert_eq!(e["direction"],-1);}
    }
    assert!(target(RECT::default(),"click",0).is_none());
}
