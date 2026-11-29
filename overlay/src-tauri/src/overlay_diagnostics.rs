use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::SystemTime,
};

use serde_json::{json, Value};

const MAX_LOG_BYTES: u64 = 1_048_576;
static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static BUILD_ID: OnceLock<Option<String>> = OnceLock::new();
static WRITING: Mutex<()> = Mutex::new(());

pub(crate) fn now_ms() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64).unwrap_or(0)
}

pub(crate) fn build_id() -> Option<&'static str> {
    BUILD_ID.get().and_then(Option::as_deref)
}

#[cfg(windows)]
pub(crate) fn system_sleep_time_ms() -> Option<u64> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount64() -> u64;
        fn QueryUnbiasedInterruptTime(unbiased_time: *mut u64) -> i32;
    }

    // Windows uptime includes sleep/hibernation. Unbiased interrupt time only
    // counts awake time. Discard a sample if the reads straddle a long pause.
    let mut awake_100ns = 0u64;
    let before = unsafe { GetTickCount64() };
    let ok = unsafe { QueryUnbiasedInterruptTime(&mut awake_100ns) };
    let after = unsafe { GetTickCount64() };
    if ok == 0 || after.saturating_sub(before) > 100 {
        return None;
    }
    Some(after.saturating_sub(awake_100ns / 10_000))
}

#[cfg(not(windows))]
pub(crate) fn system_sleep_time_ms() -> Option<u64> { None }

#[cfg(windows)]
pub(crate) fn process_generation() -> Option<String> {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    let mut created = FILETIME::default();
    let mut exited = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    unsafe { GetProcessTimes(GetCurrentProcess(), &mut created, &mut exited, &mut kernel, &mut user) }.ok()?;
    if created.dwHighDateTime == 0 && created.dwLowDateTime == 0 { return None; }
    Some(format!("{:08x}{:08x}", created.dwHighDateTime, created.dwLowDateTime))
}

#[cfg(not(windows))]
pub(crate) fn process_generation() -> Option<String> { None }

pub(crate) fn init(directory: PathBuf) {
    let _ = fs::create_dir_all(&directory);
    let _ = LOG_PATH.set(directory.join("overlay.log"));
    let _ = BUILD_ID.set(installed_build_id());
    let previous_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let message = info.payload().downcast_ref::<&str>().copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
            .unwrap_or("non-string panic payload");
        record("rust-panic", json!({
            "message": message.chars().take(1024).collect::<String>(),
            "thread": thread.name().map(|name| name.chars().take(96).collect::<String>()),
            "location": info.location().map(|location| json!({
                "file": location.file(),
                "line": location.line(),
                "column": location.column(),
            })),
        }));
        previous_hook(info);
    }));
}

fn installed_build_id() -> Option<String> {
    let executable = std::env::current_exe().ok()?;
    let file = File::open(executable.with_file_name("m9r-build-info.json")).ok()?;
    let mut contents = Vec::new();
    file.take(32 * 1024).read_to_end(&mut contents).ok()?;
    let info: Value = serde_json::from_slice(&contents).ok()?;
    let id = info["buildId"].as_str()?;
    (info["schemaVersion"].as_u64() == Some(1) && id.len() == 64
        && id.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| id.to_owned())
}

/// Append one complete record; keep the immediately previous generation on rotation.
pub(crate) fn record(event: &str, details: Value) {
    let Some(path) = LOG_PATH.get() else { return };
    // A panic hook must not block on another thread or on a poisoned logger.
    let Ok(_writing) = WRITING.try_lock() else { return };
    let Ok(mut line) = serde_json::to_vec(&json!({
        "at": now_ms(),
        "pid": std::process::id(),
        "buildId": build_id(),
        "event": event,
        "details": details,
    })) else { return };
    line.push(b'\n');
    if line.len() as u64 > MAX_LOG_BYTES { return; }
    if let Ok(metadata) = fs::metadata(path) {
        if metadata.len().saturating_add(line.len() as u64) > MAX_LOG_BYTES {
            let previous = path.with_extension("log.1");
            let _ = fs::remove_file(&previous);
            if fs::rename(path, previous).is_err() { return; }
        }
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(&line);
    }
}
