import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { brokerKeyPath } from "../src/lib/native/web-broker-paths";
import { createLocalStore } from "../src/lib/native/local-store";
import { runHookRequest } from "../src/lib/native/hook-run";
import { existingWindowRequiredForApp, explicitlyRequiresExistingWindow, resolveTaskStageMode, shouldFallbackMissingBackgroundLaunch } from "../src/lib/native/task-stage-apps";

const SESSION = "claude-session-stage-proof";
const STAGE = "agent-0123456789abcdef01234567";

test("explicit existing-window language blocks launch but leaves normal launch requests alone", () => {
  for (const goal of [
    "Go to the already open Chrome tab and open a new tab in YouTube.",
    "Use my existing browser window to search for the file.",
    "Continue in the currently open app.",
    "Open the existing Calculator window, calculate 127 x 43, and report it.",
    "Use the already-open Notepad window to finish the note.",
  ]) assert.equal(explicitlyRequiresExistingWindow(goal), true, goal);
  for (const goal of ["Open Chrome and go to YouTube.", "Open a new window for the report.", "Launch Calculator."]) {
    assert.equal(explicitlyRequiresExistingWindow(goal), false, goal);
  }
});

test("explicit existing-window interaction defaults to owner-preview unless the owner asks for background", () => {
  assert.equal(resolveTaskStageMode("Open the existing Calculator window and calculate 127 x 43.", "background"), "owner-preview");
  assert.equal(resolveTaskStageMode("Use my existing Chrome window, without interrupting me.", "background"), "background");
  assert.equal(resolveTaskStageMode("Open Calculator and calculate 127 x 43.", "background"), "background");
});

test("an existing Chrome window requirement does not force Calculator into attach mode", () => {
  const goal = "Go to Chrome, the already open window and then go to YouTube. Then open Calculator and calculate 33 times 33 plus 101.";
  assert.equal(existingWindowRequiredForApp(goal, "chrome.exe"), true);
  assert.equal(existingWindowRequiredForApp(goal, "calculator"), false);
  assert.equal(resolveTaskStageMode(goal, "background", "calculator"), "background");
  assert.equal(shouldFallbackMissingBackgroundLaunch(goal, 0, "calculator"), true);
});

test("existing-window intent is scoped to executable and registered app identities", () => {
  for (const name of ["Orchid Canvas", "Ω Studio (Local)", "Lumen+Notes"]) {
    const app = { executable: "C:\\Programs\\draw.exe", args: [], registeredNames: [name] };
    assert.equal(existingWindowRequiredForApp("Use my open " + name + " window.", "draw.exe", app), true);
    assert.equal(existingWindowRequiredForApp("Use the existing window for " + name + ", then launch Ledger.", "Ledger"), false);
    assert.equal(existingWindowRequiredForApp("Use the existing window for " + name + ", then launch Ledger.", "draw", app), true);
    assert.equal(existingWindowRequiredForApp("Use the existing " + name + "Pro window.", name), false);
    assert.equal(existingWindowRequiredForApp("Use the existing window. Then start Ledger.", "Ledger"), false);
  }
});

test("missing background launch falls back only when the owner permits activation", () => {
  assert.equal(shouldFallbackMissingBackgroundLaunch("Open Calculator and calculate 127 x 43.", 0), true);
  assert.equal(shouldFallbackMissingBackgroundLaunch("Open the existing Calculator window.", 0), false);
  assert.equal(shouldFallbackMissingBackgroundLaunch("Use Calculator without interrupting me.", 0), false);
  assert.equal(shouldFallbackMissingBackgroundLaunch("Open Calculator and calculate 127 x 43.", 2), false);
});

test("task delivery describes actual stage modes and typed dispatch recovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-hook-task-stage-"));
  let received: { token?: string; taskId?: string } | undefined;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    received = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { token?: string; taskId?: string };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, stage: { name: STAGE, controlEnabled: false } }));
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");

    const store = createLocalStore(root);
    store.issueIdentity("claude", "claude-code", SESSION);
    const task = (await store.addTask({
      from: "codex",
      to: "claude",
      goal: "Draft the launch post",
      origin: "human_typed",
      idempotencyKey: "stage-hook-task",
      targetSession: SESSION,
    })).task;
    writeFileSync(join(root, "task-stage-policy.json"), JSON.stringify({ version: 1, handles: ["claude"] }));
    const keyPath = brokerKeyPath(root);
    mkdirSync(dirname(keyPath), { recursive: true });
    writeFileSync(keyPath, "test-owner-broker-key\n");

    const output = await runHookRequest({
      event: "UserPromptSubmit",
      provider: "claude-code",
      input: { hook_event_name: "UserPromptSubmit", session_id: SESSION, cwd: root, prompt: "What is waiting for me?" },
    }, "m9r-hook", { M9R_HOME: root, M9R_WEB_BROKER_PORT: String(address.port), CODEX_HOME: root });

    const hookOutput = JSON.parse(output) as { hookSpecificOutput?: { additionalContext?: string } };
    const context = hookOutput.hookSpecificOutput?.additionalContext ?? "";
    assert.match(context, new RegExp(task.id));
    assert.match(context, /owner-preview/);
    assert.match(context, /do not choose background merely because the window is minimized/);
    assert.match(context, /delivery has not started desktop work/);
    assert.match(context, /do not wait for the user to name tools or provide command syntax/);
    assert.match(context, /operation "select"[\s\S]*mode "background" to attach without activation/);
    assert.match(context, /Never substitute a new window, provider-owned browser, or another app/);
    assert.match(context, /avoid interrupting them[\s\S]*select background mode even if they do not use the literal word/);
    assert.match(context, /For a request to append text[\s\S]*Do not use replace_element or replace-mode typing/);
    assert.match(context, /reads and preserves the current complete value/);
    assert.match(context, /view "app" for the selected app window and view "desktop" for desktop-wide inspection or interaction/);
    assert.match(context, /continue from that exact result instead of assuming the app was already selected/);
    assert.match(context, /If a suitable window of the requested app is already open, prefer selecting and reusing it/);
    assert.match(context, /If an action is refused because its capability is unavailable, re-observe and check whether the same goal can be achieved through another currently evidenced interaction/);
    assert.match(context, /matching foreground window[\s\S]*topmost matching window from the current window inventory as the most recently active candidate/);
    assert.match(context, /clearly dismissible transient UI such as an ad overlay or cookie banner/);
    assert.match(context, /Do not accept optional permissions or consent, subscribe, purchase/);
    assert.match(context, /background[\s\S]*never creates or switches a Windows virtual desktop/);
    assert.match(context, /A fresh capture by itself does not establish whether the preceding input was sent/);
    assert.match(context, /never blindly replay a possibly delivered action/);
    assert.match(context, /latest, newest, or most recent[\s\S]*authoritative source[\s\S]*search rank and first-visible position alone are not proof/);
    assert.match(context, /an ad, preview, loading state, or unrelated queued item does not satisfy it/);
    assert.match(context, /Report the observed title\/date and distinguish verified results from missing evidence/);
    assert.match(context, /For an exact-path save[\s\S]*current app-owned Save As dialog/);
    assert.match(context, /Set replaceExisting to true only when the user authorized replacing that exact file/);
    assert.match(context, /After saving, reopen the exact requested file and compare its contents or visible output/);
    assert.doesNotMatch(context, /YouTube|Spotify/);
    assert.doesNotMatch(context, /isolated Windows desktop/);
    assert.match(context, /Preserve existing windows and tabs unless the owner asks to change them/);
    assert.equal(received, undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});
