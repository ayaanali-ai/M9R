import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createLocalStore } from "../src/lib/native/local-store";
import { logicalTaskHandoff, ownerTurnIntent, shouldReusePausedTask } from "../src/lib/native/logical-task-context";
import { findStalledProgressTasks } from "../src/lib/native/progress-watchdog";
import { codexWorkerArgs, writeWebMcpConfig } from "../src/lib/native/web-live-sessions";
import { workingContextRetentionIds, workingContextSchema, workingContextView } from "../src/lib/native/task-working-context";
import { pruneTasks } from "../src/lib/native/inbox-core";
import { handleHookEvent } from "../src/lib/native/hook-handler";
import { deliveredTaskContext } from "../src/lib/native/task-execution-context";

const checkpoint = { decisions: ["Use a blue house"], currentEditor: "codex", artifacts: [{ label: "Drawing", locator: "C:/work/house.png" }],
  observedState: [{ summary: "Save is not confirmed", outcome: "unknown" as const, evidence: null }], unresolved: ["Verify the saved image"], nextStep: "Inspect the saved artifact" };

test("working snapshots survive reload, preserve unknowns, reject stale writers and recover through real session hooks", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-working-"));
  let storeToClose: ReturnType<typeof createLocalStore> | undefined;
  try {
    let store = createLocalStore(root);
    storeToClose = store;
    const token = (await store.issueIdentity("codex", "codex", "one")).token;
    const other = (await store.issueIdentity("codex", "codex", "two")).token;
    const task = (await store.addTask({ from: "you", to: "codex", goal: "Draw a house", origin: "human_typed", idempotencyKey: "snapshot" })).task;
    await store.markDelivered([task.id], "one");
    await store.setDelivery(task.id, { state: "queued", threadId: "one", correlation: "internal-context" });
    assert.equal((await store.saveWorkingContext(token, task.id, 0, checkpoint)).revision, 1);
    assert.equal((await store.saveWorkingContext(token, task.id, 0, checkpoint)).revision, 1, "lost-response retry is idempotent");
    await assert.rejects(() => store.saveWorkingContext(token, task.id, 0, { ...checkpoint, nextStep: "Different" }), /changed/);
    await assert.rejects(() => store.saveWorkingContext(other, task.id, 1, checkpoint), /exact session/);
    store.close();
    store = createLocalStore(root);
    storeToClose = store;
    const view = store.readWorkingContext(token, task.id);
    assert.ok("checkpoints" in view);
    assert.equal(view.checkpoints[0].snapshot.observedState[0].outcome, "unknown");
    assert.equal(store.getTask(task.id)?.resultSummary, undefined, "checkpoint does not complete work");
    const hook = await handleHookEvent({ hook_event_name: "SessionStart", session_id: "one", cwd: root }, { provider: "codex", store });
    assert.match(JSON.stringify(hook), /Use a blue house/);
    assert.match(deliveredTaskContext(store, { handle: "codex", provider: "codex", sessionId: "one", prompt: task.goal }) ?? "", /Save is not confirmed/);
    assert.throws(() => workingContextSchema.parse({ ...checkpoint, observedState: [{ summary: "Saved", outcome: "verified", evidence: null }] }), /evidence locator/);
    assert.throws(() => workingContextSchema.parse({ ...checkpoint, nextStep: "x".repeat(241) }));
    await store.cancelTask(task.id);
    await assert.rejects(() => store.saveWorkingContext(token, task.id, 1, { ...checkpoint, nextStep: "New" }), /no longer/);
    assert.ok("checkpoints" in store.readWorkingContext(token, task.id), "canceled history remains readable without reviving it");
  } finally { storeToClose?.close(); rmSync(root, { recursive: true, force: true }); }
});

test("checkpoint views join broadcast/child/continuation lineage, retain independent reports and isolate unrelated work", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-working-lineage-"));
  let storeToClose: ReturnType<typeof createLocalStore> | undefined;
  try {
    const store = createLocalStore(root);
    storeToClose = store;
    const make = async (to: string, key: string, broadcastId?: string) => (await store.addTask({ from: "you", to, goal: "Draw a house", origin: "human_typed", idempotencyKey: key, ...(broadcastId ? { broadcastId } : {}) })).task;
    const first = await make("codex", "first", "joint"), peer = await make("claude", "peer", "joint"), unrelated = await make("codex", "unrelated");
    const token = (await store.issueIdentity("codex", "codex", "c")).token, peerToken = (await store.issueIdentity("claude", "claude-code", "p")).token;
    await store.markDelivered([first.id, unrelated.id], "c"); await store.markDelivered([peer.id], "p");
    await store.prepareLogicalTaskContext(first.id);
    await store.saveWorkingContext(token, first.id, 0, checkpoint);
    await store.saveWorkingContext(peerToken, peer.id, 0, { ...checkpoint, currentEditor: "codex", nextStep: "Independently verify" });
    await store.pauseTask(first.id);
    const next = await make("codex", "next"); await store.prepareLogicalTaskContext(next.id, first.id, true); await store.markDelivered([next.id], "c");
    const view = store.readWorkingContext(token, next.id);
    assert.ok("checkpoints" in view); assert.equal(view.checkpoints.length, 2);
    assert.equal(view.revision, 1, "child/continuation shares this author's workflow CAS revision");
    assert.equal((await store.saveWorkingContext(token, next.id, 1, { ...checkpoint, nextStep: "Verify roof" })).revision, 2);
    const updated = store.readWorkingContext(token, next.id);
    assert.ok("revision" in updated); assert.equal(updated.revision, 2);
    assert.ok("evidence" in store.readWorkingContext(token, next.id, { evidenceTaskId: first.id }));
    assert.throws(() => store.readWorkingContext(token, next.id, { evidenceTaskId: unrelated.id }), /outside/);
    await store.pauseTask(next.id);
    const redirect = await make("codex", "redirect"); await store.prepareLogicalTaskContext(redirect.id, next.id, false); await store.markDelivered([redirect.id], "c");
    const redirected = store.readWorkingContext(token, redirect.id);
    assert.ok("checkpoints" in redirected);
    assert.ok(redirected.checkpoints.every(report => !report.matchesCurrentPlan), "earlier-plan reports are historical, not current-plan proof");
    const tasks = store.snapshot().tasks;
    const child = { ...tasks.find(item => item.id === peer.id)!, id: "T999", seq: 999, broadcastId: undefined, parentTaskId: peer.id };
    assert.equal(workingContextView([...tasks, child], child).checkpoints.length, 2);
    const cycle = { ...child, parentTaskId: "T999" };
    assert.equal(workingContextView([...tasks, cycle], cycle).checkpoints.length, 1, "malformed lineage cannot join the broadcast");
    const completedPeer = { ...tasks.find(item => item.id === peer.id)!, resultSummary: "Peer finished", resultShownAt: new Date().toISOString() };
    const withPeerResult = tasks.map(item => item.id === peer.id ? completedPeer : item);
    const retained = pruneTasks(withPeerResult, { maxCount: 1, maxAgeMs: 0, now: Date.now() + 1000,
      preserveIds: workingContextRetentionIds(withPeerResult) });
    assert.ok(retained.some(item => item.id === peer.id), "open workflow retains completed peer's evidence");
    const finished = withPeerResult.map(item => item.id === first.id ? item
      : { ...item, resultSummary: "Done", resultShownAt: new Date().toISOString() });
    assert.equal(workingContextRetentionIds(finished).size, 0, "normal retention resumes when work is complete");
    const manyReports = Array.from({ length: 60 }, (_, index) => ({ ...tasks.find(item => item.id === first.id)!,
      id: `T${1000 + index}`, seq: 1000 + index, broadcastId: "joint", logicalContext: undefined,
      goal: "Historical evidence ".repeat(1000), workingContext: { ...tasks.find(item => item.id === first.id)!.workingContext!, revision: index + 1 } }));
    const bounded = workingContextView([...tasks, ...manyReports], tasks.find(item => item.id === next.id)!);
    assert.equal(bounded.checkpoints.length, 2, "one latest report per author, not the entire task history");
    assert.ok(JSON.stringify(bounded).length < 6000);
    const contributors = manyReports.slice(0, 6).map((item, index) => ({ ...item,
      workingContext: { ...item.workingContext, author: `agent-${index}` } }));
    const page = workingContextView(contributors, contributors[0]);
    assert.equal(page.checkpoints.length, 4); assert.equal(page.nextOffset, 4);
    assert.equal(workingContextView(contributors, contributors[0], 4).checkpoints.length, 2);
  } finally { storeToClose?.close(); rmSync(root, { recursive: true, force: true }); }
});

test("logical handoff survives store reload and never replays the paused receipt", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-logical-"));
  let storeToClose: ReturnType<typeof createLocalStore> | undefined;
  try {
    let store = createLocalStore(root);
    storeToClose = store;
    const first = (await store.addTask({ from: "you", to: "codex", goal: "Prepare a report", origin: "human_typed", idempotencyKey: "a" })).task;
    await store.prepareLogicalTaskContext(first.id);
    await store.pauseTask(first.id);
    store.close();
    store = createLocalStore(root);
    storeToClose = store;
    const next = (await store.addTask({ from: "you", to: "codex", goal: "Only inspect the title", origin: "human_typed", idempotencyKey: "b" })).task;
    const task = (await store.prepareLogicalTaskContext(next.id, first.id))!;
    assert.equal(task.logicalContext?.workId, first.id);
    assert.equal(task.logicalContext?.planRevision, 1);
    assert.equal(task.logicalContext?.latestInstruction, "Only inspect the title");
    assert.equal(store.getTask(first.id)?.receipt?.state, "paused");
    assert.equal(store.getTask(first.id)?.logicalContext?.supersededByTaskId, next.id);
    const third = (await store.addTask({ from: "you", to: "codex", goal: "continue", origin: "human_typed", idempotencyKey: "c" })).task;
    assert.equal(await store.prepareLogicalTaskContext(third.id, first.id, true), undefined, "a consumed handoff cannot be replayed");
    assert.ok(logicalTaskHandoff(task).length < 10000);
  } finally { storeToClose?.close(); rmSync(root, { recursive: true, force: true }); }
});

test("paused work is carried only by explicit continuation or redirect wording", () => {
  assert.equal(shouldReusePausedTask("Continue where you left off"), true);
  assert.equal(shouldReusePausedTask("Try that again"), true);
  assert.equal(shouldReusePausedTask("Actually, use Chrome instead"), true);
  assert.equal(shouldReusePausedTask("No, use the existing Chrome window"), true);
  assert.equal(shouldReusePausedTask("Open Calculator and compute 17 times 23"), false);
  assert.equal(shouldReusePausedTask("Open Chrome and search YouTube"), false);
  assert.equal(shouldReusePausedTask("Start a new task: inspect the browser"), false);
  // Pill routing mentions are part of the stored message body in some paths.
  // They must not make an unrelated new request inherit the latest paused work.
  assert.equal(shouldReusePausedTask("@codex go to Chrome and search YouTube"), false);
  assert.equal(shouldReusePausedTask("@codex continue where you left off"), true);
  assert.equal(shouldReusePausedTask("@codex actually, use Chrome instead"), true);
});

test("owner task routing treats imperative app use and calculations as work, not chat", () => {
  assert.equal(ownerTurnIntent("Use the Calculator window that is already open, calculate 127 x 43, and verify the displayed result."), "work");
  assert.equal(ownerTurnIntent("Calculate 127 x 43 in Calculator."), "work");
  assert.equal(ownerTurnIntent("Compute 127 x 43 and report it."), "work");
  assert.equal(ownerTurnIntent("What is a calculator?"), "conversation");
  assert.equal(ownerTurnIntent("Can you explain how to use Calculator?"), "conversation");
  assert.equal(ownerTurnIntent("Status?"), "work");
  assert.equal(ownerTurnIntent("How is the task going?"), "work");
  assert.equal(ownerTurnIntent("Use this same window instead."), "steer");
});

test("questions about site actions stay conversational while direct multi-agent and desktop requests still run", () => {
  assert.equal(ownerTurnIntent("How would you explain the result? Use one sentence.",true), "conversation");
  assert.equal(ownerTurnIntent("How would you explain the result? Use the browser.",true), "work");
  assert.equal(ownerTurnIntent("How would you explain the result? Use one sentence. Open Paint.",true), "work");
  for (const text of ["Say hello to Product Hunt!", "What is Product Hunt?", "How do I open and close a tab?",
    "Can you explain how to open and use Product Hunt?", "Say hi to everyone at OpenAI"]) {
    assert.equal(ownerTurnIntent(text), "conversation", text);
  }
  for (const text of ["@claude and @codex, open Product Hunt", "On my wallpaper, draw a circle",
    "Please review the current file", "Clear the drawing", "Can you open and inspect this tab?"]) {
    assert.equal(ownerTurnIntent(text), "work", text);
  }
});

test("basic structured verbs route to work instead of falling through to conversation (P0-11)", () => {
  assert.equal(ownerTurnIntent("Close the window"), "work");
  assert.equal(ownerTurnIntent("Delete this file"), "work");
  assert.equal(ownerTurnIntent("Scroll down"), "work");
  assert.equal(ownerTurnIntent("Press Enter"), "work");
  // "please" lands AFTER "can you", not before it -- the leading please-strip alone must
  // not be the only place it is handled.
  assert.equal(ownerTurnIntent("Can you please open the file manager?"), "work");
  assert.equal(ownerTurnIntent("Could you please close this tab"), "work");
});

test("affirmative lead-ins preserve the intent of the instruction that follows", () => {
  assert.equal(ownerTurnIntent("@codex Okay now go ahead and open the notepad"), "work");
  assert.equal(ownerTurnIntent("OK, go ahead and please open Calculator"), "work");
  assert.equal(ownerTurnIntent("Okay, go ahead: what is an editor?"), "conversation");
  assert.equal(ownerTurnIntent("Okay, go ahead and use this same window instead."), "steer");
  assert.equal(ownerTurnIntent("Okay now go ahead"), "work");
  assert.equal(ownerTurnIntent("work together to explain the evidence"), "work");
  assert.equal(ownerTurnIntent("research what remains disputed"), "work");
  assert.equal(ownerTurnIntent("Why did the previous route fail? Also inspect the logs and report the cause."), "work");
  assert.equal(ownerTurnIntent("Could you help me open Notepad?"), "work");
  assert.equal(ownerTurnIntent("Can you explain how to use Calculator?"), "conversation");
  assert.equal(ownerTurnIntent("Okay, go implement the remaining routing fixes."), "work");
  assert.equal(ownerTurnIntent("We need to work on the multiplayer handoff."), "work");
  assert.equal(ownerTurnIntent("Please debug the missing text delivery."), "work");
});

test("explicit task steering takes precedence over actionable clauses", () => {
  assert.equal(ownerTurnIntent("@codex Update task T99: use Calculator and mention @claude"), "steer");
  assert.equal(ownerTurnIntent("@codex Change task T12: open Calculator and verify the result"), "steer");
  assert.equal(ownerTurnIntent("Use this same window and verify the result."), "steer");
  assert.equal(ownerTurnIntent("Why did this fail? Also inspect the logs."), "work");
});

test("progress watchdog ignores terminal/uncertain receipts and reports only stale in-flight receipts", () => {
  const old = "2026-11-28T20:00:00.000Z";
  const make = (id: string, state: "accepted" | "started" | "uncertain" | "retryable" | "completed", updates: Partial<import("../src/lib/native/inbox-core").Task> = {}) => ({
    id, receipt: { state, updatedAt: old }, ...updates,
  }) as import("../src/lib/native/inbox-core").Task;
  const stalled = findStalledProgressTasks([
    make("T1", "accepted"), make("T2", "started"), make("T3", "uncertain"), make("T4", "retryable"),
    make("T5", "started", { resultSummary: "Done" }),
    make("T6", "started", { lifecycle: { state: "completed" } as import("../src/lib/native/inbox-core").Task["lifecycle"] }),
  ], Date.parse("2026-11-28T20:20:00.000Z"), 10 * 60_000);
  assert.deepEqual(stalled.map(({ taskId }) => taskId), ["T1", "T2"]);
  assert.equal(stalled[0]?.staleMs, 20 * 60_000);
  assert.equal(stalled[0]?.receiptUpdatedAt, old);
});

test("legacy Codex thread selectors cannot resume a provider and MCP keeps internal identity", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-no-resume-"));
  try {
    const args = codexWorkerArgs({ prompt: "next", folder: root, launcher: "L", storeRoot: root, brokerPort: 1, roomStartedAt: 1, threadId: "vendor-thread", sessionId: "m9r-internal" });
    assert.deepEqual(args.slice(0, 4), ["exec", "next", "--cd", root]);
    assert.equal(args.includes("resume"), false);
    assert.equal(args.includes("vendor-thread"), false);
    const { configPath } = writeWebMcpConfig(root, { repoRoot: root, storeRoot: root, brokerPort: 1, roomStartedAt: 1, sessionId: "m9r-internal" });
    const env = JSON.parse(readFileSync(configPath, "utf8")).mcpServers.m9r.env;
    assert.equal(env.M9R_SESSION_ID, "m9r-internal");
    assert.equal(env.M9R_PROVIDER_SESSION_ID, undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("normal and indirect requests keep tools by default", () => {
  for (const text of ["put on some music", "book a table", "do it", "yes", "log in to github", "maximize this", "Notepad, please",
    "order an Uber", "email Sam that I'm late", "reply to Sam saying yes", "fill in the form", "rename this file", "undo that",
    "next song", "pull up my calendar", "somebody open Paint", "how about you open Chrome", "I need the Q3 report in Excel",
    "tell Sam I'm running late"]) assert.equal(ownerTurnIntent(text), "work", text);
  for (const text of ["hello", "Thanks!", "good morning", "okay", "Sounds good.", "I think Friday is risky", "is it ready?",
    "tell me a joke", "hold on", "never mind"]) assert.equal(ownerTurnIntent(text), "conversation", text);
});

test("speech near a running task only counts as work when it is an explicit request", () => {
  for (const text of ["background noise", "that looks great", "dinner at seven", "do it"]) assert.equal(ownerTurnIntent(text, true), "conversation", text);
  for (const text of ["put on some music", "book a table", "open Notepad"]) assert.equal(ownerTurnIntent(text, true), "work", text);
});
