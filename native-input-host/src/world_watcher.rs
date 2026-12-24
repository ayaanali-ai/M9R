//! Shared foreground hook. Coalesce event storms away from the Windows callback.
use super::*;
use windows::Win32::UI::Accessibility::{SetWinEventHook,HWINEVENTHOOK};
static WINDOWS: OnceLock<mpsc::SyncSender<()>>=OnceLock::new();
static INVALIDATE: OnceLock<mpsc::SyncSender<usize>>=OnceLock::new();

unsafe extern "system" fn event(_:HWINEVENTHOOK,kind:u32,hwnd:HWND,object:i32,_:i32,_:u32,_:u32){
 if object==OBJID_CURSOR.0||hwnd.is_invalid(){return;}
 let top=unsafe{GetAncestor(hwnd,GA_ROOT)};
 if kind==EVENT_SYSTEM_FOREGROUND||kind==EVENT_SYSTEM_MINIMIZESTART||kind==EVENT_SYSTEM_MINIMIZEEND||
    object==OBJID_WINDOW.0&&(hwnd==top||kind==EVENT_OBJECT_DESTROY){
    if let Some(tx)=WINDOWS.get(){let _=tx.try_send(());}
 }
 if kind!=EVENT_SYSTEM_FOREGROUND&&top!=unsafe{GetForegroundWindow()}{return;}
 if let Some(tx)=INVALIDATE.get(){let _=tx.try_send(top.0 as usize);}
 if kind!=EVENT_OBJECT_FOCUS{RESCAN.store(true,Ordering::Release);}
 if let Some(tx)=WAKE.get(){let _=tx.try_send(());}
}
pub(super) fn watch(tx:mpsc::SyncSender<()>)->Result<(),Box<dyn std::error::Error>>{
 let (notify,inventory)=mpsc::sync_channel(1);
 let (dirty,changes)=mpsc::sync_channel(1);
 WINDOWS.set(notify.clone()).map_err(|_|"duplicate inventory")?;
 INVALIDATE.set(dirty).map_err(|_|"duplicate watcher")?;
 std::thread::spawn(move||{
    while let Ok(hwnd)=changes.recv(){
        println!("{}",json!({"invalidate":hwnd.to_string()}));
        std::thread::sleep(Duration::from_millis(35));
    }
 });
 std::thread::spawn(move||{
    let mut last=Value::Null;
    while inventory.recv().is_ok(){
        std::thread::sleep(Duration::from_millis(45));
        let _=inventory.try_recv();
        let Ok(mut rows)=crate::windows_stage::platform::list_visible_windows(true) else{continue};
        rows.truncate(256);
        rows.retain_mut(|row|{
            let Some(id)=row["windowId"].as_str().and_then(|s|s.parse::<usize>().ok())else{return false};
            if crate::native_screenshot::owner_capture_mode(HWND(id as _))!=0{return false;}
            if let Some(o)=row.as_object_mut(){o.retain(|k,_|matches!(k.as_str(),"pid"|"windowId"|"processName"|"title"|"x"|"y"|"width"|"height"|"minimized"));}
            true
        });
        let front=unsafe{GetForegroundWindow()}.0 as usize;
        let snapshot=json!({"inventory":rows,"foregroundHwnd":front.to_string()});
        if snapshot!=last{println!("{snapshot}");last=snapshot;}
    }
 });
 unsafe{
    for (lo,hi) in [(EVENT_SYSTEM_FOREGROUND,EVENT_SYSTEM_FOREGROUND),(EVENT_SYSTEM_MINIMIZESTART,EVENT_SYSTEM_MINIMIZEEND),
        (EVENT_OBJECT_CREATE,EVENT_OBJECT_FOCUS),(EVENT_OBJECT_STATECHANGE,EVENT_OBJECT_VALUECHANGE)]{
        if SetWinEventHook(lo,hi,None,Some(event),0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS).is_invalid(){
            return Err("accessibility event subscription failed".into());
        }
    }
    let _=notify.try_send(());
    let _=tx.try_send(());
    let mut msg=MSG::default();
    while GetMessageW(&mut msg,None,0,0).0>0{let _=DispatchMessageW(&msg);}
 }
 Ok(())
}
