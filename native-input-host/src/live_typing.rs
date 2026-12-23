//! Opt-in only. The UIA witness opens a unique, empty test editor, checks
//! focus and verifies the final value independently. Never accept input text.
use super::*;
use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::GetWindowTextW};

#[test]
#[ignore = "interactive Chrome textarea or disposable Notepad fixture only"]
fn verified_text_benchmark() {
    let read = |key| std::env::var(key).unwrap();
    let handle = read("M9R_BENCH_HWND").parse::<usize>().unwrap();
    let pid = read("M9R_BENCH_PID").parse::<u32>().unwrap();
    let tag = read("M9R_BENCH_TAG");
    assert_eq!(tag.len(), 32);
    assert!(tag.bytes().all(|b| b.is_ascii_hexdigit()));
    let prefix = format!("M9R8H-{tag}");
    let focused = || unsafe {
        let hwnd = GetForegroundWindow();
        let mut buf = [0; 256];
        let mut owner = 0;
        if hwnd as usize != handle
            || GetWindowThreadProcessId(hwnd, &mut owner) == 0
            || owner != pid
        {
            return false;
        }
        let n = GetWindowTextW(HWND(hwnd), &mut buf);
        let title = String::from_utf16_lossy(&buf[..n as usize]);
        title.trim_start_matches('*').starts_with(&prefix)
            && (title.ends_with(" - Google Chrome") || title.ends_with(" - Notepad"))
    };
    let mut text = "M9R café 🍓 漢字\r\nSecond line ✨\nThird line ".to_owned();
    text.push_str(&"x".repeat(80 - normalize_text_line_endings(&text).chars().count()));
    let mode = read("M9R_BENCH_MODE");
    assert!(focused());
    let start = std::time::Instant::now();
    if mode == "literal48" {
        send_unicode_text(&text, 48, focused).unwrap();
    } else {
        assert!(matches!(mode.as_str(), "normal" | "fast"));
        let reply = crate::handle_desktop_stage_request(&serde_json::json!({
            "op":"sendText","windowId":handle.to_string(),"pid":pid,"text":text,
            "delayMs":if mode=="normal"{48}else{8}
        }));
        assert_eq!(reply["ok"], true, "{reply}");
        println!("route={}", reply["route"]);
    }
    println!("dispatch_ms={}", start.elapsed().as_millis());
    assert!(focused());
}
