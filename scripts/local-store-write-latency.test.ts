// Routine owner and agent writes must cost what they change, not the size of the whole history.
// The fixture matches the audited live store: 862 tasks (~4 MB), 716 identities and 224 conversation turns.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createLocalStore, freezeSnapshot, type StoreState } from "@/lib/native/local-store";
import { taskRowDelta } from "@/lib/native/local-store-task-rows";
import { committedView, draftOf, finishDraft, retainIn } from "@/lib/native/state-draft";
import { createWorkerLocalStore } from "@/lib/native/local-store-worker";
import { bundleLocalStoreWorker } from "./local-store-worker-bundle.mjs";
import { createBrokerLocalStore } from "./broker-local-store";

const at = new Date(Date.now() - 60_000).toISOString();
function liveShapedState(): string {
  const tasks = Array.from({ length: 862 }, (_, index) => ({
    id: `T${index + 1}`, seq: index + 1, from: "you", to: index % 2 ? "claude" : "codex", goal: `Goal ${index} ` + "g".repeat(540),
    goalTruncated: false, pointers: [], origin: "human_typed", approval: "not_needed", replyDepth: 0, createdAt: at,
    logicalContext: { workId: `work-${index}`, planRevision: 1, state: "active", control: "new-task", originalObjective: "o".repeat(500), latestInstruction: "o".repeat(500), priorOutcome: "p".repeat(500) },
    receipt: { state: "completed", attempt: 1, updatedAt: at, source: "provider-event", history: Array.from({ length: 8 }, () => ({ state: "started", at, attempt: 1, source: "provider-event", basis: "observed", sessionId: `session-${index}` })) },
    answerPushedAt: at, completion: { status: "completed", summary: "c".repeat(350) }, deliveredAt: at, resultSummary: "s".repeat(900), resultAt: at,
    stageTiming: Array.from({ length: 12 }, () => ({ phase: "action", startedAt: at, endedAt: at, durationMs: 1, status: "ok" })),
  }));
  const identities = Array.from({ length: 716 }, (_, index) => ({ token: `fixture-${index}-` + "0".repeat(40), handle: index % 2 ? "claude" : "codex",
    provider: "codex", sessionId: `session-${index}`, issuedAt: at, revokedAt: at }));
  const ownerConversationTurns = Array.from({ length: 224 }, (_, index) => ({ id: `conversation-${index}`, handle: "codex", fingerprint: "f".repeat(64), state: "completed", createdAt: at, updatedAt: at }));
  return JSON.stringify({ version: 1, nextTaskNo: 863, tasks, identities, ownerConversationTurns });
}

const middle = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

test("the shared store configures WAL, NORMAL and a five-second contention budget", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "m9r-pragmas-"));
  const exec = t.mock.method(DatabaseSync.prototype, "exec");
  const store = createLocalStore(root);
  try {
    await store.addTask({ from: "you", to: "codex", goal: "Check", origin: "human_typed", idempotencyKey: "check" });
    const sql = exec.mock.calls.map(call => call.arguments[0]);
    for (const pragma of ["journal_mode = WAL", "synchronous = NORMAL", "busy_timeout = 5000", "busy_timeout = 0"])
      assert.ok(sql.includes("PRAGMA " + pragma), pragma);
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// Measured 3-9 ms alone (135-319 ms when every write re-encoded all history). The limit leaves room for a busy machine.
test("routine writes on a live-sized store stay far below the old whole-history cost", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "m9r-write-latency-"));
  writeFileSync(join(root, "state.json"), liveShapedState());
  const store = await createWorkerLocalStore(root, { workerSource: bundleLocalStoreWorker() });
  try {
    const { task } = await store.addTask({ from: "you", to: "codex", goal: "Measure writes", origin: "human_typed", idempotencyKey: "measure" });
    const samples: Record<string, number[]> = {};
    // Same fixture, separate file. Measure just the legacy full JSON round trip and SQLite write.
    const baseline = new DatabaseSync(join(root, "baseline.db"));
    try {
      baseline.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE kv(value TEXT)");
      const payload = liveShapedState();
      baseline.prepare("INSERT INTO kv VALUES (?)").run(payload);
      const read = baseline.prepare("SELECT value FROM kv");
      const write = baseline.prepare("UPDATE kv SET value=?");
      samples.fullJson = Array.from({ length: 10 }, (_, i) => {
        const start = performance.now();
        const state = JSON.parse(String(read.get()!.value));
        state.tasks[0].delivery = { state: "queued", attempts: i };
        write.run(JSON.stringify(state));
        return performance.now() - start;
      });
      t.diagnostic("legacy bytes " + Buffer.byteLength(payload));
    } finally { baseline.close(); }
    const time = async (name: string, run: () => Promise<unknown>) => {
      const started = performance.now();
      await run();
      (samples[name] ??= []).push(performance.now() - started);
    };
    for (let i = 0; i < 25; i++) {
      const id = `conversation-new-${i}`;
      await time("addOwnerConversationTurn", () => store.addOwnerConversationTurn({ id, handle: "codex", fingerprint: "f".repeat(64) }));
      await time("setOwnerConversationTurn", () => store.setOwnerConversationTurn(id, "completed"));
      await time("setDelivery", () => store.setDelivery(task.id, { state: i % 2 ? "sending" : "queued", attempts: i + 1, submittedAt: at }));
      await time("addTask", () => store.addTask({ from: "you", to: "claude", goal: `New ${i}`, origin: "human_typed", idempotencyKey: `new-${i}` }));
    }
    const medians = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, Number(middle(values).toFixed(1))]));
    t.diagnostic("median ms " + JSON.stringify(medians));
    t.diagnostic("slowest ms " + JSON.stringify(Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, Number(Math.max(...values).toFixed(1))]))));
    for (const [name, value] of Object.entries(medians)) if (name !== "fullJson") assert.ok(value < 50, `${name} took ${value} ms`);
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker survives a 650ms writer lock while the broker timer runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-wait-"));
  const store = await createBrokerLocalStore(root);
  try {
    const db = new DatabaseSync(join(root, "state.db"));
    try {
      db.exec("BEGIN IMMEDIATE");
      const start = performance.now();
      const release = new Promise<number>(resolve => setTimeout(() => {
        db.exec("ROLLBACK");
        resolve(performance.now() - start);
      }, 650));
      const result = store.addTask({ from: "you", to: "codex", goal: "Lock", origin: "human_typed", idempotencyKey: "lock" })
        .then(() => "written", (error: unknown) => String(error));
      assert.ok(await release < 2000);
      assert.equal(await result, "written");
    } finally { db.close(); }
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a task update leaves the base record alone, survives reopening and rolls back whole", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-task-rows-"));
  writeFileSync(join(root, "state.json"), liveShapedState());
  let store = await createWorkerLocalStore(root, { workerSource: bundleLocalStoreWorker() });
  try {
    const { task: { id } } = await store.addTask({ from: "you", to: "codex", goal: "Open", origin: "human_typed", idempotencyKey: "open" });
    await store.setDelivery(id, { state: "queued", attempts: 6 });
    const db = new DatabaseSync(join(root, "state.db"));
    try {
      const base = () => JSON.parse(String(db.prepare("SELECT value FROM kv WHERE id = 1").get()!.value)) as { version: number; tasks: unknown };
      assert.equal(base().version, 2);
      assert.equal(base().tasks, null, "an older runtime rejects a missing task list instead of reading it as empty");
      db.exec("CREATE TRIGGER no_base BEFORE UPDATE ON kv BEGIN SELECT RAISE(ABORT, 'base rewrite'); END");
      await store.setDelivery(id, { state: "queued", attempts: 7 });
      db.exec("DROP TRIGGER no_base; CREATE TRIGGER no_task BEFORE UPDATE ON task_rows BEGIN SELECT RAISE(ABORT, 'task rewrite'); END");
      await store.addOwnerConversationTurn({ id: "conversation-only", handle: "codex", fingerprint: "f".repeat(64) });
      await assert.rejects(store.setDelivery(id, { state: "queued", attempts: 8 }), /task rewrite/);
      db.exec("DROP TRIGGER no_task");
    } finally { db.close(); }
    const plain = () => JSON.parse(JSON.stringify(store.snapshot())) as unknown;
    const before = plain();
    await store.close();
    store = await createWorkerLocalStore(root, { workerSource: bundleLocalStoreWorker() });
    assert.deepEqual(plain(), before);
    assert.equal(store.getTask(id)?.delivery?.attempts, 7, "the failed write rolled back");
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("dropping old rows does not send the remaining rows to the reader again", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-task-prune-"));
  const state = JSON.parse(liveShapedState()) as StoreState;
  const old = new Date(Date.now() - 30 * 24 * 3_600_000).toISOString();
  for (const index of [0, 5, 400]) Object.assign(state.tasks[index]!, { createdAt: old });
  writeFileSync(join(root, "state.json"), JSON.stringify(state));
  const store = await createWorkerLocalStore(root, { workerSource: bundleLocalStoreWorker() });
  try {
    const kept = store.getTask("T862");
    await store.addTask({ from: "you", to: "codex", goal: "Prune", origin: "human_typed", idempotencyKey: "prune" });
    assert.equal(store.getTask("T1"), undefined);
    assert.equal(store.snapshot().tasks.length, 860);
    assert.deepEqual(store.snapshot().tasks.slice(-2).map((task) => task.id), ["T862", "T863"]);
    assert.equal(store.getTask("T862"), kept, "an unchanged task keeps its identity in the reader");
    const reader = createLocalStore(root);
    try { assert.deepEqual(reader.snapshot().tasks, store.snapshot().tasks); } finally { reader.close(); }
  } finally {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a draft matches a full clone and keeps untouched objects by identity", () => {
  const base = { list: [{ id: "a", nested: { n: 1 }, tags: ["x"] }, { id: "b", nested: { n: 2 }, tags: [] as string[] }, { id: "c", nested: { n: 3 }, tags: ["z"] }], map: { one: { v: 1 } } as Record<string, { v: number }>, count: 1 };
  type State = typeof base;
  freezeSnapshot(base);
  const edits: ((s: State) => unknown)[] = [
    (s) => { s.list.find((row) => row.id === "b")!.nested.n = 9; },
    (s) => { s.list = s.list.filter((row) => row.id !== "a"); },
    (s) => { s.list.splice(1, 1); s.list.push({ id: "d", nested: s.list[0]!.nested, tags: [] }); },
    (s) => { delete s.map.one; s.map.two = { v: 2 }; },
    (s) => { s.list.sort((a, b) => b.nested.n - a.nested.n); s.list[0]!.tags.push("new"); },
    (s) => { s.list[2] = { ...s.list[2]!, id: "e" }; s.list.length = 3; s.count++; },
    (s) => s.list.map((row) => ({ row, tags: [...row.tags] })),
  ];
  for (const edit of edits) {
    const clone = structuredClone(base), draft = draftOf(base);
    const expected = edit(clone);
    const actual = edit(draft);
    assert.deepEqual(finishDraft(actual), expected);
    assert.deepEqual(finishDraft(draft), clone);
  }
  assert.equal(finishDraft(draftOf(base)), base);
  const draft = draftOf(base);
  for (const row of draft.list) void row.nested.n;
  draft.count = 2;
  assert.equal(finishDraft(draft).list, base.list);
  const same = draftOf(base);
  same.count = 1;
  assert.equal(finishDraft(same), base);
});

test("a changed task order rewrites every row, because row order is task order", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ id })) as unknown as StoreState["tasks"];
  assert.deepEqual([...taskRowDelta([a!, b!], [b!, c!], true).rows], [["c", '{"id":"c"}'], ["a", null]]);
  const moved = taskRowDelta([a!, b!], [b!, a!], true);
  assert.equal(moved.replace, true);
  assert.deepEqual([...moved.rows.keys()], ["b", "a"]);
  assert.throws(() => taskRowDelta([a!], [a!, a!], true), /duplicate task IDs/);
});

test("read-only scans use committed rows, and a list that loses a row still yields editable drafts", () => {
  const base = { rows: [{ id: "a", n: 1 }, { id: "b", n: 2 }, { id: "c", n: 3 }] };
  freezeSnapshot(base);
  const draft = draftOf(base);
  assert.equal(committedView(draft.rows), base.rows);
  assert.equal(retainIn(draft.rows, (rows) => rows.filter(() => true)), draft.rows, "an unchanged list is left alone");
  draft.rows = retainIn(draft.rows, (rows) => rows.filter((row) => row.id !== "b"));
  draft.rows[1]!.n = 9;
  assert.equal(committedView(draft.rows), draft.rows, "an edited list is read as edited");
  const next = finishDraft(draft);
  assert.deepEqual(next, { rows: [{ id: "a", n: 1 }, { id: "c", n: 9 }] });
  assert.equal(next.rows[0], base.rows[0]);
  assert.equal(base.rows[2]!.n, 3);
  const edited = draftOf(base);
  edited.rows[0]!.n = 5;
  assert.equal(committedView(edited.rows)[0]!.n, 5);
});
