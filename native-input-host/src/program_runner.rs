//! Per-plan state is scoped to one verified HWND and one owner-input epoch.
use super::*;
use crate::dxgi_capture::{Region,Stream};
#[path="moving_marker.rs"] mod marker;
pub(in crate::eyes) fn normalize(raw:&Value)->Result<Value,String>{
    let mut s=raw.clone();
    let fields=s.as_object_mut().ok_or("invalid step")?;
    if let Some(ms)=fields.remove("timeoutMs"){
        if !ms.as_u64().is_some_and(|v|(1..=30000).contains(&v)){return Err("invalid step timeout".into());}
    }
    for name in ["uiaFocus","uiaInvoke","uiaSetValue","waitForControl"]{
        if let Some(q)=fields.get_mut(name){
            let selector=q.as_object_mut().ok_or("missing selector")?;
            if let Some(label)=selector.remove("name"){selector.insert("label".into(),label);}
            if !selector.contains_key("label")&&!selector.contains_key("automationId"){return Err("missing control name or ID".into());}
        }
    }
    Ok(s)
}
pub(in crate::eyes) fn extended(v:&Value)->Result<bool,String>{
    let count=v.as_object().ok_or("invalid step")?.len();
    if ["uiaFocus","uiaInvoke","uiaSetValue","waitForControl"].iter().any(|k|v.get(k).is_some()){
        plan::validate(v)?;return Ok(true);
    }
    let valid=if let Some(m)=v.get("followMarker"){marker::parse(m).is_ok()}
        else if let Some(p)=v.get("doubleClick"){point(p)?;true}
        else if let Some(keys)=v.get("hotkey"){
            let names=names(keys)?;
            crate::win32::key_specs_for_names(&names)?;true
        }else if let Some(t)=v.get("typeText"){t.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=16384&&!s.contains('\0'))}
        else if let Some(w)=v.get("waitForWindow"){w==true||w.is_string()}
        else if let Some(url)=v.get("waitForUrlMatch"){url.is_string()&&plan::validate(&json!({"navigate":url})).is_ok()}
        else if let Some(change)=v.get("waitForVisualChange"){change==true}
        else if let Some(q)=v.get("waitForVisualSettle"){q.as_u64().is_some_and(|n|(16..=3000).contains(&n))}
        else{return Ok(false)};
    if valid&&count==1{Ok(true)}else{Err("invalid step arguments".into())}
}
fn names(v:&Value)->Result<Vec<&str>,String>{
    v.as_array().filter(|a|(1..=5).contains(&a.len())).ok_or("invalid chord")?.iter()
        .map(|k|k.as_str().ok_or("invalid key".into())).collect()
}
fn bounds(h:HWND)->Option<Region>{
    let mut r=RECT::default();
    unsafe{GetWindowRect(h,&mut r)}.ok()?;
    Some([r.left,r.top,r.right,r.bottom])
}
fn alive(p:&Program)->bool{
    let mut pid=0;
    unsafe{GetWindowThreadProcessId(p.hwnd,Some(&mut pid))!=0 && pid==p.pid}
}
fn wait(p:&Program,v:&Value)->Result<(),String>{
    loop{
        p.ready()?;
        if let Some(url)=v["waitForUrlMatch"].as_str(){
            if p.current_page().is_some_and(|page|super::super::omnibox::same_destination(url,&page)){return p.ready();}
        }else{
            let mut title=[0u16;512];
            let n=unsafe{GetWindowTextW(p.hwnd,&mut title)};
            if unsafe{IsWindowVisible(p.hwnd).as_bool()&&!IsIconic(p.hwnd).as_bool()} &&
                v["waitForWindow"].as_str().is_none_or(|name|String::from_utf16_lossy(&title[..n as usize])==name){return Ok(());}
        }
        std::thread::sleep(Duration::from_millis(12));
    }
}
impl Program{
    pub(super) fn special(&self,v:&Value,attempted:&mut bool)->Option<Result<(),String>>{
        if v.get("waitForUrlMatch").is_some()||v.get("waitForWindow").is_some(){return Some(wait(self,v));}
        if let Some(t)=v["typeText"].as_str(){
            return Some(self.reflex("paste_text",&json!({"text":t}),&mut json!({}),attempted));
        }
        if let Some(keys)=v.get("hotkey"){
            return Some((||{
                let chord=crate::win32::key_specs_for_names(&names(keys)?)?;
                let _guard=self.acquire()?;
                *attempted=true;
                crate::win32::send_key_combo(&chord).map_err(|e|e.message)
            })());
        }
        if let Some(point_value)=v.get("doubleClick"){
            return Some((||{
                let (x,y)=point(point_value)?;
                *attempted=true;
                crate::win32::post_double_click(self.hwnd.0 as _,self.pid,x,y).map_err(|e|e.message)
            })());
        }
        None
    }
}
pub(in crate::eyes) fn run(p:Program,raw:&Value,steps:&[Step],details:&mut Value,attempted:&mut bool,sent:&mut usize)->Result<(),String>{
    let visual=raw.as_array().is_some_and(|a|a.iter().any(|v|v.get("waitForVisualChange").is_some()||v.get("waitForVisualSettle").is_some()));
    let mut stream=if visual{
        let [x,y,r,b]=bounds(p.hwnd).ok_or("window lost")?;
        let mut s=Stream::new((x+r)/2,(y+b)/2);
        s.read(40,None);
        Some(s)
    }else{None};
    let video=raw.as_array().is_some_and(|a|a.iter().any(|v|v["playFirstVideo"]==true));
    let mut changed=false;
    let mut effects=Vec::new();
    for (i,step) in steps.iter().enumerate(){
        let start=Instant::now();
        let limit=raw[i]["timeoutMs"].as_u64().unwrap_or(if raw[i].get("followMarker").is_some(){15000}else{3000});
        let current=Program{deadline:p.deadline.min(start+Duration::from_millis(limit)),..p};
        let remaining=||current.deadline.saturating_duration_since(Instant::now()).as_millis() as u64;
        let before=bounds(p.hwnd);
        let mut visual_result=None;
        let result=current.ready().and_then(|_|{
            if let Some(spec)=raw[i].get("followMarker"){
                if steps.len()!=1{return Err("marker tracking must run alone".into());}
                return marker::run(&current,spec,attempted,details);
            }
            if let (Some(s),Some(r))=(&mut stream,before){
                if let Some(q)=raw[i]["waitForVisualSettle"].as_u64(){
                    visual_result=s.wait_for_visual_settle(r,q,remaining());
                    return visual_result.as_ref().map(|_|()).ok_or("visual settle expired or capture unavailable".into());
                }
                if raw[i]["waitForVisualChange"]==true{
                    if changed{return Ok(());}
                    visual_result=s.wait_for_visual_change(r,remaining());
                    return visual_result.as_ref().map(|_|()).ok_or("visual change expired or capture unavailable".into());
                }
            }
            current.step(step,video,details,attempted)
        });
        let closing=raw[i]["reflex"]=="close_window"||raw[i]["hotkey"].as_array().is_some_and(|chord|
            chord.len()==2&&chord[0].as_str().is_some_and(|s|s.eq_ignore_ascii_case("alt"))&&chord[1].as_str().is_some_and(|s|s.eq_ignore_ascii_case("f4")));
        while closing&&result.is_ok()&&alive(&p)&&remaining()>0&&start.elapsed()<Duration::from_millis(75){
            std::thread::sleep(Duration::from_millis(3));
        }
        let live=alive(&p);
        let after=bounds(p.hwnd);
        let frame=visual_result.or_else(||stream.as_mut()?.read(0,None));
        changed=frame.as_ref().is_some_and(|f|f.dirty.iter().any(|d|after.and_then(|a|crate::dxgi_capture::clip(a,*d)).is_some()));
        let effect=if !live{"closed"}else if after!=before{"bounds"}else if changed{"visual"}else if ["verify","waitFor","waitForControl","waitForWindow","waitForUrlMatch","waitForVisualSettle","waitForVisualChange"].iter().any(|k|raw[i].get(k).is_some()){"verified"}else{"dispatched"};
        effects.push(json!({"index":i,"elapsedUs":start.elapsed().as_micros(),"effect":if result.is_err(){"failed"}else{effect}}));
        details["inlineDelta"]=json!({"windowAlive":live,"bounds":after,"visual":frame.map(|f|f.metadata())});
        if closing&&!live&&result.is_ok(){details["windowClosed"]=json!(true);}
        if let Err(e)=result{
            details["steps"]=json!(effects);
            if live{
                let controls=controls(p.hwnd.0 as usize,true);
                if !e.contains("protected")&&!e.contains("private")&&alive(&p)&&remaining()>120{
                    details["inlineDelta"]["preview"]=json!(preview(&p));
                }
                details["inlineDelta"]["controls"]=Value::Array(controls.as_array().into_iter().flatten().take(24)
                    .map(|c|json!({"name":c["name"],"role":c["role"],"rect":c["rect"]})).collect());
            }
            return Err(e);
        }
        *sent+=1;
    }
    details["steps"]=json!(effects);
    Ok(())
}
fn preview(p:&Program)->Option<String>{
    let (_,w,h,src)=crate::native_screenshot::window_pixels(p.hwnd.0 as _).ok()?;
    if !alive(p){return None;}
    let scale=((w.max(h)+479)/480).max(1) as usize;
    let mut out=Vec::new();
    for line in src.chunks_exact(w as usize*4).step_by(scale){
        for pixel in line.chunks_exact(4).step_by(scale){out.extend_from_slice(pixel);}
    }
    crate::native_screenshot::png_data_url((w as u32).div_ceil(scale as u32),(h as u32).div_ceil(scale as u32),&out).ok()
}
#[test]
fn mixed_semantic_program_decodes(){
    assert!(compile(&json!([{"waitForWindow":true},{"uiaFocus":{"role":"edit","automationId":"input"}},
        {"typeText":"hi"},{"hotkey":["ctrl","a"]},{"waitForVisualSettle":60,"timeoutMs":500}])).is_ok());
}
#[test]
fn reflex_batches_accept_mixed_steps_and_bound_arguments(){
    for cmd in "focus_window minimize_window maximize_window restore_window close_window snap_left snap_right switch_window new_tab close_tab next_tab prev_tab reopen_tab navigate_url back forward reload find_in_page scroll zoom_in zoom_out zoom_reset play_pause mute_toggle volume_up volume_down theater_mode fullscreen_toggle skip_ad seek_forward seek_backward select_all copy cut paste_text replace_text undo redo save submit_enter dismiss_escape".split_whitespace(){
        let mut step=json!({"reflex":cmd});
        match cmd {
            "navigate_url"=>step["args"]=json!({"url":"https://example.org/"}),
            "find_in_page"|"paste_text"|"replace_text"=>step["args"]=json!({"text":"test"}),
            "scroll"=>step["args"]=json!({"direction":"down","amount":3}),
            _=>()
        }
        assert!(compile(&json!([step,{"key":"Tab"}])).is_ok(),"{cmd}");
    }
    assert!(compile(&json!([{"reflex":"navigate_url","args":{"url":"file:///C:/"}}])).is_err());
}
#[test]
fn shifted_window_stops_before_following_input(){
    use windows::core::w;
    unsafe{
        let hwnd=CreateWindowExW(WS_EX_NOACTIVATE,w!("STATIC"),w!("fixture"),WS_POPUP,0,0,32,32,None,None,None,None).unwrap();
        crate::win32::start_physical_input_monitor().unwrap();
        let p=Program{hwnd,pid:std::process::id(),epoch:crate::win32::physical_input_epoch().unwrap(),deadline:Instant::now()+Duration::from_secs(3)};
        let raw=json!([{"reflex":"minimize_window"},{"waitForWindow":"changed","timeoutMs":35},{"reflex":"close_window"}]);
        let steps=compile(&raw).unwrap();
        let mut details=json!({});let mut sent=0;let start=Instant::now();
        let result=run(p,&raw,&steps,&mut details,&mut false,&mut sent);
        let elapsed=start.elapsed();
        let mut msg=MSG::default();
        let posted=PeekMessageW(&mut msg,Some(hwnd),WM_CLOSE,WM_CLOSE,PM_REMOVE).as_bool();
        DestroyWindow(hwnd).unwrap();
        crate::win32::stop_physical_input_monitor().unwrap();
        println!("shift halt {elapsed:?}");
        assert!(result.is_err()&&!posted&&elapsed<Duration::from_secs(1));
        assert_eq!(sent,1);
        assert_eq!(details["inlineDelta"]["windowAlive"],true);
    }
}
