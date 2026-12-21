use serde_json::{json, Value};
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use windows::core::{w, Interface, GUID, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS};
use windows::Win32::Storage::EnhancedStorage::{PKEY_AppUserModel_ID, PKEY_Link_TargetParsingPath};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::Storage::Packaging::Appx::{
    AppxFactory, GetPackagePathByFullName, GetPackagesByPackageFamily, IAppxFactory,
};
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::GetProcessId;
use windows::Win32::System::Registry::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

struct Apartment;
impl Apartment {
    fn enter() -> windows::core::Result<Self> {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain(Some(0)).collect()
}

fn from_wide(buffer: &[u16]) -> String {
    let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..end])
}

// These Shell and Appx interfaces return caller-owned COM strings.
unsafe fn owned_string(value: PWSTR) -> windows::core::Result<String> {
    let text = value.to_string();
    CoTaskMemFree(Some(value.0.cast()));
    Ok(text?)
}

fn valid_aumid(value: &str) -> bool {
    value.split_once('!').is_some_and(|(family, app)| {
        [family, app].iter().all(|part| {
            !part.is_empty() && part.bytes().all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
        })
    })
}

fn is_executable(path: &Path) -> bool {
    path.is_absolute() && path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
}

fn version_string(data: &[u8], language: u16, codepage: u16, key: &str) -> Option<String> {
    let query = wide(format!(r"\StringFileInfo\{language:04x}{codepage:04x}\{key}"));
    let mut value = std::ptr::null_mut();
    let mut length = 0;
    let ok = unsafe { VerQueryValueW(data.as_ptr().cast(), PCWSTR(query.as_ptr()), &mut value, &mut length) };
    if !ok.as_bool() || value.is_null() || length == 0 { return None; }
    let text = unsafe { std::slice::from_raw_parts(value.cast::<u16>(), length as usize) };
    let end = text.iter().position(|unit| *unit == 0).unwrap_or(text.len());
    let value = String::from_utf16_lossy(&text[..end]).trim().to_owned();
    (!value.is_empty()).then_some(value)
}

fn describe_executable(path: &Path) -> Result<Value, String> {
    if !is_executable(path) || !path.is_file() { return Err("invalid executable path".into()); }
    let filename = wide(path);
    let mut ignored = 0;
    let size = unsafe { GetFileVersionInfoSizeW(PCWSTR(filename.as_ptr()), Some(&mut ignored)) };
    let mut description = None;
    let mut product_name = None;
    if size > 0 {
        let mut data = vec![0u8; size as usize];
        if unsafe { GetFileVersionInfoW(PCWSTR(filename.as_ptr()), Some(ignored), size, data.as_mut_ptr().cast()) }.is_ok() {
            let translation_query = wide(r"\VarFileInfo\Translation");
            let mut translations = std::ptr::null_mut();
            let mut translation_length = 0;
            let translated = unsafe { VerQueryValueW(data.as_ptr().cast(), PCWSTR(translation_query.as_ptr()),
                &mut translations, &mut translation_length) }.as_bool();
            let (language, codepage) = if translated && !translations.is_null() && translation_length >= 4 {
                let pair = unsafe { std::slice::from_raw_parts(translations.cast::<u16>(), 2) };
                (pair[0], pair[1])
            } else { (0x0409, 0x04b0) };
            description = version_string(&data, language, codepage, "FileDescription");
            product_name = version_string(&data, language, codepage, "ProductName");
        }
    }
    let item: IShellItem2 = unsafe { SHCreateItemFromParsingName(PCWSTR(filename.as_ptr()), None) }
        .map_err(|error| error.to_string())?;
    let app_user_model_id = unsafe { item.GetString(&PKEY_AppUserModel_ID) }
        .ok().and_then(|value| unsafe { owned_string(value).ok() }).filter(|value| valid_aumid(value));
    Ok(json!({ "fileDescription": description, "productName": product_name, "appUserModelId": app_user_model_id }))
}

#[derive(Default)]
struct PackagedAppsScanStats {
    raw: u32,
    cast_ok: u32,
    aumid_present: u32,
    aumid_valid: u32,
    named: u32,
}

// Best-effort forensic trail for the empty-packaged-apps failure (see
// packaged_apps() below): every manual in-process reproduction of this exact
// call succeeded, so the only way left to see what the broker's own next
// background scan actually does internally is to have the shipped binary
// record it itself. Never let a logging failure affect the real result.
fn log_packaged_apps_scan(attempt: u32, stats: &PackagedAppsScanStats, outcome: &str) {
    let Some(home) = std::env::var_os("USERPROFILE") else { return };
    let path = Path::new(&home).join(".m9r").join("packaged-apps-diagnostic.log");
    let line = format!(
        "{{\"at\":\"{:?}\",\"pid\":{},\"attempt\":{attempt},\"raw\":{},\"castOk\":{},\"aumidPresent\":{},\"aumidValid\":{},\"named\":{},\"outcome\":{outcome:?}}}\n",
        std::time::SystemTime::now(), std::process::id(), stats.raw, stats.cast_ok, stats.aumid_present, stats.aumid_valid, stats.named,
    );
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}

fn packaged_apps_once(stats: &mut PackagedAppsScanStats) -> windows::core::Result<Vec<(String, String, Option<PathBuf>)>> {
    unsafe {
        let folder: IShellItem = SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)?;
        let entries: IEnumShellItems = folder.BindToHandler(None, &BHID_EnumItems)?;
        let mut matches = Vec::new();
        loop {
            let mut item = [None];
            let mut count = 0;
            entries.Next(&mut item, Some(&mut count))?;
            let Some(item) = item[0].take() else { break };
            stats.raw += 1;
            let Some(shell_item) = item.cast::<IShellItem2>().ok() else { continue };
            stats.cast_ok += 1;
            let aumid_raw = shell_item.GetString(&PKEY_AppUserModel_ID).ok()
                .and_then(|value| owned_string(value).ok());
            if aumid_raw.is_some() { stats.aumid_present += 1; }
            let Some(identity) = aumid_raw.filter(|value| valid_aumid(value)) else { continue };
            stats.aumid_valid += 1;
            if let Ok(name) = item.GetDisplayName(SIGDN_NORMALDISPLAY).and_then(|value| owned_string(value)) {
                stats.named += 1;
                let target = shell_item.GetString(&PKEY_Link_TargetParsingPath).ok()
                    .and_then(|value| owned_string(value).ok()).map(PathBuf::from)
                    .filter(|path| is_executable(path));
                matches.push((name, identity, target));
            }
        }
        Ok(matches)
    }
}

// Confirmed live: the installed-app inventory can enumerate the AppsFolder
// shell namespace successfully -- no COM error -- yet return zero packaged
// apps system-wide, while the registry-based App Paths scan in the same
// call stays healthy. This has now reproduced hours into a broker's uptime,
// not just immediately after a fresh start, which rules out a quick
// cold-start race (an earlier fix assumed exactly that and retried 3 times,
// 250ms apart, but the symptom persisted). Every manual in-process
// reproduction of this exact call -- same build, same user/session, debug
// and release, hidden or visible window, empty or full environment --
// always returned the full set, so whatever differs is specific to how the
// broker's own long-running process invokes this. Keep the retry (it is
// cheap and harmless if the race does exist at some timescale) and log each
// attempt's internal stage counts so the next real failure leaves a forensic
// trail instead of just "packaged: 0".
fn packaged_apps() -> windows::core::Result<Vec<(String, String, Option<PathBuf>)>> {
    let mut attempt = 0u32;
    let mut stats = PackagedAppsScanStats::default();
    let mut last = packaged_apps_once(&mut stats);
    log_packaged_apps_scan(attempt, &stats, &format!("{:?}", last.as_ref().map(|value| value.len())));
    while matches!(&last, Ok(matches) if matches.is_empty()) && attempt < 3 {
        attempt += 1;
        std::thread::sleep(std::time::Duration::from_millis(250));
        stats = PackagedAppsScanStats::default();
        last = packaged_apps_once(&mut stats);
        log_packaged_apps_scan(attempt, &stats, &format!("{:?}", last.as_ref().map(|value| value.len())));
    }
    last
}

fn package_directories(family: &str) -> Vec<PathBuf> {
    let family = wide(family);
    let family = PCWSTR(family.as_ptr());
    let mut count = 0;
    let mut size = 0;
    unsafe {
        if GetPackagesByPackageFamily(family, &mut count, None, &mut size, None) != ERROR_INSUFFICIENT_BUFFER {
            return Vec::new();
        }
        let mut names = vec![PWSTR::null(); count as usize];
        let mut buffer = vec![0; size as usize];
        if GetPackagesByPackageFamily(family, &mut count, Some(names.as_mut_ptr()), &mut size, Some(PWSTR(buffer.as_mut_ptr()))) != ERROR_SUCCESS {
            return Vec::new();
        }
        names.into_iter().take(count as usize).filter_map(|name| {
            let mut size = 0;
            if GetPackagePathByFullName(PCWSTR(name.0), &mut size, None) != ERROR_INSUFFICIENT_BUFFER {
                return None;
            }
            let mut path = vec![0; size as usize];
            (GetPackagePathByFullName(PCWSTR(name.0), &mut size, Some(PWSTR(path.as_mut_ptr()))) == ERROR_SUCCESS)
                .then(|| PathBuf::from(from_wide(&path)))
        }).collect()
    }
}

fn manifest_executable(factory: &IAppxFactory, directory: &Path, identity: &str) -> Option<PathBuf> {
    let manifest = wide(directory.join("AppxManifest.xml"));
    unsafe {
        let stream = SHCreateStreamOnFileEx(PCWSTR(manifest.as_ptr()), STGM_READ.0, 0, false, None).ok()?;
        let apps = factory.CreateManifestReader(&stream).ok()?.GetApplications().ok()?;
        while apps.GetHasCurrent().ok()?.as_bool() {
            let entry = apps.GetCurrent().ok()?;
            let aumid = owned_string(entry.GetAppUserModelId().ok()?).ok()?;
            if aumid.eq_ignore_ascii_case(identity) {
                let executable = owned_string(entry.GetStringValue(w!("Executable")).ok()?).ok()?;
                let relative = Path::new(&executable);
                if relative.components().all(|component| matches!(component, std::path::Component::Normal(_))) {
                    let path = directory.join(relative);
                    return is_executable(&path).then_some(path);
                }
                return None;
            }
            let _ = apps.MoveNext().ok()?;
        }
        None
    }
}

fn package_images(identity: &str) -> Vec<PathBuf> {
    let Some((family, _)) = identity.split_once('!') else { return Vec::new() };
    let Ok(factory) = (unsafe { CoCreateInstance::<_, IAppxFactory>(&AppxFactory, None, CLSCTX_INPROC_SERVER) }) else {
        return Vec::new();
    };
    package_directories(family).into_iter()
        .filter_map(|directory| manifest_executable(&factory, &directory, identity))
        .collect()
}

struct RegistryKey(HKEY);
impl Drop for RegistryKey {
    fn drop(&mut self) {
        unsafe { let _ = RegCloseKey(self.0); }
    }
}

fn app_paths() -> Vec<Value> {
    let mut matches = Vec::new();
    for (hive, view) in [(HKEY_CURRENT_USER, REG_SAM_FLAGS(0)), (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY), (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY)] {
        let mut root = HKEY::default();
        unsafe {
            if RegOpenKeyExW(hive, w!(r"Software\Microsoft\Windows\CurrentVersion\App Paths"), None, KEY_READ | view, &mut root) != ERROR_SUCCESS {
                continue;
            }
            let root = RegistryKey(root);
            for index in 0.. {
                let mut name = [0; 256];
                let mut length = name.len() as u32;
                if RegEnumKeyExW(root.0, index, Some(PWSTR(name.as_mut_ptr())), &mut length, None, None, None, None) != ERROR_SUCCESS {
                    break;
                }
                let mut path = vec![0u16; 32_768];
                let mut bytes = (path.len() * size_of::<u16>()) as u32;
                if RegGetValueW(root.0, PCWSTR(name.as_ptr()), PCWSTR::null(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
                    None, Some(path.as_mut_ptr().cast()), Some(&mut bytes)) == ERROR_SUCCESS {
                    let value = from_wide(&path);
                    let executable = Path::new(value.trim_matches('"'));
                    if is_executable(executable) && executable.is_file() {
                        matches.push(json!({ "executable": executable, "args": [], "registeredNames": [from_wide(&name)] }));
                    }
                }
            }
        }
    }
    matches
}

fn known_folder(id: &GUID) -> Option<PathBuf> {
    unsafe { owned_string(SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?).ok().map(PathBuf::from) }
}

fn shortcut_target(path: &Path) -> Option<(PathBuf, bool)> {
    let path = wide(path);
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        link.cast::<IPersistFile>().ok()?.Load(PCWSTR(path.as_ptr()), STGM_READ).ok()?;
        let mut target = vec![0; 32_768];
        link.GetPath(&mut target, std::ptr::null_mut(), 0).ok()?;
        let target = PathBuf::from(from_wide(&target));
        if !is_executable(&target) || !target.is_file() {
            return None;
        }
        let mut args = vec![0; 32_768];
        link.GetArguments(&mut args).ok()?;
        Some((target, args[0] != 0))
    }
}

fn shortcuts(explorer: &Path) -> Vec<Value> {
    let mut roots: Vec<_> = [FOLDERID_StartMenu, FOLDERID_CommonStartMenu, FOLDERID_Desktop, FOLDERID_PublicDesktop]
        .iter().filter_map(known_folder).collect();
    if let Some(roaming) = known_folder(&FOLDERID_RoamingAppData) {
        roots.push(roaming.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"));
    }
    let mut matches = Vec::new();
    while let Some(root) = roots.pop() {
        let Ok(entries) = std::fs::read_dir(root) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                use std::os::windows::fs::MetadataExt;
                // Skip directory junctions and symlinks when walking redirected folders.
                if entry.metadata().is_ok_and(|meta| meta.file_attributes() & 0x400 == 0) {
                    roots.push(path);
                }
                continue;
            }
            if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("lnk")) {
                continue;
            }
            let Some(name) = path.file_stem().and_then(OsStr::to_str) else { continue };
            let Some((target, has_args)) = shortcut_target(&path) else { continue };
            let target_name = target.file_name().and_then(OsStr::to_str).unwrap_or_default();
            matches.push(if has_args {
                json!({ "executable": explorer, "args": [path], "launchRoute": "shortcut",
                    "windowExecutable": target_name, "windowExecutablePath": target, "registeredNames": [name, target_name] })
            } else {
                json!({ "executable": target, "args": [], "registeredNames": [name, target_name] })
            });
        }
    }
    matches
}

fn packaged_app(explorer: &Path, registered_name: &str, identity: &str, image: Option<&Path>) -> Value {
    let mut app = json!({ "executable": explorer, "args": [format!(r"shell:AppsFolder\{identity}")],
        "launchRoute": "packaged", "appUserModelId": identity, "registeredNames": [registered_name] });
    if let Some(path) = image {
        // As text: serde writes a Windows OsStr as {"Windows":[...]}, which the broker's inventory validator
        // rejected, dropping every packaged app and sending each launch to a 13 s PowerShell lookup.
        app["windowExecutable"] = json!(path.file_name().and_then(OsStr::to_str));
        app["windowExecutablePath"] = json!(path);
    }
    app
}

fn registered(target:&str)->Value {
    let mut apps=Vec::new();
    let mut packaged=Vec::new();
    if target=="notepad" {
        let id="Microsoft.WindowsNotepad_8wekyb3d8bbwe!App";
        if let ([path], Some(windows))=(package_images(id).as_slice(),known_folder(&FOLDERID_Windows)){
            packaged.push(packaged_app(&windows.join("explorer.exe"),"Notepad",id,Some(path)));
        }
    }else if target=="chrome" {
        apps=app_paths().into_iter().filter(|a|a["registeredNames"][0].as_str()
            .is_some_and(|name|name.eq_ignore_ascii_case("chrome.exe"))).collect();
    }
    json!({"version":1,"appPaths":apps,"packaged":packaged,"shortcuts":[]})
}

fn inventory() -> windows::core::Result<Value> {
    let explorer = known_folder(&FOLDERID_Windows).unwrap_or_else(|| PathBuf::from(r"C:\Windows")).join("explorer.exe");
    let mut packaged = Vec::new();
    for (registered_name, identity, link_target) in packaged_apps()? {
        let image = link_target.or_else(|| {
            let mut paths = package_images(&identity);
            paths.sort();
            paths.dedup();
            if let [path] = paths.as_slice() { Some(path.clone()) } else { None }
        });
        packaged.push(packaged_app(&explorer, &registered_name, &identity, image.as_deref()));
    }
    Ok(json!({ "version": 1, "appPaths": app_paths(), "packaged": packaged, "shortcuts": shortcuts(&explorer) }))
}

pub fn command(operation: &str, target: &str) -> Result<Value, String> {
    let _apartment = Apartment::enter().map_err(|error| error.to_string())?;
    match operation {
        "--installed-app-inventory" if matches!(target,"chrome"|"notepad") => Ok(registered(target)),
        "--installed-app-inventory" => inventory().map_err(|error| error.to_string()),
        "--describe-executable" if is_executable(Path::new(target)) => describe_executable(Path::new(target)),
        "--activate-installed-app" if valid_aumid(target) => {
            let identity = wide(target);
            let process_id = unsafe {
                let manager: IApplicationActivationManager =
                    CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER).map_err(|error| error.to_string())?;
                let _ = CoAllowSetForegroundWindow(&manager, None);
                manager.ActivateApplication(PCWSTR(identity.as_ptr()), PCWSTR::null(), AO_NONE)
                    .map_err(|error| error.to_string())?
            };
            // The returned PID is the activation process Windows started. It may
            // be a short-lived launcher; the broker uses it as the root for
            // process-scoped window discovery rather than treating it as HWND owner.
            Ok(json!({ "activated": true, "processId": process_id }))
        }
        "--launch-installed-shortcut" if Path::new(target).is_absolute() && Path::new(target)
            .extension().is_some_and(|extension| extension.eq_ignore_ascii_case("lnk")) => {
            let path = wide(target);
            let mut info = SHELLEXECUTEINFOW {
                cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_FLAG_NO_UI | SEE_MASK_NOCLOSEPROCESS,
                lpVerb: w!("open"),
                lpFile: PCWSTR(path.as_ptr()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            unsafe { ShellExecuteExW(&mut info).map_err(|error| format!("Windows shortcut launch failed: {error}"))?; }
            // ShellExecute may delegate through DDE and provide no process
            // handle. Return a PID only when Windows actually supplied one.
            let process_id = if info.hProcess.is_invalid() { None } else {
                let pid = unsafe { GetProcessId(info.hProcess) };
                unsafe { let _ = CloseHandle(info.hProcess); }
                (pid != 0).then_some(pid)
            };
            Ok(json!({ "activated": true, "processId": process_id }))
        }
        _ => Err("invalid installed-app command".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packaged_app_names_its_window_executable_as_text() {
        let app = packaged_app(Path::new(r"C:\Windows\explorer.exe"), "Orchid Canvas", "Orchid.Canvas_1!App",
            Some(Path::new(r"C:\Apps\Orchid\Canvas.exe")));
        assert_eq!(app["windowExecutable"], json!("Canvas.exe"));
        assert_eq!(app["windowExecutablePath"], json!(r"C:\Apps\Orchid\Canvas.exe"));
    }
}
