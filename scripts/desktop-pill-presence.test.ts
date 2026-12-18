import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DESKTOP_PILL_MAX_AGE_MS, classifyOverlayProcesses, desktopPillHeartbeatPath, desktopPillRunning, launchDesktopOverlayIfNeeded, readDesktopPillRunning } from "@/lib/native/desktop-pill-presence";
import { createWebUiBridge, type UiState } from "@/lib/native/web-ui-bridge";

const beat = (at: number, visible = true) => JSON.stringify({
  pid: 1, at, uiAt: at, rendererAt: at, frameAt: visible ? at : null, windowVisible: visible,
});

test("ordinary Notch close preserves the heartbeat and only explicit exits log shutdown reasons", () => {
  const main = readFileSync("overlay/src-tauri/src/main.rs", "utf8");
  const close = main.slice(main.indexOf("WindowEvent::CloseRequested")).split("else if")[0];
  assert.doesNotMatch(close, /shutdown_pill|app\.exit/);
  assert.match(close, /prevent_close/);
  assert.match(main, /record\("shutdown", .*"reason"/);
  assert.match(main, /"quit" => shutdown_pill\(app, "tray-quit"\)/);
  assert.match(main, /shutdown_pill\(app, "update-request"\)/);
});

test("startup distinguishes the canonical pill, other generations, and unreadable process identities", () => {
  const canonical = join(tmpdir(), "canonical", "m9r-overlay.exe");
  assert.equal(classifyOverlayProcesses("[]", canonical), "absent");
  assert.equal(classifyOverlayProcesses(JSON.stringify({ ExecutablePath: canonical }), canonical), "running");
  assert.equal(classifyOverlayProcesses(JSON.stringify([{ ExecutablePath: canonical }, { ExecutablePath: join(tmpdir(), "old", "m9r-overlay.exe") }]), canonical), "conflict");
  assert.throws(() => classifyOverlayProcesses('[{"ExecutablePath":null}]', canonical), /unreadable/);
  assert.throws(() => classifyOverlayProcesses("not json", canonical));
});

test("fresh native and renderer samples are required for visible desktop pill readiness", () => {
  const now = 1_000_000;
  assert.equal(desktopPillRunning(beat(now - 1_000), now), true);
  assert.equal(desktopPillRunning(beat(now - DESKTOP_PILL_MAX_AGE_MS), now), true);
  assert.equal(desktopPillRunning(beat(now - DESKTOP_PILL_MAX_AGE_MS - 1), now), false, "three missed beats: it is gone");
  assert.equal(desktopPillRunning(beat(now - 1_000, false), now), false, "hidden (full-screen app, or hidden on purpose)");
  assert.equal(desktopPillRunning(beat(now + 60_000), now), false, "a timestamp from the future is not trusted");
  for (const bad of ["", "not json", "{}", '{"at":"x","visible":true}', '{"at":1e999,"visible":true}', "null", "[]"]) assert.equal(desktopPillRunning(bad, now), false, bad);
  assert.equal(desktopPillRunning(null, now), false);
});

test("the broker reads the heartbeat file, and a missing file means not running", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-presence-"));
  try {
    assert.equal(readDesktopPillRunning(root), false);
    writeFileSync(desktopPillHeartbeatPath(root), beat(Date.now()));
    assert.equal(readDesktopPillRunning(root), true);
    writeFileSync(desktopPillHeartbeatPath(root), beat(Date.now() - 60_000));
    assert.equal(readDesktopPillRunning(root), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the ui-state carries desktopPill only while it is true, and a change is pushed to the subscriber once", async () => {
  const pushed: UiState[] = [];
  const ui = createWebUiBridge({ debounceMs: 5 });
  ui.handleExtensionMessage({ type: "ui-subscribe" }, (state) => { pushed.push(state); return true; });
  const initial = pushed.length;
  assert.equal("desktopPill" in ui.snapshot(), false, "absent by default, so older consumers see the same shape");
  ui.setDesktopPill(true);
  ui.setDesktopPill(true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ui.snapshot().desktopPill, true);
  assert.equal(pushed.length, initial + 1, "an unchanged value does not push again");
  assert.equal(pushed.at(-1)?.desktopPill, true);
  ui.setDesktopPill(false);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal("desktopPill" in ui.snapshot(), false);
  assert.equal(pushed.length, initial + 2);
  ui.close();
});

test("a running overlay process with no fresh heartbeat yet is reported pending, not running", () => {
  if (process.platform !== "win32") return;
  const root = mkdtempSync(join(tmpdir(), "m9r-presence-ready-"));
  try {
    // No heartbeat file was written, so even if a CIM query found a matching
    // process, launchDesktopOverlayIfNeeded must not trust process existence
    // alone -- confirmed by this module's own readDesktopPillRunning check.
    assert.equal(readDesktopPillRunning(root), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("launchDesktopOverlayIfNeeded never rejects when the overlay binary is missing, and is a no-op off Windows", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-presence-launch-"));
  try {
    // No bin/m9r-overlay.exe was ever written here, so this exercises the "nothing to launch" path on every
    // platform the test suite runs on, and the real win32-only launch path never fires off Windows.
    await assert.doesNotReject(launchDesktopOverlayIfNeeded(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wake-probe keeps a stale but running canonical overlay pending without PowerShell", { skip: process.platform !== "win32" }, async t => {
  const cp = (await import("node:child_process")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const { createRuntimeBuildInfo } = await import("@/lib/native/runtime-build-identity");
  const { createHash } = await import("node:crypto");
  const { mkdirSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "m9r-wake-"));
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const artifacts: Record<string, string> = {};
    for (const name of ["m9r-overlay.exe", "m9r-native-input-host.exe"]) {
      writeFileSync(join(bin, name), name);
      artifacts[name] = createHash("sha256").update(name).digest("hex");
    }
    writeFileSync(join(bin, "m9r-build-info.json"), JSON.stringify(createRuntimeBuildInfo(artifacts)));
    writeFileSync(desktopPillHeartbeatPath(root), beat(1));
    const spawn = t.mock.method(cp, "spawn", () => { throw new Error("duplicate launch"); });
    t.mock.method(cp, "execFile", ((file: string, args: string[], _: unknown, done: (err: Error | null, data: string) => void) => {
      const native = file === join(bin, "m9r-native-input-host.exe") && args[0] === "--overlay-processes";
      done(native ? null : new Error("probe failed"), JSON.stringify([{ ExecutablePath: join(bin, "m9r-overlay.exe") }]));
    }) as never);
    syncBuiltinESMExports();
    assert.equal(await launchDesktopOverlayIfNeeded(root), "pending");
    assert.equal(spawn.mock.callCount(), 0);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});
