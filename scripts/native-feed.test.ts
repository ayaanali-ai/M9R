import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildFeed, feedBody, lastTurnState, type Feed, type FeedInput, type SessionProbe } from "../src/lib/native/feed-core";
import { feedPass, runFeed, writeWebActivity, WEB_ACTIVITY_FILE } from "../src/lib/native/feed-writer";
import { createLocalStore } from "../src/lib/native/local-store";
import { createSqliteStateEngine } from "../src/lib/native/local-store-sqlite";
import type { Task } from "../src/lib/native/inbox-core";

const NOW = new Date("2026-09-20T12:00:00Z");
const S1 = "01a0c010-9e03-7152-a1d2-039c92c32e05";
const S2 = "01a0c011-1111-7152-a1d2-039c92c32e06";

function task(over: Partial<Task> & Pick<Task, "id">): Task {
  return { seq: 1, from: "claude", to: "codex", goal: "Review lease.ts", goalTruncated: false, pointers: [], origin: "human_typed", approval: "not_needed", replyDepth: 0, idempotencyKey: over.id, createdAt: "2026-09-20T11:55:00Z", ...over };
}
function input(over: Partial<FeedInput> = {}): FeedInput {
  return { now: NOW, endpoints: [], sessions: [], tasks: [], events: [], probes: {}, pendingIds: new Set(), ...over };
}
const codexSession = (id: string, seen = "2026-09-20T11:58:00Z") => ({ handle: "codex", provider: "codex", sessionId: id, cwd: "C:/p", firstSeenAt: seen, lastSeenAt: seen });
const probe = (live: SessionProbe["live"], turn: SessionProbe["turn"] = "unknown"): SessionProbe => ({ live, turn });

test("the last turn event in a rollout tail decides working or idle; a cut-off first line is ignored", () => {
  const line = (t: string) => JSON.stringify({ type: "event_msg", payload: { type: t } });
  assert.equal(lastTurnState(["{cut off", line("task_started")].join("\n")), "working");
  assert.equal(lastTurnState([line("task_started"), line("task_complete")].join("\n")), "idle");
  assert.equal(lastTurnState([line("task_started"), line("task_complete"), line("task_started")].join("\n")), "working");
  assert.equal(lastTurnState("nothing useful here"), "unknown");
});

test("agent states come only from evidence: open and working, open and idle, offline, unknown, seen, not connected", () => {
  const sessions = [codexSession(S1), codexSession(S2)];
  const at = (probes: Record<string, SessionProbe>) => buildFeed(input({ sessions, endpoints: [{ handle: "codex", provider: "codex", lastSeenAt: "2026-09-20T11:58:00Z" }], probes }), null).agents.find((a) => a.handle === "codex")!;
  assert.equal(at({ [S1]: probe("live", "working"), [S2]: probe("free") }).state, "open_working");
  assert.equal(at({ [S1]: probe("live", "idle"), [S2]: probe("free") }).state, "open_idle");
  assert.equal(at({ [S1]: probe("free"), [S2]: probe("free") }).state, "offline");
  assert.equal(at({ [S1]: probe("unknown"), [S2]: probe("unknown") }).state, "unknown", "a check that could not run is never called offline");
  const two = at({ [S1]: probe("live", "idle"), [S2]: probe("free") });
  assert.deepEqual(two.sessions.map((s) => ({ id: s.id, live: s.live })), [{ id: S1, live: true }, { id: S2, live: false }], "each session says whether it is open");
  assert.match(two.evidence, /held open/);

  const feed = buildFeed(input({ endpoints: [{ handle: "claude", provider: "claude-code", lastSeenAt: "2026-09-20T11:58:00Z" }], sessions: [{ handle: "claude", provider: "claude-code", sessionId: "cc1", firstSeenAt: "2026-09-20T11:58:00Z", lastSeenAt: "2026-09-20T11:58:00Z" }] }), null);
  const claude = feed.agents.find((a) => a.handle === "claude")!;
  assert.equal(claude.state, "seen", "Claude Code has no open/closed signal, so it is only 'seen'");
  assert.match(claude.evidence, /no reliable open\/closed signal/);
  assert.equal(feed.agents.find((a) => a.handle === "opencode")?.state, "not_connected");
  const old = buildFeed(input({ endpoints: [{ handle: "claude", provider: "claude-code", lastSeenAt: "2026-09-20T08:00:00Z" }], sessions: [] }), null).agents.find((a) => a.handle === "claude")!;
  assert.equal(old.state, "unknown", "not seen for hours is not claimed as anything");
});

test("needs-you lists approvals first, then failed pushes, then answers; lapsed, dismissed and old items are left out", () => {
  const tasks: Task[] = [
    task({ id: "T1", from: "claude", approval: "pending", origin: "agent_initiated", goal: "Review lease.ts" }),
    task({ id: "T2", approval: "not_needed", delivery: { state: "failed", attempts: 1, error: "2 Codex sessions are open here and M9R cannot tell which you mean" } }),
    task({ id: "T3", to: "codex", resultSummary: "Reviewed: one race in renew().", delivery: { state: "done", attempts: 1 } }),
    task({ id: "T4", approval: "pending", origin: "agent_initiated" }),
    task({ id: "T5", resultSummary: "dismissed answer", dismissedAt: "2026-09-20T11:59:00Z" }),
    task({ id: "T6", resultSummary: "too old", createdAt: "2026-09-19T00:00:00Z" }),
    task({ id: "T7", approval: "pending", origin: "agent_initiated", goal: "Deploy to production" }),
  ];
  const feed = buildFeed(input({ tasks, pendingIds: new Set(["T1", "T7"]) }), null);
  assert.deepEqual(feed.needsYou.map((n) => `${n.kind}:${n.taskId}`), ["approval:T7", "approval:T1", "push_failed:T2", "answer:T3"]);
  const t7 = feed.needsYou[0];
  assert.equal(t7.kind === "approval" && t7.protected, true, "a protected action is flagged so the overlay can warn");
  const failed = feed.needsYou[2];
  assert.equal(failed.kind === "push_failed" && /m9r-cli sessions/.test(failed.fix), true);
});

test("a provider-paused task with no approval-core flag still surfaces as needing the owner (T231 regression)", () => {
  // T231: a background route failed, the provider paused itself and asked
  // for foreground approval through completion.remainingWork/summary -- not
  // through approval:"pending" -- and the task silently never reached the
  // owner because needsYouFrom unconditionally skipped every paused task.
  const tasks: Task[] = [
    task({
      id: "T231", approval: "not_needed",
      receipt: { state: "paused", attempt: 1, updatedAt: "2026-09-20T11:59:00Z", source: "provider-session", history: [] },
      completion: {
        status: "incomplete",
        remainingWork: ["Owner approval to complete the Notepad entry and verification in foreground, then restore Edge."],
        summary: "T231 is blocked at the background Notepad edit: the background route supports observation but native text replacement was not dispatched after two fresh-target attempts.",
        updatedAt: "2026-09-20T11:59:00Z",
      },
    }),
  ];
  const feed = buildFeed(input({ tasks }), null);
  assert.deepEqual(feed.needsYou.map((n) => `${n.kind}:${n.taskId}`), ["paused:T231"]);
  const paused = feed.needsYou[0];
  assert.equal(paused.kind === "paused" && /background Notepad edit/.test(paused.reason), true);
  // A paused task with nothing incomplete to report (no completion, or
  // completion already marked done) still must not surface -- only the
  // "stuck and needs you" shape should.
  const notYetDescribed = buildFeed(input({ tasks: [task({ id: "T232", receipt: { state: "paused", attempt: 1, updatedAt: "2026-09-20T11:59:00Z", source: "provider-session", history: [] } })] }), null);
  assert.deepEqual(notYetDescribed.needsYou, []);
});

test("secrets and long text never reach the feed", () => {
  const secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
  const feed = buildFeed(input({
    tasks: [task({ id: "T1", approval: "pending", origin: "agent_initiated", goal: `use key ${secret} and ${"x".repeat(900)}` }), task({ id: "T2", resultSummary: `token: ${secret} ${"y".repeat(900)}` })],
    events: [{ at: "2026-09-20T11:59:00Z", kind: "task.created", taskId: "T1", text: `password = hunter2hunter2 ${secret}` }],
    pendingIds: new Set(["T1"]),
  }), null);
  const text = JSON.stringify(feed);
  assert.ok(!text.includes(secret), "the key is gone");
  assert.ok(!text.includes("hunter2hunter2"));
  const approval = feed.needsYou.find((n) => n.kind === "approval");
  assert.ok(approval && approval.kind === "approval" && approval.goal.length <= 300);
  const answer = feed.needsYou.find((n) => n.kind === "answer");
  assert.ok(answer && answer.kind === "answer" && answer.summary.length <= 400);
});

test("seq only moves when something changed, and a ping fires once per new item, never again after a restart", () => {
  const base = input({ tasks: [task({ id: "T1", approval: "pending", origin: "agent_initiated" })], pendingIds: new Set(["T1"]) });
  const first = buildFeed(base, null);
  assert.equal(first.seq, 1);
  assert.equal(first.pings.length, 1);
  assert.match(first.pings[0].text, /^@claude asks @codex: /);
  const same = buildFeed({ ...base, now: new Date("2026-09-20T12:00:30Z") }, first);
  assert.equal(same.seq, 1, "nothing changed: same seq");
  assert.equal(feedBody(same), feedBody(first), "the timestamp alone is not a change");
  const more = buildFeed(input({ tasks: [...base.tasks, task({ id: "T2", resultSummary: "done", delivery: { state: "done", attempts: 1 } })], pendingIds: new Set(["T1"]) }), first);
  assert.equal(more.seq, 2);
  assert.deepEqual(more.pings.map((p) => p.taskId), ["T2"], "only the new item pings, not T1 again");
  const restarted = buildFeed(input({ tasks: more.needsYou.length ? [...base.tasks, task({ id: "T2", resultSummary: "done", delivery: { state: "done", attempts: 1 } })] : [], pendingIds: new Set(["T1"]) }), more);
  assert.equal(restarted.seq, 2);
});

test("KNOWN GAP (Package 2): a still-open uncertain delivery re-pings if the feed cache is rebuilt from nothing, because 'already notified' lives only in feed.json's `previous`, not in durable store state", () => {
  const base = input({ tasks: [task({ id: "T23", delivery: { state: "uncertain", attempts: 1 } })] });
  const first = buildFeed(base, null);
  assert.equal(first.pings.length, 1, "the owner is notified once that T23's delivery is unconfirmed");
  assert.equal(first.pings[0].taskId, "T23");

  // Same task, same uncertain state, nothing the owner did changed it — but the feed cache
  // (feed.json) was lost or not yet written this process lifetime, so `previous` is null again,
  // exactly as it would be on a fresh M9R process/profile/home. `before` is then empty, so the
  // still-undismissed T23 item looks "new" again and pings a second time for a notice the owner
  // may already have read. This is the stale-notice-reappears-after-restart defect: the notice's
  // own underlying task state never asked to be re-notified; only the loss of the ephemeral cache
  // file did. A durable "already notified" record (keyed by taskId+kind, independent of
  // feed.json's existence) is required to fix this; not implemented here pending owner review of
  // the local-store schema change.
  const afterCacheLoss = buildFeed(base, null);
  assert.equal(afterCacheLoss.pings.length, 1, "BUG: T23 pings again though nothing about it changed, because 'previous' was lost");
  assert.equal(afterCacheLoss.pings[0].taskId, "T23");
});

test("the writer writes an atomic feed and preserves corrupt state without inventing an empty roster", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-feed-"));
  const store = createLocalStore(root);
  try {
    await store.registerEndpoint({ provider: "codex", sessionId: S1, cwd: "C:/p" });
    await store.addTask({ from: "claude", to: "codex", goal: "Review lease.ts", origin: "agent_initiated", idempotencyKey: "a" });
    await store.setApproval("T1", "pending");
  } finally { store.close(); }
  const deps = { now: () => NOW, claudeSessions: () => [], liveness: async () => ({ [S1]: "live" as const }), readRolloutTail: () => JSON.stringify({ payload: { type: "task_started" } }) };
  const written: Feed[] = [];
  const feed = await runFeed({ root, deps, onWrite: (f) => written.push(f) });
  assert.ok(feed && existsSync(join(root, "feed.json")));
  const onDisk = JSON.parse(readFileSync(join(root, "feed.json"), "utf8")) as Feed;
  assert.equal(onDisk.needsYou[0].kind, "approval");
  assert.equal(onDisk.agents.find((a) => a.handle === "codex")?.state, "open_working");
  assert.deepEqual(readdirSync(root).filter((f) => f.includes(".tmp-")), [], "no temp file is left behind");
  assert.equal(await runFeed({ root, deps }), null, "unchanged: no rewrite, so the overlay is not woken");

  const engine = createSqliteStateEngine(root, { busyTimeoutMs: 400 });
  const invalid = "{ this is not json";
  try {
    engine.transact(() => ({ nextRaw: invalid, result: undefined }));
    await assert.rejects(feedPass(root, deps, {}), /committed row was preserved/);
    assert.equal(engine.readRaw(), invalid);
  } finally { engine.close(); }
  assert.ok(JSON.parse(readFileSync(join(root, "feed.json"), "utf8")).version === 1);
});

test("web activity is persisted as a web surface and never mixed into the native feed", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-feed-surfaces-"));
  const store = createLocalStore(root);
  await store.addTask({ from: "claude", to: "codex", goal: "Review lease.ts", origin: "agent_initiated", idempotencyKey: "surface" });
  writeWebActivity(root, [{ at: NOW.toISOString(), agent: "codex", provider: "codex-cli", kind: "action", text: "Read the issue" }]);

  const native = await feedPass(root, { now: () => NOW }, {});
  assert.ok(native);
  assert.equal(native.surface, "native");
  assert.equal("web" in native, false);
  assert.ok(native.agents.every((item) => item.surface === "native"));
  assert.ok(native.needsYou.every((item) => item.surface === "native"));
  assert.ok(native.pings.every((item) => item.surface === "native"));
  assert.ok(native.recent.every((item) => item.surface === "native"));

  const nativeOnDisk = JSON.parse(readFileSync(join(root, "feed.json"), "utf8")) as Feed;
  assert.equal(nativeOnDisk.surface, "native");
  assert.equal("web" in nativeOnDisk, false);
  const webOnDisk = JSON.parse(readFileSync(join(root, WEB_ACTIVITY_FILE), "utf8")) as { surface: string; items: Array<{ surface: string }> };
  assert.equal(webOnDisk.surface, "web");
  assert.ok(webOnDisk.items.every((item) => item.surface === "web"));
});

test("watch mode picks up a task created by a hook within about a second, then stops when told to", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-feed-watch-"));
  const store = createLocalStore(root);
  await store.registerEndpoint({ provider: "codex", sessionId: S1, cwd: "C:/p" });
  const controller = new AbortController();
  const seen: Feed[] = [];
  const deps = { liveness: async () => ({ [S1]: "live" as const }), readRolloutTail: () => JSON.stringify({ payload: { type: "task_complete" } }) };
  const done = runFeed({ root, watch: true, pollEveryMs: 50, probeEveryMs: 5000, deps, signal: controller.signal, onWrite: (f) => seen.push(f) });
  await new Promise((r) => setTimeout(r, 300));
  const before = Date.now();
  await store.addTask({ from: "claude", to: "codex", goal: "Review lease.ts", origin: "agent_initiated", idempotencyKey: "w" });
  await store.setApproval("T1", "pending");
  while (!seen.some((f) => f.needsYou.length > 0) && Date.now() - before < 3000) await new Promise((r) => setTimeout(r, 25));
  const took = Date.now() - before;
  controller.abort();
  await done;
  assert.ok(seen.some((f) => f.needsYou.length > 0), "the new task appeared in the feed");
  assert.ok(took < 1500, `appeared in ${took} ms`);
  assert.equal(seen.filter((f) => f.pings.length > 0).length >= 1, true);
});

test("dismiss hides an item from the feed and changes nothing else about the task", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-feed-dismiss-"));
  const store = createLocalStore(root, { now: () => NOW });
  const { task: t } = await store.addTask({ from: "claude", to: "codex", goal: "Review", origin: "human_typed", idempotencyKey: "d" });
  const identity = await store.issueIdentity("codex", "codex", S1);
  await store.setDelivery(t.id, { state: "queued", threadId: S1 });
  await store.markDelivered([t.id], S1);
  assert.equal((await store.recordTaskResult(identity.token, t.id, "Reviewed: fine.", { status: "completed", remainingWork: [] })).ok, true);
  await feedPass(root, { now: () => NOW }, {});
  assert.equal((JSON.parse(readFileSync(join(root, "feed.json"), "utf8")) as Feed).needsYou.length, 1);
  assert.equal(await store.dismiss([t.id]), 1);
  assert.equal(await store.dismiss([t.id]), 0, "dismissing twice is harmless");
  await feedPass(root, { now: () => NOW }, {});
  assert.equal((JSON.parse(readFileSync(join(root, "feed.json"), "utf8")) as Feed).needsYou.length, 0);
  assert.equal(store.getTask(t.id)?.approval, "not_needed");
  assert.equal(store.getTask(t.id)?.delivery?.state, "done");
  assert.equal(store.getTask(t.id)?.resultSummary, "Reviewed: fine.");
});

test("only one feed watcher may run: a live holder blocks a second, a dead one is taken over, release frees it", async () => {
  const { acquireFeedLock } = await import("@/lib/native/feed-writer");
  const root = mkdtempSync(join(tmpdir(), "m9r-lock-"));
  const release = acquireFeedLock(root, process.pid);
  assert.ok(release);
  assert.equal(acquireFeedLock(root, process.pid), null, "two watchers in one process cannot both acquire ownership");
  assert.equal(acquireFeedLock(root, process.pid + 1), null, "a live holder blocks another writer");
  release?.();
  const again = acquireFeedLock(root, process.pid + 1);
  assert.ok(again, "released lock can be taken");
  again?.();
  writeFileSync(join(root, "feed.lock"), "999999999");
  assert.ok(acquireFeedLock(root, process.pid), "a lock left by a dead process is taken over");
});

test("a failed refresh cannot keep reporting the previous working probe", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-feed-refresh-"));
  const store = createLocalStore(root);
  try { await store.registerEndpoint({ provider: "codex", sessionId: S1, cwd: "C:/p" }); }
  finally { store.close(); }
  const controller = new AbortController();
  const seen: Feed[] = [];
  let refreshes = 0;
  const timeout = setTimeout(() => controller.abort(), 1000);
  try {
    await runFeed({ root, watch: true, probeEveryMs: 20, signal: controller.signal,
      deps: { now: () => NOW, claudeSessions: () => { if (++refreshes > 1) throw new Error("probe unavailable"); return []; },
        liveness: async () => ({ [S1]: "live" as const }), readRolloutTail: () => JSON.stringify({ payload: { type: "task_started" } }) },
      onWrite: (feed) => { seen.push(feed); if (seen.length > 1) controller.abort(); },
    });
    assert.equal(seen[0]?.agents.find((agent) => agent.handle === "codex")?.state, "open_working");
    assert.notEqual(seen.at(-1)?.agents.find((agent) => agent.handle === "codex")?.state, "open_working");
    assert.ok(seen.length > 1);
  } finally { clearTimeout(timeout); rmSync(root, { recursive: true, force: true }); }
});

test("an answer already shown to the agent that asked leaves the pill after ten minutes; one never shown stays for hours", () => {
  const answered = (id: string, over: Partial<Task> = {}) => task({ id, resultSummary: "done", createdAt: "2026-09-20T09:00:00Z", ...over });
  const f = buildFeed(input({ tasks: [
    answered("T1", { resultShownAt: "2026-09-20T11:55:00Z" }),
    answered("T2", { resultShownAt: "2026-09-20T11:30:00Z" }),
    answered("T3"),
  ] }), null);
  assert.deepEqual(f.needsYou.map((n) => n.taskId).sort(), ["T1", "T3"]);
});

test("Claude Code sessions come from Claude's own registry: open ones show as open, busy as working, the working folder leads", async () => {
  const { readClaudeSessions } = await import("../src/lib/native/claude-registry");
  const dir = mkdtempSync(join(tmpdir(), "m9r-claude-reg-"));
  const write = (name: string, body: unknown) => writeFileSync(join(dir, name), typeof body === "string" ? body : JSON.stringify(body));
  write("100.json", { pid: 100, sessionId: "aaaa1111-0000-4000-8000-000000000001", cwd: "C:/demo", status: "busy", updatedAt: 1790000000000, messagingSocketPath: "SHOULD-NEVER-BE-USED" });
  write("200.json", { pid: 200, sessionId: "aaaa1111-0000-4000-8000-000000000002", cwd: "C:/other", status: "idle" });
  write("300.json", { pid: 300, sessionId: "aaaa1111-0000-4000-8000-000000000003", cwd: "C:/dead", status: "idle" });
  write("400.json", "{not json");
  write("100.deadbeef.key", "SECRET-DO-NOT-READ");
  const open = readClaudeSessions(dir, (pid) => pid !== 300);
  assert.deepEqual(open.map((s) => [s.pid, s.status]), [[100, "busy"], [200, "idle"]]);
  assert.equal(JSON.stringify(open).includes("SHOULD-NEVER-BE-USED"), false);
  assert.equal(JSON.stringify(open).includes("SECRET"), false);

  const root = mkdtempSync(join(tmpdir(), "m9r-claude-feed-"));
  const store = createLocalStore(root);
  await store.registerEndpoint({ provider: "claude-code", sessionId: "old-hook-session", cwd: "C:/old" });
  const feed = await feedPass(root, { now: () => NOW, claudeSessions: () => open, liveness: async () => ({}) }, {}).then(() => null);
  void feed;
  const built = buildFeed(input({
    endpoints: [{ handle: "claude", provider: "claude-code", lastSeenAt: NOW.toISOString() }],
    sessions: open.map((s) => ({ handle: "claude", provider: "claude-code", sessionId: s.sessionId, cwd: s.cwd, firstSeenAt: NOW.toISOString(), lastSeenAt: NOW.toISOString() })),
    probes: Object.fromEntries(open.map((s) => [s.sessionId, probe("live", s.status === "busy" ? "working" : "idle")])),
  }), null);
  const claude = built.agents.find((a) => a.handle === "claude");
  assert.equal(claude?.state, "open_working");
  assert.equal(claude?.sessions[0].cwd, "C:/demo", "the working session's folder is shown first");
});

test("delivery is distinguished from provider activity; queued and waiting tasks do not claim a live turn", () => {
  const f = buildFeed(input({ tasks: [
    task({ id: "T1", createdAt: "2026-09-20T11:59:00Z", delivery: { state: "queued", attempts: 1, threadId: S1, queuedAt: "2026-09-20T11:59:02Z" } }),
    task({ id: "T2", from: "codex", to: "claude", createdAt: "2026-09-20T11:59:10Z" }),
    task({ id: "T3", from: "codex", to: "claude", createdAt: "2026-09-20T11:59:20Z", deliveredAt: "2026-09-20T11:59:30Z" }),
    task({ id: "T4", createdAt: "2026-09-20T11:50:00Z", resultSummary: "done" }),
    task({ id: "T5", createdAt: "2026-09-20T11:59:40Z", delivery: { state: "failed", attempts: 1, error: "no session" } }),
    task({ id: "T6", createdAt: "2026-09-20T08:00:00Z" }),
  ] }), null);
  assert.deepEqual(f.inProgress.map((p) => [p.taskId, p.state]), [["T3", "waiting_prompt"], ["T2", "waiting_prompt"], ["T1", "queued"]]);
});

test("an unconfirmed OpenCode delivery ages into an explicit uncertain state and is never shown as active work", () => {
  const f = buildFeed(input({
    now: new Date("2026-09-20T12:02:00Z"),
    tasks: [task({ id: "T8", createdAt: "2026-09-20T12:00:00Z", delivery: {
      state: "sending", attempts: 1, threadId: "opencode-session", claimedAt: "2026-09-20T12:00:30Z",
    } })],
  }), null);
  assert.deepEqual(f.inProgress, []);
  const uncertain = f.needsYou.find((item) => item.taskId === "T8");
  assert.equal(uncertain?.kind, "delivery_uncertain");
  if (uncertain?.kind === "delivery_uncertain") assert.match(uncertain.reason, /will not resend/i);
});

test("delivery uncertainty stays in task state and is not replayed into the live recent feed", () => {
  const f = buildFeed(input({ events: [
    { kind: "task.delivery_uncertain", taskId: "T23", handle: "codex", at: "2026-09-20T11:59:00Z", text: "T23 delivery to @codex could not be confirmed; it will not be resent automatically" },
    { kind: "task.created", taskId: "T24", handle: "codex", at: "2026-09-20T11:59:01Z", text: "T24 created" },
  ] }), null);
  assert.equal(f.recent.some((item) => item.taskId === "T23"), false);
  assert.equal(f.recent[0]?.taskId, "T24");
});

test("retired task history never re-enters the live feed", () => {
  const f = buildFeed(input({
    tasks: [task({
      id: "T37",
      retiredAt: "2026-09-20T11:59:00Z",
      approval: "pending",
      delivery: { state: "sending", attempts: 1, claimedAt: "2026-09-20T11:59:30Z" },
    })],
    pendingIds: new Set(["T37"]),
    events: [{ kind: "task.created", taskId: "T37", handle: "codex", at: "2026-09-20T11:59:00Z", text: "old task" }],
  }), null);
  assert.equal(f.needsYou.some((item) => item.taskId === "T37"), false);
  assert.equal(f.inProgress.some((item) => item.taskId === "T37"), false);
  assert.equal(f.recent.some((item) => item.taskId === "T37"), false);
});
