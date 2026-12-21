//! UIA evidence for the active YouTube document. A search ranking is never an upload order.
use super::*;

const RESULT:&str="yt-simple-endpoint style-scope ytd-video-renderer";
const UPLOAD:&str="ytLockupMetadataViewModelTitle";
const CHANNEL:&str="channel-link yt-simple-endpoint style-scope ytd-channel-renderer";
const OWNER:&str="yt-simple-endpoint style-scope ytd-video-owner-renderer";

fn channel(el:&IUIAutomationElement)->Option<String>{
    let url=value(el)?;
    let handle=url.strip_prefix("https://www.youtube.com/@")?;
    (!handle.is_empty() && !handle.contains(['/','?','#','\\'])).then_some(url)
}
fn name(el:&IUIAutomationElement)->Option<String>{
    unsafe{el.CurrentName().ok().map(|s|s.to_string())}
}
fn age(text:&str)->Option<&str>{
    let input=text.trim().strip_suffix(" ago")?;
    let (number,unit)=input.split_at(input.find(|c:char|!c.is_ascii_digit())?);
    let unit=unit.trim_start();
    number.parse::<u32>().ok()?;
    matches!(unit,"s"|"m"|"h"|"d"|"w"|"y"|"second"|"seconds"|"minute"|"minutes"|"hour"|"hours"|"day"|"days"|"week"|"weeks"|"month"|"months"|"year"|"years").then_some(text.trim())
}
fn watch_age(doc:&IUIAutomationElement,title:&str)->Option<String>{
    let text=unsafe{doc.GetCurrentPattern(UIA_TextPatternId).ok()?.cast::<IUIAutomationTextPattern>().ok()?
        .DocumentRange().ok()?.GetText(4096).ok()?.to_string()};
    let after=text.split_once(title)?.1;
    let mut lines=after.lines().map(str::trim).take(50);
    let views=lines.find(|s|s.ends_with(" views") || s.ends_with(" view"))?;
    if !views.chars().next()?.is_ascii_digit(){return None;}
    lines.take(3).find_map(age).map(str::to_owned)
}
fn stale(age:&str)->bool{
    let number=age.chars().take_while(char::is_ascii_digit).collect::<String>();
    let unit=age[number.len()..].trim_start();
    let count=number.parse::<u32>().unwrap_or(u32::MAX);
    unit.starts_with("month") || unit.starts_with('y') || (unit.starts_with('w') && count>4) || (unit.starts_with('d') && count>30)
}
fn invoke(element:&IUIAutomationElement)->Result<(),String>{
    unsafe{element.GetCurrentPattern(UIA_InvokePatternId).and_then(|p|p.cast::<IUIAutomationInvokePattern>()).and_then(|p|p.Invoke())}
        .map_err(|e|plan_error("YouTube Invoke",e))
}
fn selection(chip:&IUIAutomationElement)->Option<IUIAutomationSelectionItemPattern>{
    unsafe{chip.GetCurrentPattern(UIA_SelectionItemPatternId).ok()?.cast().ok()}
}
fn result_channel(client:&IUIAutomation,link:&IUIAutomationElement)->Option<String>{
    let walker=unsafe{client.ControlViewWalker().ok()?};
    let mut parent=link.clone();
    for _ in 0..7 {
        parent=unsafe{walker.GetParentElement(&parent).ok()?};
        if unsafe{parent.CurrentControlType().ok()?}==UIA_DocumentControlTypeId {break;}
        if let Some(el)=find(client,&parent,UIA_HyperlinkControlTypeId,UIA_ClassNamePropertyId,"style-scope ytd-video-renderer"){
            if let Some(url)=channel(&el){return Some(url);}
        }
    }
    None
}
fn creator_matches(query:&str,title:&str)->bool {
    let norm=|s:&str|s.trim_start_matches('@').chars().filter(|c|c.is_alphanumeric()).flat_map(char::to_lowercase).collect::<String>();
    let expected=norm(query);
    !expected.is_empty() && expected==norm(title.trim_end_matches(" - YouTube"))
}
fn matches_title(label:&str,title:&str)->bool{
    if title.trim().is_empty(){return false;}
    let Some(suffix)=label.strip_prefix(title) else{return false;};
    suffix.is_empty() || (suffix.starts_with(' ') && suffix.split_whitespace().count()%2==0 &&
        suffix.split_whitespace().enumerate().all(|(i,s)|if i%2==0 {s.parse::<u32>().is_ok()} else{
            matches!(s.trim_end_matches(','),"second"|"seconds"|"minute"|"minutes"|"hour"|"hours")
        }))
}

impl Program {
    pub(super) fn watch(&self,expected:&str,step:&Value,details:&mut Value)->Result<(),String>{
        let client=crate::shell_accessibility::create_non_focusing_automation().map_err(|e|plan_error("YouTube UIA",e))?;
        let root=unsafe{client.ElementFromHandle(self.hwnd)}.map_err(|e|plan_error("browser window",e))?;
        let cache=unsafe{client.CreateCacheRequest()}.map_err(|e|plan_error("browser cache",e))?;
        let start=Instant::now();
        let latest=step["freshness"]=="latest";
        let theater=step["theaterMode"]==true;
        let mut videos:Option<String>=None;
        let mut picked:Option<(String,String,String)>=None;
        let mut changed_mode=false;
        let mut selected_latest=false;
        let mut stage="search";
        details["mismatches"]=json!(0);
        loop {
            self.ready().map_err(|e|format!("{e} waiting for {stage}"))?;
            if let Ok(doc)=foreground::visible_document(&client,&root,&cache,Some(Duration::from_millis(300))){
                let url=value(&doc).unwrap_or_default();
                let link=|class|find(&client,&doc,UIA_HyperlinkControlTypeId,UIA_ClassNamePropertyId,class);
                let button=|label|find(&client,&doc,UIA_ButtonControlTypeId,UIA_NamePropertyId,label);
                if step.is_null() && url==expected {
                    details["homeMs"]=json!(start.elapsed().as_millis());
                    return Ok(());
                }
                if let Some((id,label,creator))=&picked {
                    if let Some(actual)=video_id(&url){
                        stage="watch metadata";
                        let title=find(&client,&doc,UIA_TextControlTypeId,UIA_ClassNamePropertyId,"style-scope ytd-watch-metadata").and_then(|e|name(&e));
                        let owner=link(OWNER).and_then(|e|channel(&e));
                        if let (Some(title),Some(owner))=(title,owner){
                            if let Some(age)=watch_age(&doc,&title){
                                if actual!=id || creator!=&owner || !matches_title(label,&title) || latest && stale(&age) {
                                    details["mismatches"]=json!(1);
                                    if let Some(ref page)=videos{
                                        self.ready()?;
                                        navigate_omnibox(self.hwnd,self.pid,page,self.epoch)?;
                                    }
                                    return Err("Video identity or upload age mismatch. Inspect the channel before continuing.".into());
                                }
                                stage="active player";
                                let wide=theater && button("Default view (t)").is_some();
                                if theater && !wide && !changed_mode {
                                    if let Some(control)=button("Theater mode (t)") {
                                        self.ready()?;
                                        invoke(&control)?;
                                        changed_mode=true;
                                    }
                                }
                                if (!theater || wide) && button("Pause (k)").is_some() && value(&doc).as_deref()==Some(&url){
                                    self.ready()?;
                                    details["watchUrl"]=json!(url);
                                    details["title"]=json!(title);
                                    details["expectedTitle"]=json!(title);
                                    details["selectedId"]=json!(id);
                                    details["publishedAge"]=json!(age);
                                    details["channel"]=json!(owner);
                                    details["expectedChannel"]=json!(creator);
                                    details["latest"]=json!(latest);
                                    details["theaterMode"]=json!(wide);
                                    details["playerMs"]=json!(start.elapsed().as_millis()-details["resultsMs"].as_u64().unwrap_or(0) as u128);
                                    return Ok(());
                                }
                            }
                        }
                    }
                }else if latest && videos.is_none() && url==expected {
                    stage="creator channel";
                    if let Some(creator)=link(CHANNEL).and_then(|e|channel(&e)){
                        let page=format!("{creator}/videos");
                        self.ready()?;
                        navigate_omnibox(self.hwnd,self.pid,&page,self.epoch)?;
                        details["channelPage"]=json!(page);
                        videos=Some(page);
                        stage="Latest chip";
                    }
                }else if !step.is_null() && (if latest {videos.as_deref()==Some(url.as_str())}else{url==expected}) {
                    let candidate=if latest {
                        let chip=find(&client,&doc,UIA_TabItemControlTypeId,UIA_NamePropertyId,"Latest");
                        let choice=chip.as_ref().and_then(selection);
                        let active=choice.as_ref().and_then(|p|unsafe{p.CurrentIsSelected().ok()}).map(|b|b.as_bool());
                        if let (Some(false),Some(item))=(active,choice) {
                            if !selected_latest {
                                self.ready()?;
                                unsafe{item.Select()}.map_err(|e|plan_error("select Latest",e))?;
                                selected_latest=true;
                            }
                        }
                        if active==Some(true) {
                            let query=step["creator"].as_str().unwrap_or_default();
                            let handle=url.trim_end_matches("/videos").trim_start_matches(HOME);
                            if creator_matches(query,&name(&doc).unwrap_or_default()) || creator_matches(query,handle){
                                stage="latest upload";
                                link(UPLOAD).map(|el|(el,url.trim_end_matches("/videos").to_string()))
                            }else{stage="matching channel name";None}
                        }else{None}
                    }else{
                        link(RESULT).and_then(|el|Some((el.clone(),result_channel(&client,&el)?)))
                    };
                    if let Some((el,creator))=candidate {
                        let href=value(&el).ok_or("missing watch URL")?;
                        let id=video_id(&href).ok_or("invalid video link")?;
                        let label=name(&el).filter(|v|!v.is_empty()).ok_or("missing video title")?;
                        if value(&doc).as_deref()!=Some(&url) || value(&el).as_deref()!=Some(&href){return Err("listing changed".into());}
                        self.ready()?;
                        invoke(&el)?;
                        details["resultsMs"]=json!(start.elapsed().as_millis());
                        picked=Some((id.to_string(),label,creator));
                        stage="video landing";
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(45));
        }
    }
}

#[test]
fn upload_evidence_is_strict(){
    assert!(matches_title("Example 20 minutes","Example"));
    assert!(!matches_title("Example 2","Example"));
    assert!(!creator_matches("Strawberry Park","Strawberry Park Clips - YouTube"));
    assert!(stale(age("1 year ago").unwrap()));
    assert!(stale(age("2 months ago").unwrap()));
    assert!(!stale(age("20h ago").unwrap()));
}
