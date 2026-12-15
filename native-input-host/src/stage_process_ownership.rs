use serde_json::{json, Value};
use std::io::{self, Read};
use windows::core::{HRESULT, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, ERROR_INVALID_PARAMETER, FILETIME, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, TerminateProcess,
    WaitForSingleObject, PROCESS_ACCESS_RIGHTS, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
};

const MAX_REAP_RECORDS: usize = 32;
const MAX_REAP_BYTES: usize = 256 * 1024;

pub(crate) struct ProcessHandle(pub(crate) HANDLE);

impl Drop for ProcessHandle {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

impl ProcessHandle {
    pub(crate) fn open(pid: u32, access: PROCESS_ACCESS_RIGHTS) -> windows::core::Result<Self> {
        unsafe { OpenProcess(access, false, pid).map(Self) }
    }

    pub(crate) fn identity(&self) -> Option<(String, String)> {
        let mut created = FILETIME::default();
        let mut exited = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        unsafe { GetProcessTimes(self.0, &mut created, &mut exited, &mut kernel, &mut user) }
            .ok()?;
        if created.dwHighDateTime == 0 && created.dwLowDateTime == 0 {
            return None;
        }
        let generation = format!(
            "{:08x}{:08x}",
            created.dwHighDateTime, created.dwLowDateTime
        );
        let mut image = vec![0u16; 32_768];
        let mut size = image.len() as u32;
        unsafe {
            QueryFullProcessImageNameW(
                self.0,
                PROCESS_NAME_WIN32,
                PWSTR(image.as_mut_ptr()),
                &mut size,
            )
        }
        .ok()?;
        let image = String::from_utf16(image.get(..size as usize)?).ok()?;
        if image.is_empty() || image.len() > 2_048 {
            return None;
        }
        Some((image, generation))
    }
}

pub(crate) fn overlay_processes() -> windows::core::Result<Value> {
    use windows::Win32::Foundation::ERROR_NO_MORE_FILES;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    let snapshot = ProcessHandle(unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)? });
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut rows = Vec::new();
    unsafe { Process32FirstW(snapshot.0, &mut entry)? };
    loop {
        let n = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
        if String::from_utf16_lossy(&entry.szExeFile[..n]).eq_ignore_ascii_case("m9r-overlay.exe") {
            let path = inspect(entry.th32ProcessID).map(|identity| identity["imagePath"].clone());
            rows.push(json!({ "ExecutablePath": path }));
        }
        if let Err(error) = unsafe { Process32NextW(snapshot.0, &mut entry) } {
            if error.code() != HRESULT::from_win32(ERROR_NO_MORE_FILES.0) { return Err(error); }
            return Ok(Value::Array(rows));
        }
    }
}

fn inspect(pid: u32) -> Option<Value> {
    let handle = ProcessHandle::open(pid, PROCESS_QUERY_LIMITED_INFORMATION).ok()?;
    let (image_path, generation) = handle.identity()?;
    Some(json!({ "pid": pid, "imagePath": image_path, "generation": generation }))
}

pub(crate) fn stage_identity(parent: u32) -> Option<Value> {
    let child = std::process::id();
    if parent == 0 || parent == child {
        return None;
    }
    Some(
        json!({ "type": "stage-process-identity", "owner": inspect(parent)?, "child": inspect(child)? }),
    )
}

struct Identity<'a> {
    pid: u32,
    image: &'a str,
    generation: &'a str,
}

fn parse_identity(value: &Value) -> Option<Identity<'_>> {
    let pid = u32::try_from(value["pid"].as_u64()?).ok()?;
    let image = value["imagePath"].as_str()?;
    let generation = value["generation"].as_str()?;
    if pid == 0
        || image.is_empty()
        || image.len() > 2_048
        || generation.len() != 16
        || !generation.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !generation.bytes().any(|byte| byte != b'0')
    {
        return None;
    }
    Some(Identity {
        pid,
        image,
        generation,
    })
}

fn absent(error: &windows::core::Error) -> bool {
    error.code() == HRESULT::from_win32(ERROR_INVALID_PARAMETER.0)
}

fn owner_gone(owner: &Identity<'_>) -> Result<(), &'static str> {
    let handle = match ProcessHandle::open(
        owner.pid,
        PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
    ) {
        Ok(handle) => handle,
        Err(error) if absent(&error) => return Ok(()),
        Err(_) => return Err("owner-unverifiable"),
    };
    match unsafe { WaitForSingleObject(handle.0, 0) } {
        WAIT_OBJECT_0 => Ok(()),
        WAIT_TIMEOUT => {
            let (image, generation) = handle.identity().ok_or("owner-unverifiable")?;
            if !generation.eq_ignore_ascii_case(owner.generation) {
                return Ok(());
            }
            if !image.eq_ignore_ascii_case(owner.image) {
                return Err("owner-identity-mismatch");
            }
            Err("owner-still-running")
        }
        _ => Err("owner-unverifiable"),
    }
}

fn reap(record: &Value, reaper_image: &str) -> &'static str {
    let (Some(owner), Some(child)) = (
        parse_identity(&record["owner"]),
        parse_identity(&record["child"]),
    ) else {
        return "unverified-record";
    };
    if owner.pid == child.pid
        || child.pid == std::process::id()
        || !child.image.eq_ignore_ascii_case(reaper_image)
    {
        return "unexpected-helper-image";
    }
    if let Err(reason) = owner_gone(&owner) {
        return reason;
    }
    let handle = match ProcessHandle::open(
        child.pid,
        PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE,
    ) {
        Ok(handle) => handle,
        Err(error) if absent(&error) => return "child-already-exited",
        Err(_) => return "child-unverifiable",
    };
    match unsafe { WaitForSingleObject(handle.0, 0) } {
        WAIT_OBJECT_0 => return "child-already-exited",
        WAIT_TIMEOUT => (),
        _ => return "child-unverifiable",
    }
    let Some((image, generation)) = handle.identity() else {
        return "child-unverifiable";
    };
    if !image.eq_ignore_ascii_case(child.image)
        || !generation.eq_ignore_ascii_case(child.generation)
    {
        return "child-identity-mismatch";
    }
    // Inspect and terminate the very same handle. Recycling the numeric PID
    // after the identity check cannot redirect termination to a new process.
    if unsafe { TerminateProcess(handle.0, 1) }.is_err() {
        return "termination-refused";
    }
    if unsafe { WaitForSingleObject(handle.0, 20) } == WAIT_OBJECT_0 {
        "reaped"
    } else {
        "termination-requested"
    }
}

pub(crate) fn reap_stage_processes() -> Result<Value, &'static str> {
    let reaper = ProcessHandle::open(std::process::id(), PROCESS_QUERY_LIMITED_INFORMATION)
        .map_err(|_| "reaper identity unavailable")?;
    let (image, _) = reaper.identity().ok_or("reaper identity unavailable")?;
    let mut input = Vec::new();
    io::stdin()
        .lock()
        .take((MAX_REAP_BYTES + 1) as u64)
        .read_to_end(&mut input)
        .map_err(|_| "reaper input unavailable")?;
    if input.len() > MAX_REAP_BYTES {
        return Err("reaper input limit exceeded");
    }
    let batch: Vec<Value> = serde_json::from_slice(&input).map_err(|_| "invalid reaper input")?;
    if batch.len() > MAX_REAP_RECORDS {
        return Err("reaper record limit exceeded");
    }
    Ok(json!(batch
        .iter()
        .map(|record| reap(record, &image))
        .collect::<Vec<_>>()))
}
