//! Work in physical desktop pixels, including monitors left of the primary.
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Clone,Copy,Default,PartialEq,Debug)]
struct Box2 { x:i32, y:i32, w:i32, h:i32 }
impl Box2 {
    fn corner(self, (x,y):(f64,f64)) -> u8 {
        u8::from(x >= f64::from(self.x)+f64::from(self.w)/2.)
            + 2*u8::from(y >= f64::from(self.y)+f64::from(self.h)/2.)
    }
    fn coverage(self, other:Self)->i64 {
        let span = |x:i32,w:i32,a:i32,b:i32| ((x+w).min(a+b)-x.max(a)).max(0) as i64;
        span(self.x,self.w,other.x,other.w)*span(self.y,self.h,other.y,other.h)
    }
    fn place(self, scale:f64, size:[u16;2], corner:u8, notch:Self)->Self {
        let px=|v:u16|(v as f64*scale).round() as i32;
        let gap=px(12).min(self.w/8).min(self.h/8);
        // Preserve the portrait aspect and leave distinct top/bottom stops on short displays.
        let fit=scale.min((self.w-3*gap) as f64 / f64::from(size[0]))
            .min((self.h-3*gap) as f64 / f64::from(size[1]));
        let w=(f64::from(size[0])*fit).round() as i32;
        let h=(f64::from(size[1])*fit).round() as i32;
        // The preferred corner survives temporary Notch expansion.
        let at=|c:u8| Self {
            x:self.x+if c&1==0 {gap} else {self.w-gap-w},
            y:self.y+if c&2==0 {gap} else {self.h-gap-h},
            w,h
        };
        let preferred=at(corner);
        [corner,corner^2,corner^1,corner^3].map(at).into_iter().min_by_key(|b|{
            let dx=i64::from(b.x-preferred.x);
            let dy=i64::from(b.y-preferred.y);
            (b.coverage(notch),dx*dx+dy*dy)
        }).unwrap()
    }
}

#[derive(serde::Deserialize)]
pub struct Request {
    size:[u16;2],
    radius:u16,
    monitor:Option<String>,
    corner:u8,
    drag:Option<[f64;2]>,
    drop:bool,
}

pub fn changed(app:&tauri::AppHandle) {
    if let Some(card)=app.get_webview_window("call").filter(|c|c.is_visible().unwrap_or(false)) {
        let _=card.emit_to("call","notch-bounds",());
    }
}

#[tauri::command]
pub fn call_place(window:WebviewWindow, request:Option<Request>)->Result<(String,u8),String> {
    if window.label()!="call" {return Err("Call surface only".into());}
    let err=|e:tauri::Error|e.to_string();
    let Some(r)=request else {
        window.hide().map_err(err)?;
        return Ok((String::new(),0))
    };
    if r.corner>3 || r.radius>40 || !(188..=412).contains(&r.size[0]) || !(138..=708).contains(&r.size[1]) {
        return Err("Invalid call bounds".into())
    }
    let cursor=super::cursor_screen_position(&window);
    if let (Some([dx,dy]),Some((x,y)))=(r.drag,cursor) {
        let scale=window.scale_factor().map_err(err)?;
        let pos=PhysicalPosition::new((x-dx*scale).round() as i32,(y-dy*scale).round() as i32);
        window.set_position(pos).map_err(err)?;
        return Ok((String::new(),r.corner))
    }
    let selected=if let Some((x,y))=cursor.filter(|_|r.drop){
        window.monitor_from_point(x,y).map_err(err)?
    }else{
        window.available_monitors().map_err(err)?.into_iter().find(|m|r.monitor.is_some() && m.name()==r.monitor.as_ref())
    };
    let m=selected.or_else(||window.primary_monitor().ok().flatten()).ok_or("No work area")?;
    let scale=m.scale_factor();
    let a=m.work_area();
    let area=Box2{x:a.position.x,y:a.position.y,w:a.size.width as i32,h:a.size.height as i32};
    let corner=cursor.filter(|_|r.drop).map_or(r.corner,|p|area.corner(p));
    let notch=if window.app_handle().get_webview_window(super::PILL).is_some_and(|p|p.is_visible().unwrap_or(false)){
        let n=super::NEXT.lock().map_err(|_|"Notch unavailable")?;
        Box2{x:(n.window_x+n.rect.x*n.scale).round() as i32,y:(n.window_y+n.rect.y*n.scale).round() as i32,
            w:(n.rect.w*n.scale).round() as i32,h:(n.rect.h*n.scale).round() as i32}
    }else{Box2::default()};
    let b=area.place(scale,r.size,corner,notch);
    let pos=PhysicalPosition::new(b.x,b.y);
    let size=PhysicalSize::new(b.w as u32,b.h as u32);
    let show=!window.is_visible().map_err(err)?;
    let moved=window.outer_position().map_err(err)?!=pos;
    if moved {window.set_position(pos).map_err(err)?;}
    let resize=window.inner_size().map_err(err)?!=size;
    if resize {window.set_size(size).map_err(err)?;}
    #[cfg(windows)]
    if (show||resize||moved||r.drop) && !super::pill_hit::card(&window,b.w,b.h,(scale*r.radius as f64).round() as i32) {
        return Err("Call hit region failed".into())
    }
    if show {window.show().map_err(err)?;}
    Ok((m.name().cloned().unwrap_or_default(),corner))
}

#[test]
fn work_area_corners_do_not_drift_with_notch_or_negative_dpi_origin(){
    let area=Box2{x:-1920,y:45,w:1920,h:1035};
    for scale in [1.,1.25,1.5] {
        for size in [[188,320],[272,470],[412,708],[377,138]] {
            for (i,point) in [(-1900.,60.),(-2.,100.),(-1800.,900.),(-50.,980.)].into_iter().enumerate(){
                let corner=area.corner(point);
                assert_eq!(corner,i as u8);
                let card=area.place(scale,size,corner,Box2::default());
                assert_eq!(area.coverage(card),i64::from(card.w*card.h));
                assert_eq!(area.corner(((card.x+card.w/2) as f64,(card.y+card.h/2) as f64)),corner);
                let blocked=area.place(scale,size,corner,card);
                assert_eq!(blocked.coverage(card),0);
            }
        }
    }
}
