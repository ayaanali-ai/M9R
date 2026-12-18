use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Mutex,
    },
    time::Duration,
};
use windows::{
    core::{GUID, HSTRING, PCWSTR},
    Win32::{
        Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT},
        Media::{Audio::WAVEFORMATEX, Speech::*},
        System::{
            Com::{StructuredStorage::CreateStreamOnHGlobal, *},
            Threading::WaitForSingleObject,
        },
    },
};

type Audio = Result<Vec<u8>, String>;
type Job = (usize, String, String, mpsc::Sender<Audio>);
static EPOCH: AtomicUsize = AtomicUsize::new(0);
static WORKER: Mutex<Option<mpsc::SyncSender<Job>>> = Mutex::new(None);

#[tauri::command]
pub async fn voice_synthesize(
    window: tauri::WebviewWindow,
    voice: String,
    text: String,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != crate::PILL {
        return Err("Pill only".into());
    }
    if voice == "cancel" {
        EPOCH.fetch_add(1, Ordering::SeqCst);
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    }
    let epoch = EPOCH.load(Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || request(epoch, voice, text))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

fn request(epoch: usize, voice: String, text: String) -> Audio {
    if !matches!(voice.as_str(), "zira" | "david") || text.trim().is_empty() || text.len() > 2048 || text.contains('\0')
    {
        return Err("Invalid speech request".into());
    }
    let (tx, rx) = mpsc::channel();
    let mut slot = WORKER.lock().unwrap();
    if slot.is_none() {
        let (send, recv) = mpsc::sync_channel(4);
        std::thread::Builder::new().name("sapi".into()).spawn(move || run(recv)).map_err(|e| e.to_string())?;
        *slot = Some(send);
    }
    match slot.as_ref().unwrap().try_send((epoch, voice, text, tx)) {
        Ok(()) => (),
        Err(mpsc::TrySendError::Full(_)) => return Err("Speech busy".into()),
        Err(_) => {
            *slot = None;
            return Err("Speech worker exited".into());
        }
    }
    drop(slot);
    rx.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| {
        let mut slot = WORKER.lock().unwrap();
        if EPOCH.load(Ordering::SeqCst) == epoch {
            EPOCH.fetch_add(1, Ordering::SeqCst);
            *slot = None;
        }
        Err("Speech worker stalled".into())
    })
}

// COM objects stay on their creating thread. Discard a failed voice before the next clause.
fn run(recv: mpsc::Receiver<Job>) {
    unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
            return;
        }
        let mut voices = [None, None];
        for (epoch, name, text, reply) in recv {
            if epoch != EPOCH.load(Ordering::SeqCst) {
                let _ = reply.send(Err("Canceled".into()));
                continue;
            }
            let slot = &mut voices[(name == "david") as usize];
            let result = render(slot, &name, &text, epoch);
            if result.is_err() {
                *slot = None;
            }
            let _ = reply.send(result.map_err(|e| e.to_string()));
        }
        drop(voices);
        CoUninitialize();
    }
}

unsafe fn render(slot: &mut Option<ISpVoice>, name: &str, text: &str, epoch: usize) -> windows::core::Result<Vec<u8>> {
    if slot.is_none() {
        let token: ISpObjectToken = CoCreateInstance(&SpObjectToken, None, CLSCTX_INPROC_SERVER)?;
        let id = format!(
            r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices\Tokens\TTS_MS_EN-US_{}_11.0",
            name.to_uppercase()
        );
        token.SetId(PCWSTR::null(), &HSTRING::from(id), false)?;
        let speaker: ISpVoice = CoCreateInstance(&SpVoice, None, CLSCTX_INPROC_SERVER)?;
        speaker.SetVoice(&token)?;
        *slot = Some(speaker);
    }
    let speaker = slot.as_ref().unwrap();
    let stream: ISpStream = CoCreateInstance(&SpStream, None, CLSCTX_INPROC_SERVER)?;
    let bytes = CreateStreamOnHGlobal(Default::default(), true)?;
    const WAVE: GUID = GUID::from_u128(0xc31adbae_527f_4ff5_a230_f62bb61ff70c);
    stream.SetBaseStream(
        &bytes,
        &WAVE,
        &WAVEFORMATEX {
            wFormatTag: 1,
            nChannels: 1,
            nSamplesPerSec: 24000,
            nAvgBytesPerSec: 48000,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        },
    )?;
    speaker.SetOutput(&stream, false)?;
    speaker.Speak(&HSTRING::from(text), (SPF_ASYNC.0 | SPF_IS_NOT_XML.0) as u32, None)?;
    for _ in 0..400 {
        match WaitForSingleObject(speaker.SpeakCompleteEvent(), 10) {
            WAIT_TIMEOUT if epoch == EPOCH.load(Ordering::SeqCst) => continue,
            WAIT_OBJECT_0 => {
                let mut len = 0;
                bytes.Seek(0, STREAM_SEEK_END, Some(&mut len))?;
                if len == 0 || len > 1_440_000 || len % 2 != 0 {
                    break;
                }
                bytes.Seek(0, STREAM_SEEK_SET, None)?;
                let mut pcm = vec![0; len as usize];
                bytes.Read(pcm.as_mut_ptr().cast(), len as u32, None).ok()?;
                return Ok(pcm);
            }
            _ => break,
        }
    }
    speaker.Speak(PCWSTR::null(), SPF_PURGEBEFORESPEAK.0 as u32, None)?;
    Err(windows::core::Error::new(windows::Win32::Foundation::E_ABORT, "Speech canceled, empty or stalled"))
}
