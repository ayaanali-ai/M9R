// Push-to-talk: speech becomes text in the message field and is never sent on its own. Hosts provide the recognizer
// environment so a browser extension and the desktop WebView can handle first-use permission differently.

export interface RecognitionResultLike {
  isFinal: boolean;
  0?: { transcript?: string };
}
export interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<RecognitionResultLike> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export interface SpeechEnv {
  /** The browser's recognizer, or null when it has none. */
  Recognition: (new () => RecognitionLike) | null;
  /** Optional preflight used by the extension, which has a dedicated permission-setup page. */
  micIsOn?(): Promise<boolean>;
  /** Opens the one-time microphone setup tab; asking inside a page's frame would steal focus mid-press. */
  openMicSetup(): void;
  lang: string;
  /** Optional real audio level (0..1) while listening; returns a stop function. */
  startMeter?(onLevel: (level: number) => void): Promise<() => void>;
  /** Desktop hosts may provide their native recognizer instead of WebView speech. */
  native?: {
    start(onInterim: (text: string) => void, signal?: AbortSignal): Promise<void | false>;
    stop(): Promise<string>;
  };
}

export interface DictationEvents {
  /** Keeps the composer busy until capture and any final transcription have finished. */
  onListening(on: boolean): void;
  onPhase?(phase: "starting" | "listening" | "transcribing"): void;
  /** What has been heard so far, interim words included. */
  onLive(text: string): void;
  onLevel?(level: number): void;
  /** Final text, after the owner let go. */
  onText(text: string): void;
  onNotice(text: string, bad: boolean): void;
  onDraftReady?(releaseToDraftMs: number): void;
}

export const SPEECH_ERRORS: Record<string, string> = {
  "not-allowed": "Allow the microphone for M9R, then hold the mic again",
  "service-not-allowed": "Allow the microphone for M9R, then hold the mic again",
  "audio-capture": "No microphone found",
  network: "Speech needs an internet connection",
  "no-speech": "Didn't catch anything",
};

/** If the release is ever missed (the window lost focus mid-press), listening still ends on its own. */
export const MAX_TALK_MS = 45_000;

export interface Dictation {
  start(): Promise<void>;
  stop(): void;
  readonly listening: boolean;
}

// The default binds setTimeout/clearTimeout to globalThis explicitly -- as bare references
// (`{ setTimeout, clearTimeout }`) they lose the receiver the native functions require, which
// throws "Illegal invocation" the moment `timers.setTimeout(...)` is called below. Confirmed live
// in the desktop WebView2 shell 2026-11-22: this is why dictation never actually started.
export function createDictation(env: SpeechEnv, events: DictationEvents, timers = { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) }, now = () => performance.now()): Dictation {
  let want = false;
  let listening = false;
  let stopping = false;
  let recognizer: RecognitionLike | null = null;
  let heard = "";
  let nativeStarted = false;
  let nativeOpening: AbortController | null = null;
  let releasedAt: number | null = null;
  let attempt = 0;
  let cap: ReturnType<typeof setTimeout> | null = null;
  let stopMeter: (() => void) | null = null;

  const endMeter = () => { if (stopMeter) { stopMeter(); stopMeter = null; } };
  const clearCap = () => { if (cap !== null) { timers.clearTimeout(cap); cap = null; } };

  function endNative() {
    nativeStarted = false;
    nativeOpening = null;
    want = false;
    listening = false;
    stopping = false;
    clearCap();
    events.onListening(false);
  }

  function nativeError(error: unknown, fallback: string) {
    const detail = typeof error === "string" ? error : error instanceof Error ? error.message : "";
    events.onNotice(detail || fallback, true);
  }

  async function finishNative() {
    if (!env.native || !nativeStarted || stopping) return;
    stopping = true;
    clearCap();
    events.onPhase?.("transcribing");
    try {
      const words = (await env.native.stop()).trim();
      endNative();
      if (words) {
        events.onText(words);
        if (releasedAt !== null) events.onDraftReady?.(Math.max(0, now() - releasedAt));
      }
      else events.onNotice("Didn't catch anything", false);
    } catch (error) {
      endNative();
      nativeError(error, "Windows dictation could not finish.");
    }
  }

  async function start() {
    const invoke = (globalThis as { __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI_INTERNALS__?.invoke;
    const log = (msg: string) => { if (invoke) void invoke("log_debug", { msg: `speech.start: ${msg}` }).catch(() => {}); };
    log(`entering, listening=${listening} want=${want} hasNative=${!!env.native} hasRecognition=${!!env.Recognition}`);
    if (listening || want) return;
    const request = ++attempt;
    want = true;
    releasedAt = null;
    if (!env.native && !env.Recognition) { want = false; events.onNotice("Speech isn't available in this browser", true); return; }
    if (env.micIsOn) {
      const allowed = await env.micIsOn();
      if (request !== attempt) return;
      if (!allowed) { want = false; events.onNotice("Turn on the microphone for M9R first (opening setup)", true); env.openMicSetup(); return; }
    }
    if (!want) return; // released while the permission check ran
    if (env.native) {
      log("calling env.native.start");
      listening = true;
      events.onListening(true);
      events.onPhase?.("starting");
      const opening = new AbortController();
      nativeOpening = opening;
      try {
        const started = await env.native.start((text) => {
          if (nativeStarted && !stopping) events.onLive(text);
        }, opening.signal);
        if (started === false) { endNative(); return; }
      } catch (error) {
        endNative();
        nativeError(error, "Couldn't start Windows dictation. Check microphone access and try again.");
        return;
      }
      nativeOpening = null;
      nativeStarted = true;
      // Release can arrive while the host is still installing its interim listener or opening the mic.
      if (!want) { void finishNative(); return; }
      events.onPhase?.("listening");
      cap = timers.setTimeout(stop, MAX_TALK_MS);
      return;
    }
    const Recognition = env.Recognition;
    if (!Recognition) { want = false; events.onNotice("Speech isn't available in this browser", true); return; }
    heard = "";
    stopping = false;
    const r = new Recognition();
    recognizer = r;
    r.lang = env.lang;
    r.interimResults = true;
    r.continuous = true;
    r.maxAlternatives = 1;
    r.onresult = (event) => {
      let interim = "";
      let done = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const piece = event.results[i]?.[0]?.transcript ?? "";
        if (event.results[i].isFinal) done += piece; else interim += piece;
      }
      heard = done;
      events.onLive(`${done}${interim}`.trim() || "Listening…");
    };
    r.onerror = (event) => {
      listening = false;
      want = false;
      endMeter();
      events.onListening(false);
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        events.onNotice("Turn on the microphone for M9R first (opening setup)", true);
        env.openMicSetup();
        return;
      }
      events.onNotice(SPEECH_ERRORS[event.error] || `Speech stopped: ${event.error}`, event.error !== "no-speech");
    };
    r.onend = () => {
      const wasListening = listening;
      want = false;
      listening = false;
      stopping = false;
      clearCap();
      endMeter();
      recognizer = null;
      events.onListening(false);
      const words = heard.trim();
      heard = "";
      if (wasListening && words) events.onText(words);
    };
    listening = true;
    clearCap();
    cap = timers.setTimeout(stop, MAX_TALK_MS);
    events.onListening(true);
    events.onLive("Listening…");
    try {
      r.start();
      if (env.startMeter && events.onLevel) void env.startMeter(events.onLevel).then((stopFn) => { if (listening) stopMeter = stopFn; else stopFn(); }).catch(() => { /* the meter is a nicety */ });
    } catch {
      listening = false;
      want = false;
      clearCap();
      endMeter();
      recognizer = null;
      events.onListening(false);
      events.onNotice("Couldn't start speech recognition. Check microphone access and try again.", true);
    }
  }

  function stop() {
    want = false;
    attempt++;
    if (env.native) {
      if (listening) releasedAt ??= now();
      nativeOpening?.abort();
      void finishNative();
      return;
    }
    // Both a key and a button can end it; the recognizer should only be told once.
    if (!recognizer || !listening || stopping) return;
    stopping = true;
    try { recognizer.stop(); } catch { /* already stopped */ }
  }

  return { start, stop, get listening() { return listening; } };
}

function browserSpeechEnvBase(openMicSetup: () => void): SpeechEnv {
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return {
    Recognition: w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null,
    lang: navigator.language || "en-US",
    openMicSetup,
    async startMeter(onLevel) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let level = 0;
      let frame = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i += 1) { const v = (samples[i] - 128) / 128; sum += v * v; }
        level = level * 0.7 + Math.sqrt(sum / samples.length) * 0.3;
        onLevel(level);
        frame = requestAnimationFrame(tick);
      };
      tick();
      return () => { cancelAnimationFrame(frame); stream.getTracks().forEach((t) => t.stop()); void ctx.close().catch(() => {}); };
    },
  };
}

/** Extension speech uses a dedicated page to request permission before the recognition session starts. */
export function browserSpeechEnv(openMicSetup: () => void): SpeechEnv {
  return {
    ...browserSpeechEnvBase(openMicSetup),
    async micIsOn() {
      try { return (await navigator.permissions.query({ name: "microphone" as PermissionName })).state === "granted"; } catch { return false; }
    },
  };
}

/** Desktop WebView speech asks through its normal microphone permission flow on the user's Ctrl+Alt hold-to-talk. */
export function desktopSpeechEnv(openMicSetup: () => void): SpeechEnv {
  return browserSpeechEnvBase(openMicSetup);
}
