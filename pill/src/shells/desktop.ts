import {syncVoice,disconnectVoice,visibleThread,voiceTelemetry} from "../core/live-call";
// Desktop shell: the pill running in the Tauri window. State is the engine's feed (read by the Rust side, which already
// merges feed.json and web-activity.json); owner decisions go to the same commands the current overlay uses. No npm
// dependency: Tauri's invoke is on the window object.
//
// Typed messages go through the overlay's `send_message` command, which hands them to the engine's own human-typed send.
// The window hooks tell the Rust side where the island is (everything around it is click-through), when it has folded
// away (the window shrinks to a wake strip) and when the message field needs the keyboard. They apply when the overlay
// runs in one-pill mode (M9R_PILL_NEXT=1); the Rust side validates every value.

import type { Decision, PillTransport } from "../core/transport";
import { listen, TauriEvent } from "@tauri-apps/api/event";
import type { SpeechEnv } from "../core/speech";
import type { Settings } from "../core/state";
import { fromUiState, type UiState } from "./convert";

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export function tauriInvoke(): Invoke | null {
  const internals = (globalThis as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
  return typeof internals?.invoke === "function" ? internals.invoke : null;
}

export function createDesktopTransport(invoke: Invoke, eventListen: typeof listen = listen): PillTransport {
  let nativeSpeechSession: { id: string; onInterim(text: string): void } | null = null;
  let nativeSpeechListeners: Promise<void> | null = null;
  let hitAreaError = "";
  const ensureNativeSpeechListeners = () => {
    nativeSpeechListeners ??= listen<{ sessionId: string; text: string }>("dictation-interim", ({ payload }) => {
      if (nativeSpeechSession?.id === payload.sessionId) nativeSpeechSession.onInterim(payload.text);
    }).then(() => undefined).catch((error) => { nativeSpeechListeners = null; throw error; });
    return nativeSpeechListeners;
  };
  const desktopNativeSpeechEnv = (openMicSetup: () => void): SpeechEnv => ({
    Recognition: null,
    lang: navigator.language || "en-US",
    openMicSetup,
    native: {
      async start(onInterim, signal) {
        await ensureNativeSpeechListeners();
        if (signal?.aborted) return false;
        const session = { id: crypto.randomUUID(), onInterim };
        nativeSpeechSession = session;
        try {
          await invoke("start_dictation", { sessionId: session.id });
        } catch (error) {
          if (nativeSpeechSession === session) nativeSpeechSession = null;
          throw error;
        }
      },
      async stop() {
        const session = nativeSpeechSession;
        if (!session) throw new Error("Windows dictation is not active.");
        try {
          return (await invoke("stop_dictation", { sessionId: session.id })) as string;
        } finally {
          if (nativeSpeechSession === session) nativeSpeechSession = null;
        }
      },
    },
  });

  return {
    // The desktop runtime owns long-lived provider processes. Session linking
    // belongs only to the legacy extension transport and must not surface here.
    capabilities: { allowForADay: false, dictation: true, saveMemory: true, dismissTask: true, update: true, undoTask: true, reconnectProvider: true },
    createDictationEnvironment() { return desktopNativeSpeechEnv(() => { void invoke("open_microphone_settings").catch(() => {}); }); },
    async checkForUpdate() {
      try {
        const raw = (await invoke("check_for_update")) as string;
        const data = JSON.parse(raw) as { phase?: string; availableVersion?: string };
        return data.phase === "available" && typeof data.availableVersion === "string" ? data.availableVersion : null;
      } catch {
        return null; // no desktop backend, no update-config.json yet, or the check itself failed -- same as "nothing to offer"
      }
    },
    async applyUpdate(version) {
      await invoke("apply_update", { version });
    },
    onUpdateApplyFailed(listener) {
      let active = true;
      const failedEvent = eventListen<string>("update-apply-failed", ({ payload }) => { if (active) listener(payload); });
      return () => {
        active = false;
        void failedEvent.then((unlisten) => unlisten()).catch(() => undefined);
      };
    },
    subscribe(listener) {
      let lastPillState = "";
      let connection: "connected" | "disconnected" = "disconnected";
      let active = true;
      const transitionDisconnected = () => {
        if (!active || connection === "disconnected") return;
        connection = "disconnected";
        disconnectVoice();
        lastPillState = "";
        listener({ agents: [], approvals: [], thread: [], connection, connectionOnly: true });
      };
      let render:(()=>void)|undefined;
      const caption=()=>{if(active&&connection==="connected")render?.();};
      voiceTelemetry.addEventListener("caption",caption);
      const receive = (pillState: string | null) => {
        if (!active || !pillState || (pillState === lastPillState && connection === "connected")) return;
        lastPillState = pillState;
        connection = "connected";
        try {
          const parsed = JSON.parse(pillState);
          syncVoice(parsed.voice);
          render=()=>listener({...fromUiState({...parsed,thread:visibleThread(parsed.thread??[],parsed.voice)} as UiState),connection});
          render();
        } catch { transitionDisconnected(); }
      };
      const stateEvent = eventListen<string>("pill-state", ({ payload }) => receive(payload));
      const disconnectedEvent = eventListen("pill-state-disconnected", transitionDisconnected);
      // Subscribe to broker pushes first, then take one startup snapshot to close
      // the small race before the native pipe listener is ready. There is no
      // repeating invoke/file-stat poll in the steady state.
      void Promise.all([stateEvent, disconnectedEvent]).then(async ([unlistenState, unlistenDisconnected]) => {
        if (!active) { unlistenState(); unlistenDisconnected(); return; }
        try { receive((await invoke("read_pill_state")) as string | null); }
        catch { transitionDisconnected(); }
      }).catch(() => transitionDisconnected());
      return () => {
        active = false;
        voiceTelemetry.removeEventListener("caption",caption);
        void stateEvent.then((unlisten) => unlisten()).catch(() => undefined);
        void disconnectedEvent.then((unlisten) => unlisten()).catch(() => undefined);
      };
    },
    async send(text, recipients,utteranceId) {
      await invoke("pill_set_focus", { focused: false, submit: true });
      const reply = await invoke("send_message", {text,...(recipients===undefined?{}:{recipients}),...(utteranceId?{utteranceId}:{})});
      return typeof reply === "string" ? reply.trim().slice(0, 300) : undefined;
    },
    async selectModel(handle, model, effort) {
      await invoke("select_model", { handle, model, effort });
    },
    async setOwnerWorkMode(mode) { await invoke("set_owner_work_mode", { mode }); },
    async saveMemory(text) {
      await invoke("save_memory", { text });
    },
    saveSettings(settings, includeNotch) {
      void invoke("save_settings", { ...(includeNotch === undefined ? {} : { includeNotch }),
        cursorSpeed: settings.cursorSpeed, soundEnabled: settings.soundEnabled, soundVolume: settings.soundVolume,
        autoCloseInterval: settings.autoCloseInterval, glowStyle: settings.glowStyle, glowColor: settings.glowColor }).catch(() => { /* the running settings still apply; only persistence failed */ });
    },
    async loadSettings() {
      const raw = await invoke("load_settings").catch(() => null) as {
        cursorSpeed?: string | null; soundEnabled?: boolean | null; soundVolume?: number | null; autoCloseInterval?: number | null;
        glowStyle?: string | null; glowColor?: string | null; includeNotch?: boolean;
      } | null;
      if (!raw) return;
      const out: Partial<Settings> = {};
      if (typeof raw.includeNotch === "boolean") out.includeNotch = raw.includeNotch;
      if (raw.cursorSpeed === "slow" || raw.cursorSpeed === "normal" || raw.cursorSpeed === "fast") out.cursorSpeed = raw.cursorSpeed;
      if (typeof raw.soundEnabled === "boolean") out.soundEnabled = raw.soundEnabled;
      if (typeof raw.soundVolume === "number" && Number.isFinite(raw.soundVolume)) out.soundVolume = raw.soundVolume;
      if (typeof raw.autoCloseInterval === "number" && Number.isFinite(raw.autoCloseInterval)) out.autoCloseInterval = raw.autoCloseInterval;
      if (raw.glowStyle === "status" || raw.glowStyle === "rainbow" || raw.glowStyle === "off") out.glowStyle = raw.glowStyle;
      if (raw.glowColor === null || (typeof raw.glowColor === "string" && /^#[\da-fA-F]{6}$/.test(raw.glowColor))) out.glowColor = raw.glowColor;
      return out;
    },
    setScreenGlow(glow) {
      void invoke("set_screen_glow", glow).catch(() => { /* the pill remains usable if the decorative frame is unavailable */ });
    },
    async dismissTask(taskId) {
      await invoke("dismiss_task", { taskId });
    },
    async undoTask(taskId, apply) {
      const reply = await invoke("undo_task", { taskId, apply });
      return typeof reply === "string" ? reply : "";
    },
    async reconnectProvider(provider) {
      const reply = await invoke("reconnect_provider", { provider });
      return typeof reply === "string" ? reply : "";
    },
    // Tauri owns file drops on this window (the page never sees them), and it hands over real paths agents can open.
    onFileDrop(handlers) {
      type Pos = { position?: { x: number; y: number } };
      const at = (p: Pos) => ({ x: (p.position?.x ?? 0) / devicePixelRatio, y: (p.position?.y ?? 0) / devicePixelRatio });
      const name = (path: string) => path.split(/[\\/]/).pop() || path;
      void listen<Pos>(TauriEvent.DRAG_ENTER, ({ payload }) => { const p = at(payload); handlers.over(p.x, p.y); });
      void listen<Pos>(TauriEvent.DRAG_OVER, ({ payload }) => { const p = at(payload); handlers.over(p.x, p.y); });
      void listen(TauriEvent.DRAG_LEAVE, () => handlers.leave());
      void listen<Pos & { paths?: string[] }>(TauriEvent.DRAG_DROP, ({ payload }) => {
        const p = at(payload);
        const files = (payload.paths ?? []).slice(0, 10).map((path) => ({ name: name(path), path }));
        if (files.length) handlers.drop(files, p.x, p.y);
        else handlers.leave();
      });
    },
    setIslandRect(x, y, width, height, edge) {
      void invoke("pill_set_rect", { x, y, width, height, ...(edge && {edge}) }).then(() => {
        hitAreaError = "";
      }, error => {
        const detail = String(error);
        if (!hitAreaError) void invoke("log_debug", { msg: `Pill hit area rejected: ${detail}` }).catch(() => {});
        hitAreaError = detail;
      });
    },
    setCollapsed(collapsed) {
      void invoke("pill_set_collapsed", { collapsed }).catch(() => { /* the window keeps its size */ });
    },
    focusWindow(focused) {
      void invoke("pill_set_focus", { focused }).catch(() => { /* typing falls back to clicking the field */ });
    },
    async decide(approvalId: string, decision: Decision) {
      if (decision === "allow_day") throw new Error("Allow-for-a-day is not available on the broker-owned desktop path.");
      await invoke("pill_decide", { approvalId, decision });
    },
  };
}
