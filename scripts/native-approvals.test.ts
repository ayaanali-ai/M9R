import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isAgentContext, isHumanContext, isProtectedAction, lapsedPending, parseDuration, ruleCovers } from "../src/lib/native/approval-core";
import { nativePaths, runNativeCommand, type NativeIo } from "../src/lib/native/native-commands";
import { createLocalStore } from "../src/lib/native/local-store";
import { runPurgeStaleApprovals, type ApprovalIo } from "../src/lib/native/approval-commands";
import { renderSessionCard } from "../src/lib/native/inbox-core";
import type { DeliveryDeps } from "../src/lib/native/codex-delivery";

const THREAD = "01a0bf78-e44a-7801-8e67-681a53f0ab68";

function sandbox(opts: { terminal?: boolean; env?: Record<string, string> } = {}) {
  const home = mkdtempSync(join(tmpdir(), "m9r-n5-"));
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[][] = [];
  const codexDeps: DeliveryDeps = {
    resolveCodex: () => ({ command: "node", args: ["codex.js"] }),
    runCodex: async (_c, args) => { calls.push(args); return { code: 0, stderr: "" }; },
    readRolloutTail: () => null,
  };
  const io: NativeIo = {
    homeDir: home,
    env: { M9R_HOME: join(home, ".m9r"), ...(opts.env ?? {}) },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    confirm: opts.terminal === false ? undefined : async () => true,
    codexDeps,
    cwd: "C:/p",
  };
  const store = createLocalStore(nativePaths(io).m9r);
  store.registerEndpoint({ provider: "codex", sessionId: THREAD, cwd: "C:/p" });
  return { io, out, err, calls, store, run: (cmd: string, args: string[] = []) => runNativeCommand(cmd, args, io) };
}

test("a person at a terminal is human; an agent's shell (no terminal, or agent markers) is not", () => {
  assert.equal(isHumanContext({ hasTerminal: true, env: {} }), true);
  assert.equal(isHumanContext({ hasTerminal: false, env: {} }), false);
  assert.equal(isHumanContext({ hasTerminal: true, env: { CLAUDECODE: "1" } }), false);
  assert.equal(isHumanContext({ hasTerminal: true, env: { CODEX_THREAD_ID: THREAD } }), false);
  assert.equal(isAgentContext({ CODEX_CI: "1" }), true);
  assert.equal(isHumanContext({ hasTerminal: false, env: { M9R_SEND_AS_HUMAN: "1" } }), true, "the user's own script opt-in");
});

test("protected actions are recognised, ordinary work is not", () => {
  for (const g of ["delete the build folder", "git push --force to main", "drop table users", "deploy to production", "publish the package", "rotate the API key", "refund the customer"]) assert.equal(isProtectedAction(g), true, g);
  for (const g of ["review relay/lease.ts", "summarise the failing test", "add a unit test for the parser"]) assert.equal(isProtectedAction(g), false, g);
});

test("durations are limited to a day; a rule covers only its pair, while unexpired, never for a protected action", () => {
  assert.equal(parseDuration(undefined), 3_600_000);
  assert.equal(parseDuration("30m"), 1_800_000);
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("2d"), null);
  assert.equal(parseDuration("soon"), null);
  const now = new Date("2026-09-20T12:00:00Z");
  const rules = [{ id: "R1", from: "claude", to: "codex", createdAt: "", expiresAt: "2026-09-20T13:00:00Z" }];
  assert.ok(ruleCovers(rules, { from: "claude", to: "codex", goal: "review lease.ts" }, now));
  assert.equal(ruleCovers(rules, { from: "codex", to: "claude", goal: "review lease.ts" }, now), undefined);
  assert.equal(ruleCovers(rules, { from: "claude", to: "codex", goal: "deploy to production" }, now), undefined);
  assert.equal(ruleCovers(rules, { from: "claude", to: "codex", goal: "review" }, new Date("2026-09-20T14:00:00Z")), undefined, "expired");
  assert.deepEqual(lapsedPending([{ id: "T1", approval: "pending", createdAt: "2026-09-19T00:00:00Z" }, { id: "T2", approval: "pending", createdAt: "2026-09-20T11:00:00Z" }], now), ["T1"]);
});

test("an agent running `send` creates a pending task that is never pushed, and is told how the user approves it", async () => {
  const s = sandbox({ terminal: false, env: { CLAUDECODE: "1" } });
  assert.equal(await s.run("send", ["@codex", "Review relay/lease.ts", "--from", "claude"]), 0);
  assert.match(s.out.join("\n"), /waiting for the user's approval; nothing was delivered/);
  assert.match(s.out.join("\n"), /m9r-cli approve T1/);
  assert.equal(s.calls.length, 0, "nothing was pushed into Codex");
  assert.equal(s.store.getTask("T1")?.origin, "agent_initiated");
  assert.equal(s.store.getTask("T1")?.approval, "pending");
});

test("an agent cannot approve, deny, allow or revoke, even for its own task", async () => {
  const s = sandbox({ terminal: false, env: { CLAUDECODE: "1" } });
  await s.run("send", ["@codex", "Review lease.ts", "--from", "claude"]);
  for (const [cmd, args] of [["approve", ["T1", "--yes"]], ["deny", ["T1", "--yes"]], ["allow", ["@claude", "@codex"]], ["revoke", ["R1"]]] as const) {
    assert.equal(await s.run(cmd, [...args]), 1, cmd);
  }
  assert.match(s.err.join("\n"), /needs a person at a terminal/);
  assert.equal(s.store.getTask("T1")?.approval, "pending");
  assert.equal(s.store.activeRules().length, 0);
  const inTerminalButAgentShell = sandbox({ terminal: true, env: { CODEX_THREAD_ID: THREAD } });
  await inTerminalButAgentShell.run("send", ["@claude", "x", "--from", "codex"]);
  assert.equal(await inTerminalButAgentShell.run("approve", ["T1", "--yes"]), 1, "agent markers win over a terminal");
});

test("a person approves: the task is pushed into Codex right away; denying never delivers", async () => {
  const agent = sandbox({ terminal: false, env: { CLAUDECODE: "1" } });
  await agent.run("send", ["@codex", "Review lease.ts", "--from", "claude"]);
  await agent.run("send", ["@codex", "Refactor the parser", "--from", "claude"]);
  const person = { ...agent.io, env: { M9R_HOME: agent.io.env.M9R_HOME }, confirm: async () => true };
  const run = (cmd: string, args: string[]) => runNativeCommand(cmd, args, person);
  assert.equal(await run("approve", ["T1", "--yes"]), 0);
  assert.equal(agent.calls.length, 1);
  assert.deepEqual(agent.calls[0].slice(0, 4), ["queue", "--thread", THREAD, "--message"]);
  assert.equal(agent.store.getTask("T1")?.approval, "approved");
  assert.equal(agent.store.getTask("T1")?.delivery?.state, "queued");
  assert.equal(await run("deny", ["T2", "--yes"]), 0);
  assert.equal(agent.store.getTask("T2")?.approval, "denied");
  assert.equal(agent.calls.length, 1, "a denied task is never pushed");
  assert.equal(await run("approve", ["T2", "--yes"]), 0);
  assert.equal(agent.store.getTask("T2")?.approval, "denied", "an answered task cannot be flipped");
});

test("a standing rule lets one agent hand work to another for a while, but protected actions still ask", async () => {
  const s = sandbox({ terminal: true });
  assert.equal(await s.run("allow", ["@claude", "@codex", "--for", "30m"]), 0);
  assert.match(s.out.join("\n"), /Rule R1: @claude may hand work to @codex/);
  const agent = { ...s.io, env: { M9R_HOME: s.io.env.M9R_HOME, CLAUDECODE: "1" }, confirm: undefined };
  const send = (text: string) => runNativeCommand("send", ["@codex", text, "--from", "claude"], agent);
  await send("Review lease.ts");
  assert.equal(s.store.getTask("T1")?.approval, "approved", "covered by the rule");
  // Delivery is pump-driven, not a synchronous push from `send` itself (see
  // task-delivery-pump.ts): an approved, queueable task is left "deferred"
  // for the pump's own tick to pick up, which is why nothing reaches
  // s.calls here even though the task is fully approved.
  assert.equal(s.store.getTask("T1")?.delivery?.state, "deferred", "an approved task is queued for the delivery pump");
  assert.equal(s.calls.length, 0, "send() itself never pushes directly; only the pump's adapter call does");
  await send("Deploy to production");
  assert.equal(s.store.getTask("T2")?.approval, "pending", "protected: the rule does not cover it");
  assert.equal(s.store.getTask("T2")?.delivery, undefined, "a pending task is never queued for delivery");
  assert.equal(await s.run("revoke", ["R1"]), 0);
  assert.equal(await s.run("standing"), 0);
  await send("Review the parser");
  assert.equal(s.store.getTask("T3")?.approval, "pending", "the rule is gone");
});

test("agents that both live in the M9R web room message each other without waiting for approval, but native sessions still ask", async () => {
  const store = createLocalStore(mkdtempSync(join(tmpdir(), "m9r-n5-room-")));
  const room = await store.addTask({ from: "web-claude", to: "web-codex", goal: "Which plan has the API tier?", origin: "agent_initiated", idempotencyKey: "r1" });
  assert.equal(room.task.approval, "approved");
  const native = await store.addTask({ from: "claude", to: "web-codex", goal: "Do a thing", origin: "agent_initiated", idempotencyKey: "r2" });
  assert.equal(native.task.approval, "pending");
  assert.equal(store.pendingApprovals().length, 1);
});

test("pending approvals lapse after a day instead of waiting forever, and the session card tells the agent about the rest", () => {
  let clock = new Date("2026-09-20T12:00:00Z");
  const store = createLocalStore(mkdtempSync(join(tmpdir(), "m9r-n5-clock-")), { now: () => clock });
  store.addTask({ from: "claude", to: "codex", goal: "Review lease.ts", origin: "agent_initiated", idempotencyKey: "a" });
  assert.equal(store.pendingApprovals().length, 1);
  assert.match(renderSessionCard({ handle: "claude", others: [], pendingCount: 0, awaitingApproval: 1 }), /awaiting owner approval; do not act until M9R delivers it as authorized/);
  assert.doesNotMatch(renderSessionCard({ handle: "claude", others: [], pendingCount: 0 }), /approval/);
  clock = new Date("2026-09-21T13:00:00Z");
  assert.equal(store.pendingApprovals().length, 0);
  assert.deepEqual(store.sweepExpired(), ["T1"]);
  assert.equal(store.getTask("T1")?.approval, "expired");
});

test("stale-approval purge previews 77, requires a live human confirmation, and preserves task history", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-approval-purge-"));
  let clock = new Date("2026-09-20T00:00:00.000Z");
  const store = createLocalStore(root, { now: () => clock });
  for (let i = 0; i < 77; i += 1) store.addTask({ from: "claude", to: "codex", goal: `Old request ${i}`, origin: "agent_initiated", idempotencyKey: `old-${i}` });
  clock = new Date("2026-09-21T01:00:00.000Z");
  store.addTask({ from: "claude", to: "codex", goal: "Fresh request", origin: "agent_initiated", idempotencyKey: "fresh" });
  clock = new Date("2026-09-21T02:00:00.000Z");

  const out: string[] = [];
  const err: string[] = [];
  const answers = [false, true];
  const io: ApprovalIo = { env: {}, out: (line) => out.push(line), err: (line) => err.push(line), confirm: async () => answers.shift() ?? false };

  assert.equal(await runPurgeStaleApprovals(io, root, false, () => clock), 0);
  assert.match(out.at(-1) ?? "", /Dry run: 77 stale approval/);
  assert.equal(store.snapshot().tasks.filter((task) => task.approval === "pending").length, 78, "dry-run changes nothing");

  assert.equal(await runPurgeStaleApprovals(io, root, true, () => clock), 1, "a declined confirmation aborts");
  assert.equal(store.snapshot().tasks.filter((task) => task.approval === "pending").length, 78);

  assert.equal(await runPurgeStaleApprovals(io, root, true, () => clock), 0);
  const tasks = store.snapshot().tasks;
  assert.equal(tasks.filter((task) => task.approval === "expired").length, 77);
  assert.equal(tasks.find((task) => task.goal === "Fresh request")?.approval, "pending");
  assert.equal(tasks.length, 78, "purging from the waiting queue preserves task and audit history");
  assert.equal(store.snapshot().events.filter((event) => event.kind === "task.expired").length, 77);
  assert.equal(err.length, 0);
});

test("the CLI exposes approvals purge as dry-run by default and --apply requires the human terminal", async () => {
  const s = sandbox({ terminal: true });
  s.store.addTask({ from: "claude", to: "codex", goal: "Old request", origin: "agent_initiated", idempotencyKey: "cli-purge" });
  const statePath = join(s.io.env.M9R_HOME!, "state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8")) as { tasks: Array<{ createdAt: string }> };
  state.tasks[0].createdAt = "2020-01-01T00:00:00.000Z";
  writeFileSync(statePath, JSON.stringify(state), "utf8");

  assert.equal(await s.run("approvals", ["purge"]), 0);
  assert.match(s.out.join("\n"), /Dry run: 1 stale approval/);
  assert.equal(s.store.getTask("T1")?.approval, "pending");
  assert.equal(await s.run("approvals", ["purge", "--apply"]), 0);
  assert.equal(s.store.getTask("T1")?.approval, "expired");
});

test("`tasks` lists what is waiting and how far each task got", async () => {
  const s = sandbox({ terminal: true });
  s.store.addTask({ from: "claude", to: "codex", goal: "Review lease.ts", origin: "agent_initiated", idempotencyKey: "a" });
  s.store.addTask({ from: "you", to: "codex", goal: "Say hi", origin: "human_typed", idempotencyKey: "b" });
  assert.equal(await s.run("tasks"), 0);
  const text = s.out.join("\n");
  assert.match(text, /T1 {2}@claude -> @codex {2}\[awaiting approval\]/);
  assert.match(text, /T2 {2}@you -> @codex {2}\[in the inbox\]/);
  assert.match(text, /1 waiting for you/);
});

test("task-log exports only the selected task's retained evidence for the owner", async () => {
  const s = sandbox({ terminal: true });
  s.store.addTask({ from: "you", to: "codex", goal: "Open Calculator and verify 432", origin: "human_typed", idempotencyKey: "task-log-a" });
  s.store.addTask({ from: "you", to: "codex", goal: "Unrelated task", origin: "human_typed", idempotencyKey: "task-log-b" });
  s.store.recordStageTiming("T1", {
    phase: "input-dispatch",
    startedAt: "2026-11-05T12:00:00.000Z",
    endedAt: "2026-11-05T12:00:00.004Z",
    durationMs: 4.37,
    status: "error",
    operationId: "action-7",
    stageName: "agent-abcdef0123456789abcdef01",
    cached: false,
    detail: "route=native",
  });
  // recordStageTiming debounces non-terminal phases to disk (STAGE_TIMING_FLUSH_MS,
  // added 2026-11-11 for write-volume reasons); this test predates that and reads
  // through a brand-new store instance (the CLI's own, inside `s.run`), which only
  // ever sees what's actually on disk. Flush first, exactly as recordStageTiming's
  // own doc comment tells a synchronous caller like this to do.
  s.store.flushStageTiming();

  assert.equal(await s.run("task-log", ["t1"]), 0);
  const report = JSON.parse(s.out[0] ?? "null") as {
    schema: string;
    task: { id: string; instruction: string };
    stageTiming: Array<{ phase: string; operationId?: string; cached?: boolean }>;
    correlatedStoreEvents: Array<{ taskId?: string }>;
    stageTimingSummary: Record<string, { count: number; totalDurationMs: number; maxDurationMs: number; errorCount: number }>;
    retention: { stageTimingEvents: number; stageTimingMayBeTruncated: boolean; stageTimingSummaryMayBeIncomplete: boolean; stageTimingSummaryEventCount: number; note: string };
  };
  assert.equal(report.schema, "m9r.task-evidence.v1");
  assert.equal(report.task.id, "T1");
  assert.equal(report.task.instruction, "Open Calculator and verify 432");
  assert.deepEqual(report.stageTiming.map(({ phase, operationId, cached }) => ({ phase, operationId, cached })), [
    { phase: "input-dispatch", operationId: "action-7", cached: false },
  ]);
  assert.ok(report.correlatedStoreEvents.every((event) => event.taskId === "T1"));
  assert.equal(report.retention.stageTimingEvents, 1);
  assert.equal(report.retention.stageTimingMayBeTruncated, false);
  assert.equal(report.retention.stageTimingSummaryMayBeIncomplete, false);
  assert.equal(report.retention.stageTimingSummaryEventCount, 1);
  assert.deepEqual(report.stageTimingSummary["input-dispatch"], { count: 1, totalDurationMs: 4.37, maxDurationMs: 4.37, errorCount: 1 });
  assert.match(report.retention.note, /does not retain provider conversation transcripts/);
  assert.doesNotMatch(s.out[0] ?? "", /Unrelated task/);
});

test("task-log does not expose local task evidence to an agent shell", async () => {
  const s = sandbox({ terminal: true, env: { CODEX_THREAD_ID: THREAD } });
  s.store.addTask({ from: "you", to: "codex", goal: "private instruction", origin: "human_typed", idempotencyKey: "task-log-agent" });
  assert.equal(await s.run("task-log", ["T1"]), 1);
  assert.equal(s.out.length, 0);
  assert.match(s.err.join("\n"), /owner at a terminal/);
});

test("task-log rejects malformed and unknown task ids without returning state", async () => {
  const s = sandbox({ terminal: true });
  assert.equal(await s.run("task-log", ["not-a-task"]), 1);
  assert.match(s.err.at(-1) ?? "", /Usage: m9r-cli task-log/);
  assert.equal(await s.run("task-log", ["T999"]), 1);
  assert.match(s.err.at(-1) ?? "", /No task T999 exists/);
  assert.equal(s.out.length, 0);
});
