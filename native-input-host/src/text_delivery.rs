use super::*;

pub(super) fn rich_edit(target: Hwnd) -> bool {
    let mut class = [0; 64];
    let n = unsafe { GetClassNameW(target, class.as_mut_ptr(), 64) }.max(0) as usize;
    String::from_utf16_lossy(&class[..n]) == "RichEditD2DPT"
}

pub(crate) fn foreground(
    root: usize,
    pid: u32,
    text: &str,
    pace: u32,
    notepad: bool,
    active: impl Fn() -> bool,
) -> Result<&'static str, InputDispatchError> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetGUIThreadInfo, GA_ROOT, GUITHREADINFO,
    };
    let focused = || unsafe {
        let mut info = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as _,
            ..Default::default()
        };
        GetGUIThreadInfo(0, &mut info).ok()?;
        let window = info.hwndFocus;
        (GetAncestor(window, GA_ROOT).0 as usize == root).then_some(window)
    };
    let target =
        focused().ok_or_else(|| InputDispatchError::not_dispatched("No focused input target"))?;
    let current = || active() && focused() == Some(target);
    if notepad && rich_edit(target.0) {
        return post_text_to_window(target.0 as usize, pid, text, pace, true, current);
    }
    send_unicode_text(text, pace, current)?;
    Ok("send-input-unicode-text")
}

// Notepad's RichEdit can dequeue VK_RETURN ahead of WM_CHAR. Insert a chunk
// and wait for its acknowledgement in the native host only, never the broker.
pub(super) fn insert(target: Hwnd, units: &[u16]) -> usize {
    use windows::Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        UI::WindowsAndMessaging::{
            GetWindowLongW, SendMessageTimeoutW, ES_PASSWORD, ES_READONLY, GWL_STYLE,
            SMTO_ABORTIFHUNG,
        },
    };
    const EM_REPLACESEL: u32 = 0x00c2;
    let window = HWND(target);
    if unsafe { GetWindowLongW(window, GWL_STYLE) } & (ES_PASSWORD | ES_READONLY) != 0 {
        return 0;
    }
    let mut buf = [0u16; 17];
    buf[..units.len()].copy_from_slice(units);
    for u in &mut buf[..units.len()] {
        if *u == 10 {
            *u = 13;
        }
    }
    let delivered = unsafe {
        SendMessageTimeoutW(
            window,
            EM_REPLACESEL,
            WPARAM(1),
            LPARAM(buf.as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            100,
            None,
        )
    };
    // A timeout is uncertain even on the first chunk. Never replay it.
    if delivered.0 == 0 {
        1
    } else {
        units.len() * 2
    }
}

// Keep the throttle added for 7179dc8b. Group only acknowledged RichEdit
// writes. Never split a surrogate pair across sleeps or cross a line break.
pub(super) fn deliver(
    text: &str,
    pace: u32,
    rich: bool,
    current: impl Fn() -> bool,
    mut write: impl FnMut(&[u16]) -> usize,
    mut pause: impl FnMut(u32),
) -> Result<(), InputDispatchError> {
    let normalized = normalize_text_line_endings(text);
    let mut chars = normalized.chars().peekable();
    let mut sent = false;
    let mut burst = 0;
    while let Some(ch) = chars.next() {
        if !current() {
            return Err(dispatch_error(
                "Text target or focus changed during delivery",
                sent,
            ));
        }
        let mut buf = [0; 16];
        let mut n = ch.encode_utf16(&mut buf).len();
        if rich && pace == 8 {
            for _ in 1..8 {
                if buf[n - 1] == 10 {
                    break;
                }
                let Some(next) = chars.next() else {
                    break;
                };
                n += next.encode_utf16(&mut buf[n..]).len();
            }
        }
        let units = &buf[..n];
        let accepted = write(units);
        sent |= accepted > 0;
        if accepted != units.len() * 2 {
            return Err(dispatch_error(
                "Incomplete text delivery. Inspect the field before retrying",
                sent,
            ));
        }
        burst += 1;
        if chars.peek().is_some() && (rich || pace != 8 || burst == 3 || ch == '\n') {
            pause(pace);
            burst = 0;
        }
    }
    Ok(())
}

#[test]
fn eighty_character_delivery_keeps_unicode_and_breaks_and_stops_on_partial_input() {
    let text = "M9R café 🍓 漢字\r\nSecond line ✨\nThird line ".to_string() + &"x".repeat(41);
    for rich in [false, true] {
        let mut out = vec![];
        let mut elapsed = 0;
        deliver(
            &text,
            8,
            rich,
            || true,
            |pair| {
                assert!(String::from_utf16(pair).is_ok());
                out.extend_from_slice(pair);
                pair.len() * 2
            },
            |ms| elapsed += ms,
        )
        .unwrap();
        let actual = String::from_utf16(&out).unwrap();
        assert_eq!(actual, text.replace("\r\n", "\n"));
        assert_eq!(actual.chars().count(), 80);
        assert!(elapsed < 400);
    }
    let n = std::cell::Cell::new(0);
    let result = deliver(
        &text,
        8,
        false,
        || n.get() < 4,
        |_| {
            n.set(n.get() + 1);
            2
        },
        |_| {},
    );
    assert_eq!(n.get(), 4);
    assert_eq!(result.unwrap_err().state, InputDispatchState::Uncertain);
    assert_eq!(
        deliver("🍓", 8, true, || true, |_| 1, |_| {})
            .unwrap_err()
            .state,
        InputDispatchState::Uncertain
    );
    assert_eq!(
        deliver("x", 8, false, || false, |_| panic!(), |_| {})
            .unwrap_err()
            .state,
        InputDispatchState::NotDispatched
    );
}
