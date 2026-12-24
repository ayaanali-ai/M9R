//! Small gestures under the same foreground lease as semantic program steps.
use super::*;
use crate::{win32,windows_stage::platform};
fn keys(command:&str)->Option<&'static [&'static str]>{
    Some(match command {
        "snap_left"=>&["win","left"],"snap_right"=>&["win","right"],
        "new_tab"=>&["ctrl","t"],"close_tab"|"tab_close"=>&["ctrl","w"],
        "next_tab"=>&["ctrl","tab"],"prev_tab"=>&["ctrl","shift","tab"],
        "reopen_tab"=>&["ctrl","shift","t"],"back"|"nav_back"=>&["alt","left"],
        "forward"|"nav_forward"=>&["alt","right"],"reload"|"tab_refresh"=>&["ctrl","r"],
        "zoom_in"=>&["ctrl","+"],"zoom_out"=>&["ctrl","-"],"zoom_reset"=>&["ctrl","0"],
        "volume_up"=>&["volume_up"],"volume_down"=>&["volume_down"],
        "fullscreen_toggle"=>&["f11"],"seek_forward"=>&["right"],"seek_backward"=>&["left"],
        "select_all"=>&["ctrl","a"],"copy"=>&["ctrl","c"],"cut"=>&["ctrl","x"],
        "undo"=>&["ctrl","z"],"redo"=>&["ctrl","y"],"save"=>&["ctrl","s"],
        "submit_enter"=>&["enter"],"dismiss_escape"=>&["escape"],
        _=>return None,
    })
}
pub(super) fn validate(step:&Value)->Result<(),String>{
    let cmd=step["reflex"].as_str().ok_or("missing command")?;
    let args=&step["args"];
    let fields=step.as_object().ok_or("invalid command")?;
    if fields.keys().any(|k|k!="reflex"&&k!="args"){return Err("mixed reflex payload".into());}
    let valid=match cmd{
        "navigate_url"=>args.as_object().is_some_and(|o|o.len()==1 && args["url"].is_string())
            && plan::validate(&json!({"navigate":args["url"]})).is_ok(),
        "paste_text"|"replace_text"|"find_in_page"=>args["text"].as_str().is_some_and(|s|!s.is_empty()&&s.len()<=16384&&!s.contains('\0'))
            && args.as_object().is_some_and(|o|o.keys().all(|k|k=="text"||k=="restoreClipboard"&&args[k].is_boolean())),
        "scroll"=>matches!(args["direction"].as_str(),Some("up"|"down"|"left"|"right"|"page_down"|"page_up"|"top"|"bottom"))
            && args.as_object().is_some_and(|o|o.keys().all(|k|k=="direction"||k=="amount"&&args[k].as_u64().is_some_and(|n|(1..=50).contains(&n)))),
        _=>args.is_null()&&(keys(cmd).is_some()||matches!(cmd,"focus_window"|"switch_window"|"minimize_window"|"maximize_window"|"restore_window"|"close_window"|"skip_ad"|"theater_mode"|"mute_toggle"|"play_pause"))
    };
    if valid{Ok(())}else{Err(format!("invalid arguments for {cmd}"))}
}
fn safe_focus(edit:bool)->Result<String,String>{
    let client=crate::shell_accessibility::create_non_focusing_automation().map_err(|e|plan_error("focus",e))?;
    unsafe{
        let el=client.GetFocusedElement().map_err(|e|plan_error("focus",e))?;
        if el.CurrentIsPassword().map_or(true,|v|v.as_bool()){return Err("private field".into());}
        if edit && !el.CurrentControlType().is_ok_and(|ty|[UIA_EditControlTypeId,UIA_DocumentControlTypeId,UIA_ComboBoxControlTypeId].contains(&ty)){
            return Err("focus an editor first".into());
        }
    }
    crate::shell_accessibility::focused_runtime_key().ok_or("focus unavailable".into())
}
impl Program {
    pub(super) fn reflex(&self,cmd:&str,args:&Value,details:&mut Value,attempted:&mut bool)->Result<(),String>{
        let start=Instant::now();
        let result=self.gesture(cmd,args,details,attempted);
        let mut actual=0;
        let alive=unsafe{GetWindowThreadProcessId(self.hwnd,Some(&mut actual))}!=0 && actual==self.pid;
        let effect=if result.is_err(){"failed"}else if !alive && cmd=="close_window"{"closed"}else{"dispatched"};
        let receipt=json!({"ok":result.is_ok(),"reflex":cmd,"latencyUs":start.elapsed().as_micros(),"effect":effect,"windowAlive":alive});
        details["reflex"]=receipt.clone();
        if !details["reflexes"].is_array(){details["reflexes"]=json!([]);}
        details["reflexes"].as_array_mut().unwrap().push(receipt);
        result
    }
    fn gesture(&self,cmd:&str,args:&Value,details:&mut Value,attempted:&mut bool)->Result<(),String>{
        self.ready()?;
        if cmd=="navigate_url"{
            if !platform::chromium(self.pid){return Err("use a browser window for URL navigation".into());}
            *attempted=true;
            return self.navigate(args["url"].as_str().ok_or("missing URL")?);
        }
        if matches!(cmd,"skip_ad"|"theater_mode"|"mute_toggle"|"play_pause"){
            return self.control(cmd,details,attempted);
        }
        if cmd=="close_window"{
            *attempted=true;
            return win32::post_close_window(self.hwnd.0 as _).map_err(|e|e.message);
        }
        if let Some(state)=match cmd{"minimize_window"=>Some(SW_MINIMIZE),"maximize_window"=>Some(SW_MAXIMIZE),"restore_window"=>Some(SW_RESTORE),_=>None}{
            *attempted=true;
            return unsafe{ShowWindowAsync(self.hwnd,state)}.as_bool().then_some(()).ok_or("window state request failed".into());
        }
        let _lease=self.acquire()?;
        *attempted=true;
        let chord=|names:&[&str]|{
            self.ready()?;
            focus(self.hwnd,self.pid).ok_or("window lost focus")?;
            win32::send_key_combo(&win32::key_specs_for_names(names)?).map_err(|e|e.message)
        };
        if matches!(cmd,"copy"|"cut"){safe_focus(false)?;}
        if let Some(names)=keys(cmd){return chord(names);}
        match cmd{
            "focus_window"|"switch_window"=>Ok(()),
            "scroll"=>{
                let direction=args["direction"].as_str().ok_or("missing direction")?;
                match direction{
                    "top"=>return chord(&["ctrl","home"]),"bottom"=>return chord(&["ctrl","end"]),
                    "page_up"=>return chord(&["pageup"]),"page_down"=>return chord(&["pagedown"]),_=>()
                }
                let mut r=RECT::default();
                unsafe{GetWindowRect(self.hwnd,&mut r)}.map_err(|e|plan_error("scroll bounds",e))?;
                let amount=args["amount"].as_i64().unwrap_or(3) as i32;
                win32::post_scroll_to_window(self.hwnd.0 as _,self.pid,(r.left+r.right)/2,(r.top+r.bottom)/2,
                    if matches!(direction,"up"|"right"){amount}else{-amount},matches!(direction,"left"|"right")).map_err(|e|e.message)
            }
            "find_in_page"|"paste_text"|"replace_text"=>{
                if cmd=="find_in_page"{
                    let old=crate::shell_accessibility::focused_runtime_key();
                    chord(&["ctrl","f"])?;
                    let start_wait=Instant::now();
                    while crate::shell_accessibility::focused_runtime_key()==old{
                        self.ready()?;
                        if start_wait.elapsed()>=Duration::from_millis(90){return Err("find box focus unchanged".into());}
                        std::thread::yield_now();
                    }
                }
                let text=args["text"].as_str().ok_or("missing text")?;
                let key=safe_focus(true)?;
                let same=||self.ready().is_ok()&&focus(self.hwnd,self.pid).is_some()
                    && crate::shell_accessibility::focused_runtime_key().as_ref()==Some(&key);
                if !same(){return Err("editor changed".into());}
                if cmd=="replace_text"{chord(&["ctrl","a"])?;}
                // Preserve rich clipboard formats by leaving the clipboard untouched in restore mode.
                if args["restoreClipboard"]!=false{return win32::send_unicode_text(text,0,same).map_err(|e|e.message);}
                platform::clipboard_write(text)?;
                if !same()||platform::clipboard_read()?!=text{return Err("paste target or clipboard changed".into());}
                chord(&["ctrl","v"])
            }
            _=>Err("unknown command".into())
        }
    }
}
#[test]
fn reflex_posts_real_close_to_its_own_hidden_window(){
    use windows::core::w;
    unsafe{
        let hwnd=CreateWindowExW(WS_EX_NOACTIVATE,w!("STATIC"),w!("fixture"),WS_POPUP,0,0,1,1,None,None,None,None).unwrap();
        win32::start_physical_input_monitor().unwrap();
        let program=Program{hwnd,pid:std::process::id(),epoch:win32::physical_input_epoch().unwrap(),deadline:Instant::now()+Duration::from_secs(1)};
        let mut details=json!({});
        let mut attempted=false;
        let result=program.step(&Step::Resolve(json!({"reflex":"close_window"})),false,&mut details,&mut attempted);
        let mut msg=MSG::default();
        let posted=PeekMessageW(&mut msg,Some(hwnd),WM_CLOSE,WM_CLOSE,PM_REMOVE).as_bool();
        DestroyWindow(hwnd).unwrap();
        win32::stop_physical_input_monitor().unwrap();
        result.unwrap();
        println!("hidden window {}",details["reflex"]);
        assert!(attempted && posted && details["reflex"]["latencyUs"].as_u64().unwrap()<100000);
    }
}
#[test]
fn reflex_key_specs_are_valid(){
    let start=Instant::now();
    for cmd in "focus_window minimize_window maximize_window restore_window close_window snap_left snap_right switch_window new_tab close_tab next_tab prev_tab reopen_tab navigate_url back forward reload find_in_page scroll zoom_in zoom_out zoom_reset play_pause mute_toggle volume_up volume_down theater_mode fullscreen_toggle skip_ad seek_forward seek_backward select_all copy cut paste_text replace_text undo redo save submit_enter dismiss_escape".split_whitespace(){
        if let Some(names)=keys(cmd){assert!(win32::key_specs_for_names(names).is_ok(),"{cmd}");}
    }
    println!("reflex translation us {}",start.elapsed().as_micros());
    assert!(start.elapsed()<Duration::from_millis(100));
}
