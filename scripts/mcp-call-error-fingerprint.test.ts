import assert from "node:assert/strict";
import test from "node:test";
import { markMcpBrokerRequest, markMcpBrokerResponse, phaseSplit, traceMcpCall } from "../src/lib/native/computer-use-latency";

// Section 3B-2: the observe tool-error rate could not be root-caused from mcp-calls.log because a failing call recorded only its
// byte size. Two different messages of the same size are indistinguishable, and the size alone cannot name the throw site. The
// log must stay free of message text (privacy contract), so a failing call records a stable fingerprint of its message instead.

async function logged(error: string): Promise<Record<string, unknown>> {
  const lines: string[] = [];
  const body = { error };
  await traceMcpCall("m9r_computer_observe", {}, async () => ({
    content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body, isError: true,
  }), (line) => lines.push(line));
  assert.equal(lines.length, 1);
  return JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{"))) as Record<string, unknown>;
}

test("a tool-error call records a stable message fingerprint but never the message text", async () => {
  const a = await logged("Attach or launch the exact app with m9r_stage_app and pass its current appWindowHandle.");
  const again = await logged("Attach or launch the exact app with m9r_stage_app and pass its current appWindowHandle.");
  const other = await logged("The desktop broker returned invalid capture dimensions.");
  assert.match(String(a.errorFingerprint), /^[0-9a-f]{8}$/);
  assert.equal(a.errorFingerprint, again.errorFingerprint, "the same message always yields the same fingerprint");
  assert.notEqual(a.errorFingerprint, other.errorFingerprint, "different messages are distinguishable");
  assert.equal(JSON.stringify(a).includes("Attach or launch"), false, "no message text reaches the log");
});

test("ids and counts inside a message do not split one failure into many fingerprints", async () => {
  const one = await logged("Stage preview-agent-0123456789abcdef0123 has 3 popups.");
  const two = await logged("Stage preview-agent-fedcba9876543210fedc has 7 popups.");
  assert.match(String(one.errorFingerprint), /^[0-9a-f]{8}$/);
  assert.equal(one.errorFingerprint, two.errorFingerprint);
});

test("a successful call carries no fingerprint", async () => {
  const lines: string[] = [];
  await traceMcpCall("m9r_computer_observe", {}, async () => ({ content: [{ type: "text", text: "{}" }], structuredContent: {} }), (l) => lines.push(l));
  assert.equal("errorFingerprint" in JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{"))), false);
});

test("Section 6-1: a call that reached the broker records its pre-broker, broker and post-broker split (numbers only)", async () => {
  const lines: string[] = [];
  await traceMcpCall("m9r_computer_observe", {}, async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    markMcpBrokerRequest();
    await new Promise((resolve) => setTimeout(resolve, 15));
    markMcpBrokerResponse();
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { content: [{ type: "text", text: "{}" }], structuredContent: {} };
  }, (line) => lines.push(line));
  const record = JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{"))) as { preBrokerMs: number; brokerMs: number; postBrokerMs: number };
  assert.ok(record.preBrokerMs >= 10 && record.brokerMs >= 10 && record.postBrokerMs >= 10, JSON.stringify(record));
});

test("Section 6-1: a call that never reached the broker carries no split, and the split helper tolerates missing stamps", () => {
  assert.deepEqual(phaseSplit(new Date().toISOString(), undefined, undefined), {});
  const base = Date.parse("2026-12-12T00:00:00.000Z");
  const split = phaseSplit(new Date(base).toISOString(), new Date(base + 1_300).toISOString(), new Date(base + 2_000).toISOString());
  assert.equal(split.preBrokerMs, 1_300);
  assert.equal(split.brokerMs, 700);
});
