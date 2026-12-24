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
fn age(text:&str)->Option<&str>{
    let input=text.trim().strip_suffix(" ago")?;
    let (number,unit)=input.split_at(input.find(|c:char|!c.is_ascii_digit())?);
    let unit=unit.trim_start();
    number.parse::<u32>().ok()?;
    matches!(unit,"s"|"m"|"h"|"d"|"w"|"y"|"second"|"seconds"|"minute"|"minutes"|"hour"|"hours"|"day"|"days"|"week"|"weeks"|"month"|"months"|"year"|"years").then_some(text.trim())
}
fn document_text(doc:&IUIAutomationElement)->Option<String>{
    unsafe{Some(doc.GetCurrentPattern(UIA_TextPatternId).ok()?.cast::<IUIAutomationTextPattern>().ok()?
        .DocumentRange().ok()?.GetText(4096).ok()?.to_string())}
}
fn watch_age(doc:&IUIAutomationElement,title:&str)->Option<String>{
    let text=document_text(doc)?;
    watch_age_text(&text,title).map(str::to_owned)
}
fn watch_age_text<'a>(text:&'a str,title:&str)->Option<&'a str>{
    let after=text.split_once(title)?.1;
    let mut lines=after.lines().map(str::trim).take(50);
    let views=lines.find(|s|s.contains(" view"))?;
    let (count,rest)=views.split_once(" view")?;
    if !count.starts_with(|c:char|c.is_ascii_digit()) || count.contains(char::is_whitespace){return None;}
    let rest=rest.strip_prefix('s').unwrap_or(rest);
    if rest.is_empty(){return lines.take(3).find_map(age);}
    rest.starts_with(char::is_whitespace).then(||age(rest.trim()))?
}
fn stale(age:&str)->bool{
    let number=age.chars().take_while(char::is_ascii_digit).collect::<String>();
    let unit=age[number.len()..].trim_start();
    let count=number.parse::<u32>().unwrap_or(u32::MAX);
    unit.starts_with("month") || unit.starts_with('y') || (unit.starts_with('w') && count>4) || (unit.starts_with('d') && count>30)
}
pub(super) fn invoke(element:&IUIAutomationElement)->Result<(),String>{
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
    suffix.is_empty() || (suffix.starts_with(' ') && duration_seconds(suffix).is_some())
}
fn latest_name(label:&str)->bool{
    matches!(label.trim().to_ascii_lowercase().as_str(),"latest"|"latest, selected"|"latest selected"|"latest videos"|"newest"|"newest uploads"|"most recent")
}
fn selected(chip:&IUIAutomationElement)->Option<bool>{
    unsafe{
        if let Some(active)=selection(chip).and_then(|p|p.CurrentIsSelected().ok()){
            return Some(active.as_bool());
        }
        if let Ok(state)=chip.GetCurrentPattern(UIA_TogglePatternId).and_then(|p|p.cast::<IUIAutomationTogglePattern>()).and_then(|p|p.CurrentToggleState()){
            return Some(state==ToggleState_On);
        }
        let aria=chip.CurrentAriaProperties().ok()?.to_string();
        aria.split(';').find_map(|field|match field.trim(){
            "pressed=true"|"selected=true"=>Some(true),
            "pressed=false"|"selected=false"=>Some(false),
            _=>None
        })
    }
}
fn age_seconds(text:&str)->Option<u64>{
    let input=age(text)?.strip_suffix(" ago")?;
    let (n,unit)=input.split_at(input.find(|c:char| !c.is_ascii_digit())?);
    let factor=match unit.trim(){
        "s"|"second"|"seconds"=>1,"m"|"minute"|"minutes"=>60,
        "h"|"hour"|"hours"=>3600,"d"|"day"|"days"=>86400,"w"|"week"|"weeks"=>604800,
        "month"|"months"=>2592000,_=>31536000
    };
    Some(n.parse::<u64>().ok()?*factor)
}
// The UIA text provider groups title, views, age and More actions in grid order.
// Never skip a regular card whose age is missing or stale.
fn first_upload(grid:&str,selected:Option<bool>)->Option<(&str,&str)>{
    if selected==Some(false){return None;}
    let mut first=None;
    let mut ages=Vec::new();
    for block in grid.split("More actions").take(8){
        let lines:Vec<_>=block.lines().map(str::trim).filter(|s|!s.is_empty() && *s!="\u{fffc}").collect();
        if lines.iter().any(|l|matches!(*l,"Pinned"|"Pinned by creator"|"LIVE"|"Upcoming"|"Premiere"|"Shorts remix")){continue;}
        let Some(index)=lines.iter().position(|l|age(l).is_some()) else{
            if first.is_some(){break;}
            return None
        };
        let title=*lines.get(index.checked_sub(2)?)?;
        let published=lines[index];
        if !lines[index-1].starts_with(|c:char|c.is_ascii_digit()) && lines[index-1]!="No views"{return None;}
        let seconds=age_seconds(published)?;
        if ages.last().is_some_and(|a|*a>seconds){return None;}
        first.get_or_insert((title,published));
        ages.push(seconds);
        if ages.len()==3 {break;}
    }
    let (_,published)=first?;
    if stale(published) || (selected.is_none() && (ages.len()<3 || ages[0]>=ages[1])) {return None;}
    first
}

fn upload_link(client:&IUIAutomation,doc:&IUIAutomationElement,title:&str)->Option<IUIAutomationElement>{
    let matching=|e:&IUIAutomationElement|name(e).is_some_and(|s|matches_title(&s,title)) && value(e).is_some_and(|v|video_id(&v).is_some());
    let first=find(client,doc,UIA_HyperlinkControlTypeId,UIA_ClassNamePropertyId,UPLOAD)?;
    if matching(&first){return Some(first);}
    // A pinned card or live stream can precede the first regular upload.
    unsafe{
        let cond=client.CreatePropertyCondition(UIA_ClassNamePropertyId,&VARIANT::from(UPLOAD)).ok()?;
        let links=doc.FindAll(TreeScope_Descendants,&cond).ok()?;
        (1..links.Length().ok()?.min(8)).filter_map(|i|links.GetElement(i).ok()).find(matching)
    }
}
#[path="youtube_navigation.rs"] mod navigation;
use navigation::{destination,read_navigation};
impl Program {
    pub(super) fn watch(&self,expected:&str,step:&Value,details:&mut Value)->Result<(),String>{
        let client=crate::shell_accessibility::create_non_focusing_automation().map_err(|e|plan_error("YouTube UIA",e))?;
        let cache=unsafe{client.CreateCacheRequest()}.map_err(|e|plan_error("browser cache",e))?;
        let start=Instant::now();
        let latest=step["freshness"]=="latest";
        let theater=step["theaterMode"]==true;
        let mut videos=channel_page(expected).then(||expected.to_string());
        if videos.is_some(){details["channelPage"]=json!(expected);}
        let prior=details["previous"].take();
        let mut last_url=prior.as_str().map(str::to_owned);
        let mut via_link=false;
        let mut waiting=Instant::now();
        let mut loaded=false;
        let mut uia=Duration::ZERO;
        let mut load=Duration::ZERO;
        let mut work;
        let mut picked:Option<(String,String,String)>=None;
        let mut changed_mode=false;
        let mut playback=Playback::default();
        let mut resumed=false;
        let mut selected_latest=false;
        let mut recovered=false;
        let mut stage="search";
        details["mismatches"]=json!(0);
        loop {
            work=Instant::now();
            self.ready().map_err(|e|format!("{e} waiting for {stage}"))?;
            let read=||{
                let root=unsafe{client.ElementFromHandle(self.hwnd)}.ok()?;
                let doc=foreground::visible_document(&client,&root,&cache,Some(Duration::from_millis(300))).ok()?;
                let url=value(&doc).unwrap_or_default();
                Some((doc,url))
            };
            let next=navigation::next_page(videos.as_deref().unwrap_or(expected),last_url.as_deref().unwrap_or(""),via_link);
            let route=videos.as_ref().map(|_|next).zip(last_url.as_deref()).filter(|_|!loaded&&picked.is_none() &&
                waiting.elapsed()>=Duration::from_millis(350) && focus(self.hwnd,self.pid).is_none());
            if let Some((doc,url))=read_navigation(read,route,&mut recovered,||self.acquire())?{
                if route.is_none() && picked.is_none() && (!loaded || !url.starts_with(HOME)) {
                    if let Some(prev)=last_url.as_deref() {destination(&url,next,prev)?;}
                    else if waiting.elapsed()>Duration::from_millis(800){destination(&url,expected,"")?;}
                }
                if let Some(page)=videos.as_deref().filter(|page|via_link && *page!=next && url==next){
                    if navigation::open_videos(self,&client,&doc,next,page,waiting.elapsed())?{
                        last_url=Some(url);waiting=Instant::now();stage="Videos tab";
                    }
                    std::thread::sleep(Duration::from_millis(60));continue;
                }
                if !loaded && (if let Some((id,_,_))=&picked {video_id(&url)==Some(id.as_str())}
                    else {url==videos.as_deref().unwrap_or(expected)}) {
                    load+=waiting.elapsed();
                    details["pageLoadMs"]=json!(load.as_millis());
                    loaded=true;
                }
                let link=|class|find(&client,&doc,UIA_HyperlinkControlTypeId,UIA_ClassNamePropertyId,class);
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
                                        self.navigate(page)?;
                                    }
                                    return Err("Video identity or upload age mismatch. Inspect the channel before continuing.".into());
                                }
                                stage="active player";
                                let Ok(buttons)=watch_buttons(&client,&doc) else{std::thread::sleep(Duration::from_millis(80));continue;};
                                let button=|label:&str|buttons.iter().find(|(s,_)|s==label).map(|(_,el)|el.clone());
                                if value(&doc).as_deref().and_then(video_id)!=Some(id){return Err("watch page changed".into());}
                                let clock=seek_clock(&client,&doc);
                                // Landing evidence survives pre-roll. Only confirmed main playback gets watchUrl.
                                details["landedUrl"]=json!(format!("{WATCH}{id}"));
                                details["selectedId"]=json!(id);
                                details["expectedTitle"]=json!(title);
                                details["seekClock"]=json!(clock);
                                let playing=button("Pause (k)").or_else(||button("Pause"));
                                let Some(advanced)=playback.poll(self,&doc,id,&buttons,label[title.len()..].trim(),clock.as_deref(),playing.is_some(),details)? else{
                                    stage="selected video's seek clock (unconfirmed or pre-roll)";
                                    uia+=work.elapsed();
                                    std::thread::sleep(Duration::from_millis(180));
                                    continue;
                                };
                                let wide=theater && foreground::WIDE.into_iter().find_map(button).is_some();
                                if theater && !wide && !changed_mode {
                                    if let Some(control)=foreground::THEATER.into_iter().find_map(button) {
                                        self.ready()?;
                                        if !name(&control).is_some_and(|s|foreground::THEATER.contains(&s.as_str())){return Err("player changed".into());}
                                        waypoint::element(&control,"click",0);
                                        invoke(&control)?;
                                        changed_mode=true;
                                    }
                                }
                                if playing.is_none() && !resumed {
                                    if let Some(play)=button("Play (k)").or_else(||button("Play")){
                                        self.ready()?;
                                        if value(&doc).as_deref().and_then(video_id)!=Some(id) || !matches!(name(&play).as_deref(),Some("Play (k)"|"Play")){return Err("video changed".into());}
                                        invoke(&play)?;
                                        resumed=true;
                                    }
                                }
                                if let Some(player)=playing.filter(|_|advanced && (!theater || wide) && value(&doc).as_deref().and_then(video_id)==Some(id)){
                                    self.ready()?;
                                    waypoint::element(&player,"hover",0);
                                    details["watchUrl"]=json!(url);
                                    details["clockAdvanced"]=json!(true);
                                    details["title"]=json!(title);
                                    details["publishedAge"]=json!(age);
                                    details["channel"]=json!(owner);
                                    details["expectedChannel"]=json!(creator);
                                    details["latest"]=json!(latest);
                                    details["theaterMode"]=json!(wide);
                                    details["playerMs"]=json!(start.elapsed().as_millis()-details["resultsMs"].as_u64().unwrap_or(0) as u128);
                                    details["uiaReadMs"]=json!((uia+work.elapsed()).as_millis());
                                    return Ok(());
                                }
                            }
                        }
                    }
                }else if latest && videos.is_none() && url==expected {
                    stage="creator channel";
                    if let Some((el,creator))=link(CHANNEL).and_then(|e|Some((e.clone(),channel(&e)?))){
                        if let Some(search)=search_input(&client,&doc){
                            waypoint::element(&search,"move",0);
                        }
                        waypoint::element(&el,"hover",0);
                        let page=format!("{creator}/videos");
                        self.ready()?;
                        uia+=work.elapsed();
                        let input=Instant::now();
                        via_link=navigation::open_creator(self,&doc,&el,expected,&creator,&page)?;
                        details["inputDispatchMs"]=json!(details["inputDispatchMs"].as_u64().unwrap_or(0)+input.elapsed().as_millis() as u64);
                        work=Instant::now();
                        waiting=work;loaded=false;
                        last_url=Some(expected.to_owned());
                        details["channelPage"]=json!(page);
                        videos=Some(page);
                        stage="channel navigation";
                    }
                }else if !step.is_null() && (if latest {videos.as_deref()==Some(&url)}else{url==expected}) {
                    let candidate=if latest {
                        let chip=find(&client,&doc,UIA_TabItemControlTypeId,UIA_NamePropertyId,"Latest")
                            .or_else(||find(&client,&doc,UIA_ButtonControlTypeId,UIA_NamePropertyId,"Latest"))
                            .or_else(||[UIA_ButtonControlTypeId,UIA_RadioButtonControlTypeId,UIA_TabItemControlTypeId].into_iter()
                                .find_map(|ty|find(&client,&doc,ty,UIA_ClassNamePropertyId,"ytChipShapeButtonReset")
                                    .filter(|el|name(el).is_some_and(|s|latest_name(&s)))));
                        let active=chip.as_ref().and_then(selected);
                        if active==Some(false) && !selected_latest {
                            self.ready()?;
                            let item=chip.as_ref().unwrap();
                            waypoint::element(item,"click",0);
                            if let Some(choice)=selection(item){
                                unsafe{choice.Select()}.map_err(|e|plan_error("select Latest",e))?;
                            }else{invoke(item)?;}
                            selected_latest=true;
                        }
                        let query=step["creator"].as_str().unwrap_or_default();
                        let channel_url=url.trim_end_matches("/videos");
                        let handle=channel_url.trim_start_matches(HOME);
                        if !creator_matches(query,&name(&doc).unwrap_or_default()) && !creator_matches(query,handle){
                            stage="matching channel name";None
                        }else{
                            stage="ordered uploads";
                            document_text(&doc).and_then(|grid|{
                                let (title,age)=first_upload(&grid,active)?;
                                let el=upload_link(&client,&doc,title)?;
                                if let Some(tab)=find(&client,&doc,UIA_TabItemControlTypeId,UIA_NamePropertyId,"Videos"){
                                    waypoint::element(&tab,"move",0);
                                }
                                if let Some(chip)=&chip {waypoint::element(chip,"hover",0);}
                                details["listingAge"]=json!(age);
                                details["latestSource"]=json!(if active==Some(true){"selected"}else{"ordered-grid"});
                                Some((el,channel_url.to_string()))
                            })
                        }
                    }else{
                        link(RESULT).and_then(|el|Some((el.clone(),result_channel(&client,&el)?)))
                    };
                    if let Some((el,creator))=candidate {
                        let href=value(&el).ok_or("missing watch URL")?;
                        let id=video_id(&href).ok_or("invalid video link")?;
                        let label=name(&el).filter(|v|!v.is_empty()).ok_or("missing video title")?;
                        if value(&doc).as_deref()!=Some(&url) || value(&el).as_deref()!=Some(&href){return Err("listing changed".into());}
                        self.ready()?;
                        waypoint::video(self.hwnd,&client,&el);
                        uia+=work.elapsed();
                        let input=Instant::now();
                        invoke(&el)?;
                        details["inputDispatchMs"]=json!(details["inputDispatchMs"].as_u64().unwrap_or(0)+input.elapsed().as_millis() as u64);
                        work=Instant::now();
                        waiting=work;loaded=false;
                        details["resultsMs"]=json!(start.elapsed().as_millis());
                        picked=Some((id.to_string(),label,creator));
                        stage="video landing";
                    }
                }
            }
            uia+=work.elapsed();
            std::thread::sleep(Duration::from_millis(30));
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

#[test]
fn cut5_search_move_tracks_the_real_youtube_input() {
    let classes="ytSearchboxComponentInput ytSearchboxComponentInputTextArea yt-searchbox-input title";
    assert!(search_box("Search or ask a question",classes));
    assert!(search_box("Search",classes));
    assert!(search_box("",classes));
    assert!(!search_box("Filter","ytSearchboxComponentInputTextArea"));
}

#[test]
fn cut5_watch_age_stays_with_the_verified_video() {
    let title = "Muscle Larping…LMAO";
    for (metadata,expected) in [("48K views  1d ago","1d ago"),("48K views\n1 day ago","1 day ago"),("1 view  23h ago","23h ago")] {
        let text = format!("{title}\nStrawberry Park\n{metadata}\nSponsored\n3d ago");
        assert_eq!(watch_age_text(&text,title),Some(expected));
    }
    assert_eq!(watch_age_text("Title\n48K views  2 months ago\n1d ago","Title"),Some("2 months ago"));
    assert_eq!(watch_age_text("Title\n48K views  Sponsored\n1d ago","Title"),None);
    assert_eq!(watch_age_text("Other\n48K views  1d ago","Title"),None);
}

#[test]
fn cut5_latest_grid_and_variants(){
    let grid="Latest\nPopular\nOldest\n\u{fffc}\nPinned\nArchive\n85K\n2y ago\nMore actions\nMuscle Larping…LMAO\n46K\n22h ago\nMore actions\nSecond\n14K\n3d ago\nMore actions\nThird\n75K\n5d ago\nMore actions";
    assert!(latest_name("Latest, selected"));
    assert!(latest_name("Newest uploads"));
    assert!(!latest_name("Latest news"));
    for state in [Some(true),None] {
        assert_eq!(first_upload(grid,state),Some(("Muscle Larping…LMAO","22h ago")));
    }
    assert!(first_upload(grid,Some(false)).is_none());
    assert!(first_upload(&grid.replace("22h ago","2 months ago"),Some(true)).is_none());
    assert!(first_upload(&grid.replace("22h ago","6d ago"),None).is_none());
    assert!(first_upload(&grid.replace("22h ago",""),Some(true)).is_none());
    assert!(first_upload(&grid.replace("22h ago","6d ago"),Some(true)).is_none());
}
