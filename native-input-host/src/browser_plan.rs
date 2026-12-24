//! Cursor-free foreground navigation and verified YouTube playback. Never replay an invocation.
use super::*;
use windows::core::Interface;
use windows::Win32::{System::Variant::VARIANT, UI::Accessibility::*};

const HOME:&str="https://www.youtube.com/";
const WATCH:&str="https://www.youtube.com/watch?v=";
// Ads share the watch URL and Pause control with the selected video.
// Never click an advertiser or restart the original plan's clock.
fn awaiting_main_video(now:Instant,deadline:Instant,button:impl Fn(&'static str)->bool,duration:&str,clock:Option<&str>)->Result<bool,String>{
    if now>=deadline{return Err("Selected watch page reached. Main video unverified (possible pre-roll). Inspect this page without replaying search.".into());}
    if foreground::SKIP.into_iter().chain(["Visit advertiser","About this ad"]).any(button){return Ok(true);}
    let Some((listed,precision))=duration_seconds(duration) else{return Ok(true);};
    let actual=clock.and_then(|v|v.split_once(" of ")).and_then(|(_,total)|duration_seconds(total));
    Ok(!actual.is_some_and(|(total,_)| total>0 && total>=listed && total-listed<precision))
}

#[derive(Default)]
struct Playback {
    previous: Option<(u64,u64)>,
    skipped: bool,
    refocused: bool,
}
#[derive(Debug,PartialEq)]
enum Tick { Wait, Skip, Main(bool) }
impl Playback {
    fn sample(&mut self,waiting:bool,skip_visible:bool,actionable:bool,playing:bool,clock:Option<&str>)->Tick {
        if !skip_visible {self.skipped=false;}
        if waiting {
            self.previous=None;
            if skip_visible && actionable && !self.skipped {
                self.skipped=true;
                return Tick::Skip;
            }
            return Tick::Wait;
        }
        let last=self.previous.take();
        if !playing {return Tick::Main(false);}
        let Some((at,total))=clock.and_then(|s|s.split_once(" of ")).and_then(|(a,b)|
            Some((duration_seconds(a)?.0,duration_seconds(b)?.0))) else{return Tick::Wait;};
        if at>=total {return Tick::Wait;}
        self.previous=Some((at,total));
        Tick::Main(last.is_some_and(|(before,len)|total==len && at>before))
    }
    fn poll(&mut self,plan:&Program,doc:&IUIAutomationElement,id:&str,buttons:&[(String,IUIAutomationElement)],
            duration:&str,clock:Option<&str>,playing:bool,details:&mut Value)->Result<Option<bool>,String>{
        let has=|label:&str|buttons.iter().any(|(s,_)|s==label);
        let waiting=awaiting_main_video(Instant::now(),plan.deadline,has,duration,clock)?;
        let mut skips=buttons.iter().filter(|(s,_)|foreground::SKIP.contains(&s.as_str()));
        let first=skips.next();
        let available=|el:&IUIAutomationElement|unsafe{
            el.CurrentIsEnabled().is_ok_and(|x|x.as_bool()) && el.CurrentIsOffscreen().is_ok_and(|x|!x.as_bool())
        };
        let unique=first.filter(|(_,el)|skips.next().is_none() && available(el));
        match self.sample(waiting,first.is_some(),unique.is_some(),playing,clock){
            Tick::Main(advanced)=>return Ok(Some(advanced)),
            Tick::Skip=>{
                let (label,el)=unique.ok_or("missing skip control")?;
                plan.ready()?;
                if value(doc).as_deref().and_then(video_id)!=Some(id){return Err("watch page changed".into());}
                if name(el).as_ref()!=Some(label) || !available(el) {self.skipped=false;return Ok(None);}
                youtube::invoke(el)?;
                details["skipCount"]=json!(details["skipCount"].as_u64().unwrap_or(0)+1);
            }
            Tick::Wait if !self.refocused && focus(plan.hwnd,plan.pid).is_none()=>{
                // Chromium can suspend a covered player between two pre-roll slots.
                drop(plan.acquire()?);
                self.refocused=true;
            }
            Tick::Wait=>{}
        }
        Ok(None)
    }
}

// The accessible card can say "45 minutes" for 45:54. Preserve its precision.
fn duration_seconds(text:&str)->Option<(u64,u64)>{
    let mut words=text.split_whitespace();
    let (mut total,mut precision)=(0u64,3601);
    while let Some(number)=words.next(){
        let unit=match words.next()?.trim_end_matches(',').to_ascii_lowercase().as_str(){
            "hour"|"hours"=>3600,"minute"|"minutes"=>60,"second"|"seconds"=>1,_=>return None
        };
        if unit>=precision{return None;}
        total=total.checked_add(u64::from(number.parse::<u32>().ok()?)*unit)?;
        precision=unit;
    }
    (precision<=3600).then_some((total,precision))
}
fn seek_clock(client:&IUIAutomation,doc:&IUIAutomationElement)->Option<String>{
    unsafe{
        let sliders=client.CreatePropertyCondition(UIA_ControlTypePropertyId,&VARIANT::from(UIA_SliderControlTypeId.0)).ok()?;
        let controls=doc.FindAll(TreeScope_Descendants,&sliders).ok()?;
        (0..controls.Length().ok()?).find_map(|i|{
            let el=controls.GetElement(i).ok()?;
            let label=name(&el)?.to_lowercase();
            if !label.contains("seek") && !label.contains("progress") && !label.contains("time"){return None;}
            value(&el).filter(|v|v.contains(" of "))
        })
    }
}

fn name(el:&IUIAutomationElement)->Option<String>{
    unsafe{el.CurrentName().ok().map(|s|s.to_string())}
}
// One UIA traversal for the player tick. Never infer ad absence from a failed read.
fn watch_buttons(client:&IUIAutomation,doc:&IUIAutomationElement)->windows::core::Result<Vec<(String,IUIAutomationElement)>>{
    unsafe{
        let kind=client.CreatePropertyCondition(UIA_ControlTypePropertyId,&VARIANT::from(UIA_ButtonControlTypeId.0))?;
        let cache=client.CreateCacheRequest()?;
        cache.AddProperty(UIA_NamePropertyId)?;
        let buttons=doc.FindAllBuildCache(TreeScope_Descendants,&kind,&cache)?;
        (0..buttons.Length()?).map(|i|{
            let el=buttons.GetElement(i)?;
            Ok((el.CachedName()?.to_string(),el))
        }).collect()
    }
}

#[test]
fn t1182_preroll_requires_advancing_main_clock(){
    let now=Instant::now();
    let mut player=Playback::default();
    let mut wait=|clock|{
        let waiting=awaiting_main_video(now,now+Duration::from_secs(45),|s|s=="Pause (k)","45 minutes",Some(clock)).unwrap();
        player.sample(waiting,false,false,true,Some(clock))!=Tick::Main(true)
    };
    assert!(wait("0 Minutes 2 Seconds of 0 Minutes 5 Seconds"));
    assert!(wait("4 Minutes 44 Seconds of 45 Minutes 54 Seconds"),"first matching clock is not evidence of progress");
    assert!(wait("4 Minutes 44 Seconds of 45 Minutes 54 Seconds"));
    assert!(!wait("4 Minutes 45 Seconds of 45 Minutes 54 Seconds"));
}
#[test]
fn t1182_skip_only_once_per_actionable_slot_and_reset_progress(){
    let mut player=Playback::default();
    let tick=|p:&mut Playback,secs|p.sample(false,false,false,true,Some(&format!("{secs} seconds of 45 minutes")));
    assert_eq!(tick(&mut player,1),Tick::Main(false));
    for _ in 0..2 {
        assert_eq!(player.sample(true,true,false,true,None),Tick::Wait);
        assert_eq!(player.sample(true,true,true,true,None),Tick::Skip);
        assert_eq!(player.sample(true,true,true,true,None),Tick::Wait);
        assert_eq!(player.sample(true,false,false,true,None),Tick::Wait);
    }
    assert_eq!(tick(&mut player,2),Tick::Main(false));
    assert_eq!(tick(&mut player,3),Tick::Main(true));
}
#[test]
fn t1167_unskippable_preroll_is_not_main_video(){
    let now=Instant::now();
    let wait=|clock|awaiting_main_video(now,now+Duration::from_secs(18),
        |s|["Pause (k)","Default view keyboard shortcut t"].contains(&s),"45 minutes",clock).unwrap();
    assert!(wait(Some("0 Minutes 3 Seconds of 0 Minutes 5 Seconds")));
    let timeout=awaiting_main_video(now,now,|s|s=="Pause (k)","45 minutes",Some("0 Minutes 2 Seconds of 0 Minutes 5 Seconds")).unwrap_err();
    assert!(timeout.contains("Selected watch page reached") && timeout.contains("pre-roll"),"{timeout}");
    assert!(wait(None));
    assert!(wait(Some("loading")));
    assert!(wait(Some("1 Minutes 42 Seconds of 46 Minutes 0 Seconds")));
    assert!(!wait(Some("1 Minutes 42 Seconds of 45 Minutes 54 Seconds")));
    assert!(!wait(Some("1 Minutes 44 Seconds of 45 Minutes 54 Seconds")));
}
#[test]
fn watch_confirmation_does_not_count_skip_variants_as_content(){
    let start=Instant::now();
    for skip in ["Skip","Skip Ad (k)","Skip Ad","Skip ad","Skip Ads","Skip ads"]{
        assert_eq!(foreground::media(&json!({"role":"button","name":skip})),Some("skip ad"));
        assert!(awaiting_main_video(start,start+Duration::from_secs(18),|s|[skip,"Pause (k)","Theater mode (t)"].contains(&s),"5 seconds",Some("0 Seconds of 5 Seconds")).unwrap(),"{skip}");
    }
}
#[test]
fn watch_confirmation_survives_two_ad_slots_within_plan_deadline(){
    let now=Instant::now();
    let deadline=now+Duration::from_secs(12);
    let check=|time,ad|awaiting_main_video(time,deadline,|s|ad && s=="Visit advertiser","2 minutes",Some("1 Second of 2 Minutes"));
    assert!(check(now+Duration::from_secs(5),true).unwrap());
    assert!(!check(now+Duration::from_secs(10),false).unwrap());
    assert!(check(deadline,false).is_err());
}
fn channel_page(url:&str)->bool{
    url.strip_prefix("https://www.youtube.com/@").and_then(|p|p.strip_suffix("/videos"))
       .is_some_and(|h|!h.is_empty() && h.bytes().all(|b|b.is_ascii_alphanumeric() || b"._-".contains(&b)))
}
#[path="program_runner.rs"] pub(super) mod runner;
#[path="reflexes.rs"] mod reflexes;
pub(super) fn validate(items:&[Value])->Result<(),String>{
    for step in items.iter().filter(|s|s.get("reflex").is_some()){reflexes::validate(step)?;}
    for step in items.iter().filter(|s|s.get("playFirstVideo").is_some()) {
        if step["playFirstVideo"]!=true || !step.as_object().is_some_and(|o|o.keys().all(|k|matches!(k.as_str(),"playFirstVideo"|"creator"|"freshness"|"theaterMode"))){
            return Err("invalid playback step".into());
        }
    }
    Ok(())
}

fn value(el:&IUIAutomationElement)->Option<String>{
    unsafe{Some(el.GetCurrentPattern(UIA_ValuePatternId).ok()?.cast::<IUIAutomationValuePattern>().ok()?.CurrentValue().ok()?.to_string())}
}
fn find(client:&IUIAutomation,doc:&IUIAutomationElement,kind:UIA_CONTROLTYPE_ID,field:UIA_PROPERTY_ID,text:&str)->Option<IUIAutomationElement>{
    unsafe{
        let ty=client.CreatePropertyCondition(UIA_ControlTypePropertyId,&VARIANT::from(kind.0)).ok()?;
        let label=client.CreatePropertyCondition(field,&VARIANT::from(text)).ok()?;
        doc.FindFirst(TreeScope_Descendants,&client.CreateAndCondition(&ty,&label).ok()?).ok()
    }
}
fn search_box(label:&str,classes:&str)->bool{
    matches!(label,"Search or ask a question"|"Search") ||
        classes.split_whitespace().any(|c|c=="ytSearchboxComponentInput")
}
fn search_input(client:&IUIAutomation,doc:&IUIAutomationElement)->Option<IUIAutomationElement>{
    unsafe {
        let combo=client.CreatePropertyCondition(UIA_ControlTypePropertyId,&VARIANT::from(UIA_ComboBoxControlTypeId.0)).ok()?;
        let el=doc.FindFirst(TreeScope_Descendants,&combo).ok()?;
        let classes=el.CurrentClassName().unwrap_or_default().to_string();
        (search_box("",&classes) || search_box(&el.CurrentName().unwrap_or_default().to_string(),"")).then_some(el)
    }
}
fn video_id(url:&str)->Option<&str>{
    url.strip_prefix(WATCH)?.split('&').next().filter(|id|id.len()==11 && id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_'))
}

#[path="wheel.rs"] pub(crate) mod wheel;
#[path="foreground_slice.rs"] mod slice;
#[path="youtube.rs"] mod youtube;
type Element=windows::core::AgileReference<IUIAutomationElement>;
#[derive(Clone)]
pub(super) struct Player {doc:Element,id:String,theater:Option<Element>,skip:Option<Element>}

// Resolve provider interfaces off the command path, on the existing foreground event.
pub(super) fn player(frame:&Value)->Option<Player>{
    let window=&frame["window"];
    if !window["title"].as_str()?.contains("YouTube"){return None;}
    let hwnd=HWND(window["windowId"].as_str()?.parse::<usize>().ok()? as _);
    focus(hwnd,window["pid"].as_u64()? as u32)?;
    let client=crate::shell_accessibility::create_non_focusing_automation().ok()?;
    let root=unsafe{client.ElementFromHandle(hwnd)}.ok()?;
    let cache=unsafe{client.CreateCacheRequest()}.ok()?;
    let doc=foreground::visible_document(&client,&root,&cache,Some(Duration::from_millis(200))).ok()?;
    let url=value(&doc)?;
    let id=video_id(&url)?.to_string();
    let button=|label|Element::new(&find(&client,&doc,UIA_ButtonControlTypeId,UIA_NamePropertyId,label)?).ok();
    let skip=frame["controls"].as_array()?.iter().find(|r|foreground::media(r)==Some("skip ad"))
        .and_then(|r|button(r["name"].as_str()?));
    Some(Player{doc:Element::new(&doc).ok()?,id,theater:foreground::THEATER.into_iter().find_map(button),skip})
}
impl Player {
 pub(super) fn invoke(&self,hwnd:HWND,pid:u32,cmd:&str,fresh:impl Fn()->bool,attempted:&mut bool)->Option<()> {
    let doc=self.doc.resolve().ok()?;
    if unsafe{doc.CurrentIsOffscreen().ok()?.as_bool()} || video_id(&value(&doc)?)?!=self.id{return None;}
    let button=match cmd {
        "theater_mode"=>self.theater.as_ref()?.resolve().ok()?,
        "skip ad"|"skip_ad"=>self.skip.as_ref()?.resolve().ok()?,
        "pause"|"play"=>{
            let client=crate::shell_accessibility::create_non_focusing_automation().ok()?;
            find(&client,&doc,UIA_ButtonControlTypeId,UIA_NamePropertyId,if cmd=="pause"{"Pause (k)"}else{"Play (k)"})?
        }
        _=>return None
    };
    let name=unsafe{button.CurrentName().ok()?.to_string()};
    let expected=if cmd=="skip_ad"{"skip ad"}else{cmd};
    if foreground::media(&json!({"role":"button","name":name}))!=Some(expected){return None;}
    let action=unsafe{button.GetCurrentPattern(UIA_InvokePatternId).ok()?.cast::<IUIAutomationInvokePattern>().ok()?};
    focus(hwnd,pid)?;
    if !fresh(){return None;}
    waypoint::element(&button,"reflex",0);
    *attempted=true;
    unsafe{action.Invoke()}.ok()
 }
}
pub(super) struct Program {
    pub hwnd:HWND,pub pid:u32,pub epoch:u64,pub deadline:Instant,
}
impl Program {
    fn ready(&self)->Result<(),String>{
        if Instant::now()>=self.deadline {return Err("plan expired".into());}
        if crate::win32::physical_input_epoch()?!=self.epoch {return Err("owner input".into());}
        let mut pid=0;
        if unsafe{GetWindowThreadProcessId(self.hwnd,Some(&mut pid))}==0 || pid!=self.pid {
            return Err("window identity changed".into());
        }
        Ok(())
    }


    fn control(&self,cmd:&str,details:&mut Value,attempted:&mut bool)->Result<(),String>{
        let client=crate::shell_accessibility::create_non_focusing_automation().map_err(|e|plan_error("player",e))?;
        let root=unsafe{client.ElementFromHandle(self.hwnd)}.map_err(|e|plan_error("browser",e))?;
        let cache=unsafe{client.CreateCacheRequest()}.map_err(|e|plan_error("cache",e))?;
        let doc=foreground::visible_document(&client,&root,&cache,Some(Duration::from_millis(300))).map_err(|_|"missing watch document")?;
        let url=value(&doc).ok_or("missing watch URL")?;
        let id=video_id(&url).ok_or("expected open YouTube watch page")?;
        if details["watchUrl"].as_str().and_then(video_id).is_some_and(|previous|previous!=id){return Err("video changed".into());}
        let modes=[foreground::THEATER,foreground::WIDE].concat();
        let labels:&[&str]=match cmd{
            "theater_mode"=>&modes,
            "play_pause"=>&["Pause (k)","Play (k)","Pause","Play"],
            "mute_toggle"=>&["Mute (m)","Unmute (m)","Mute","Unmute"],
            "skip_ad"=>&foreground::SKIP,
            _=>return Err("unknown player control".into())
        };
        let (label,el)=labels.iter().find_map(|&l|Some((l,find(&client,&doc,UIA_ButtonControlTypeId,UIA_NamePropertyId,l)?))).ok_or("player control unavailable")?;
        self.ready()?;
        if value(&doc).as_deref().and_then(video_id)!=Some(id) || name(&el).as_deref()!=Some(label){return Err("player changed".into());}
        details["watchUrl"]=json!(url);
        if !foreground::WIDE.contains(&label){
            waypoint::element(&el,"reflex",0);
            *attempted=true;
            youtube::invoke(&el)?;
        }
        Ok(())
    }
    fn current_page(&self)->Option<String>{
        let client=crate::shell_accessibility::create_non_focusing_automation().ok()?;
        let root=unsafe{client.ElementFromHandle(self.hwnd)}.ok()?;
        let cache=unsafe{client.CreateCacheRequest()}.ok()?;
        value(&foreground::visible_document(&client,&root,&cache,Some(Duration::from_millis(200))).ok()?)
    }
    pub fn step(&self,s:&Step,video:bool,details:&mut Value,attempted:&mut bool)->Result<(),String>{
        let Self{hwnd,pid,..}=*self;
        self.ready()?;
        let browser=crate::windows_stage::platform::chromium(pid);
        if let Step::Resolve(v)=s {
            if let Some(result)=self.special(v,attempted){return result;}
            if let Some(cmd)=v["reflex"].as_str(){return self.reflex(cmd,&v["args"],details,attempted);}
            if v["playFirstVideo"]==true {
                let url=details["search"].take();
                if let Some(dest)=url.as_str(){
                    if dest.starts_with("https://www.youtube.com/"){return self.watch(dest,v,details);}
                    return Err("No verified playback adapter for this page. Inspect its current controls.".into());
                }
                let page=self.current_page().ok_or("missing channel")?;
                let grid=youtube::navigation::grid(&page)?;
                *attempted=true;
                if page!=grid {
                    self.navigate(&grid)?;
                    details["previous"]=json!(page);
                }
                return self.watch(&grid,v,details);
            }
            if let Some(url)=v["navigate"].as_str().filter(|_|browser){
                let prior=if video {self.current_page()}else{None};
                *attempted=true;
                let start=Instant::now();
                self.navigate(url)?;
                details["inputDispatchMs"]=json!(start.elapsed().as_millis());
                if video {
                    details["previous"]=json!(prior);
                    if url==HOME {self.watch(url,&Value::Null,details)?;}
                    else {details["search"]=json!(url);}
                }
                return Ok(());
            }
        }
        let action=plan::resolve(s,self.deadline,||{
            self.ready()?;
            let request=json!({"windowId":(hwnd.0 as usize).to_string(),"maxElements":if browser{144}else{2048},
                "maxDepth":64,"maxDurationMs":if browser{500}else{650},"viewportOnly":browser});
            crate::shell_accessibility::window_structure(&request)
        })?;
        self.ready()?;
        if let Some(action)=action {
            match &action {
                Step::Click(x,y)=>waypoint::direct(*x,*y,"click"),
                Step::Move(x,y)=>waypoint::direct(*x,*y,"move"),
                Step::BrowserAddress(_) =>return Err("not a browser window".into()),
                _=>()
            }
            let _guard=match action {
                Step::Type(..)|Step::Click(..)|Step::Move(..)=>None,
                _=>Some(self.acquire()?),
            };
            *attempted=true;
            if let (Step::Resolve(v),Step::Target(x,y,key,_))=(s,&action){
                if v.get("uiaFocus").is_some()||v.get("uiaInvoke").is_some(){
                    return crate::shell_accessibility::editor::checked(hwnd,*x,*y,key,|el|unsafe{
                        if v.get("uiaFocus").is_some(){el.SetFocus().map_err(|e|plan_error("focus",e))}
                        else{el.GetCurrentPattern(UIA_InvokePatternId).and_then(|p|p.cast::<IUIAutomationInvokePattern>()).and_then(|p|p.Invoke()).map_err(|e|plan_error("invoke",e))}
                    });
                }
            }
            dispatch(hwnd,pid,&action)?;
        }
        Ok(())
    }
}

#[test]
fn latest_upload_is_a_distinct_native_program(){
    assert!(validate(&[json!({"navigate":"https://www.youtube.com/results?search_query=creator"}),json!({"playFirstVideo":true,"freshness":"latest","theaterMode":true})]).is_ok());
    assert!(validate(&[json!({"navigate":"https://www.youtube.com/results?search_query=creator"}),json!({"playFirstVideo":true,"send":true})]).is_err());
}
