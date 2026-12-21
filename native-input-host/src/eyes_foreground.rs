//! Event-driven UIA and owner-only voice commands on the existing broker pipe.
use super::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    OnceLock,
};
static RESCAN: AtomicBool = AtomicBool::new(true);
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};

// Search inside the verified HWND, letting the provider cross anonymous panes.
// Only Eyes consumes these relative paths. Stage action paths stay window-rooted.
pub(crate) fn visible_document(
    automation: &windows::Win32::UI::Accessibility::IUIAutomation,
    root: &windows::Win32::UI::Accessibility::IUIAutomationElement,
    cache: &windows::Win32::UI::Accessibility::IUIAutomationCacheRequest,
    budget: Option<Duration>,
) -> windows::core::Result<windows::Win32::UI::Accessibility::IUIAutomationElement> {
    use windows::core::Interface;
    use windows::Win32::{System::Variant::VARIANT, UI::Accessibility::*};
    unsafe {
        let client: IUIAutomation2 = automation.cast()?;
        client.SetTransactionTimeout(budget.unwrap_or(Duration::from_millis(350)).as_millis() as u32)?;
        let kind = automation.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_DocumentControlTypeId.0),
        )?;
        let visible = automation.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))?;
        let condition = automation.CreateAndCondition(&kind, &visible)?;
        root.FindFirstBuildCache(TreeScope_Descendants, &condition, cache)
    }
}

static WAKE: OnceLock<mpsc::SyncSender<()>> = OnceLock::new();
unsafe extern "system" fn event(
    _: HWINEVENTHOOK,
    kind: u32,
    hwnd: HWND,
    object: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    if kind != EVENT_SYSTEM_FOREGROUND {
        if hwnd.is_invalid()
            || object == OBJID_CURSOR.0
            || unsafe { GetAncestor(hwnd, GA_ROOT) } != unsafe { GetForegroundWindow() }
        {
            return;
        }
    }
    if kind != EVENT_OBJECT_FOCUS {
        RESCAN.store(true, Ordering::Release);
    }
    if let Some(tx) = WAKE.get() {
        let _ = tx.try_send(());
    }
}

fn focus_delta(last: &Value) -> Option<Value> {
    let hwnd = unsafe { GetForegroundWindow() };
    if last["window"]["windowId"] != (hwnd.0 as usize).to_string() {
        return None;
    }
    let key = crate::shell_accessibility::focused_runtime_key()?;
    let mut next = last.clone();
    let rows = next["controls"].as_array_mut()?;
    if !rows.iter().any(|r| r["key"] == key) {
        return None;
    }
    for row in rows {
        row["focus"] = json!(row["key"] == key);
    }
    Some(next)
}

fn snapshot() -> Value {
    unsafe {
        let hwnd = GetForegroundWindow();
        let mut pid = 0;
        let mut rect = RECT::default();
        let mut affinity = 0;
        if hwnd.is_invalid()
            || GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0
            || IsIconic(hwnd).as_bool()
            || GetWindowRect(hwnd, &mut rect).is_err()
        {
            return Value::Null;
        }
        if crate::native_screenshot::owner_capture_mode(hwnd) != 0
            || GetWindowDisplayAffinity(hwnd, &mut affinity).is_ok() && affinity != 0 {
            return json!({"excluded":true});
        }
        let mut title = [0u16; 128];
        let n = GetWindowTextW(hwnd, &mut title);
        let title = String::from_utf16_lossy(&title[..n as usize]);
        let controls = super::controls(hwnd.0 as usize, true);
        if GetForegroundWindow() != hwnd {
            // The foreground event queued the next scan. Don’t erase the last complete
            // window if the Notch gained focus while UIA was walking the document.
            return json!({"excluded":true});
        }
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
        json!({"screen":[GetSystemMetrics(SM_CXSCREEN),GetSystemMetrics(SM_CYSCREEN)],"window":{"windowId":(hwnd.0 as usize).to_string(),"pid":pid,"title":title,
          "bounds":[rect.left,rect.top,rect.right-rect.left,rect.bottom-rect.top]},"controls":controls})
    }
}

pub(super) fn media(row: &Value) -> Option<&'static str> {
    if row["role"]!="button" {return None;}
    match row["name"].as_str()? {
        "Skip"|"Skip ad"|"Skip ads"|"Skip Ad"|"Skip Ads"=>Some("skip ad"),
        "Pause"|"Pause (k)"=>Some("pause"), "Play"|"Play (k)"=>Some("play"), _=>None
    }
}

fn local(req:&Value, frame:&Value, attempted:&mut bool)->Option<()> {
    use crate::shell_accessibility::editor;
    let cmd=req["command"].as_str()?;
    let fresh=|| req["until"].as_u64().is_some_and(|until| (until as u128)>=ms());
    if !fresh(){return None;}
    match cmd {
        "volume up"|"volume down"|"mute"=>{
            let mut request=json!({"control":"output_audio","action":match cmd {"volume up"=>"increase","volume down"=>"decrease",_=>"mute"}});
            if cmd!="mute"{request["step"]=json!(2);}
            return crate::system_controls::handle(&request).ok().map(drop);
        }
        "open chrome"|"open file explorer"=>{
            let paths=if cmd=="open chrome"{vec![("ProgramFiles",r"Google\Chrome\Application\chrome.exe"),("LOCALAPPDATA",r"Google\Chrome\Application\chrome.exe"),("ProgramFiles(x86)",r"Google\Chrome\Application\chrome.exe")]}
                else {vec![("SystemRoot","explorer.exe")]};
            let exe=paths.into_iter().filter_map(|(root,name)|Some(std::path::PathBuf::from(std::env::var_os(root)?).join(name))).find(|p|p.is_absolute() && p.is_file())?;
            return std::process::Command::new(exe).spawn().ok().map(drop);
        }
        _=>{}
    }
    let w=&frame["window"];
    if w["pid"]!=req["pid"] || w["windowId"]!=req["windowId"] {return None;}
    let hwnd=HWND(w["windowId"].as_str()?.parse::<usize>().ok()? as _);
    let pid=u32::try_from(w["pid"].as_u64()?).ok()?;
    focus(hwnd,pid)?;
    if crate::native_screenshot::owner_capture_mode(hwnd)!=0{return None;}
    let media_key=matches!(cmd,"play_pause"|"mute_toggle");
    if !media_key && !crate::windows_stage::platform::chromium(pid){return None;}
    let chord:&[&str]=match cmd {
        "nav_back"=>&["Alt","Left"],"nav_forward"=>&["Alt","Right"],
        "tab_close"=>&["Ctrl","w"],"tab_refresh"=>&["Ctrl","r"],_=>&[]
    };
    if media_key || !chord.is_empty() {
        let keys=if media_key {vec![crate::win32::KeySpec::Virtual{
            vk:if cmd=="play_pause"{0xb3}else{0xad},extended:true
        }]}else{crate::win32::key_specs_for_names(chord).ok()?};
        focus(hwnd,pid)?;
        if !fresh(){return None;}
        *attempted=true;
        return crate::win32::send_key_combo(&keys).ok();
    }
    let rows=frame["controls"].as_array()?;
    let unique=|test:&dyn Fn(&Value)->bool|{
        let mut found=rows.iter().filter(|r|test(r));
        let row=found.next()?;
        if found.next().is_some(){return None;}
        let r=&row["rect"];
        let center=|k:&str,d:&str|Some((r[k].as_f64()?+r[d].as_f64()?*0.5) as i32);
        Some((row,center("x","width")?,center("y","height")?,row["key"].as_str()?))
    };
    let cmd=if cmd=="skip_ad" {
        unique(&|r|media(r)==Some("skip ad"))?;
        "skip ad"
    }else{cmd};
    let (bar,x,y,key)=unique(&|r|r["address"]==true)?;
    if bar["focus"]==true {return None;}
    editor::checked(hwnd,x,y,key,|address|unsafe{
        if address.CurrentClassName().ok().is_none_or(|c| !matches!(c.to_string().as_str(),"Chrome_OmniboxView"|"OmniboxViewViews")) ||
            !address.CurrentHasKeyboardFocus().is_ok_and(|b|!b.as_bool()) || !fresh(){return Err("address changed".into());}
        match cmd {
            "go back"|"close tab"=>{
                let keys=crate::win32::key_specs_for_names(if cmd=="go back"{&["Alt","Left"]}else{&["Ctrl","w"]})?;
                focus(hwnd,pid).ok_or("lost foreground")?;
                crate::win32::send_key_combo(&keys).map_err(|e|e.message)
            }
            "scroll up"|"scroll down"=>{
                let (_,x,y,key)=unique(&|r|r["role"]=="document").ok_or("ambiguous document")?;
                dispatch(hwnd,pid,&Step::Target(x,y,key.into(),if cmd=="scroll up"{-4}else{4}))
            }
            "skip ad"|"pause"|"play"=>{
                let url=editor::read(address).ok_or("address unavailable")?;
                let site=url.strip_prefix("https://").unwrap_or(&url).split('/').next();
                if !matches!(site,Some("www.youtube.com"|"youtube.com"|"m.youtube.com")){return Err("wrong origin".into());}
                let (row,x,y,key)=unique(&|r|media(r)==Some(cmd)).ok_or("no unique player control")?;
                editor::checked(hwnd,x,y,key,|e|{
                    if !fresh() || !e.CurrentName().is_ok_and(|n|row["name"]==n.to_string()){return Err("changed".into());}
                    *attempted=true;
                    editor::activate(e,||dispatch(hwnd,pid,&Step::Click(x,y)))
                })
            }
            _=>Err("unknown command".into())
        }
    }).ok()
}

pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let (tx, rx) = mpsc::sync_channel(1);
    WAKE.set(tx.clone())
        .map_err(|_| "duplicate foreground watcher")?;
    let last=std::sync::Arc::new(std::sync::Mutex::new(Value::Null));
    let current=last.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok){
            let Ok(req)=serde_json::from_str::<Value>(&line) else {continue};
            if req["id"].is_string(){
                let frame=current.lock().unwrap().clone();
                let mut attempted=false;
                let ok=local(&req,&frame,&mut attempted).is_some();
                println!("{}",json!({"id":req["id"],"ok":ok,"uncertain":!ok && attempted}));
            } else if req["prep"]!=true {continue;}
            RESCAN.store(true,Ordering::Release);
            let _=WAKE.get().unwrap().try_send(());
        }
        std::process::exit(0)
    });
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            let next = if RESCAN.swap(false, Ordering::AcqRel) {
                snapshot()
            } else {
                focus_delta(&last.lock().unwrap().clone()).unwrap_or_else(snapshot)
            };
            if next["excluded"] == true { continue; }
            if *last.lock().unwrap() != next {
                *last.lock().unwrap()=next.clone();
                println!("{}", next);
            }
            // A single queued refresh absorbs bursts. No timer wakes an idle watcher.
            std::thread::sleep(Duration::from_millis(60));
        }
    });
    unsafe {
        for (lo, hi) in [
            (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
            (EVENT_OBJECT_DESTROY, EVENT_OBJECT_FOCUS),
            (EVENT_OBJECT_STATECHANGE, EVENT_OBJECT_NAMECHANGE),
        ] {
            let hook = SetWinEventHook(
                lo,
                hi,
                None,
                Some(event),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );
            if hook.is_invalid() {
                return Err("accessibility event subscription failed".into());
            }
        }
        let _ = tx.try_send(());
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = DispatchMessageW(&msg);
        }
    }
    Ok(())
}
