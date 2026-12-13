//! Section 6-5B: decides whether the window Windows currently has in the
//! foreground may receive raw input meant for one approved target window.

/// Owner chains are one or two deep in practice; the bound only stops a cycle.
const MAX_OWNER_DEPTH: usize = 16;

/// True when the foreground window is the target itself, or a window of the same
/// process that the target owns, directly or through other dialogs. Windows
/// disables a window while its modal dialog is open, so that dialog is the only
/// place the target's input can go. A different process is never accepted.
pub(crate) fn foreground_serves_target(
    target: usize,
    target_pid: u32,
    foreground: usize,
    foreground_pid: u32,
    owner_of: impl Fn(usize) -> usize,
) -> bool {
    if target == 0 || foreground == 0 || foreground_pid != target_pid {
        return false;
    }
    let mut window = foreground;
    for _ in 0..MAX_OWNER_DEPTH {
        if window == target {
            return true;
        }
        window = owner_of(window);
        if window == 0 {
            break;
        }
    }
    false
}

/// Names both windows, so a refusal can be diagnosed from the log alone.
pub(crate) fn foreground_mismatch_message(target: usize, target_pid: u32, foreground: usize, foreground_pid: u32) -> String {
    let pids = if foreground_pid == target_pid { String::new() } else { format!(" expected_pid={target_pid} actual_pid={foreground_pid}") };
    format!("the target window is not the real OS foreground window; bring it to the foreground before sending raw input (expected_hwnd={target} actual_foreground_hwnd={foreground}{pids})")
}

#[cfg(test)]
mod tests {
    use super::{foreground_mismatch_message, foreground_serves_target};

    // T811: Notepad 1770846 (pid 20948) owned the Save As dialog 919714.
    const NOTEPAD: usize = 1_770_846;
    const SAVE_AS: usize = 919_714;
    const OVERWRITE: usize = 55;
    const PID: u32 = 20_948;
    fn owners(window: usize) -> usize {
        match window { SAVE_AS => NOTEPAD, OVERWRITE => SAVE_AS, 70 => 71, 71 => 70, _ => 0 }
    }

    #[test]
    fn the_exact_target_window_is_accepted() {
        assert!(foreground_serves_target(NOTEPAD, PID, NOTEPAD, PID, owners));
    }

    #[test]
    fn a_dialog_the_target_owns_in_the_same_process_is_accepted() {
        assert!(foreground_serves_target(NOTEPAD, PID, SAVE_AS, PID, owners), "T811 Save As");
        assert!(foreground_serves_target(NOTEPAD, PID, OVERWRITE, PID, owners), "a confirmation owned by that dialog");
    }

    #[test]
    fn other_processes_unowned_windows_and_owners_stay_refused() {
        assert!(!foreground_serves_target(NOTEPAD, PID, SAVE_AS, 999, owners), "another process, even if owned");
        assert!(!foreground_serves_target(NOTEPAD, PID, 42, PID, owners), "a second window of the same app");
        assert!(!foreground_serves_target(SAVE_AS, PID, NOTEPAD, PID, owners), "ownership never counts in reverse");
        assert!(!foreground_serves_target(NOTEPAD, PID, 70, PID, owners), "an owner cycle ends in a refusal");
        assert!(!foreground_serves_target(NOTEPAD, PID, 0, 0, owners), "no foreground window");
        assert!(!foreground_serves_target(0, PID, 0, PID, owners), "no target window");
    }

    #[test]
    fn a_mismatch_names_both_windows_and_a_different_process() {
        let other = foreground_mismatch_message(2_557_258, 24_556, 657_016, 19_552);
        for part in ["not the real OS foreground window", "expected_hwnd=2557258", "actual_foreground_hwnd=657016", "expected_pid=24556", "actual_pid=19552"] {
            assert!(other.contains(part), "{part} in {other}");
        }
        assert!(!foreground_mismatch_message(1, 7, 2, 7).contains("actual_pid"), "the same process is not repeated");
    }

    /// Real hidden windows: Windows itself must report the owner chain the guard walks.
    #[test]
    #[cfg(windows)]
    fn a_real_owned_window_is_recognized_and_an_unowned_one_is_not() {
        use windows::core::w;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WS_OVERLAPPED, WS_POPUP};
        let create = |owner: Option<HWND>| unsafe {
            CreateWindowExW(Default::default(), w!("STATIC"), w!("m9r foreground guard test"),
                if owner.is_some() { WS_POPUP } else { WS_OVERLAPPED }, 0, 0, 10, 10, owner, None, None, None)
        }.expect("creating a hidden test window");
        let target = create(None);
        let dialog = create(Some(target));
        let unrelated = create(None);
        let pid = std::process::id();
        let check = |foreground: HWND| crate::windows_stage::platform::foreground_window_serves(target.0 as usize, pid, foreground.0 as usize);
        let results = (check(target), check(dialog), check(unrelated));
        for window in [dialog, unrelated, target] { unsafe { DestroyWindow(window) }.ok(); }
        assert_eq!(results, (true, true, false));
    }
}
