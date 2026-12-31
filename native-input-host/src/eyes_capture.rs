use super::*;

#[derive(Default)]
pub(super) struct Readback {
    pub split_frames:usize,
    pub saved_pixels:u64,
    pub map_us:u128,
    pub patch_us:u128,
    pub age_samples:u64,
    pub age_total_us:u64,
    pub max_age_us:u64,
}
impl Readback {
    fn observe_age(&mut self, captured:i64, now:i64) {
        if captured<=0 || now<captured {return;}
        let age=(now-captured) as u64/10;
        self.age_samples+=1;
        self.age_total_us+=age;
        self.max_age_us=self.max_age_us.max(age);
    }
}

#[test]
fn readback_age_uses_microseconds_and_ignores_unavailable_clocks() {
    let mut stats=Readback::default();
    for stamp in [0,-1,100_001,90_000,80_000] {
        stats.observe_age(stamp,100_000);
    }
    assert_eq!((stats.age_samples,stats.age_total_us,stats.max_age_us),(2,3000,2000));
}

#[derive(Default)]
struct FrameFence {
    after:i64,
    discarded:usize,
    refresh:bool,
}
impl FrameFence {
    // None skips GPU readback. A gap invalidates the next dirty rectangle.
    fn select(&mut self,timestamp:i64)->Option<bool> {
        if timestamp>0 && timestamp<=self.after {
            self.discarded+=1;
            self.refresh=true;
            return None;
        }
        Some(std::mem::take(&mut self.refresh))
    }
}

#[test]
fn pre_input_frames_cannot_supply_a_new_target_or_leave_dirty_pixels_behind() {
    let mut fence=FrameFence::default();
    fence.after=100;
    assert_eq!(fence.select(99),None);
    assert_eq!(fence.select(100),None);
    assert_eq!(fence.select(101),Some(true));
    assert_eq!(fence.select(102),Some(false));
    assert_eq!(fence.select(0),Some(false));
    assert_eq!(fence.discarded,2);
}

#[test]
fn tracking_readback_only_copies_dirty_playfield_rows() {
    let field = [1,1,3,2];
    assert_eq!(tracking_area([0,0,5,1],field), None);
    assert_eq!(tracking_area([0,0,3,4],field), Some([1,1,3,3]));
    let mut old=vec![7;20];
    let bytes=[1,0,0,0, 2,0,0,0, 99,99,99,99, 3,0,0,0, 4,0,0,0, 99,99,99,99];
    let area=[1,1,3,3];
    assert!(tracking_patch(&mut old,&bytes,12,5,4,area));
    assert_eq!(old,[7,7,7,7,7,7,1,2,7,7,7,3,4,7,7,7,7,7,7,7]);
    assert!(!tracking_patch(&mut old,&bytes,12,5,4,area));
    assert!(tracking_patch(&mut old,&bytes,12,5,5,area));
    assert_eq!(old.len(),25);
}
#[test]
fn dirty_tracking_clips_before_union_and_keeps_drained_changes() {
    let field=[20,20,60,60];
    let bounds=|regions: &[[usize;4]]| dirty_bounds(regions.iter().copied(),field);
    assert_eq!(bounds(&[[0,0,10,10],[90,90,100,100]]),None);
    assert_eq!(bounds(&[[0,0,10,10],[25,25,30,30],[70,70,85,85]]),Some([25,25,80,80]));
    assert_eq!(bounds(&[]),None);
}
#[test]
fn separate_damage_excludes_unchanged_space_between_updates(){
    let field=[0,0,1000,500];
    let updates=[[0,0,20,20],[980,480,1000,500]];
    let regions=copy_regions(&updates,field);
    let copied:usize=regions.iter()
        .map(|[l,t,r,b]|(r-l)*(b-t)).sum();
    assert_eq!(copied,800);
    let mut pixels=vec![7;500000];
    let mut mapped=vec![0u8;2_000_000];
    mapped[0]=1;
    mapped[1999996]=2;
    let row=|i:usize,n:usize|&mapped[i..i+n];
    assert!(patch_regions(&mut pixels,row,4000,1000,500,&regions));
    assert_eq!((pixels[0],pixels[250000],pixels[499999]),(1,7,2));
    assert!(!patch_regions(&mut pixels,row,4000,1000,500,&regions));
    assert_eq!(copy_regions(&[field,field],field),vec![field]);
}

fn dirty_bounds(regions:impl Iterator<Item=[usize;4]>,field:[usize;4])->Option<[usize;4]> {
    regions.filter_map(|r|tracking_area(r,field))
        .reduce(|a,b|[a[0].min(b[0]),a[1].min(b[1]),a[2].max(b[2]),a[3].max(b[3])])
}
fn pixels([l,t,r,b]:[usize;4])->usize {(r-l)*(b-t)}
fn copy_regions(changes:&[[usize;4]],area:[usize;4])->Vec<[usize;4]> {
    // A long list of tiny transfers costs more than one bounding copy.
    let clip=[area[0],area[1],area[2]-area[0],area[3]-area[1]];
    let regions:Vec<_>=changes.iter().filter_map(|&r|tracking_area(r,clip)).collect();
    if (2..=8).contains(&regions.len()) && regions.iter().copied().map(pixels).sum::<usize>()*2 < pixels(area) {
        regions
    } else {vec![area]}
}
fn frame_regions(frame:&Direct3D11CaptureFrame,field:[usize;4])->WinResult<Vec<[usize;4]>> {
    let rects=frame.DirtyRegions()?;
    let mut regions=Vec::new();
    for i in 0..rects.Size()? {
        let r=rects.GetAt(i)?;
        let area=[r.X.max(0) as usize,r.Y.max(0) as usize,
            r.X.saturating_add(r.Width).max(0) as usize,r.Y.saturating_add(r.Height).max(0) as usize];
        if let Some(clip)=tracking_area(area,field){regions.push(clip);}
    }
    Ok(regions)
}
fn tracking_area([l,t,r,b]:[usize;4],[x,y,w,h]:[usize;4])->Option<[usize;4]> {
    let clip=[l.max(x),t.max(y),r.min(x+w),b.min(y+h)];
    (clip[0]<clip[2] && clip[1]<clip[3]).then_some(clip)
}
#[cfg(test)]
fn tracking_patch(old:&mut Vec<u32>,bytes:&[u8],pitch:usize,w:usize,h:usize,area:[usize;4])->bool {
    patch_regions(old,|i,n|&bytes[i..i+n],pitch,w,h,&[area])
}
fn patch_regions<'a>(old:&mut Vec<u32>,read:impl Fn(usize,usize)->&'a [u8],pitch:usize,w:usize,h:usize,regions:&[[usize;4]])->bool {
    let mut changed=old.len()!=w*h;
    if changed {old.clear();old.resize(w*h,0);}
    for &[l,t,r,b] in regions {
      for y in t..b {
        let offset=y*w;
        let span=&mut old[offset+l..offset+r];
        // A u32 has no padding and all bit patterns are valid. The view stays
        // within this exclusively borrowed span, independent of GPU row pitch.
        let prior=unsafe{std::slice::from_raw_parts_mut(span.as_mut_ptr().cast::<u8>(),span.len()*4)};
        let start=if regions.len()>1 {y*pitch+l*4} else {(y-t)*pitch};
        let pixels=read(start,prior.len());
        if pixels!=prior {prior.copy_from_slice(pixels);changed=true;}
      }
    }
    changed
}
use windows::{
    core::{factory, Interface, Result as WinResult},
    Foundation::TypedEventHandler,
    Graphics::{
        Capture::*,
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
    },
    Win32::{
        Foundation::{HMODULE, HWND},
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
        System::WinRT::{Direct3D11::*, Graphics::Capture::IGraphicsCaptureItemInterop},
    },
};

pub(super) struct Capture {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    device: IDirect3DDevice,
    gpu: ID3D11Device,
    ctx: ID3D11DeviceContext,
    staging: Option<ID3D11Texture2D>,
    size: windows::Graphics::SizeInt32,
    cached: Vec<u32>,
    reports: bool,
    token: i64,
    fence:FrameFence,
    readback:Readback,
}
impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.pool.RemoveFrameArrived(self.token);
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}
impl Capture {
    pub(super) fn pixels(&self)->(&[u32],usize) { (&self.cached,self.size.Width as usize) }
    pub(super) fn new(hwnd: HWND, tx: std::sync::mpsc::SyncSender<()>) -> WinResult<Self> {
        let interop: IGraphicsCaptureItemInterop = factory::<GraphicsCaptureItem, _>()?;
        let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(hwnd)? };
        let (mut gpu, mut ctx) = (None, None);
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut gpu),
                None,
                Some(&mut ctx),
            )?
        };
        let gpu = gpu.unwrap();
        let device: IDirect3DDevice =
            unsafe { CreateDirect3D11DeviceFromDXGIDevice(&gpu.cast::<IDXGIDevice>()?)? }.cast()?;
        let size = item.Size()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )?;
        let session = pool.CreateCaptureSession(&item)?;
        let _ = session.SetIsCursorCaptureEnabled(false);
        let reports = session.SetDirtyRegionMode(GraphicsCaptureDirtyRegionMode::ReportOnly).is_ok();
        let token = pool.FrameArrived(&TypedEventHandler::new(move |_, _| {
            let _ = tx.try_send(());
            Ok(())
        }))?;
        session.StartCapture()?;
        Ok(Self {
            pool,
            session,
            device,
            gpu,
            ctx: ctx.unwrap(),
            staging: None,
            size,
            cached: vec![],
            reports,
            token,
            fence:FrameFence::default(),
            readback:Readback::default(),
        })
    }
    pub(super) fn matches(&self, [x, y, w, h, color]: Watch) -> bool {
        let pitch = self.size.Width as usize;
        self.cached
            .chunks_exact(pitch.max(1))
            .skip(y as usize)
            .take(h as usize)
            .any(|row| row.iter().skip(x as usize).take(w as usize).any(|v| *v & 0xffffff == color))
    }
    pub(super) fn read(&mut self, watch: Option<Watch>) -> WinResult<(Option<[usize; 4]>, bool)> {
        self.read_frame(watch,None)
    }
    // Only used on a dedicated, fixed-region marker stream. All other
    // consumers need the full cache and exact per-pixel dirty bounds.
    pub(super) fn before_input(&mut self) {
        self.fence.after=Self::relative_time();
    }
    fn relative_time()->i64 {
        // WGC SystemRelativeTime uses QPC converted to 100 ns units.
        #[link(name="kernel32")]
        extern "system" {
            fn QueryPerformanceCounter(tick:*mut i64)->i32;
            fn QueryPerformanceFrequency(hz:*mut i64)->i32;
        }
        let (mut tick,mut hz)=(0,0);
        // SAFETY: each pointer refers to a writable LARGE_INTEGER for the call.
        if unsafe { QueryPerformanceFrequency(&mut hz)!=0 && QueryPerformanceCounter(&mut tick)!=0 } && hz>0 {
            (tick as i128 * 10_000_000 / hz as i128) as i64
        } else {0}
    }
    pub(super) fn tracking_stats(&self)->(usize,&Readback){(self.fence.discarded,&self.readback)}
    pub(super) fn read_tracking(&mut self, field:[usize;4]) -> WinResult<bool> {
        Ok(self.read_frame(None,Some(field))?.0.is_some())
    }
    fn read_frame(&mut self, watch:Option<Watch>, field:Option<[usize;4]>) -> WinResult<(Option<[usize;4]>,bool)> {
        let mut frame = match self.pool.TryGetNextFrame() {
            Ok(frame) => frame,
            // WinRT returns S_OK with a null frame if the notification was already drained.
            Err(e) if e.code().0 == 0 => return Ok((None, false)),
            Err(e) => return Err(e),
        };
        // ReportOnly supplies complete pixels in the newest frame. Keep the
        // drained frame's damage too, or refresh fully if metadata is unavailable.
        let mut drained = None;
        let mut skipped = false;
        if let Ok(newer) = self.pool.TryGetNextFrame() {
            if let Some(field)=field.filter(|_|self.reports && !self.cached.is_empty()) {
                if frame.ContentSize().ok()==Some(self.size) {
                    drained=frame_regions(&frame,field).ok();
                }
            }
            frame.Close()?;
            frame = newer;
            skipped = drained.is_none();
        }
        let mut captured=0;
        if field.is_some() {
            let time=frame.SystemRelativeTime().map_or(0,|t|t.Duration);
            let Some(refresh)=self.fence.select(time) else {
                frame.Close()?;
                return Ok((None,false));
            };
            skipped |= refresh;
            captured=time;
        }
        let size = frame.ContentSize()?;
        if size.Width <= 0 || size.Height <= 0 || i64::from(size.Width) * i64::from(size.Height) > 16777216 {
            return Err(windows::core::Error::new(windows::Win32::Foundation::E_INVALIDARG,"Invalid capture dimensions or frame exceeds 16777216 pixels"));
        }
        if size != self.size {
            frame.Close()?;
            self.pool.Recreate(&self.device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size)?;
            self.size = size;
            self.staging = None;
            self.cached.clear();
            return Ok((None, false));
        }
        let (w, h) = (size.Width as usize, size.Height as usize);
        let mut area = [0, 0, w, h];
        let mut changes=Vec::new();
        if self.reports && !skipped && !self.cached.is_empty() {
            let clip=field.unwrap_or(area);
            if let Ok(current)=frame_regions(&frame,clip) {
                changes=current;
                if let Some(previous)=drained {changes.extend(previous);}
                let Some(b)=dirty_bounds(changes.iter().copied(),[0,0,w,h]) else {
                    frame.Close()?;
                    return Ok((None, false));
                };
                area = b;
            }
        }
        if let Some(field)=field {
            let Some(clip)=tracking_area(area,field) else {
                frame.Close()?;
                return Ok((None,false));
            };
            area=clip;
        }
        let [l, t, r, b] = area;
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
        unsafe {
            let src: ID3D11Texture2D = access.GetInterface()?;
            if self.staging.is_none() {
                let mut desc = D3D11_TEXTURE2D_DESC::default();
                src.GetDesc(&mut desc);
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.MiscFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                self.gpu.CreateTexture2D(&desc, None, Some(&mut self.staging))?;
            }
            let dst = self.staging.as_ref().unwrap();
            let regions=if field.is_some(){copy_regions(&changes,area)}else{vec![area]};
            if regions.len()>1 {
                self.readback.split_frames+=1;
                self.readback.saved_pixels+=(pixels(area)-regions.iter().copied().map(pixels).sum::<usize>()) as u64;
            }
            if captured>0 {self.readback.observe_age(captured,Self::relative_time());}
            for &[x,y,right,bottom] in &regions {
                let region=D3D11_BOX {left:x as _,top:y as _,right:right as _,bottom:bottom as _,front:0,back:1};
                let (dx,dy)=if regions.len()>1 {(x as u32,y as u32)} else {(0,0)};
                self.ctx.CopySubresourceRegion(dst,0,dx,dy,0,&src,0,Some(&region));
            }
            let mut map = D3D11_MAPPED_SUBRESOURCE::default();
            let started=field.map(|_|std::time::Instant::now());
            self.ctx.Map(dst, 0, D3D11_MAP_READ, 0, Some(&mut map))?;
            if let Some(started)=started { self.readback.map_us+=started.elapsed().as_micros(); }
            let pitch = map.RowPitch as usize;
            let result = if field.is_some() {
                let patch=std::time::Instant::now();
                // Only borrow initialized rows inside clipped copies, never the gaps or row padding.
                let changed=patch_regions(&mut self.cached,|start,len|
                    std::slice::from_raw_parts(map.pData.cast::<u8>().add(start),len),pitch,w,h,&regions);
                self.readback.patch_us+=patch.elapsed().as_micros();
                (changed.then_some([l,t,r-l,b-t]),false)
            } else {
                let bytes=std::slice::from_raw_parts(map.pData as *const u8,pitch*(b-t));
                patch(&mut self.cached,bytes,pitch,w,h,area,watch)
            };
            self.ctx.Unmap(dst, 0);
            frame.Close()?;
            Ok(result)
        }
    }
}
