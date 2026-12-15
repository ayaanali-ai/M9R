//! Opt-in desktop test. Never use an existing Notepad window or global keyboard/mouse input.
use super::cursor_overlay::{apply_command, SharedState};
use m9r_native_input_host::handle_desktop_stage_request as dispatch;
use serde_json::{json, Value};
use std::{io::{BufRead, BufReader, Write}, process::{Command, Stdio}, thread, time::Duration};
use windows::{core::w, Win32::{Foundation::{HWND, POINT, WPARAM, LPARAM}, UI::WindowsAndMessaging::*}};

fn title(hwnd: HWND) -> String {
    let mut text = [0u16; 512];
    let n = unsafe { GetWindowTextW(hwnd, &mut text) };
    String::from_utf16_lossy(&text[..n as usize])
}
fn mouse() -> (i32, i32) {
    let mut p = POINT::default();
    unsafe { GetCursorPos(&mut p) }.unwrap();
    (p.x,p.y)
}

#[test]
#[ignore = "opens a private Notepad document on the interactive desktop"]
fn live_notepad_caret() {
    unsafe {
        let mut previous = Vec::new();
        while let Ok(h) = FindWindowExW(None, previous.last().copied(), w!("Notepad"), None) {
            previous.push(h);
        }
        let mut child = Command::new("notepad.exe").spawn().unwrap();
        let (frame, edit) = (0..150).find_map(|_| {
            thread::sleep(Duration::from_millis(100));
            let mut after = None;
            let h = loop {
                let next = FindWindowExW(None, after, w!("Notepad"), None).ok()?;
                if !previous.contains(&next) { break next; }
                after = Some(next);
            };
            let mut pid = 0;
            GetWindowThreadProcessId(h, Some(&mut pid));
            let found = dispatch(&json!({"op":"findEditChildWindow","pid":pid,"windowId":(h.0 as usize).to_string()}));
            let e = HWND(found["childWindowId"].as_str()?.parse::<usize>().ok()? as _);
            let mut class = [0;64];
            let len = GetClassNameW(e, &mut class);
            if String::from_utf16_lossy(&class[..len as usize]) != "RichEditD2DPT" { return None; }
            if SendMessageW(e, WM_GETTEXTLENGTH, None, None).0 != 0 { return None; }
            Some((h,e))
        }).expect("private Notepad RichEditD2DPT document");
        let mut pid = 0;
        GetWindowThreadProcessId(frame, Some(&mut pid));

        let name = title(frame);
        assert!(!name.is_empty());
        let top = (frame.0 as usize).to_string();
        let target = (edit.0 as usize).to_string();
        let before = mouse();
        println!("foreground={}", GetForegroundWindow() == frame);
        let mut node = Command::new("node").current_dir("..")
            .args(["--import","./scripts/register-alias.mjs","scripts/live-notepad-caret.mjs",&pid.to_string(),&top,&target])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let overlay: SharedState = Default::default();
        let mut points = Vec::new();
        let mut sources = std::collections::BTreeSet::new();
        let sink = std::sync::Arc::new(std::sync::Mutex::new(node.stdin.take().unwrap()));
        let mut typing = None;
        let mut still = true;
        for line in BufReader::new(node.stdout.take().unwrap()).lines() {
            let mut req: Value = serde_json::from_str(&line.unwrap()).unwrap();
            still &= mouse() == before;
            let sequence = req["sequence"].clone();
            let result = if req["cmd"] == "pulse" {
                req["id"] = json!("codex");
                if points.is_empty() { req["cmd"] = json!("upsert"); req["label"] = json!("Codex"); }
                assert!(apply_command(&overlay, &req.to_string()));
                let state = overlay.lock().unwrap();
                points.push((state["codex"].target_x as i32,state["codex"].target_y as i32));
                json!({"ok":true})
            } else if req["op"] == "caretPoint" && req["windowId"] == top && req["pid"] == pid {
                let result = dispatch(&req);
                sources.insert(result["point"]["source"].to_string());
                result
            } else {
                assert!(typing.is_none() && req["op"] == "sendTextToWindow" && req["pid"] == pid
                    && req["windowId"] == target && req["text"] == "abcdefghijklmnop"
                    && title(frame).contains(&name) && IsChild(frame,edit).as_bool() && SendMessageW(edit, WM_GETTEXTLENGTH,None,None).0 == 0);
                let writer = sink.clone();
                typing = Some(thread::spawn(move || {
                    let result = dispatch(&req);
                    writeln!(writer.lock().unwrap(),"{}",json!({ "sequence": sequence, "result": result })).unwrap();
                    result
                }));
                continue;
            };
            writeln!(sink.lock().unwrap(), "{}", json!({"sequence": sequence,"result": result})).unwrap();
        }
        let ok = node.wait().unwrap().success();
        let receipt = typing.map(|t| t.join().unwrap());
        points.dedup();
        println!("RichEditD2DPT {sources:?} {points:?} mouse {before:?} -> {:?} still={still} receipt={receipt:?}",mouse());
        let len = SendMessageW(edit, WM_GETTEXTLENGTH, None, None).0;
        let mut buf = [0u16; 32];
        let n = SendMessageW(edit, WM_GETTEXT, Some(WPARAM(buf.len())), Some(LPARAM(buf.as_mut_ptr() as isize))).0;
        let actual = String::from_utf16_lossy(&buf[..n as usize]);
        if IsChild(frame, edit).as_bool() && len <= 16 && "abcdefghijklmnop".starts_with(&actual) {
            SendMessageW(edit, WM_SETTEXT, None, Some(LPARAM(w!("").as_ptr() as isize)));
            if SendMessageW(edit, WM_GETTEXTLENGTH, None, None).0 == 0 {
                SendMessageW(edit, 0x00b9, Some(WPARAM(0)), Some(LPARAM(0))); // EM_SETMODIFY
                thread::sleep(Duration::from_millis(500));
                PostMessageW(Some(frame), WM_CLOSE, WPARAM(0), LPARAM(0)).unwrap();
            }
        }
        for _ in 0..30 {
            if !IsWindow(Some(frame)).as_bool() { break; }
            thread::sleep(Duration::from_millis(100));
        }
        let _ = child.try_wait();
        assert!(!IsWindow(Some(frame)).as_bool(), "private window still open");

        assert!(ok && still && mouse() == before && actual == "abcdefghijklmnop" && receipt.unwrap()["ok"] == true);
        assert!(points.len() >= 6 && points.windows(2).all(|p| p[1].0 > p[0].0 && p[1].1 == p[0].1));
    }
}
