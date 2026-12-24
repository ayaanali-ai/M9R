//! Keep the renderer visible across a channel transition without repeating the input.
use super::*;

pub(in crate::eyes::browser) fn grid(url:&str)->Result<String,String>{
    let url=url.trim_end_matches('/');
    let page=if channel_page(url){url.to_string()}else{format!("{url}/videos")};
    channel_page(&page).then_some(page).ok_or("expected an attached YouTube channel".into())
}
#[test]
fn t1191_attached_channel_continuation(){
    assert!(compile(&json!([{"playFirstVideo":true,"freshness":"latest"}])).is_ok());
    let page="https://www.youtube.com/@studio/videos";
    assert_eq!(grid("https://www.youtube.com/@studio").unwrap(),page);
    assert_eq!(grid(page).unwrap(),page);
    assert!(grid("https://example.org/@studio").is_err());
    assert!(grid("https://www.youtube.com/watch?v=abcdefghijk").is_err());
}

// Only the link path may visit the exact creator before the Videos grid.
pub(super) fn next_page<'a>(page:&'a str,previous:&str,via_link:bool)->&'a str {
    page.strip_suffix("/videos").filter(|c|via_link && *c!=previous).unwrap_or(page)
}

pub(super) fn open_creator(plan:&Program,doc:&IUIAutomationElement,el:&IUIAutomationElement,
                          search:&str,creator:&str,page:&str)->Result<bool,String>{
    let link=unsafe{el.GetCurrentPattern(UIA_InvokePatternId).and_then(|p|p.cast::<IUIAutomationInvokePattern>())};
    plan.ready()?;
    if value(doc).as_deref()!=Some(search) || channel(el).as_deref()!=Some(creator) || !channel_page(page){
        return Err("creator link changed".into());
    }
    let Ok(link)=link else {plan.navigate(page)?;return Ok(false);};
    unsafe{link.Invoke()}.map_err(|e|plan_error("open creator link",e))?;
    Ok(true)
}

// Chromium can acknowledge SelectionItem.Select without activating the tab.
fn tab_target(r:RECT,id:Vec<i32>)->Result<Step,String>{
    if r.right<=r.left || r.bottom<=r.top || id.is_empty(){return Err("missing tab target".into());}
    Ok(Step::Target(r.left.midpoint(r.right),r.top.midpoint(r.bottom),json!(id).to_string(),0))
}
pub(super) fn activate_tab(plan:&Program,doc:&IUIAutomationElement,url:&str,tab:&IUIAutomationElement,
                matches:impl FnOnce(&str)->bool)->Result<(),String>{
    let _guard=plan.acquire()?;
    let rect=unsafe{tab.CurrentBoundingRectangle()}.map_err(|e|plan_error("tab bounds",e))?;
    let step=tab_target(rect,crate::shell_accessibility::element_runtime_id(tab).ok_or("missing tab identity")?)?;
    if !name(tab).as_deref().is_some_and(matches) || value(doc).as_deref()!=Some(url)
        || focus(plan.hwnd,plan.pid).is_none(){return Err("channel or tab changed".into());}
    plan.ready()?;
    dispatch(plan.hwnd,plan.pid,&step)
}
#[test]
fn t1189_videos_uses_identity_checked_activation_before_grid_readback(){
    let r=RECT{left:282,top:749,right:345,bottom:810};
    assert_eq!(tab_target(r,vec![42,17]).unwrap(),Step::Target(313,779,"[42,17]".into(),0));
    assert!(tab_target(r,vec![]).is_err());
    assert!(tab_target(RECT::default(),vec![42,17]).is_err());
    let grid="https://www.youtube.com/@strawberryparkchannel/videos";
    let creator=next_page(grid,"",true);
    assert!(!destination(creator,grid,creator).unwrap());
    assert!(destination(grid,grid,creator).unwrap());
}

pub(super) fn open_videos(actual:Option<&str>,page:&str,navigate:impl FnOnce(&str)->Result<(),String>)->Result<(),String>{
    if actual.is_none() || actual!=page.strip_suffix("/videos"){return Err("channel changed".into());}
    navigate(page)
}
pub(super) fn destination(actual: &str, expected: &str, previous: &str) -> Result<bool, String> {
    if actual == expected {
        return Ok(true);
    }
    if actual.is_empty() || actual == previous || actual == "about:blank" {
        return Ok(false);
    }
    Err("navigation mismatch: unexpected destination host or URL".into())
}
pub(super) fn read_navigation<T, G>(
    mut read: impl FnMut() -> Option<(T, String)>,
    route: Option<(&str, &str)>,
    recovered: &mut bool,
    acquire: impl FnOnce() -> Result<G, String>,
) -> Result<Option<(T, String)>, String> {
    let doc = read();
    let Some((expected, previous)) = route else {
        return Ok(doc);
    };
    let arrived = |item: &Option<(T, String)>| {
        destination(item.as_ref().map_or("", |(_, url)| url), expected, previous)
    };
    if arrived(&doc)? {
        return Ok(doc);
    }
    if *recovered {
        return Ok(None);
    }
    // Re-expose the renderer once. No keys, clicks or replay of the navigation.
    *recovered = true;
    let _guard = acquire()?;
    let fresh = read();
    Ok(if arrived(&fresh)? { fresh } else { None })
}

#[cfg(test)]
mod tests {
    use super::super::first_upload;
    use super::*;
    #[test]
    fn t1191_creator_link_navigates_directly_to_grid_without_tab_activation() {
        let search="https://www.youtube.com/results?search_query=Strawberry+Park";
        let creator="https://www.youtube.com/@strawberryparkchannel";
        let grid="https://www.youtube.com/@strawberryparkchannel/videos";
        let mut recovered=false;
        let mut read=|observed:&str, previous:&str| {
            read_navigation(||Some(((),observed.to_owned())),Some((next_page(grid,previous,true),previous)),&mut recovered,||Ok(()))
        };
        assert!(read(search,search).unwrap().is_none());
        assert!(read("https://www.youtube.com/@other",search).is_err());
        assert!(read(creator,search).expect("the existing channel link must be usable without a second omnibox").is_some());
        assert!(open_videos(Some("https://www.youtube.com/@other"),grid,|_|panic!()).is_err());
        let mut target=String::new();
        open_videos(Some(creator),grid,|page|{target=page.to_owned();Ok(())}).unwrap();
        assert_eq!(target,grid);
        assert!(read(creator,creator).unwrap().is_none());
        assert!(read(&target,creator).unwrap().is_some());
        assert_eq!(next_page(grid,search,false),grid);
    }
    #[test]
    fn t1178_channel_transition_recovers_without_replaying_navigation() {
        use std::cell::Cell;
        let search = "https://www.youtube.com/results?search_query=Strawberry+Park";
        let page = "https://www.youtube.com/@strawberryparkchannel/videos";
        let grid = "Latest\nFirst regular upload\n83K\n1d ago\nMore actions";
        let focused = Cell::new(false);
        let mut recovered = false;
        let mut observe = |before: &str| {
            read_navigation(
                || {
                    if focused.get() {
                        Some((grid, page.to_owned()))
                    } else if before.is_empty() {
                        None
                    } else {
                        Some(("", before.to_owned()))
                    }
                },
                Some((page, search)),
                &mut recovered,
                || {
                    focused.set(true);
                    Ok(())
                },
            )
            .map(|doc| doc.and_then(|(text, _)| first_upload(text, Some(true))))
        };
        assert!(observe("https://www.youtube.com/@other/videos").is_err());
        assert!(!focused.get());
        assert_eq!(observe(""), Ok(Some(("First regular upload", "1d ago"))));
        focused.set(false);
        assert_eq!(observe(search), Ok(None));
        assert!(!focused.get());
        let mut reads = 0;
        assert!(read_navigation(
            || {
                reads += 1;
                (reads == 2).then(|| (grid, "https://example.org".into()))
            },
            Some((page, search)),
            &mut false,
            || Ok(())
        )
        .is_err());
    }

    #[test]
    fn navigation_readback_and_wrong_host() {
        let page = "https://www.youtube.com/@creator/videos";
        let prev = "https://www.youtube.com/results?search_query=creator";
        let entered = std::cell::Cell::new(false);
        let bad = super::super::super::super::confirm_address(
            page,
            || Some(page[1..].to_owned()),
            || {
                entered.set(true);
                Ok(())
            },
        );
        assert!(bad.is_err() && !entered.get());
        assert!(super::super::super::super::confirm_address(
            page,
            || Some(page.to_owned()),
            || Ok(())
        )
        .is_ok());
        assert_eq!(destination(prev, page, prev), Ok(false));
        assert_eq!(destination(page, page, prev), Ok(true));
        assert!(destination("https://www.google.com/search?q=ttps", page, prev).is_err());
        assert!(destination("https://www.youtube.com.fake/@creator/videos", page, prev).is_err());
    }
}
