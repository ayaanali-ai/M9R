#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn document_controls_survive_exhausted_toolbar_budget() {
        let viewport = RECT {
            left: 0,
            top: 0,
            right: 1280,
            bottom: 800,
        };
        for passive in [true, false] {
            let result = controls_in(viewport, passive, |document, _| {
                let row = |i, role: &str, y| {
                    json!({"runtimeId":[42,i],"label":format!("control-{i}"),"role":role,
                        "depth":i,"enabled":true,"rect":{"x":20,"y":y,"width":32,"height":15}})
                };
                let mut rows: Vec<_> = if document {
                    vec![
                        row(20, "document", 100),
                        row(21, "edit", 120),
                        row(22, "hyperlink", 160),
                        row(23, "button", 220),
                        row(24, "button", 900),
                        row(25, "edit", 250),
                    ]
                } else {
                    (1..20).map(|i| row(i, "button", 10)).collect()
                };
                if document {
                    rows.push(row(1, "button", 10));
                    rows[5]["valueRedacted"] = json!(true);
                    rows.extend((30..220).map(|i| row(i, "button", 300)));
                    rows.last_mut().unwrap()["label"]=json!("Skip ad");
                }
                Ok(json!({"budgetExceeded":!document,"elements":rows}))
            });
            let rows = result.as_array().unwrap();
            if passive { assert!(rows.iter().any(|r| r["name"]=="Skip ad")); }
            for id in [1, 21, 22, 23] {
                assert!(
                    rows.iter().any(|r| r["name"] == format!("control-{id}")),
                    "missing control {id}"
                );
            }
            assert_eq!(rows.len(), 128);
            assert_eq!(rows.iter().filter(|r| r["name"] == "control-1").count(), 1);
            assert!(!rows
                .iter()
                .any(|r| r["name"] == "control-24" || r["name"] == "control-25"));
        }
    }
    #[test]
    fn dirty_rect_ignores_pitch_and_repeats() {
        let mut old = Vec::new();
        let mut bgra = [0u8; 24];
        assert_eq!(diff(&mut old, &bgra, 12, 2, 2, None).0, Some([0, 0, 2, 2]));
        bgra[8] = 44;
        assert_eq!(diff(&mut old, &bgra, 12, 2, 2, None).0, None);
        bgra[18] = 255;
        let result = diff(&mut old, &bgra, 12, 2, 2, Some([1, 1, 1, 1, 0xff0000]));
        assert_eq!(result, (Some([1, 1, 1, 1]), true));
        assert_eq!(diff(&mut old, &bgra, 12, 2, 2, Some([0, 0, 1, 1, 0xff0000])), (None, false));
    }
    #[test]
    fn editor_batch_decodes_broker_payload() {
        let batch = compile(&json!([{"click":[4,5],"text":"Hello","runtime":"[1,2]"}])).unwrap();
        assert!(matches!(&batch[0], Step::Type(4, 5, id, text,None) if id == "[1,2]" && text == "Hello"));
        assert!(compile(&json!([{"click":[4,5],"text":"Hello"}])).is_err());
        assert!(compile(&json!([{"click":[4,5],"key":"Enter"}])).is_err());
    }

    #[test]
    fn chrome_plan_resolves_fresh_after_navigation() {
        let plan = compile(&json!([
            {"navigate":"https://www.youtube.com/"},
            {"waitFor":{"role":"edit","label":"Search"}},
            {"type":{"role":"edit","label":"Search"},"text":"mars"},
            {"verify":{"role":"edit","label":"Search","value":"mars"}}
        ])).unwrap();
        let page=|doc:i32, x:i32,value:&str|json!({"status":"complete","elements":[
            {"role":"tab item","selected":true,"runtimeId":[7]},
            {"role":"edit","label":"Address","className":"Chrome_OmniboxView","path":[0,1],"runtimeId":[1],
             "enabled":true,"actions":{"setValue":true},"rect":{"x":50,"y":0,"width":400,"height":40},
             "value":if doc==2 {"about:blank"} else {"https://www.youtube.com/"}},
            {"role":"document","label":"YouTube","path":[1],"runtimeId":[doc]},
            {"role":"button","label":"Search","runtimeId":[4]},
            {"role":"edit","label":"Search","value":value,"enabled":true,"runtimeId":[doc,x],
             "actions":{"setValue":true},"rect":{"x":x,"y":100,"width":80,"height":30}}
        ]});
        let mut pages=[page(2,10,""),page(3,70,""),page(3,90,""),page(3,90,"mars")].into_iter();
        let until=Instant::now()+Duration::from_secs(2);
        let mut actions=vec![];
        fire(&mut Some(plan.clone()),true,|s|{
            if let Some(action)=plan::resolve(s,until,||Ok(pages.next().unwrap()))? {actions.push(action);}
            Ok(())
        }).unwrap();
        assert!(pages.next().is_none());
        assert!(matches!(&actions[..],[Step::Navigate(250,20,..),Step::Type(130,115,key,text,None)] if key=="[3,90]" && text=="mars"));
        let code=windows::core::Error::empty();
        assert_eq!(plan_error("ElementFromPoint",code), "ElementFromPoint returned no result (HRESULT 0)");
        let mut partial=page(3,90,"");
        partial["status"]=json!("partial");
        let mut scans=[page(3,90,"transient")].into_iter();
        let exact=Step::Resolve(json!({"type":{"role":"edit","label":"Search","value":""},"text":"mars"}));
        assert!(plan::resolve(&exact,until,||Ok(scans.next().unwrap())).is_err());
        assert!(plan::resolve(&plan[2],until,||Ok(partial.clone())).is_ok());
        let mut duplicate=page(3,90,"");
        let editor=duplicate["elements"][4].clone();
        duplicate["elements"].as_array_mut().unwrap().push(editor);
        assert_eq!(plan::resolve(&plan[2],until,||Ok(duplicate.clone())).unwrap_err(),"ambiguous control");
        assert!(plan::resolve(&plan[2],until,||Ok(page(4,90,"existing"))).is_ok());
    }

    #[test]
    fn batch_validation_and_one_shot_latency() {
        assert!(compile(&json!([{"click":[2,3]},{"key":"INVALID"}])).is_err());
        let batch = compile(&json!([{"move":[4,5]},{"key":"Enter"},{"click":[4,5]}])).unwrap();
        let mut seen = vec![];
        execute(&batch, |s| {
            seen.push(s.clone());
            Ok(())
        })
        .unwrap();
        assert_eq!(seen, batch);
        let mut cache = vec![0u32; 65536];
        let mut bytes = vec![0u8; 262144];
        let mut samples = Vec::new();
        for i in 1..=100 {
            bytes[262142] = i;
            let start = Instant::now();
            let mut armed = Some(batch.clone());
            let (_, hit) = diff(&mut cache, &bytes, 1024, 256, 256, Some([0, 0, 256, 256, (i as u32) << 16]));
            let mut count = 0;
            for _ in 0..2 {
                fire(&mut armed, hit, |_| {
                    count += 1;
                    Ok(())
                })
                .unwrap();
            }
            samples.push(start.elapsed().as_micros());
            assert_eq!(count, 3);
        }
        samples.sort();
        eprintln!(
            "256x256 BGRA to mock dispatch us median={} p95={} max={}",
            samples[50], samples[94], samples[99]
        );
        assert!(samples[94] < 20000);
    }
}
use serde_json::{json, Value};
use std::time::Instant;
#[derive(Clone, Debug, PartialEq)]
enum Step {
    Resolve(Value),
    Target(i32,i32,String,i32),
    Navigate(i32,i32,String,String),
    BrowserAddress(String),
    Type(i32,i32,String,String,Option<String>),
    Click(i32, i32),
    Move(i32, i32),
    Key(u16),
}
fn point(p: &Value) -> Result<(i32, i32), String> {
    let coord = |v: &Value| {
        v.as_i64().and_then(|n| i16::try_from(n).ok()).map(i32::from).ok_or("bad point".to_string())
    };
    Ok((coord(&p[0])?, coord(&p[1])?))
}
fn compile(v: &Value) -> Result<Vec<Step>, String> {
    let items = v.as_array().filter(|a| (1..=32).contains(&a.len())).ok_or("expected 1-32 steps")?;
    items
        .iter()
        .map(|s| {
            if ["navigate","waitFor","verify","type","scroll"].iter().any(|k| s.get(k).is_some()) || s["click"].is_object() {
                plan::validate(s)?;
                return Ok(Step::Resolve(s.clone()));
            }
            let bound = s.get("click").is_some() && s["runtime"].as_str().is_some_and(|v| !v.is_empty());
            if s.as_object().map(|o| o.len()) != Some(if bound { 2 + usize::from(s.get("text").is_some()) } else { 1 }) {
                return Err("one action per step".into());
            }
            if let Some(p) = s.get("click") {
                let (x, y) = point(p)?;
                if let Some(text)=s.get("text") {
                    return Ok(Step::Type(x,y,s["runtime"].as_str().filter(|id| !id.is_empty()).ok_or("missing runtime")?.into(),
                        text.as_str().filter(|t| !t.is_empty() && t.len()<=16384).ok_or("invalid text")?.into(),None));
                }
                if let Some(id) = s["runtime"].as_str() {
                    return Ok(Step::Target(x,y,id.into(),0));
                }
                return Ok(Step::Click(x, y));
            }
            if let Some(p) = s.get("move") {
                let (x, y) = point(p)?;
                return Ok(Step::Move(x, y));
            }
            let (vk, _) = s["key"].as_str().and_then(crate::win32::vk_for_key_name).ok_or("invalid key")?;
            Ok(Step::Key(vk))
        })
        .collect()
}
fn execute(steps: &[Step], f: impl FnMut(&Step) -> Result<(), String>) -> Result<(), String> {
    steps.iter().try_for_each(f)
}
fn fire(
    armed: &mut Option<Vec<Step>>,
    hit: bool,
    f: impl FnMut(&Step) -> Result<(), String>,
) -> Result<(), String> {
    if hit {
        if let Some(batch) = armed.take() {
            execute(&batch, f)?
        }
    }
    Ok(())
}
type Watch = [u32; 5];
#[path = "eyes_capture.rs"]
mod capture;
#[cfg(test)]
fn diff(
    old: &mut Vec<u32>,
    bytes: &[u8],
    pitch: usize,
    w: usize,
    h: usize,
    watch: Option<Watch>,
) -> (Option<[usize; 4]>, bool) {
    patch(old, bytes, pitch, w, h, [0, 0, w, h], watch)
}
fn patch(
    old: &mut Vec<u32>,
    bytes: &[u8],
    pitch: usize,
    w: usize,
    h: usize,
    area: [usize; 4],
    watch: Option<Watch>,
) -> (Option<[usize; 4]>, bool) {
    let [l, t, r, b] = area;
    const MASK: u32 = 0xffffff;
    let reset = old.len() != w * h;
    if reset {
        old.clear();
        old.resize(w * h, 0)
    }
    let (mut left, mut top, mut right, mut bottom, mut hit) = (w, h, 0, 0, false);
    for (y, row) in bytes.chunks_exact(pitch).take(b - t).enumerate() {
        let y = y + t;
        let previous = &mut old[y * w + l..y * w + r];
        let row = &row[..previous.len() * 4];
        // u32 has no padding. Bulk compare the row before inspecting individual pixels.
        if !reset && row == unsafe { std::slice::from_raw_parts(previous.as_ptr().cast::<u8>(), row.len()) } {
            continue;
        }
        for (offset, (p, prior)) in row.chunks_exact(4).zip(previous.iter_mut()).enumerate() {
            let raw = u32::from_le_bytes([p[0], p[1], p[2], p[3]]);
            let rgb = raw & MASK;
            let same = *prior & MASK == rgb;
            *prior = raw;
            if !reset && same {
                continue;
            }
            let x = offset + l;
            if let Some([a, b, width, height, color]) = watch {
                hit |=
                    rgb == color && (x as u32).wrapping_sub(a) < width && (y as u32).wrapping_sub(b) < height;
            }
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
    }
    (if right > left { Some([left, top, right - left, bottom - top]) } else { None }, hit)
}
use std::{
    io::BufRead,
    sync::mpsc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use windows::Win32::{
    Foundation::{HWND, LPARAM, RECT, WPARAM},
    Graphics::Dwm::*,
    UI::WindowsAndMessaging::*,
};

pub(crate) fn plan_error(op:&str,e:windows::core::Error)->String {
    if e.code().0==0 {format!("{op} returned no result (HRESULT 0)")} else {format!("{op}: {e}")}
}
fn focus(hwnd: HWND, pid: u32) -> Option<usize> {
    unsafe {
        let mut actual = 0;
        let tid = GetWindowThreadProcessId(hwnd, Some(&mut actual));
        if pid != actual || GetForegroundWindow() != hwnd || IsIconic(hwnd).as_bool() {
            return None;
        }
        let mut info =
            GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as _, ..Default::default() };
        GetGUIThreadInfo(tid, &mut info).ok()?;
        if GetWindowThreadProcessId(info.hwndFocus, Some(&mut actual)) == 0 || actual != pid
            || GetAncestor(info.hwndFocus, GA_ROOT) != hwnd {
            return None;
        }
        Some(info.hwndFocus.0 as usize)
    }
}
#[path="eyes_plan.rs"]
mod plan;
fn navigate_omnibox(hwnd: HWND, pid: u32, url: &str, epoch: u64) -> Result<(), String> {
    let ready=|| focus(hwnd,pid).is_some() && crate::win32::physical_input_epoch().ok()==Some(epoch);
    let chord=|keys:&[&str]| {
        if !ready(){return Err("browser lost focus or owner input".to_string());}
        crate::win32::send_key_combo(&crate::win32::key_specs_for_names(keys)?).map_err(|e|e.message)
    };
    chord(&["Ctrl","L"])?;
    if !ready(){return Err("navigation interrupted after Ctrl+L".into());}
    crate::win32::send_unicode_text(url,0,ready).map_err(|e|e.message)?;
    chord(&["Enter"])
}

fn dispatch(hwnd: HWND, pid: u32, step: &Step) -> Result<(), String> {
    let focused = focus(hwnd, pid).ok_or("lost foreground")?;
    match *step {
        Step::Resolve(_) | Step::BrowserAddress(_) => Err("unresolved step".into()),
        Step::Target(x,y,ref key,lines) => crate::shell_accessibility::editor::checked(hwnd,x,y,key,|_| {
            if lines==0 {dispatch(hwnd,pid,&Step::Click(x,y))}
            else {crate::win32::post_scroll_to_window(hwnd.0 as _,pid,x,y,-lines,false).map_err(|e|e.message)}
        }),
        Step::Navigate(x,y,ref key,ref url) => {
            crate::shell_accessibility::editor::write(hwnd,x,y,key,url,true,None)?;
            dispatch(hwnd,pid,&Step::Key(13))
        }
        Step::Type(x,y,ref key,ref text,ref expected) => crate::shell_accessibility::editor::write(hwnd,x,y,key,text,false,expected.as_deref()),
        Step::Click(x, y) => {
            crate::win32::post_click_to_window(hwnd.0 as _, pid, x, y, crate::MouseButton::Left)
                .map_err(|e| e.message)
        }
        Step::Move(x, y) => crate::win32::post_move(hwnd.0 as _, pid, x, y).map_err(|e| e.message),
        Step::Key(key) => unsafe {
            let target = Some(HWND(focused as _));
            PostMessageW(target, WM_KEYDOWN, WPARAM(key as _), LPARAM(1))
                .map_err(|e|plan_error("PostMessageW key down",e))?;
            PostMessageW(target, WM_KEYUP, WPARAM(key as _), LPARAM(0xc0000001u32 as _))
                .map_err(|e|plan_error("PostMessageW key up",e))
        },
    }
}
#[path="eyes_foreground.rs"]
pub mod foreground;
fn controls(handle: usize, passive: bool) -> Value {
    let mut viewport = RECT::default();
    if unsafe { windows::Win32::UI::WindowsAndMessaging::GetWindowRect(HWND(handle as _), &mut viewport) }
        .is_err()
    {
        return json!([]);
    }
    controls_in(viewport, passive, |document, ms| {
        crate::shell_accessibility::window_structure_from(
            &json!({"windowId":handle.to_string(),"maxElements":1024,"maxDepth":64,"maxDurationMs":ms,"passive":passive}),
            document,
        )
    })
}
fn controls_in(viewport: RECT, passive: bool, scan: impl Fn(bool, u32) -> Result<Value, String>) -> Value {
    let budget = if passive { 350 } else { 90 };
    let Ok(tree) = scan(false, budget) else {
        return json!([]);
    };
    let partial = tree["budgetExceeded"] == true || tree["truncated"] == true;
    let page = if partial { scan(true, budget).ok() } else { None };
    let mut seen = std::collections::HashSet::new();
    let mut output = Vec::new();
    let mut spare = Vec::new();
    for (document, tree) in [(false, Some(&tree)), (true, page.as_ref())] {
        let Some(tree) = tree else { continue };
        let visible = |r: &Value| {
            let n = |key: &str| r[key].as_f64().unwrap_or_default();
            n("x") < viewport.right as f64
                && n("y") < viewport.bottom as f64
                && n("x") + n("width") > viewport.left as f64
                && n("y") + n("height") > viewport.top as f64
        };
        let mut rows:Vec<_>=tree["elements"].as_array().into_iter().flatten().filter(|e|visible(&e["rect"]) && e["valueRedacted"]!=true && e["enabled"]==true &&
  (e["focused"]==true || matches!(e["role"].as_str(),Some("button"|"edit"|"document"|"combo box"|"combobox"|"checkbox"|"radio button"|"list item"|"tree item"|"tab item"|"menu item"|"radiobutton"|"listitem"|"treeitem"|"tabitem"|"hyperlink"|"menuitem"|"menu")) || ["invoke","select","toggle","setValue"].iter().any(|k|e["actions"][*k]==true)))
  .map(|e|{
      let mut row=json!({"name":e["label"].as_str().unwrap_or("").chars().take(60).collect::<String>(),"role":e["role"],"rect":e["rect"],"focus":e["focused"]});
      let runtime=&e["runtimeId"];
      let identity=if runtime.as_array().is_some_and(|v|!v.is_empty()) {runtime.to_string()}
        else {format!("{}:{}:{}:{}",e["automationId"],e["role"],e["label"],e["rect"])};
      if passive {
        if e["className"]=="Chrome_OmniboxView" {row["address"]=json!(true);}
        row["key"]=if runtime.as_array().is_some_and(|v|!v.is_empty()) {json!(&identity)}
            else {json!(format!("{document}:{}:{}:{}",e["automationId"],e["role"],e["path"]))};
      }
      let priority=match e["role"].as_str(){
        Some("edit"|"combo box"|"combobox")=>0,
        Some("hyperlink"|"document")=>1,
        _=>2,
      };
      let quick=passive && (row["address"]==true || foreground::media(&row).is_some());
      ((!quick,e["focused"]!=true,priority),identity,row)
    }).collect();
        rows.sort_by_key(|r| r.0);
        let limit = if !document && page.is_some() { 32 } else { 128 };
        for (_, key, row) in rows {
            if output.len() >= 128 {
                break;
            }
            if output.len() >= limit {
                spare.push((key, row));
            } else if seen.insert(key) {
                output.push(row);
            }
        }
    }
    for (key, row) in spare {
        if output.len() >= 128 {
            break;
        }
        if seen.insert(key) {
            output.push(row);
        }
    }
    Value::Array(output)
}
fn ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis()
}
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let pid = std::env::args().nth(2).ok_or("pid")?.parse::<u32>()?;
    let raw = std::env::args().nth(3).ok_or("hwnd")?;
    let handle =
        if let Some(hex) = raw.strip_prefix("0x") { usize::from_str_radix(hex, 16)? } else { raw.parse()? };
    let hwnd = HWND(handle as _);
    unsafe {
        windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED)?;
    }
    let mut actual = 0;
    if unsafe { GetWindowThreadProcessId(hwnd, Some(&mut actual)) } == 0 || actual != pid {
        return Err("window identity changed".into());
    }
    if crate::native_screenshot::owner_capture_mode(hwnd) != 0 { return Err("The Notch is private to the owner.".into()); }
    let (wake, rx) = mpsc::sync_channel(1);
    let once=std::env::args().nth(4).as_deref()==Some("--plan");
    // A one-shot semantic plan reads UIA on demand and never subscribes to pixels.
    let mut capture=if once {None} else {Some(capture::Capture::new(hwnd,wake.clone())?)};
    crate::win32::start_physical_input_monitor()?;
    let (commands, cmd) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if commands.send(v).is_err() {
                    return;
                }
            }
        }
        std::process::exit(0)
    });
    let (refresh, requests) = mpsc::sync_channel::<()>(1);
    let (ready, trees) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        while requests.recv().is_ok() {
            if ready.send(controls(handle,false)).is_err() {
                break;
            }
        }
    });
    let mut last_focus = None;
    let mut prior = Value::Null;
    let mut last_tree = Value::Null;
    let mut pending: Option<(Value, Option<Vec<Step>>, Instant)> = None;
    let mut changed = true;
    let mut last_refresh = Instant::now() - Duration::from_secs(1);
    loop {
        let frame = rx.recv_timeout(Duration::from_millis(8)).is_ok();
        if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
            return Ok(());
        }
        let mut focused = focus(hwnd, pid);
        let mut rect = RECT::default();
        unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                &mut rect as *mut _ as _,
                std::mem::size_of::<RECT>() as _,
            )?;
        }
        let mut title = [0u16; 100];
        let n = unsafe { GetWindowTextW(hwnd, &mut title) };
        let state = json!({"title":String::from_utf16_lossy(&title[..n as usize]),"bounds":[rect.left,rect.top,rect.right-rect.left,rect.bottom-rect.top],"foreground":focused.is_some()});
        if prior != state || last_focus != focused {
            println!("{}", json!({"window":state}));
            prior = state;
            last_focus = focused;
            changed = true;
        }
        let mut fresh = false;
        if let Ok(command) = cmd.try_recv() {
            let steps = compile(&command["steps"])?;
            pending = Some((command, Some(steps), Instant::now()));
            fresh = true;
            changed = true;
        }
        let watch =
            pending.as_ref().and_then(|(v, _, _)| serde_json::from_value::<Watch>(v["pixel"].clone()).ok());
        let tick = Instant::now();
        let (dirty, hit) = if let (true,Some(c)) = (frame,capture.as_mut()) { c.read(watch)? } else { (None, false) };
        let tree = trees.try_recv().ok();
        if let Some((v, batch, start)) = &mut pending {
            let matched = if let Some(w) = watch {
                hit || fresh && capture.as_ref().is_some_and(|c|c.matches(w))
            } else if let Some(name) = v["control"].as_str() {
                tree.as_ref()
                    .and_then(Value::as_array)
                    .is_some_and(|els| els.iter().any(|el| el["name"] == name))
            } else {
                true
            };
            let expired = start.elapsed().as_millis() >= v["timeoutMs"].as_u64().unwrap_or(3000) as u128;
            if focused.is_none() && unsafe { GetForegroundWindow() } == hwnd && !expired {
                std::thread::sleep(Duration::from_millis(20));
                focused = focus(hwnd, pid);
            }
            if matched || expired || focused.is_none() {
                let at = ms();
                let mut sent = 0;
                let mut attempted=false;
                let result = if expired {
                    Err("watch expired".to_string())
                } else if focused.is_none() {
                    Err("lost foreground".to_string())
                } else {
                    let deadline = *start + Duration::from_millis(v["timeoutMs"].as_u64().unwrap_or(2000).min(10000));
                    let epoch=crate::win32::physical_input_epoch()?;
                    fire(batch, matched, |s| {
                        let action = plan::resolve(s,deadline,|| {
                            focus(hwnd,pid).ok_or("lost foreground")?;
                            crate::shell_accessibility::window_structure_from(
                                &json!({"windowId":raw,"maxElements":2048,"maxDepth":64,"maxDurationMs":650}),false)
                        })?;
                        if Instant::now() >= deadline { return Err("plan expired".into()); }
                        if crate::win32::physical_input_epoch()?!=epoch {return Err("owner input".into());}
                        focus(hwnd,pid).ok_or("lost foreground")?;
                        if let Some(action)=action {
                            match &action {
                                Step::Target(x,y,..)|Step::Navigate(x,y,..)|Step::Type(x,y,..)|Step::Click(x,y)|Step::Move(x,y)
                                    =>println!("{}",json!({"point":[x,y]})),
                                Step::BrowserAddress(_) if !crate::windows_stage::platform::chromium(pid) => return Err("not a browser window".into()),
                                _=>()
                            }
                            attempted=true;
                            match &action {
                                Step::BrowserAddress(url) => navigate_omnibox(hwnd,pid,url,epoch)?,
                                _ => dispatch(hwnd,pid,&action)?,
                            }
                        }
                        sent += 1;
                        Ok(())
                    })
                };
                println!(
                    "{}",
                    json!({"id":v["id"],"ok":result.is_ok(),"error":result.err(),"sent":sent,"attempted":attempted,"triggerAt":if matched&&!expired{Some(at)}else{None},"latencyUs":tick.elapsed().as_micros(),"waitMs":start.elapsed().as_millis()})
                );
                pending = None;
            }
        }
        if let Some(region) = dirty {
            changed = true;
            println!("{}", json!({"dirty":region}));
        }
        if let Some(els) = tree {
            if els != last_tree {
                println!("{}", json!({"controls":els}));
                last_tree = els;
            }
        }
        if !once && (changed || fresh)
            && last_refresh.elapsed() >= Duration::from_millis(50)
            && refresh.try_send(()).is_ok()
        {
            last_refresh = Instant::now();
            changed = false
        }
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires an interactive Windows desktop"]
fn live_wgc_fixture() {
    use windows::core::w;
    unsafe {
        windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED)
            .unwrap();
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            w!("STATIC"),
            w!("M9R capture test"),
            WS_POPUP | WS_VISIBLE | WINDOW_STYLE(6),
            60,
            60,
            128,
            128,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        struct Cleanup(HWND);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                unsafe {
                    let _ = DestroyWindow(self.0);
                }
            }
        }
        let _cleanup = Cleanup(hwnd);
        let (tx, rx) = mpsc::sync_channel(1);
        let mut capture = capture::Capture::new(hwnd, tx).unwrap();
        let mut msg = MSG::default();
        let start = Instant::now();
        loop {
            assert!(start.elapsed() < Duration::from_secs(5), "no white WGC fixture frame");
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&msg);
            }
            if rx.recv_timeout(Duration::from_millis(4)).is_err() {
                continue;
            }
            let tick = Instant::now();
            let (_, hit) = capture.read(Some([12, 12, 40, 40, 0xffffff])).unwrap();
            if !hit {
                continue;
            }
            let mut armed = Some(compile(&json!([{"click":[84,84]}])).unwrap());
            fire(&mut armed, hit, |_| {
                crate::win32::post_click_to_window(
                    hwnd.0 as _,
                    std::process::id(),
                    84,
                    84,
                    crate::MouseButton::Left,
                )
                .map_err(|e| e.message)
            })
            .unwrap();
            assert!(PeekMessageW(&mut msg, Some(hwnd), WM_LBUTTONUP, WM_LBUTTONUP, PM_REMOVE).as_bool());
            eprintln!(
                "WGC wake through actual fixture WM_LBUTTONUP {}us; startup included {}us",
                tick.elapsed().as_micros(),
                start.elapsed().as_micros()
            );
            // A coalesced notification may outlive its frame.
            for _ in 0..4 {
                capture.read(None).unwrap();
            }
            break;
        }
    }
}
