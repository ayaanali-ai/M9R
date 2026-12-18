import assert from "node:assert/strict";
import test from "node:test";
import { preDispatchRetry, recoveryDecision } from "../src/lib/native/computer-use-recovery";
import { selectActionDelivery } from "../src/lib/native/multiplayer-action-policy";
import { computerUseLatencySummary, recordComputerUseLatency, computerUseLatencySnapshot } from "../src/lib/native/computer-use-latency";
import { createWebBroker } from "../src/lib/native/web-broker-core";
import { desktopWindowMutationTarget } from "../src/lib/native/multiplayer-dispatch-fence";

test("recovery advice never replays dispatched, ambiguous or policy-blocked inputs", () => {
  for (const code of ["foreground-lease","target-identity","background-unavailable","driver-refused"]) {
    for (const status of ["unknown","dispatched"]) {
      assert.equal(recoveryDecision(code,status).decision,"fail_fast_and_report");
      assert.equal(recoveryDecision(code,status).retriesLeft,0);
    }
  }
  assert.equal(recoveryDecision("foreground-lease","not-dispatched").decision,"retry_once_transient");
  assert.equal(recoveryDecision("target-identity","not-dispatched").decision,"re_observe_and_replan");
  assert.equal(recoveryDecision("background-unavailable","not-dispatched").decision,"fallback_path");
  assert.equal(recoveryDecision("foreground-approval","not-dispatched").next,"await_approval");
  assert.equal(recoveryDecision("task-canceled","not-dispatched").decision,"fail_fast_and_report");
});

test("pre-dispatch refusals preserve a safe way to continue work", () => {
  assert.equal(preDispatchRetry("foreground-lease"), "wait", "a temporary foreground lease is a resource wait");
  for (const code of ["background-unavailable", "target-identity", "stale-observation", "overlay-not-visible", "unsupported-target-action", "unknown-gate"]) {
    assert.equal(preDispatchRetry(code), "refresh-target", code);
  }
  assert.equal(preDispatchRetry("operation-receipt-unavailable"), "same-operation-id");
  assert.equal(preDispatchRetry("mutation-lease"), "wait");
  assert.equal(preDispatchRetry("mutation-operation-conflict"), "new-operation-id");
  assert.equal(preDispatchRetry("task-canceled"), "never");
});

test("an explicit background boundary defeats a foreground grant", () => {
  const result = selectActionDelivery({ target: { capabilities: ["input.shared-os"] }, requested: "background",
    requiresPhysicalInput: true, targetVisible: true, allowForegroundEscalation: true, ownerLeaseValid: true });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, "background-unavailable");
});

test("latency budgets retain bounded internal measurements independently of delivery", () => {
  for (let i = 0; i < 300; i++) recordComputerUseLatency({ timingsMs: { totalMs: 5_001, actionMs: 20 }, priorReceiptFound: false });
  const snapshot = computerUseLatencySnapshot();
  assert.equal(snapshot.length, 256);
  assert.deepEqual(snapshot[0]?.exceeded, ["totalMs"]);
  snapshot[0]!.timingsMs.totalMs = 0;
  assert.equal(computerUseLatencySnapshot()[0]?.timingsMs.totalMs, 5_001);
  const summary = computerUseLatencySummary();
  assert.equal(summary.sampleCount, 256);
  assert.deepEqual(summary.phases.totalMs, { count: 256, avgMs: 5_001, maxMs: 5_001, budgetMs: 5_000, exceededCount: 256 });
});

test("only trusted browser delivery receipts can certify a pre-dispatch refusal", async () => {
  for (const trusted of [false, true]) {
    let commandId = "";
    const broker = createWebBroker({ trustDeliveryReceipts: trusted, send: (raw) => {
      const message = raw as { type: string; id: string };
      if (message.type === "command") commandId = message.id;
      return true;
    } });
    const pending = broker.submit({ agent: "codex", provider: "codex", sessionId: "s1", tab: "one", action: "click", selector: "#button" });
    broker.onExtensionMessage({ type: "result", id: commandId, ok: false, error: "Stale exact tab", dispatchState: "not-dispatched" });
    const response = await pending;
    assert.equal(response.dispatchState, trusted ? "not-dispatched" : undefined);
  }
});

test("recycled process/window numbers create a distinct mutation surface", () => {
  const first = desktopWindowMutationTarget({ pid: 42, windowId: "100", processGeneration: "0000000000000001" });
  const second = desktopWindowMutationTarget({ pid: 42, windowId: "100", processGeneration: "0000000000000002" });
  assert.notEqual(first.surfaceId, second.surfaceId);
  assert.notEqual(first.windowRef, second.windowRef);
});
