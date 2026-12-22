//! WS_EX_TRANSPARENT is window-wide. Clip the WebView during hover too,
//! so independent UIA hit tests elsewhere still reach the app underneath.
use super::{IslandRect,WebviewWindow};
use windows::Win32::UI::WindowsAndMessaging::*;
#[link(name="gdi32")]
extern "system" {
    fn CreateRectRgn(l:i32,t:i32,r:i32,b:i32)->isize;
    fn CreateRoundRectRgn(l:i32,t:i32,r:i32,b:i32,ew:i32,eh:i32)->isize;
    fn SetRectRgn(region:isize,l:i32,t:i32,r:i32,b:i32)->i32;
    fn CombineRgn(out:isize,a:isize,b:isize,mode:i32)->i32;
    #[cfg(test)] fn PtInRegion(region:isize,x:i32,y:i32)->i32;
    fn DeleteObject(h:isize)->i32;
}
#[link(name="user32")]
extern "system" { fn SetWindowRgn(hwnd:isize,region:isize,redraw:i32)->i32; }

pub fn tool(window:&WebviewWindow)->Result<(),String>{
    let h=window.hwnd().map_err(|e|e.to_string())?;
    unsafe {
        let old=GetWindowLongPtrW(h,GWL_EXSTYLE);
        let style=(old | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
        if old!=style {SetWindowLongPtrW(h,GWL_EXSTYLE,style);}
        if GetWindowLongPtrW(h,GWL_EXSTYLE)&WS_EX_TOOLWINDOW.0 as isize==0 {
            return Err("could not preserve tool window".into());
        }
    }
    Ok(())
}
// Sample the same pixel centres as the pointer watcher. Coalesce consecutive
// equal rows so the rectangular middle needs only one GDI operation.
fn region(r:IslandRect, scale:f64)->isize {
    let pixel = |v:f64| (v * scale - 0.5).ceil() as i32;
    let span = |y:i32| {
        let inset = r.inset((y as f64 + 0.5) / scale);
        (pixel(r.x + inset), pixel(r.x + r.w - inset))
    };
    let mut start = pixel(r.y);
    let bottom = pixel(r.y + r.h);
    let mut row = span(start);
    unsafe {
        let result = CreateRectRgn(0,0,0,0);
        if result == 0 {return 0;}
        let band = CreateRectRgn(0,0,0,0);
        if band == 0 {DeleteObject(result);return 0;}
        for y in start+1..=bottom {
            let next = span(y);
            if next != row || y == bottom {
                const RGN_OR:i32 = 2;
                if SetRectRgn(band,row.0,start,row.1,y)==0 || CombineRgn(result,result,band,RGN_OR)==0 {
                    DeleteObject(band);
                    DeleteObject(result);
                    return 0;
                }
                start = y;
                row = next;
            }
        }
        DeleteObject(band);
        result
    }
}

pub fn clip(window:&WebviewWindow,rect:Option<(IslandRect,f64)>)->bool{
    apply(window,rect.map(|(r,s)|region(r,s)))
}

fn round(w:i32,h:i32,r:i32)->isize{
    unsafe{CreateRoundRectRgn(0,0,w+1,h+1,r*2,r*2)}
}
pub fn card(window:&WebviewWindow,w:i32,h:i32,r:i32)->bool{
    apply(window,Some(round(w,h,r)))
}
fn apply(window:&WebviewWindow,shape:Option<isize>)->bool{
    if shape==Some(0){return false;}
    let region=shape.unwrap_or(0);
    unsafe {
        if window.hwnd().is_ok_and(|hwnd|SetWindowRgn(hwnd.0 as _,region,1)!=0) {return true;}
        // Only a successful call transfers GDI ownership to the system.
        if region!=0 {DeleteObject(region);}
        false
    }
}

#[test]
fn call_card_does_not_intercept_transparent_corners_or_neighbors(){
    for (w,h,r) in [(188.,320.,36.),(272.,470.,40.),(412.,708.,40.),(377.,138.,22.)] {
        for s in [1.,1.25,1.5] {
            let px=|n:f64|(n*s).round() as i32;
            let a=round(px(w),px(h),px(r));
            let hit=|x,y|unsafe{PtInRegion(a,px(x),px(y))!=0};
            assert!(hit(w/2.,h-40.) && hit(w/2.,h/2.) && hit(w-r,9.));
            let misses=[(1.,1.),(w-2.,h-2.),(-1.,h/2.),(w+1.,h/2.)].map(|(x,y)|!hit(x,y));
            unsafe{DeleteObject(a);}
            assert_eq!(misses,[true;4]);
        }
    }
}

#[test]
fn notch_region_matches_pointer_at_fractional_dpi() {
    let mut rect: IslandRect = serde_json::from_str(include_str!("../../../scripts/fixtures/notch-expanded.json")).unwrap();
    rect.set_edge(rect.edge).unwrap();
    for scale in [1.0, 1.25, 1.5] {
        let region = region(rect,scale);
        assert_ne!(region,0);
        for y in -1..=(rect.h*scale) as i32 {
            let py = (y as f64+0.5)/scale;
            let inset = rect.inset(py);
            for edge in [rect.x+inset,rect.x+rect.w-inset] {
                let at = (edge*scale) as i32;
                for x in at-2..=at+2 {
                    let hit = unsafe {PtInRegion(region,x,y)!=0};
                    assert_eq!(hit,rect.hit(0.,(x as f64+0.5)/scale,py),"{x},{y} at {scale}");
                }
            }
        }
        unsafe {DeleteObject(region);}
    }
    let mut invalid = rect.edge.unwrap();
    invalid[1][2] = f64::NAN;
    assert!(rect.set_edge(Some(invalid)).is_err());
}
