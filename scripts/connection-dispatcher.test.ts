import assert from "node:assert/strict";
import test from "node:test";
import { createConnectionDispatcher } from "@/lib/native/connection-dispatcher";

test("one reservation per connection; contention is busy, never an error", () => {
  const dispatcher = createConnectionDispatcher<{ taskId: string }>();
  const first = dispatcher.reserve("c1", "pump");
  assert.ok(first);
  assert.equal(dispatcher.state("c1"), "reserving");
  assert.equal(dispatcher.reserve("c1", "bridge"), undefined, "the losing source is told busy");
  assert.ok(dispatcher.reserve("c2", "bridge"), "other connections are independent");
  first.release();
  first.release(); // idempotent
  assert.equal(dispatcher.state("c1"), "idle");
  assert.ok(dispatcher.reserve("c1", "bridge"));
});

test("states: idle -> reserving -> running -> pausing -> paused, and running/pausing block new reservations", async () => {
  const idle: string[] = [];
  const dispatcher = createConnectionDispatcher<{ taskId: string }>({ onIdle: (id) => idle.push(id) });
  const reservation = dispatcher.reserve("c1", "pump")!;
  dispatcher.running.set("c1", { taskId: "T1" });
  reservation.release();
  assert.equal(dispatcher.state("c1"), "running");
  assert.deepEqual(idle, [], "no idle notification while a turn is running");
  assert.equal(dispatcher.reserve("c1", "deliver"), undefined);
  dispatcher.pausing.set("c1", Promise.resolve(true));
  assert.equal(dispatcher.state("c1"), "pausing");
  dispatcher.running.delete("c1");
  dispatcher.pausing.delete("c1");
  dispatcher.paused.add("c1");
  assert.equal(dispatcher.state("c1"), "paused");
  assert.equal(dispatcher.busy("c1"), false, "paused is gated by callers' pause checks, not by busy()");
});

test("a released reservation on an idle connection wakes the queue exactly once", () => {
  const idle: string[] = [];
  const dispatcher = createConnectionDispatcher<unknown>({ onIdle: (id) => idle.push(id) });
  dispatcher.reserve("c1", "startup")!.release();
  assert.deepEqual(idle, ["c1"]);
});
