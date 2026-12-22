//! Cross-process guard for a single focus-dependent gesture. Never held during a page wait.
use super::*;
use windows::Win32::Foundation::{CloseHandle,HANDLE,WAIT_OBJECT_0};
use windows::Win32::System::Threading::{ReleaseMutex,WaitForSingleObject};
#[link(name="kernel32")]
extern "system" {
    fn CreateMutexW(attributes:*const std::ffi::c_void,owned:i32,name:*const u16)->HANDLE;
}
pub(super) struct Slice(HANDLE);
impl Drop for Slice {
    fn drop(&mut self){unsafe{let _=ReleaseMutex(self.0);let _=CloseHandle(self.0);}}
}
impl Slice {
    pub(super) fn lock(deadline:Instant)->Result<Self,String>{
        let h=unsafe{CreateMutexW(std::ptr::null(),0,windows::core::w!("Local\\M9R.Eyes.Foreground").as_ptr())};
        if h.is_invalid(){return Err("foreground coordination unavailable".into());}
        let ms=deadline.saturating_duration_since(Instant::now()).as_millis() as u32;
        if unsafe{WaitForSingleObject(h,ms)}!=WAIT_OBJECT_0 {
            unsafe{let _=CloseHandle(h);}
            return Err("foreground busy or interrupted".into());
        }
        Ok(Slice(h))
    }
}
impl Program {
    pub(super) fn acquire(&self)->Result<Slice,String>{
        self.ready()?;
        let guard=Slice::lock(self.deadline)?;
        self.ready()?;
        if focus(self.hwnd,self.pid).is_none(){
            crate::win32::bring_window_to_real_foreground(self.hwnd.0 as usize)?;
            for _ in 0..20 {
                self.ready()?;
                if focus(self.hwnd,self.pid).is_some(){return Ok(guard);}
                std::thread::sleep(Duration::from_millis(8));
            }
            return Err("target declined foreground".into());
        }
        Ok(guard)
    }
    pub(super) fn navigate(&self,url:&str)->Result<(),String>{
        let _guard=self.acquire()?;
        navigate_omnibox(self.hwnd,self.pid,url,self.epoch)
    }
}
