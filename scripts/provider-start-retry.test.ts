import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore } from "../src/lib/native/local-store";
import { createManagedProviderOwner } from "../src/lib/native/managed-provider-owner";
import { createOpenCodeManagedProviderConnection } from "../src/lib/native/managed-provider-adapters";
import { createWebUiBridge } from "../src/lib/native/web-ui-bridge";
import { fromUiState } from "../pill/src/shells/convert";

const LIVE_ERROR = "Internal error: Internal service failure";

/** The real owner, supervisor, OpenCode connection and pill bridge; only the external OpenCode process is replaced. */
function harness(outcomes: Array<string | undefined>) {
  const root = mkdtempSync(join(tmpdir(), "m9r-provider-start-"));
  const store = createLocalStore(root);
  const logged: string[] = [];
  let launches = 0, closes = 0;
  const ui = createWebUiBridge({});
  const owner = createManagedProviderOwner({
    agents: [{ handle: "opencode", provider: "opencode", folder: root }], storeRoot: root, repoRoot: root, brokerPort: 0,
    store, env: {}, onEvent: ui.onSessionEvent,
    startRetryDelaysMs: [20, 20], onProviderStart: (line) => { logged.push(line); },
    createConnection: (profile) => createOpenCodeManagedProviderConnection({
      profile, missionId: "start-retry", exe: "unused", environment: {},
      runtimeFactory: () => {
        const failure = outcomes[Math.min(launches, outcomes.length - 1)];
        launches += 1;
        return { alive: () => true, close: () => { closes += 1; }, cancelTurn: async () => undefined,
          ready: async () => { if (failure) throw new Error(failure); return { sessionId: "ses_start_retry" }; },
          prompt: async function* () { /* never prompted */ } };
      },
    } as Parameters<typeof createOpenCodeManagedProviderConnection>[0]),
  });
  ui.attachSessions(owner);
  return { owner, ui, logged, launches: () => launches, closes: () => closes,
    status: () => owner.snapshot()[0]!.status,
    async done() { await owner.shutdown(); ui.close(); store.close(); rmSync(root, { recursive: true, force: true }); } };
}
const settle = async (ready: () => boolean) => { for (let i = 0; i < 200 && !ready(); i++) await new Promise((resolve) => setTimeout(resolve, 10)); };

test("a provider whose service was too slow at first start is started again, without a notch message", async () => {
  const h = harness([LIVE_ERROR, undefined]);
  try {
    const started = await h.owner.start();
    assert.equal(started.failures[0]?.error, `OpenCode internal: ${LIVE_ERROR}`, "the broker still logs the first failure");
    await settle(() => h.status() === "idle");
    assert.equal(h.status(), "idle", "OpenCode connects without the owner doing anything");
    assert.equal(h.launches(), 2);
    assert.equal(h.closes(), 1, "the failed process is closed before another starts");
    assert.match(h.logged.join("\n"), /@opencode started on retry 1/);
    assert.deepEqual(h.ui.snapshot().thread, []);
  } finally { await h.done(); }
});

test("a provider that never starts is tried a bounded number of times and is reported as status, never in the conversation", async () => {
  const h = harness([LIVE_ERROR]);
  try {
    await h.owner.start();
    await settle(() => h.launches() === 3 && h.status() === "failed");
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(h.launches(), 3);
    const state = h.ui.snapshot();
    assert.deepEqual(state.thread, []);
    assert.match(state.agents[0]!.doing, /Internal service failure/);
    const pill = fromUiState(state as Parameters<typeof fromUiState>[0]);
    assert.equal(pill.agents[0]!.state, "failed");
    assert.match(pill.agents[0]!.problem!, /Internal service failure/, "Settings says why");
    const { problem: _settingsOnly, ...shown } = pill.agents[0]!;
    assert.equal(JSON.stringify({ ...pill, agents: [shown] }).includes("service failure"), false, "the notch itself shows only a disconnected agent");
  } finally { await h.done(); }
});

test("a sign-in problem is not retried, and shutdown stops a pending retry", async () => {
  const signedOut = harness(["Authentication required: login required"]);
  try {
    await signedOut.owner.start();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(signedOut.launches(), 1);
  } finally { await signedOut.done(); }
  const closing = harness([LIVE_ERROR]);
  await closing.owner.start();
  await closing.done();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(closing.launches(), 1);
});
