//! Monitor-local duplication. A timeout carries no pixels and never advances the sequence.
use std::time::{Duration,Instant,SystemTime,UNIX_EPOCH};
use windows::{core::Interface,Win32::{Foundation::{RECT,HMODULE},Graphics::{
 Direct3D::D3D_DRIVER_TYPE_UNKNOWN,Direct3D11::*,Dxgi::{*,Common::DXGI_MODE_ROTATION_IDENTITY}
}}};
use crate::windows_stage::platform::capture_layout;
pub type Region=[i32;4];
pub fn clip(a:Region,b:Region)->Option<Region>{
 let c=[a[0].max(b[0]),a[1].max(b[1]),a[2].min(b[2]),a[3].min(b[3])];
 (c[0]<c[2]&&c[1]<c[3]).then_some(c)
}
fn merge(out:&mut Vec<Region>,mut r:Region){
 let mut i=0;
 while i<out.len(){
    if clip(out[i],r).is_some()||out.len()>=64{
        let b=out.swap_remove(i);
        r=[r[0].min(b[0]),r[1].min(b[1]),r[2].max(b[2]),r[3].max(b[3])];i=0;
    }else{i+=1;}
 }
 out.push(r);
}
fn area(r:&Region)->i64{(r[2]-r[0]) as i64*(r[3]-r[1]) as i64}
pub fn now()->u64{SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as _}
fn settled(t:u64,last:u64,quiet:u64)->bool{t.saturating_sub(last)>=quiet}
#[derive(Default)]
pub struct Frame{
 pub seq:u64,
 pub dirty:Vec<Region>,
 pub move_rects:Vec<Region>,pub changed_area_ratio:f32,pub last_change_at_ms:u64,
 pub bounds:Region,
 pub crop:Option<String>
}
impl Frame{
 pub fn metadata(&self)->serde_json::Value{
    serde_json::json!({"frameSeq":self.seq,"dirtyRects":self.dirty,"moveRects":self.move_rects,
        "changedAreaRatio":self.changed_area_ratio,"lastChangeAtMs":self.last_change_at_ms,"bounds":self.bounds})
 }
}
struct Output{
 dup:IDXGIOutputDuplication,device:ID3D11Device,ctx:ID3D11DeviceContext,bounds:Region
}
struct Held<'a>(&'a IDXGIOutputDuplication);
impl Drop for Held<'_>{fn drop(&mut self){unsafe{let _=self.0.ReleaseFrame();}}}
impl Output{
 fn open(x:i32,y:i32)->Option<Self>{unsafe{
    let factory:IDXGIFactory1=CreateDXGIFactory1().ok()?;
    for i in 0..16{
        let adapter=factory.EnumAdapters1(i).ok()?;
        for j in 0..32{
            let Ok(o)=adapter.EnumOutputs(j)else{break};
            let d=o.GetDesc().ok()?;
            let r=d.DesktopCoordinates;
            if !d.AttachedToDesktop.as_bool()||x<r.left||y<r.top||x>=r.right||y>=r.bottom{continue;}
            if d.Rotation!=DXGI_MODE_ROTATION_IDENTITY{return None;}
            let (mut device,mut ctx)=(None,None);
            D3D11CreateDevice(&adapter.cast::<IDXGIAdapter>().ok()?,D3D_DRIVER_TYPE_UNKNOWN,HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,None,D3D11_SDK_VERSION,Some(&mut device),None,Some(&mut ctx)).ok()?;
            let device=device?;
            let dup=o.cast::<IDXGIOutput1>().ok()?.DuplicateOutput(&device).ok()?;
            return Some(Self{device,dup,ctx:ctx?,bounds:[r.left,r.top,r.right,r.bottom]});
        }
    }
    None
 }}
 fn crop(&self,resource:&IDXGIResource,r:Region)->Option<String>{unsafe{
    let before=capture_layout()?;
    let src:ID3D11Texture2D=resource.cast().ok()?;
    let mut desc=D3D11_TEXTURE2D_DESC::default();src.GetDesc(&mut desc);
    let (w,h)=((r[2]-r[0]) as u32,(r[3]-r[1]) as u32);
    if w as u64*h as u64>8_388_608{return None;}
    desc.Width=w;desc.Height=h;desc.Usage=D3D11_USAGE_STAGING;desc.BindFlags=0;desc.MiscFlags=0;
    desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ.0 as _;
    let mut dst=None;
    self.device.CreateTexture2D(&desc,None,Some(&mut dst)).ok()?;
    let dst=dst?;
    let (left,top)=((r[0]-self.bounds[0]) as u32,(r[1]-self.bounds[1]) as u32);
    let region=D3D11_BOX{left,top,right:left+w,bottom:top+h,front:0,back:1};
    self.ctx.CopySubresourceRegion(&dst,0,0,0,0,&src,0,Some(&region));
    let mut pixels=Vec::with_capacity((w*h*4) as usize);
    let mut data=D3D11_MAPPED_SUBRESOURCE::default();
    self.ctx.Map(&dst,0,D3D11_MAP_READ,0,Some(&mut data)).ok()?;
    for y in 0..h{
        let p=data.pData.cast::<u8>().add((y*data.RowPitch) as usize);
        pixels.extend_from_slice(std::slice::from_raw_parts(p,w as usize*4));
    }
    self.ctx.Unmap(&dst,0);
    if capture_layout()?!=before{return None;}
    crate::native_screenshot::png_data_url(w,h,&pixels).ok()
 }}
 fn frame(&self,ms:u32,region:Option<Region>,baseline:bool)->windows::core::Result<Frame>{unsafe{
    let mut f=Frame{bounds:self.bounds,..Default::default()};
    let mut info=DXGI_OUTDUPL_FRAME_INFO::default();let mut resource=None;
    if let Err(err)=self.dup.AcquireNextFrame(ms,&mut info,&mut resource){
        if err.code()==DXGI_ERROR_WAIT_TIMEOUT{return Ok(f);}
        return Err(err);
    }
    let _held=Held(&self.dup);
    if !baseline && info.LastPresentTime==0{return Ok(f);}
    let bytes=info.TotalMetadataBufferSize;
    if baseline||bytes==0||bytes>262144{f.dirty.push(self.bounds);}else{
        let mut dirty=vec![RECT::default();bytes as usize/size_of::<RECT>()+1];
        let mut moves=vec![DXGI_OUTDUPL_MOVE_RECT::default();bytes as usize/size_of::<DXGI_OUTDUPL_MOVE_RECT>()+1];
        let mut used=0;
        self.dup.GetFrameDirtyRects(bytes,dirty.as_mut_ptr(),&mut used)?;
        let screen=|r:RECT|clip([r.left+self.bounds[0],r.top+self.bounds[1],r.right+self.bounds[0],r.bottom+self.bounds[1]],self.bounds);
        for r in dirty.into_iter().take(used as usize/size_of::<RECT>()).filter_map(screen){merge(&mut f.dirty,r);}
        self.dup.GetFrameMoveRects(bytes,moves.as_mut_ptr(),&mut used)?;
        for m in moves.into_iter().take(used as usize/size_of::<DXGI_OUTDUPL_MOVE_RECT>()){
            let d=m.DestinationRect;
            let (left,top)=(m.SourcePoint.x,m.SourcePoint.y);
            let src=RECT{left,top,right:left+(d.right-d.left),bottom:top+(d.bottom-d.top)};
            if let Some(r)=screen(d){merge(&mut f.move_rects,r);merge(&mut f.dirty,r);}
            if let Some(r)=screen(src){merge(&mut f.dirty,r);}
        }
    }
    f.changed_area_ratio=f.dirty.iter().map(area).sum::<i64>() as f32/area(&self.bounds) as f32;
    if let (Some(r),Some(src))=(region.and_then(|r|clip(r,self.bounds)),resource){
        if f.dirty.iter().any(|d|clip(*d,r).is_some()){f.crop=self.crop(&src,r);}
    }
    Ok(f)
 }}
}
pub struct Stream{
 pub point:(i32,i32),out:Option<Output>,seq:u64,last:u64,retry:Instant,delay:u64
}
impl Stream{
 pub fn new(x:i32,y:i32)->Self{Self{point:(x,y),out:None,seq:0,last:0,retry:Instant::now(),delay:50}}
 fn lost(&mut self){
    self.out=None;self.last=0;
    self.retry=Instant::now()+Duration::from_millis(self.delay);
    self.delay=(self.delay*2).min(5000);
 }
 pub fn read(&mut self,ms:u32,region:Option<Region>)->Option<Frame>{
    if self.out.is_none(){
        if Instant::now()<self.retry{return None;}
        self.out=Output::open(self.point.0,self.point.1);
        if self.out.is_none(){self.lost();return None;}
    }
    let mut frame=match self.out.as_ref()?.frame(ms,region,self.last==0){
        Ok(f)=>f,
        Err(_)=>{self.lost();return None;}
    };
    self.delay=50;
    if !frame.dirty.is_empty(){self.seq+=1;self.last=now();}
    frame.seq=self.seq;frame.last_change_at_ms=self.last;Some(frame)
 }
 pub fn wait_for_visual_change(&mut self,region:Region,timeout_ms:u64)->Option<Frame>{
    self.wait(region,timeout_ms,None)
 }
 pub fn wait_for_visual_settle(&mut self,region:Region,quiet_ms:u64,timeout_ms:u64)->Option<Frame>{
    self.wait(region,timeout_ms,Some(quiet_ms))
 }
 fn wait(&mut self,region:Region,timeout:u64,quiet:Option<u64>)->Option<Frame>{
    let start=Instant::now();let mut last=0;
    while start.elapsed().as_millis()<timeout as u128{
        let frame=self.read(8,None)?;
        let elapsed=start.elapsed().as_millis() as u64;
        if frame.dirty.iter().any(|d|clip(*d,region).is_some()){
            if quiet.is_none(){return Some(frame);}
            last=elapsed;
        }
        if quiet.is_some_and(|q|settled(elapsed,last,q)){return Some(frame);}
    }
    None
 }
}
// One sampler per broker. Do not export pixels or activity outside the foreground window.
pub fn follow()->std::sync::mpsc::Sender<bool>{
 use std::sync::mpsc::{channel,TryRecvError};
 use windows::Win32::{Graphics::Gdi::{MonitorFromWindow,GetMonitorInfoW,MONITOR_DEFAULTTONEAREST,MONITORINFO},UI::WindowsAndMessaging::*};
 let (tx,rx)=channel();
 std::thread::spawn(move||{
    let mut outputs:Vec<(usize,Stream)>=Vec::new();
    let mut seq=0u64;
    let mut previous=None;
    // Keep UIA warm independently. Block without a timer until a task needs pixels.
    let mut active=false;
    loop{
        match rx.try_recv(){
            Ok(on)=>active=on,
            Err(TryRecvError::Disconnected)=>break,
            Err(TryRecvError::Empty)=>{}
        }
        if !active {
            outputs.clear();
            if previous.take().is_some(){println!("{{\"visual\":null}}");}
            let Ok(on)=rx.recv() else {break};
            active=on;
            continue;
        }
        let tick=Instant::now();
        let mut sample=||unsafe{
            let hwnd=GetForegroundWindow();
            let mut pid=0;let mut r=RECT::default();let mut affinity=0;
            if hwnd.is_invalid()||crate::native_screenshot::owner_capture_mode(hwnd)!=0||IsIconic(hwnd).as_bool()
                ||GetWindowDisplayAffinity(hwnd,&mut affinity).is_ok()&&affinity!=0{return None;}
            if GetWindowThreadProcessId(hwnd,Some(&mut pid))==0{return None;}
            GetWindowRect(hwnd,&mut r).ok()?;
            let monitor=MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST);
            let mut info=MONITORINFO{cbSize:size_of::<MONITORINFO>() as _,..Default::default()};
            if !GetMonitorInfoW(monitor,&mut info).as_bool(){return None;}
            let (x,y)=(info.rcMonitor.left,info.rcMonitor.top);
            let key=monitor.0 as usize;
            let index=outputs.iter().position(|(id,s)|*id==key&&s.point==(x,y));
            let mut item=index.map(|i|outputs.remove(i)).unwrap_or_else(||(key,Stream::new(x,y)));
            let frame=item.1.read(16,None);
            outputs.push(item);
            if outputs.len()>4{outputs.remove(0);}
            let mut f=frame?;
            if hwnd!=GetForegroundWindow(){return None;}
            let region=[r.left,r.top,r.right,r.bottom];
            let identity=(pid,hwnd.0 as usize,region);
            f.dirty=f.dirty.into_iter().filter_map(|d|clip(d,region)).collect();
            f.move_rects=f.move_rects.into_iter().filter_map(|d|clip(d,region)).collect();
            f.changed_area_ratio=f.dirty.iter().map(area).sum::<i64>() as f32/area(&region).max(1) as f32;
            if !f.dirty.is_empty()||previous!=Some(identity){
                seq+=1;f.seq=seq;
                println!("{}",serde_json::json!({"visual":f.metadata(),"pid":pid,"windowId":identity.1.to_string()}));
                previous=Some(identity);
            }
            Some(())
        };
        if sample().is_none() && previous.take().is_some(){println!("{{\"visual\":null}}");}
        std::thread::sleep(Duration::from_millis(40).saturating_sub(tick.elapsed()));
    }
 });
 tx
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]
 fn clip_merge_access_lost_and_settle(){
    let mut boxes=vec![];
    merge(&mut boxes,clip([-20,0,20,20],[0,5,15,30]).unwrap());
    merge(&mut boxes,[10,10,30,30]);
    assert_eq!(boxes,vec![[0,5,30,30]]);
    assert!(clip([0,0,5,5],[5,5,8,9]).is_none());
    let mut stream=Stream::new(0,0);
    stream.lost();
    assert!(stream.retry>Instant::now());
    assert!(!settled(120,100,40));
    assert!(settled(141,100,40));
 }
 #[test]
 fn marked_overlay_affinity_matches_capture_exclusion(){
    use windows::Win32::{Foundation::{HWND,LPARAM},UI::WindowsAndMessaging::*};
    unsafe extern "system" fn verify(h:HWND,n:LPARAM)->windows::core::BOOL{
        if crate::native_screenshot::owner_capture_mode(h)==1{
            let mut flags=0;
            if unsafe{GetWindowDisplayAffinity(h,&mut flags)}.is_err()||flags!=WDA_EXCLUDEFROMCAPTURE.0{return false.into();}
            unsafe{*(n.0 as *mut usize)+=1;}
        }
        true.into()
    }
    let mut count=0usize;
    unsafe{EnumWindows(Some(verify),LPARAM((&mut count as *mut usize) as isize))}.unwrap();
    println!("excluded overlay windows {count}");
 }
 #[test]
 fn live_primary_metadata_and_region_copy(){
    let mut s=Stream::new(0,0);
    let start=Instant::now();
    if unsafe{windows::Win32::UI::WindowsAndMessaging::GetShellWindow()}.is_invalid(){
        assert!(s.read(50,None).is_none()||s.out.is_some());
        return;
    }
    let frame=s.read(250,Some([0,0,40,40])).expect("interactive desktop required");
    assert!(frame.seq>0 && !frame.dirty.is_empty());
    assert!(frame.crop.as_deref().unwrap().starts_with("data:image/png"));
    let cold=start.elapsed();
    let start=Instant::now();
    let next=s.read(8,None).unwrap();
    assert!(next.seq>=frame.seq && next.crop.is_none());
    println!("DXGI cold {cold:?}, warm {:?}, dirty {}",start.elapsed(),frame.dirty.len());
 }
}

#[test]
#[ignore]
fn idle_cost_sample(){
 use windows::Win32::{Foundation::FILETIME,System::Threading::{GetCurrentProcess,GetProcessTimes}};
 let cpu=||unsafe{
    let [mut a,mut b,mut k,mut u]=[FILETIME::default();4];
    GetProcessTimes(GetCurrentProcess(),&mut a,&mut b,&mut k,&mut u).unwrap();
    let ticks=|t:FILETIME| (t.dwHighDateTime as u64)<<32 | t.dwLowDateTime as u64;
    (ticks(k)+ticks(u)) as f64/10000.
 };
 let control=follow();
 for active in [false,true,false,true] {
    control.send(active).unwrap();
    std::thread::sleep(Duration::from_secs(1));
    let before=cpu();
    std::thread::sleep(Duration::from_secs(12));
    eprintln!("BENCH CPU ms over 12s active={active}: {}",cpu()-before);
 }
}
