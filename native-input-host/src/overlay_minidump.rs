use crate::stage_process_ownership::ProcessHandle;
use std::{
    ffi::c_void,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    os::windows::ffi::OsStrExt,
    os::windows::io::AsRawHandle,
    path::Path,
};
use windows::core::{BOOL, GUID, PCWSTR};
use windows::Win32::Foundation::{E_FAIL, HANDLE, S_FALSE, S_OK, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::System::Diagnostics::Debug::{
    IoFinishCallback, IoStartCallback, IoWriteAllCallback, MiniDumpFilterMemory,
    MiniDumpFilterModulePaths, MiniDumpWithFullMemoryInfo, MiniDumpWithThreadInfo,
    MiniDumpWithUnloadedModules, MiniDumpWithoutOptionalData,
    MiniDumpWriteDump, SymSrvGetFileIndexInfoW, MINIDUMP_CALLBACK_INFORMATION,
    MINIDUMP_CALLBACK_INPUT, MINIDUMP_CALLBACK_OUTPUT, SYMSRV_INDEX_INFOW,
};
use windows::Win32::System::Threading::{
    TerminateProcess, WaitForSingleObject, PROCESS_QUERY_INFORMATION, PROCESS_SYNCHRONIZE,
    PROCESS_TERMINATE, PROCESS_VM_READ,
};

const MAX_DUMP_BYTES: u64 = 16 * 1024 * 1024;

pub(crate) fn symbols_match(image: &Path, pdb: &Path) -> bool {
    let index = |path: &Path| {
        let wide = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let mut info = SYMSRV_INDEX_INFOW {
            sizeofstruct: std::mem::size_of::<SYMSRV_INDEX_INFOW>() as u32,
            ..Default::default()
        };
        unsafe { SymSrvGetFileIndexInfoW(PCWSTR(wide.as_ptr()), &mut info, 0) }.ok()?;
        (info.guid != GUID::default() && info.age > 0).then_some((info.guid, info.age))
    };
    index(image).is_some_and(|expected| index(pdb) == Some(expected))
}

unsafe extern "system" fn write_bounded(
    context: *mut c_void,
    input: *const MINIDUMP_CALLBACK_INPUT,
    output: *mut MINIDUMP_CALLBACK_OUTPUT,
) -> BOOL {
    if input.is_null() || output.is_null() || context.is_null() {
        return BOOL(0);
    }
    let callback_type = (*input).CallbackType as i32;
    if callback_type == IoStartCallback.0 {
        (*output).Anonymous.Status = S_FALSE; // DbgHelp sends data to the callback.
    } else if callback_type == IoFinishCallback.0 {
        (*output).Anonymous.Status = S_OK;
    } else if callback_type == IoWriteAllCallback.0 {
        let io = (*input).Anonymous.Io;
        let file = &mut *context.cast::<File>();
        let written = io
            .Offset
            .checked_add(u64::from(io.BufferBytes))
            .is_some_and(|end| end <= MAX_DUMP_BYTES)
            && (io.BufferBytes == 0
                || (!io.Buffer.is_null()
                    && file.seek(SeekFrom::Start(io.Offset)).is_ok()
                    && file
                        .write_all(std::slice::from_raw_parts(
                            io.Buffer.cast::<u8>(),
                            io.BufferBytes as usize,
                        ))
                        .is_ok()));
        (*output).Anonymous.Status = if written { S_OK } else { E_FAIL };
        if !written {
            return BOOL(0);
        }
    }
    BOOL(1)
}

pub(crate) fn capture(
    pid: u32,
    generation: &str,
    expected_image: &Path,
    destination: &Path,
) -> Result<(), &'static str> {
    if pid == 0
        || pid == std::process::id()
        || generation.len() != 16
        || !generation.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !expected_image.is_absolute()
        || !destination.is_absolute()
        || !expected_image.file_name().is_some_and(|name| {
            name.to_string_lossy()
                .eq_ignore_ascii_case("m9r-overlay.exe")
        })
    {
        return Err("invalid overlay dump identity");
    }
    let process = ProcessHandle::open(pid, PROCESS_QUERY_INFORMATION | PROCESS_VM_READ)
        .map_err(|_| "overlay process unavailable")?;
    let (actual_image, actual_generation) =
        process.identity().ok_or("overlay identity unavailable")?;
    if !actual_image.eq_ignore_ascii_case(&expected_image.to_string_lossy())
        || !actual_generation.eq_ignore_ascii_case(generation)
    {
        return Err("overlay process identity mismatch");
    }
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(destination)
        .map_err(|_| "overlay dump output unavailable")?;
    let outcome = (|| {
        // A sink prevents fallback DbgHelp I/O from bypassing the size limit.
        let sink = OpenOptions::new()
            .write(true)
            .open("NUL")
            .map_err(|_| "dump sink unavailable")?;
        let callback = MINIDUMP_CALLBACK_INFORMATION {
            CallbackRoutine: Some(write_bounded),
            CallbackParam: (&mut file as *mut File).cast(),
        };
        let flags = MiniDumpWithThreadInfo
            | MiniDumpWithFullMemoryInfo
            | MiniDumpWithUnloadedModules
            | MiniDumpFilterMemory
            | MiniDumpFilterModulePaths
            | MiniDumpWithoutOptionalData;
        unsafe {
            MiniDumpWriteDump(
                process.0,
                pid,
                HANDLE(sink.as_raw_handle()),
                flags,
                None,
                None,
                Some(&callback),
            )
        }
        .map_err(|_| "bounded overlay dump failed")?;
        let mut signature = [0; 4];
        file.rewind()
            .and_then(|_| file.read_exact(&mut signature))
            .map_err(|_| "overlay dump unreadable")?;
        if &signature != b"MDMP" {
            return Err("overlay dump header invalid");
        }
        Ok(())
    })();
    drop(file);
    if outcome.is_err() {
        let _ = std::fs::remove_file(destination);
    }
    outcome
}

/// Terminate only the exact overlay process generation whose dump was just captured.
/// The image path and creation-time generation are checked on the same native handle
/// that is terminated, so PID reuse cannot redirect recovery to another process.
pub(crate) fn terminate_stalled_overlay(
    pid: u32,
    generation: &str,
    expected_image: &Path,
) -> Result<&'static str, &'static str> {
    if pid == 0
        || pid == std::process::id()
        || generation.len() != 16
        || !generation.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !expected_image.is_absolute()
        || !expected_image.file_name().is_some_and(|name| {
            name.to_string_lossy()
                .eq_ignore_ascii_case("m9r-overlay.exe")
        })
    {
        return Err("invalid overlay recovery identity");
    }
    let process = ProcessHandle::open(
        pid,
        PROCESS_QUERY_INFORMATION | PROCESS_VM_READ | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE,
    )
    .map_err(|_| "overlay process unavailable")?;
    let (actual_image, actual_generation) =
        process.identity().ok_or("overlay identity unavailable")?;
    if !actual_image.eq_ignore_ascii_case(&expected_image.to_string_lossy())
        || !actual_generation.eq_ignore_ascii_case(generation)
    {
        return Err("overlay process identity mismatch");
    }
    match unsafe { WaitForSingleObject(process.0, 0) } {
        WAIT_OBJECT_0 => return Ok("already-exited"),
        WAIT_TIMEOUT => (),
        _ => return Err("overlay process state unavailable"),
    }
    unsafe { TerminateProcess(process.0, 1) }.map_err(|_| "overlay termination refused")?;
    if unsafe { WaitForSingleObject(process.0, 5_000) } == WAIT_OBJECT_0 {
        Ok("terminated")
    } else {
        Err("overlay termination did not complete")
    }
}
