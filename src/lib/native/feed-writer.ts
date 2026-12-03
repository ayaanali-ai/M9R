/**
 * Writes `~/.m9r/feed.json` for the overlay (design: M9R_OVERLAY_DESIGN.md section 5). `once` writes it a single time;
 * `watch` keeps it current: cheap re-reads when `state.json` changes, and the slower probes (which session is open, is a
 * turn running) on a timer, off the UI path. Writes are atomic (temp file, then rename) and happen only when the content
 * changed, so the overlay never sees a half file and is not woken for nothing.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, rename, renameSync, rmSync, rmdirSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { promisify } from "node:util";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { claudeTranscriptPath, lastClaudeActivity, lastCodexActivity } from "./session-activity-core";
import { buildFeed, feedBody, lastTurnState, sanitizeWebActivity, type Feed, type FeedWebActivityInput, type SessionProbe } from "./feed-core";
import { readRolloutTailFor, realDeps, type DeliveryDeps } from "./codex-delivery";
import { PENDING_TTL_MS } from "./approval-core";
import { createLocalStore } from "./local-store";
import { readClaudeSessions, type ClaudeSession } from "./claude-registry";
import type { CodexWatcher } from "./codex-watch";

export const FEED_FILE = "feed.json";

export interface FeedDeps {
  now?: () => Date;
  /** Injected for tests; production asks the machine which Codex sessions are open. */
  liveness?: DeliveryDeps["sessionLiveness"];
  readRolloutTail?: (threadId: string) => string | null;
  /** Tail of a Claude Code transcript; tests inject text, production reads the session's own file. */
  readClaudeTail?: (cwd: string | undefined, sessionId: string) => string | null;
  /** Open Claude Code sessions; production reads Claude's own session registry. */
  claudeSessions?: () => ClaudeSession[];
}

export interface FeedRunOptions {
  root: string;
  watch?: boolean;
  /** Milliseconds between probe passes in watch mode. */
  probeEveryMs?: number;
  /** Milliseconds between checks of state.json in watch mode. */
  pollEveryMs?: number;
  deps?: FeedDeps;
  /** Hook-free Codex mentions: read new Codex prompts while watching (see codex-watch.ts). */
  codexWatcher?: CodexWatcher;
  /** Shared scheduling over registered provider adapters; no input replay. */
  deliveryPump?: { tick(): Promise<void>; drain?(): Promise<void> };
  onWrite?: (feed: Feed) => void;
  /** Stops watch mode when aborted. */
  signal?: AbortSignal;
}

function readPrevious(path: string): Feed | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Feed;
    return parsed && parsed.version === 1 && typeof parsed.seq === "number" ? parsed : null;
  } catch { return null; }
}

const renameAsync = promisify(rename);

const pendingAtomicWrites = new Map<string, Promise<void>>();

function writeAtomic(path: string, text: string): Promise<void> {
  const prior = pendingAtomicWrites.get(path) ?? Promise.resolve();
  const pending = prior.catch(() => undefined).then(async () => {
    const tmp = `${path}.tmp-${process.pid}-${randomUUID()}`;
    try {
      writeFileSync(tmp, text, "utf8");
      // Windows can refuse a rename onto a file another process is reading for a moment; retry briefly.
      for (let i = 0; ; i += 1) {
        try { await renameAsync(tmp, path); return; } catch (e) { if (i >= 5) throw e; await new Promise<void>((resolve) => setTimeout(resolve, 20)); }
      }
    } finally { try { rmSync(tmp, { force: true }); } catch { /* preserve the write/rename failure */ } }
  });
  pendingAtomicWrites.set(path, pending);
  void pending.finally(() => { if (pendingAtomicWrites.get(path) === pending) pendingAtomicWrites.delete(path); }).catch(() => undefined);
  return pending;
}

/** Written by the web broker (scripts/m9r-web-broker.ts): its recent activity, newest first, already redacted. */
export const WEB_ACTIVITY_FILE = "web-activity.json";

export function writeWebActivity(root: string, items: readonly FeedWebActivityInput[]): Promise<void> {
  mkdirSync(root, { recursive: true });
  return writeAtomic(join(root, WEB_ACTIVITY_FILE), JSON.stringify({ version: 1, surface: "web", items: sanitizeWebActivity(items) }) + "\n");
}

const TAIL_BYTES = 96 * 1024;

function readClaudeTail(cwd: string | undefined, sessionId: string): string | null {
  if (!cwd) return null;
  try {
    const path = claudeTranscriptPath(homedir(), cwd, sessionId);
    const size = statSync(path).size;
    const fd = openSync(path, "r");
    try {
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, size - length);
      return buffer.toString("utf8");
    } finally { closeSync(fd); }
  } catch { return null; }
}

const PROBE_RECENT_MS = 6 * 3_600_000;
const PROBE_MAX = 12;

async function probe(store: ReturnType<typeof createLocalStore>, deps: FeedDeps): Promise<Record<string, SessionProbe>> {
  const out: Record<string, SessionProbe> = {};

  // Claude Code: its own registry says which sessions are open and whether each is busy. No hook needed.
  for (const c of (deps.claudeSessions ?? (() => readClaudeSessions()))()) {
    if (!store.sessionsFor("claude").some((s) => s.sessionId === c.sessionId)) store.registerEndpoint({ provider: "claude-code", sessionId: c.sessionId, cwd: c.cwd, seenAt: c.updatedAt ? new Date(c.updatedAt).toISOString() : undefined });
    // The provider-owned session registry is a live, exact observation. Use
    // it to reattach the durable M9R lease after a reboot or Claude update;
    // delivery must not wait for a new hook or a manual inbox read.
    try {
      store.reconcileLiveProviderConnection({
        provider: "claude-code",
        sessionId: c.sessionId,
        ...(c.cwd ? { cwd: c.cwd } : {}),
        processId: c.pid,
      });
    } catch {
      // A malformed/ambiguous provider record must not stop the overlay feed.
    }
    const turn = c.status === "busy" ? "working" : c.status === "idle" ? "idle" : "unknown";
    const text = turn === "working" ? (deps.readClaudeTail ?? readClaudeTail)(c.cwd, c.sessionId) : null;
    out[c.sessionId] = { live: "live", turn, doing: text ? lastClaudeActivity(text) : null };
  }

  // Codex: ask the machine which recently active sessions hold their file open. Dozens of old sessions are not asked about every pass.
  const cutoff = (deps.now ?? (() => new Date()))().getTime() - PROBE_RECENT_MS;
  const codex = store.sessionsFor("codex").filter((s) => Date.parse(s.lastSeenAt) >= cutoff).slice(0, PROBE_MAX);
  if (codex.length === 0) return out;
  const ids = codex.map((s) => s.sessionId);
  const liveness = deps.liveness ?? realDeps().sessionLiveness;
  const live = liveness ? await liveness(ids).catch(() => undefined) : undefined;
  const tail = deps.readRolloutTail ?? ((id: string) => readRolloutTailFor(id));
  for (const id of ids) {
    const l = live?.[id] ?? "unknown";
    const t = l === "live" ? tail(id) : null;
    const turn = t ? lastTurnState(t) : "unknown";
    out[id] = { live: l, turn, doing: t && turn === "working" ? lastCodexActivity(t) : null };
  }
  return out;
}

/** One build-and-maybe-write pass. Returns the feed written, or null when nothing changed. */
export async function feedPass(root: string, deps: FeedDeps, probes: Record<string, SessionProbe>): Promise<Feed | null> {
  const path = join(root, FEED_FILE);
  const now = (deps.now ?? (() => new Date()))();
  // Keep the store's timestamp source aligned with the feed pass. Apart from
  // making deterministic replays possible, this prevents a test or restored
  // state snapshot from being evaluated against the wall clock halfway through
  // an answer/dismissal window.
  const store = createLocalStore(root, { now: () => now });
  try {
  await store.sweepExpired(PENDING_TTL_MS);
  const snap = store.snapshot();
  const previous = readPrevious(path);
  // buildFeed itself stays synchronous (feed-core.ts is pure and widely used
  // that way), so resolve every handle's color up front -- colorFor only hits
  // the write lock the first time a handle is seen, which is rare -- and hand
  // buildFeed a plain synchronous lookup over the resolved map.
  const colorHandles = new Set<string>(["claude", "codex", "opencode", ...snap.endpoints.map((e) => e.handle), ...snap.sessions.map((s) => s.handle)]);
  const colorMap = new Map<string, string>();
  for (const handle of colorHandles) colorMap.set(handle, await store.colorFor(handle));
  const feed = buildFeed({ now, endpoints: snap.endpoints, sessions: snap.sessions, tasks: snap.tasks, events: snap.events, probes, pendingIds: new Set(store.pendingApprovals().map((t) => t.id)), colorFor: (handle) => colorMap.get(handle) ?? "" }, previous);
  if (previous && feedBody(previous) === feedBody(feed)) return null;
  mkdirSync(root, { recursive: true });
  await writeAtomic(path, JSON.stringify(feed, null, 2) + "\n");
  return feed;
  } finally { store.close(); }
}

export async function runFeed(options: FeedRunOptions): Promise<Feed | null> {
  const deps = options.deps ?? {};
  const initialProbeStore = createLocalStore(options.root);
  let probes: Record<string, SessionProbe>;
  try { probes = await probe(initialProbeStore, deps); }
  finally { initialProbeStore.close(); }
  let last = await feedPass(options.root, deps, probes);
  if (last) options.onWrite?.(last);
  if (!options.watch) return last;

  const statePath = join(options.root, "state.json");
  const stamp = (path: string) => { try { return statSync(path).mtimeMs; } catch { return 0; } };
  const mtime = () => stamp(statePath);
  let seen = mtime();
  let busy = false;
  const tick = async (reprobe: boolean) => {
    if (busy) return;
    busy = true;
    try {
      if (reprobe) {
        const probeStore = createLocalStore(options.root);
        try { probes = await probe(probeStore, deps); }
        catch { probes = {}; /* stale successful activity is not current evidence */ }
        finally { probeStore.close(); }
      }
      const wrote = await feedPass(options.root, deps, probes);
      if (wrote) { last = wrote; options.onWrite?.(wrote); }
    } catch { /* a bad pass must never stop the feed; the next one retries */ } finally { busy = false; }
  };
  await new Promise<void>((resolve) => {
    const poll = setInterval(() => { const m = mtime(); if (m !== seen) { seen = m; void tick(false); } }, options.pollEveryMs ?? 500);
    const slow = setInterval(() => void tick(true), options.probeEveryMs ?? 8000);
    const watcher = options.codexWatcher;
    const safely = (fn: () => void) => { try { fn(); } catch { /* the watcher must never stop the feed */ } };
    if (watcher) safely(() => watcher.refresh());
    const codexRead = watcher ? setInterval(() => { void watcher.tick().catch(() => undefined); }, 1500) : undefined;
    const codexFind = watcher ? setInterval(() => safely(() => watcher.refresh()), 10_000) : undefined;
    const deliveryTimer = options.deliveryPump ? setInterval(() => { void options.deliveryPump!.tick().catch(() => {}); }, 1500) : undefined;
    const stop = () => {
      clearInterval(poll); clearInterval(slow);
      if (codexRead) clearInterval(codexRead);
      if (codexFind) clearInterval(codexFind);
      if (deliveryTimer) clearInterval(deliveryTimer);
      // Keep the feed owner held until its actual adapter send has settled.
      void Promise.resolve(options.deliveryPump?.drain?.()).then(resolve);
    };
    if (options.signal?.aborted) stop(); else options.signal?.addEventListener("abort", stop, { once: true });
  });
  return last;
}

export const feedPath = (root: string) => join(root, FEED_FILE);
export const feedExists = (root: string) => existsSync(feedPath(root));

const lockPath = (root: string) => join(root, "feed.lock");
const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== "win32" || (code !== "EPERM" && code !== "EACCES")) return code !== "ESRCH";

    // On Windows, process.kill(pid, 0) can return EPERM for a PID that has
    // already exited (or belongs to a protected process). Use the OS process
    // list to distinguish that from a live holder before refusing recovery.
    // If the probe itself fails, fail closed: an unreadable process list is
    // not permission to steal another watcher’s lock.
    try {
      const output = execFileSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$p = Get-Process -Id $env:M9R_PROBE_PID -ErrorAction SilentlyContinue; if ($p) { $p.Id }; exit 0",
      ], {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, M9R_PROBE_PID: String(pid) },
      });
      return output.trim() === String(pid);
    } catch {
      return true;
    }
  }
};

/** Only one watcher may write the feed (the overlay starts one, and a person may too). Returns a release function, or null when another one is running. */
export function acquireFeedLock(root: string, pid = process.pid): (() => void) | null {
  mkdirSync(root, { recursive: true });
  const path = lockPath(root);
  if (existsSync(path)) try {
    const other = Number(readFileSync(path, "utf8").trim());
    if (!Number.isInteger(other) || other <= 0 || pidAlive(other)) return null;
  } catch { return null; /* unreadable legacy ownership is not permission to steal */ }
  const directory = `${path}.owner`;
  const ownerName = `owner-${randomUUID()}.json`;
  const pending = `${directory}.pending-${randomUUID()}`;
  mkdirSync(pending);
  try {
    writeFileSync(join(pending, ownerName), JSON.stringify({ pid }), { flag: "wx" });
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        renameSync(pending, directory);
        return () => { try { rmSync(join(directory, ownerName)); rmdirSync(directory); } catch { /* never remove a successor's ownership file */ } };
      } catch {
        if (!existsSync(directory)) continue;
        try {
          const files = readdirSync(directory);
          if (files.length !== 1 || !/^owner-[a-f0-9-]+\.json$/.test(files[0]!)) return null;
          const owner = JSON.parse(readFileSync(join(directory, files[0]!), "utf8"));
          if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || pidAlive(owner.pid)) return null;
          rmSync(join(directory, files[0]!));
          try { rmdirSync(directory); } catch { return null; }
        } catch { return null; }
      }
    }
    return null;
  } finally { if (existsSync(pending)) rmSync(pending, { recursive: true, force: true }); }
}
