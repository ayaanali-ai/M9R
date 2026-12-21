//! Cursor-free foreground navigation and verified YouTube playback. Never replay an invocation.
use super::*;
use windows::core::Interface;
use windows::Win32::{System::Variant::VARIANT, UI::Accessibility::*};

const HOME:&str="https://www.youtube.com/";
const WATCH:&str="https://www.youtube.com/watch?v=";
pub(super) fn validate(items:&[Value])->Result<(),String>{
    if !items.iter().any(|s|s.get("playFirstVideo").is_some()){return Ok(());}
    let items=if items.len()==3 && items[0]["navigate"]==HOME {&items[1..]}else{items};
    if let [search,last]=items {
        if last==&json!({"playFirstVideo":true}) && search["navigate"].as_str()
            .and_then(|s|s.strip_prefix("https://www.youtube.com/results?search_query="))
            .is_some_and(|q|!q.is_empty() && !q.contains(['&','#'])) {return Ok(());}
    }
    Err("expected exact YouTube search before playback".into())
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
fn video_id(url:&str)->Option<&str>{
    url.strip_prefix(WATCH)?.split('&').next().filter(|id|id.len()==11 && id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_'))
}

pub(super) struct Program {
    pub hwnd:HWND,pub pid:u32,pub epoch:u64,pub deadline:Instant,
}
impl Program {
    fn ready(&self)->Result<(),String>{
        if Instant::now()>=self.deadline {return Err("plan expired".into());}
        if crate::win32::physical_input_epoch()?!=self.epoch {return Err("owner input".into());}
        focus(self.hwnd,self.pid).ok_or("lost foreground")?;
        Ok(())
    }

    fn wait_page(&self,expected:&str,video:bool,details:&mut Value)->Result<(),String>{
        let client=crate::shell_accessibility::create_non_focusing_automation().map_err(|e|plan_error("browser UIA",e))?;
        let root=unsafe{client.ElementFromHandle(self.hwnd)}.map_err(|e|plan_error("browser window",e))?;
        let cache=unsafe{client.CreateCacheRequest()}.map_err(|e|plan_error("browser cache",e))?;
        let start=Instant::now();
        let mut selected=None;
        let mut stage="document";
        loop {
            self.ready().map_err(|err|format!("{err} waiting for {stage}"))?;
            if let Ok(doc)=foreground::visible_document(&client,&root,&cache,Some(Duration::from_millis(250))) {
                let url=value(&doc).unwrap_or_default();
                if let Some(ref id)=selected {
                    if let Some(actual)=video_id(&url){
                        if actual!=id {return Err("different video opened".into());}
                        details["watchUrl"]=json!(url);
                        stage="player";
                        if find(&client,&doc,UIA_ButtonControlTypeId,UIA_NamePropertyId,"Pause (k)").is_some(){
                            self.ready()?;
                            details["playerMs"]=json!(start.elapsed().as_millis()-details["resultsMs"].as_u64().unwrap_or(0) as u128);
                            return Ok(());
                        }
                    }
                }else if url==expected {
                    if !video {
                        details["homeMs"]=json!(start.elapsed().as_millis());
                        return Ok(());
                    }
                    stage="first video";
                    if let Some(link)=find(&client,&doc,UIA_HyperlinkControlTypeId,UIA_ClassNamePropertyId,"yt-simple-endpoint style-scope ytd-video-renderer"){
                        let href=value(&link).ok_or("video URL unavailable")?;
                        let id=video_id(&href).ok_or("not a watch link")?;
                        if value(&doc).as_deref()!=Some(expected){return Err("search changed".into());}
                        self.ready()?;
                        let invoke=unsafe{link.GetCurrentPattern(UIA_InvokePatternId).and_then(|p|p.cast::<IUIAutomationInvokePattern>())}
                            .map_err(|e|plan_error("video link",e))?;
                        if value(&link).as_deref()!=Some(&href){return Err("link changed".into());}
                        self.ready()?;
                        unsafe{invoke.Invoke()}.map_err(|e|plan_error("video invoke",e))?;
                        details["resultsMs"]=json!(start.elapsed().as_millis());
                        selected=Some(id.to_string());
                        stage="watch URL";
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    }

    pub fn step(&self,s:&Step,video:bool,details:&mut Value,attempted:&mut bool)->Result<(),String>{
        let Self{hwnd,pid,epoch,..}=*self;
        self.ready()?;
        let browser=crate::windows_stage::platform::chromium(pid);
        if let Step::Resolve(v)=s {
            if v["playFirstVideo"]==true {
                let url=details["search"].take();
                return self.wait_page(url.as_str().ok_or("missing search")?,true,details);
            }
            if let Some(url)=v["navigate"].as_str().filter(|_|browser){
                *attempted=true;
                navigate_omnibox(hwnd,pid,url,epoch)?;
                if video {
                    if url==HOME {self.wait_page(url,false,details)?;}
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
                Step::Target(x,y,..)|Step::Navigate(x,y,..)|Step::Type(x,y,..)|Step::Click(x,y)|Step::Move(x,y)
                    =>println!("{}",json!({"point":[x,y]})),
                Step::BrowserAddress(_) =>return Err("not a browser window".into()),
                _=>()
            }
            *attempted=true;
            dispatch(hwnd,pid,&action)?;
        }
        Ok(())
    }
}
