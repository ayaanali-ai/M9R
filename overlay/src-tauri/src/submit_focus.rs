use std::sync::Mutex;

static PREVIOUS: Mutex<Option<(isize, u32)>> = Mutex::new(None);

#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> isize;
    fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
    fn IsWindowVisible(hwnd: isize) -> i32;
    fn IsIconic(hwnd: isize) -> i32;
    fn SetForegroundWindow(hwnd: isize) -> i32;
}

fn candidate(hwnd: isize) -> Option<(isize, u32)> {
    let mut pid = 0;
    unsafe {
        if hwnd == 0 || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0
            || GetWindowThreadProcessId(hwnd, &mut pid) == 0 || pid == std::process::id()
        { return None; }
    }
    Some((hwnd, pid))
}

pub fn remember_current() {
    if let Some(target) = candidate(unsafe { GetForegroundWindow() }) {
        if let Ok(mut previous) = PREVIOUS.lock() { *previous = Some(target); }
    }
}

pub fn restore(pill: isize) {
    let Some(target) = PREVIOUS.lock().ok().and_then(|slot| *slot) else { return };
    // Never steal focus back from an app the owner selected during submission.
    if candidate(target.0) == Some(target) && unsafe { GetForegroundWindow() } == pill {
        unsafe { SetForegroundWindow(target.0); }
    }
}
