//! WS_EX_TRANSPARENT is window-wide. Clip the WebView during hover too,
//! so independent UIA hit tests elsewhere still reach the app underneath.
use super::{IslandRect,WebviewWindow};
use windows::Win32::UI::WindowsAndMessaging::*;
#[link(name="gdi32")]
extern "system" {
    fn CreateRectRgn(l:i32,t:i32,r:i32,b:i32)->isize;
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
pub fn clip(window:&WebviewWindow,rect:Option<(IslandRect,f64)>)->bool{
    let Ok(hwnd)=window.hwnd() else{return false};
    unsafe {
        let region=if let Some((r,s))=rect {
            let a=CreateRectRgn((s*r.x).ceil() as _,(s*r.y).ceil() as _,
                (s*(r.x+r.w)).ceil() as _,(s*(r.y+r.h)).ceil() as _);
            if a==0{return false;}
            a
        }else{0};
        if SetWindowRgn(hwnd.0 as _,region,1)!=0 {return true;}
        // Only a successful call transfers GDI ownership to the system.
        if region!=0 {DeleteObject(region);}
        false
    }
}
