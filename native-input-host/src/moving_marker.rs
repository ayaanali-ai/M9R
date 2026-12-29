//! Track one circular marker in a bounded canvas. No application API or score access.
use super::*;
use crate::eyes::capture::Capture;

pub(super) struct Marker { area:[usize;4], color:String, diameter:usize, count:usize }

pub(super) fn parse(v:&Value)->Result<Marker,String>{
    if v.as_object().map(|o|o.len())!=Some(4){return Err("invalid marker fields".into());}
    let (area,color,diameter,count)=serde_json::from_value(json!([v["area"],v["color"],v["diameter"],v["count"]])).map_err(|e|e.to_string())?;
    let m=Marker{area,color,diameter,count};
    let [x,y,w,h]=m.area;
    if x>16384||y>16384||!(24..=8192).contains(&w)||!(24..=8192).contains(&h)||w*h>9_000_000||
        !(24..=320).contains(&m.diameter)||!(1..=64).contains(&m.count)||m.color.len()!=7||
        !m.color.starts_with('#')||!m.color[1..].bytes().all(|c|c.is_ascii_hexdigit()){
        return Err("invalid marker region or appearance".into());
    }
    Ok(m)
}
#[derive(Clone,Copy)]
struct Hit {x:usize,y:usize,size:usize,pattern:[u8;64]}

impl Hit {
    fn resembles(&self, other:&Self)->bool {
        // Same 10/64 mismatch budget, measured over bands instead of individual pixels.
        self.size.abs_diff(other.size)<=4 &&
            self.pattern.iter().zip(other.pattern).map(|(a,b)|a.abs_diff(b) as usize).sum::<usize>()<=10*8
    }
}

// Segment connected components at half resolution. Compare the outline and interior
// against the first frame so an unrelated control cannot replace the original icon.
fn locate(m:&Marker,frame:&[u32],pitch:usize,mask:&mut Vec<u8>)->Result<Option<Hit>,String>{
    let [l,t,width,height]=m.area;
    if pitch<l+width || frame.len()/pitch<t+height{return Err("canvas outside capture".into());}
    let color=u32::from_str_radix(&m.color[1..],16).map_err(|e|e.to_string())?;
    let matches=|p:u32|[0,8,16].iter().all(|s|((p>>s)&255u32).abs_diff((color>>s)&255)<=35);
    let w=width/2;let h=height/2;
    mask.resize(w*h,0);
    for (row,dst) in mask.chunks_exact_mut(w).enumerate(){
        let start=(t+2*row)*pitch+l;
        // Preserve thin strokes in every sampling phase, including odd rows and columns.
        for (col,out) in dst.iter_mut().enumerate(){
            let i=start+2*col;
            *out=(matches(frame[i])||matches(frame[i+1])||
                matches(frame[i+pitch])||matches(frame[i+pitch+1])) as u8;
        }
    }
    let mut result:Option<Hit>=None;
    let mut stack=Vec::new();
    for i in 0..mask.len(){
        if mask[i]==0{continue}
        stack.push(i);mask[i]=0;
        let (mut a,mut b,mut c,mut d)=(w,h,0,0);
        while let Some(k)=stack.pop(){
            let (x,y)=(k%w,k/w);
            a=a.min(x);b=b.min(y);c=c.max(x);d=d.max(y);
            // Thin outlines often meet only diagonally after subsampling.
            for row in y.saturating_sub(1)..=(y+1).min(h-1){
                for col in x.saturating_sub(1)..=(x+1).min(w-1){
                    let j=row*w+col;
                    if mask[j]!=0{mask[j]=0;stack.push(j);}
                }
            }
        }
        let size=c-a+d-b+2;
        if size.abs_diff(m.diameter)>m.diameter/3||(c-a).abs_diff(d-b)>3||a==0||b==0||c+1==w||d+1==h{continue}
        let (x,y)=(l+a+c,t+b+d);
        if result.is_some_and(|h|h.x.abs_diff(x)<5&&h.y.abs_diff(y)<5){continue}
        let corner=size*2/5;
        if [x-corner,x+corner].iter().any(|px|[y-corner,y+corner].iter().any(|py|matches(frame[py*pitch+px]))){continue}
        let mut pattern=[0u8;64];
        let mut outline=0;
        for n in 0..16{
            let (sin,cos)=(n as f64*std::f64::consts::TAU/16.).sin_cos();
            let at=|r:f64|{
                let px=(x as f64+cos*r).round() as usize;
                let py=(y as f64+sin*r).round() as usize;
                px<pitch&&py<frame.len()/pitch&&matches(frame[py*pitch+px])
            };
            let radius=size as f64/2.;
            if (-1..=4).any(|v|at(radius-v as f64)){outline+=1;}
            // Sample eight points per radial band so a translated edge cannot flip a whole band.
            for k in 0..32{
                pattern[n*4+k/8]+=at((k as f64+0.5)*radius/36.) as u8;
            }
        }
        if outline<14{continue}
        if result.is_some(){return Err("multiple matching markers".into());}
        result=Some(Hit{x,y,size,pattern});
    }
    Ok(result)
}

#[test]
fn tracks_moving_icons_from_pixels_without_guessing_between_candidates(){
    let step=json!({"followMarker":{"area":[20,20,1860,970],"diameter":86,"color":"#e6f9e0","count":32}});
    assert!(compile(&json!([step])).is_ok());
    let m=parse(&step["followMarker"]).unwrap();
    let mut mask=Vec::new();
    let mut px=vec![0x152050;1920*1080];
    let paint=|frame:&mut Vec<u32>,x:usize,y:usize|{
        for j in y-45..=y+45{for i in x-45..=x+45{
            let d=j.abs_diff(y).pow(2)+i.abs_diff(x).pow(2);
            if (39*39..=43*43).contains(&d)||(27*27..=31*31).contains(&d)||d<15*15{frame[j*1920+i]=0xe6f9e0;}
        }}
    };
    assert!(locate(&m,&px,1920,&mut mask).unwrap().is_none());
    let start=Instant::now();
    for k in 0..30{
        px.fill(0x152050);
        let (x,y)=(120+k*367%1650,100+k*173%815);
        paint(&mut px,x,y);
        let h=locate(&m,&px,1920,&mut mask).unwrap().unwrap();
        assert!(h.x.abs_diff(x)<=1&&h.y.abs_diff(y)<=1);
    }
    println!("30 synthetic 1080p frame detections including redraw: {:?}",start.elapsed());
    paint(&mut px,300,300);
    assert!(locate(&m,&px,1920,&mut mask).is_err());
}

#[test]
#[ignore = "interactive desktop, disposable moving-target window"]
fn live_marker_round(){
    use windows::{core::w,Win32::{Graphics::Gdi::*,UI::WindowsAndMessaging::*}};
    let (tx,rx)=std::sync::mpsc::channel();
    let fixture=std::thread::spawn(move||unsafe{
        let hwnd=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,w!("STATIC"),w!("M9R visual fixture"),
            WS_POPUP|WS_VISIBLE,60,60,1080,640,None,None,None,None).unwrap();
        struct Cleanup(HWND);
        impl Drop for Cleanup{fn drop(&mut self){unsafe{let _=DestroyWindow(self.0);}}}
        let _cleanup=Cleanup(hwnd);
        let mut msg=MSG::default();
        let start=Instant::now();
        let mut score=0;
        let mut point=(0,0);
        let mut paint=true;
        tx.send(hwnd.0 as usize).unwrap();
        while start.elapsed()<Duration::from_secs(10){
            while PeekMessageW(&mut msg,None,0,0,PM_REMOVE).as_bool(){
                if msg.message==WM_LBUTTONUP{
                    assert!(!paint,"duplicate click before a new target was drawn");
                    let (x,y)=(msg.lParam.0 as i32&65535,msg.lParam.0 as i32>>16);
                    assert!((x-point.0).abs()<30&&(y-point.1).abs()<30);
                    score+=1;paint=true;
                }
                DispatchMessageW(&msg);
            }
            if paint{
                let seed=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos();
                point=(60+(seed%960) as i32,60+(seed/960%520) as i32);
                let dc=GetDC(Some(hwnd));let (x,y)=point;
                PatBlt(dc,0,0,1080,640,BLACKNESS).unwrap();
                if score<30{assert!(Ellipse(dc,x-36,y-36,x+36,y+36).as_bool());}
                ReleaseDC(Some(hwnd),dc);paint=false;
                if score==30{std::thread::sleep(Duration::from_millis(200));return score;}
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        score
    });
    let hwnd=HWND(rx.recv().unwrap() as _);
    unsafe{windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED).unwrap();}
    crate::win32::start_physical_input_monitor().unwrap();
    let start=Instant::now();
    let p=Program{hwnd,pid:std::process::id(),epoch:crate::win32::physical_input_epoch().unwrap(),deadline:start+Duration::from_secs(9)};
    let result=run(&p,&json!({"area":[0,0,1080,640],"color":"#ffffff","diameter":72,"count":30}),&mut false,&mut json!({}));
    println!("marker loop {result:?} {:?}",start.elapsed());
    crate::win32::stop_physical_input_monitor().unwrap();
    assert_eq!(fixture.join().unwrap(),30);result.unwrap();
}

fn fresh(hit:Option<Hit>,first:&mut Option<Hit>,last:Option<Hit>)->bool{
    let Some(h)=hit else{return true};
    // A repaint can shrink the old marker or grow the next one. Never click either
    // transition frame or extend the existing deadline while waiting for a match.
    !last.is_some_and(|prev|prev.x.abs_diff(h.x)<5&&prev.y.abs_diff(h.y)<5)
        && first.get_or_insert(h).resembles(&h)
}

#[test]
fn transition_frames_never_dispatch_or_replace_the_original_marker(){
    let m=parse(&json!({"area":[0,0,400,200],"diameter":100,"color":"#ffffff","count":2})).unwrap();
    let mut first=None;
    let mut last=None;
    let mut clicks=vec![];
    for (x,r) in [(80usize,50usize),(80,44),(290,39),(290,50)] {
        let mut frame=vec![0;400*200];
        for j in 0usize..200 {for i in 0usize..400 {
            if i.abs_diff(x).pow(2)+j.abs_diff(100).pow(2)<r*r{frame[j*400+i]=0xffffff;}
        }}
        let hit=locate(&m,&frame,400,&mut Vec::new()).unwrap();
        if fresh(hit,&mut first,last){
            let h=hit.unwrap();clicks.push(h.x);last=hit;
        }
    }
    assert_eq!(clicks.len(),2);
    assert!(clicks[0].abs_diff(80)<=1 && clicks[1].abs_diff(290)<=1);
}

pub(super) fn run(p:&Program,v:&Value,attempted:&mut bool,details:&mut Value)->Result<(),String>{
    let m=parse(v)?;
    let rect=bounds(p.hwnd).ok_or("window lost")?;
    let (tx,rx)=std::sync::mpsc::sync_channel(1);
    let mut stream=Capture::new(p.hwnd,tx).map_err(|e|e.to_string())?;
    let mut mask=Vec::new();
    let mut first:Option<Hit>=None;
    let mut last:Option<Hit>=None;
    let mut clicks=0;
    let mut since=Instant::now();
    loop{
        p.ready()?;
        if since.elapsed()>Duration::from_millis(if clicks==0{1800}else{950}){
            return Err(format!("no verified marker transition after {clicks} dispatched clicks; check visible progress before resuming"))
        }
        if rx.recv_timeout(Duration::from_millis(20)).is_err(){continue}
        stream.read(None).map_err(|e|e.to_string())?;
        let (pixels,pitch)=stream.pixels();
        if pixels.is_empty(){continue}
        let hit=locate(&m,pixels,pitch,&mut mask)?;
        if !fresh(hit,&mut first,last){continue}
        if clicks==m.count{
            details["marker"]["disappeared"]=json!(hit.is_none());
            return Ok(());
        }
        let Some(h)=hit else{continue};
        p.ready()?;
        if bounds(p.hwnd)!=Some(rect){return Err("canvas moved".into())}
        let (x,y)=(rect[0]+h.x as i32,rect[1]+h.y as i32);
        waypoint::direct(x,y,"click");
        *attempted=true;
        dispatch(p.hwnd,p.pid,&Step::Click(x,y))?;
        clicks+=1;last=Some(h);since=Instant::now();
        details["marker"]=json!({"sent":clicks,"last":[x,y]});
    }
}

#[test]
fn translated_rings_retain_identity_but_a_different_icon_does_not() {
    let m=parse(&json!({"area":[0,0,320,180],"diameter":96,"color":"#ffffff","count":30})).unwrap();
    let hit=|x:f64,y:f64,filled:bool|{
        let mut frame=vec![0x3875b9;320*180];
        for j in 0..180 {for i in 0..320 {
            let r=(i as f64-x).hypot(j as f64-y);
            if r<48. && (filled||r>=45.||(33.5..36.).contains(&r)||r<17.) {frame[j*320+i]=0xffffff;}
        }}
        locate(&m,&frame,320,&mut Vec::new()).unwrap().unwrap()
    };
    let template=hit(100.,90.,false);
    for i in 0..64 {
        let x=117.+(i%8) as f64/4.;
        let y=87.+(i/8) as f64/4.;
        assert!(template.resembles(&hit(x,y,false)),"{x} {y}");
        assert!(!template.resembles(&hit(x,y,true)));
    }
}

#[test]
fn subpixel_rings_are_stable_across_sampling_phases() {
    let m=parse(&json!({"area":[0,0,320,180],"diameter":96,"color":"#ffffff","count":3})).unwrap();
    let mut mask=Vec::new();
    for x in [99.25,100.25,101.75] {
        let mut frame=vec![0x224477;320*180];
        for j in 0..180 {for i in 0..320 {
            let r=(i as f64-x).hypot(j as f64-90.25);
            if (46.5..48.).contains(&r) {frame[j*320+i]=0xffffff;}
        }}
        assert!(locate(&m,&frame,320,&mut mask).unwrap().is_some_and(|h| (h.x as f64-x).abs()<=1.5));
    }
}

#[test]
fn thin_outline_survives_diagonal_sampling() {
    let m=parse(&json!({"area":[0,0,320,180],"diameter":80,"color":"#ffffff","count":3})).unwrap();
    let mut mask=Vec::new();
    for x in [99usize,100,101] {
        let mut frame=vec![0x222244;320*180];
        for j in 0usize..180 {for i in 0usize..320 {
            let radius=((i.abs_diff(x).pow(2)+j.abs_diff(90).pow(2)) as f64).sqrt();
            if (38.0..40.0).contains(&radius) {frame[j*320+i]=0xffffff;}
        }}
        assert!(locate(&m,&frame,320,&mut mask).unwrap().is_some_and(|h| h.x.abs_diff(x)<=1 && h.y.abs_diff(90)<=1));
    }
}
