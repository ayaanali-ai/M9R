import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {passiveRoomItem} from "../src/lib/native/teammate-delegation";
import test from "node:test";
import { createMultiplayerRuntime, sharedBroadcastRoot } from "../src/lib/native/multiplayer-runtime";
import { createMultiplayerInboxDelivery } from "../src/lib/native/multiplayer-inbox-delivery";
import { createLocalStore } from "../src/lib/native/local-store";
import { renderA2AConversation } from "../src/lib/native/inbox-core";
import { applyAgentMcpStoreMutation } from "../src/lib/native/web-broker-server";
import { createTaskContext } from "../src/lib/native/multiplayer-task-context";

/** Delivery now resolves asynchronously (local-store's addTask is async); poll the runtime's receipt until it settles past "pending". */
async function settledDelivery(runtime: ReturnType<typeof createMultiplayerRuntime>, messageId: string, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const receipt = runtime.deliveryFor(messageId);
    if (receipt && receipt.state !== "pending") return receipt;
    if (Date.now() > deadline) throw new Error(`delivery for ${messageId} did not settle in time (last state: ${receipt?.state})`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const roster = {
  runId: "run-runtime",
  agents: [
    { agentId: "agent-codex", branchId: "branch-codex", provider: "codex", handle: "codex" },
    { agentId: "agent-claude", branchId: "branch-claude", provider: "claude-code", handle: "claude" },
  ],
};

test("a teammate can send a bounded informational update without pretending it is delegated work", () => {
  const delivered: string[] = [];
  const runtime = createMultiplayerRuntime({ roster, delivery: message => { delivered.push(message.messageId); return { ok: true, taskId: "T9" }; } });
  const sent = runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: "shared-work", kind: "update",
    summary: "I'm preparing the document; I'll tell you when it's ready.", progressKind: "observation", progressFingerprint: "preparing",
    idempotencyKey: "informational-update" });
  assert.ok(sent.ok);
  assert.equal(sent.message.kind, "update");
  assert.equal(sent.delivery.state, "held-no-progress");
  const reply = runtime.sendFromHandle("codex", "codex", { to: "claude", taskId: "shared-work", kind: "help-request",
    summary: "Which format should I use?", replyToMessageId: sent.message.messageId,
    progressKind: "observation", progressFingerprint: "question-about-format" });
  assert.ok(reply.ok, "an update can still receive a useful reply");
  assert.equal(reply.message.replyToMessageId, sent.message.messageId);
  assert.equal(delivered.length, 1);
  const retry = runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: "shared-work", kind: "update",
    summary: "I'm preparing the document; I'll tell you when it's ready.", progressKind: "observation", progressFingerprint: "preparing",
    idempotencyKey: "informational-update" });
  assert.ok(retry.ok && retry.duplicate);
  assert.equal(delivered.length, 1, "retry does not queue a second update");
});

test("informational updates retain the existing no-progress and recovery guards", () => {
  const delivered: string[] = [];
  const runtime = createMultiplayerRuntime({ roster, delivery: message => { delivered.push(message.messageId); return { ok: true, taskId: `T${delivered.length}` }; } });
  let parent: string | undefined;
  for (let index = 0; index < 3; index++) {
    const sent = runtime.sendFromHandle("codex", "codex", { to: "claude", taskId: "update-work", kind: "update",
      summary: `Still inspecting, update ${index}`, progressKind: "observation", progressFingerprint: "same-state",
      idempotencyKey: `update-${index}`, ...(parent ? { replyToMessageId: parent } : {}) });
    assert.ok(sent.ok);
    assert.equal(sent.delivery.state, "held-no-progress");
    parent = sent.message.messageId;
  }
  const changed = runtime.sendFromHandle("codex", "codex", { to: "claude", taskId: "update-work", kind: "update",
    summary: "The document is ready.", progressKind: "artifact-changed", progressFingerprint: "document-ready",
    idempotencyKey: "ready-update", replyToMessageId: parent });
  assert.ok(changed.ok);
  assert.equal(changed.delivery.state, "queued");
  assert.equal(delivered.length, 1);
});

test("both delivered broadcast recipients start one durable conversation without weakening root and reply guards", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-broadcast-conversation-"));
  const store = createLocalStore(root);
  try {
    const claudeIdentity = { handle: "claude", provider: "claude-code", sessionId: "claude-session" };
    const codexIdentity = { handle: "codex", provider: "codex", sessionId: "codex-session" };
    const claudeToken = (await store.issueIdentity(claudeIdentity.handle, claudeIdentity.provider, claudeIdentity.sessionId)).token;
    const codexToken = (await store.issueIdentity(codexIdentity.handle, codexIdentity.provider, codexIdentity.sessionId)).token;
    const claude = (await store.addTask({ from: "you", to: "claude", goal: "Work together", origin: "human_typed", broadcastId: "shared", idempotencyKey: "claude" })).task;
    const codex = (await store.addTask({ from: "you", to: "codex", goal: "Work together", origin: "human_typed", broadcastId: "shared", idempotencyKey: "codex" })).task;
    assert.equal(sharedBroadcastRoot(store.snapshot().tasks, claude.id, claudeIdentity, "codex"), undefined,
      "an undelivered owner task cannot be used to join a shared conversation");
    const alreadyClaimed = { ...claude, deliveredSession: claudeIdentity.sessionId,
      delivery: { state: "sending" as const, attempts: 1, correlation: "internal-context" as const,
        claimedAt: new Date().toISOString(), threadId: claudeIdentity.sessionId } };
    assert.equal(sharedBroadcastRoot([alreadyClaimed, codex], claude.id, claudeIdentity, "codex"), claude.id,
      "a managed provider may coordinate after the durable claim and before the queued acknowledgement");
    assert.equal(sharedBroadcastRoot([alreadyClaimed, codex], claude.id, { ...claudeIdentity, sessionId: "foreign" }, "codex"), undefined);
    await store.markDelivered([claude.id], claudeIdentity.sessionId);
    await store.markDelivered([codex.id], codexIdentity.sessionId);
    const room=[store.getTask(claude.id)!,store.getTask(codex.id)!,{...store.getTask(codex.id)!,id:"T3",to:"opencode",deliveredSession:"ref"}]
      .map(t=>({...t,broadcastId:undefined,ownerRequestId:"rps"}));
    for(const t of room)assert.ok(passiveRoomItem({...t,origin:"agent_initiated",from:"peer",replyToTaskId:"T4"},room));
    for(const [i,t] of room.entries())assert.equal(sharedBroadcastRoot(room,t.id,{handle:t.to,sessionId:t.deliveredSession!,provider:t.to},room[(i+1)%3].to),claude.id,"RPS room");
    const delivery = createMultiplayerInboxDelivery({ store, agents: roster.agents.map(agent => ({ handle: agent.handle!, agentId: agent.agentId })),
      sessionIdOf: handle => handle === "claude" ? claudeIdentity.sessionId : codexIdentity.sessionId });
    const makeRuntime = () => createMultiplayerRuntime({ roster, delivery,
      resolveSharedBroadcastRoot: (taskId, identity, recipient) => sharedBroadcastRoot(store.snapshot().tasks, taskId, identity, recipient),
      knownMessages: store.snapshot().tasks.flatMap(task => task.a2a?.wireMessage ? [task.a2a.wireMessage] : []),
      initialTaskContexts: store.listMultiplayerTaskContexts(), persistTaskContext: context => store.setMultiplayerTaskContext(context) });
    const firstInput = { to: "codex", taskId: claude.id, kind: "delegate" as const, summary: "Preparing the document",
      progressKind: "observation" as const, progressFingerprint: "preparing", idempotencyKey: "first" };
    const secondInput = { to: "claude", taskId: codex.id, kind: "surface-handoff" as const, summary: "Tell me when ready",
      progressKind: "observation" as const, progressFingerprint: "waiting", idempotencyKey: "second" };
    const runtime = makeRuntime();
    const sharedState = await Promise.all([
      applyAgentMcpStoreMutation(store, { action: "task_state", token: claudeToken, taskId: claude.id }, runtime),
      applyAgentMcpStoreMutation(store, { action: "task_state", token: codexToken, taskId: codex.id }, runtime),
    ]);
    assert.ok(sharedState.every((result) => result.status === 200));
    const savedContexts = store.listMultiplayerTaskContexts();
    assert.deepEqual(savedContexts.map((context) => context.taskId), [claude.id]);
    assert.deepEqual([...savedContexts[0]!.members].sort(), roster.agents.map((agent) => agent.agentId).sort());
    assert.equal(makeRuntime().readTaskContext(codexIdentity, codex.id).context?.taskId, claude.id);
    const throughBroker = (token: string, message: typeof firstInput | typeof secondInput) =>
      applyAgentMcpStoreMutation(store, { action: "a2a", token, ...message }, runtime);
    const firstResponse = await throughBroker(claudeToken, firstInput);
    const secondResponse = await throughBroker(codexToken, secondInput);
    assert.equal(firstResponse.status, 200);
    assert.equal(secondResponse.status, 200);
    const first = firstResponse.body as Extract<ReturnType<typeof runtime.send>, { ok: true }>;
    const second = secondResponse.body as Extract<ReturnType<typeof runtime.send>, { ok: true }>;
    assert.ok(first.ok && second.ok);
    assert.equal(first.message.conversationId, second.message.conversationId);
    assert.equal(first.message.taskId, claude.id);
    assert.equal(second.message.taskId, claude.id);
    const firstSettled = await settledDelivery(runtime, first.message.messageId);
    const secondSettled = await settledDelivery(runtime, second.message.messageId);
    assert.notEqual(firstSettled.taskId, secondSettled.taskId);
    const third = runtime.send(codexIdentity, { ...secondInput, summary: "Another unrelated root", idempotencyKey: "third" });
    assert.ok(third.ok);
    assert.equal(third.message.replyToMessageId, second.message.messageId, "follow-ups cannot reset the thread");
    assert.equal(third.message.replyDepth, second.message.replyDepth+1);
    await settledDelivery(runtime,third.message.messageId);
    const restarted = makeRuntime();
    const retry = restarted.send(codexIdentity, secondInput);
    assert.ok(retry.ok && retry.duplicate);
    assert.equal(retry.message.messageId, second.message.messageId);
    assert.equal(restarted.readTaskContext(codexIdentity, codex.id).context?.taskId, claude.id,
      "the second recipient can address shared state using its own assigned task ID");
    assert.equal(restarted.readTaskContext({ ...codexIdentity, sessionId: "foreign" }, codex.id).ok, false);
    assert.equal(restarted.claimWork(codexIdentity, { taskId: codex.id, assignmentId: "verify-doc", workKey: "verify-doc", summary: "Verify" }).ok, true);
    assert.equal(restarted.completeWork(claudeIdentity, claude.id, "verify-doc").ok, false,
      "sharing a conversation does not transfer ownership of another agent's assignment");
    assert.equal(restarted.completeWork(codexIdentity, codex.id, "verify-doc").ok, true);
    const reply = restarted.send(claudeIdentity, { to: "codex", taskId: claude.id, replyToMessageId: second.message.messageId,
      kind: "surface-handoff", summary: "Ready", progressKind: "artifact-changed", progressFingerprint: "ready" });
    assert.ok(reply.ok);
    assert.equal(reply.message.conversationId, first.message.conversationId);
    assert.equal(reply.message.replyToMessageId, second.message.messageId);
    assert.equal(sharedBroadcastRoot(store.snapshot().tasks, codex.id, { ...codexIdentity, sessionId: "foreign" }, "claude"), undefined);
    assert.equal(sharedBroadcastRoot(store.snapshot().tasks, codex.id, codexIdentity, "other"), undefined);
    const legacy = store.snapshot().tasks.map(task => task.a2a
      ? { ...task, a2a: { ...task.a2a, taskId: codex.id } } : task);
    assert.equal(sharedBroadcastRoot(legacy, codex.id, codexIdentity, "claude"), undefined,
      "a preexisting thread rooted at the other task is not silently migrated");
    const other = (await store.addTask({ from: "you", to: "claude", goal: "Unrelated work", origin: "human_typed",
      broadcastId: "other-broadcast", idempotencyKey: "unrelated" })).task;
    await store.markDelivered([other.id], claudeIdentity.sessionId);
    assert.equal(sharedBroadcastRoot(store.snapshot().tasks, other.id, claudeIdentity, "codex"), undefined,
      "an agent from another broadcast cannot be joined to this workflow");
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("owner runtime accepts one structured teammate message and invokes delivery once", async () => {
  const delivered: string[] = [];
  const runtime = createMultiplayerRuntime({ roster, now: () => 100 });
  runtime.setDelivery((message) => { delivered.push(message.messageId); return { ok: true, taskId: "T42" }; });
  const first = runtime.sendFromHandle("codex", "codex", {
    to: "claude", taskId: "task-1", summary: "Please verify the current page.", kind: "delegate",
    progressFingerprint: "page-1", progressKind: "observation", idempotencyKey: "handoff-1",
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.duplicate, false);
    assert.deepEqual(first.recipientAgentIds, ["agent-claude"]);
    assert.equal(first.delivery.state, "queued");
    assert.equal(first.delivery.taskId, "T42");
    assert.equal(runtime.snapshot().tasks[0]?.taskId, "task-1");
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(delivered.length, 1);
  const duplicate = runtime.sendFromHandle("codex", "codex", {
    to: "claude", taskId: "task-1", summary: "Please verify the current page.", kind: "delegate", idempotencyKey: "handoff-1",
    progressFingerprint: "page-1", progressKind: "observation",
  });
  assert.equal(duplicate.ok, true);
  if (duplicate.ok) assert.equal(duplicate.duplicate, true);
  assert.equal(delivered.length, 1);
});

test("task progress witnesses stop repeated no-progress provider wakeups and resume on new progress", () => {
  const delivered: string[] = [];
  const runtime = createMultiplayerRuntime({
    roster,
    now: () => 100,
    delivery: (message) => { delivered.push(message.messageId); return { ok: true, taskId: `T${delivered.length}`, created: true }; },
  });
  let previousMessageId: string | undefined;
  const send = (index: number, fingerprint: string, kind: "observation" | "operation-completed" = "observation") => {
    const result = runtime.sendFromHandle("codex", "codex", {
      to: "claude",
      taskId: "shared-task-1",
      conversationId: "shared-conversation-1",
      summary: `Status update ${index}`,
      idempotencyKey: `progress-${index}`,
      progressFingerprint: fingerprint,
      progressKind: kind,
      ...(previousMessageId ? { replyToMessageId: previousMessageId } : {}),
    });
    if (result.ok) previousMessageId = result.message.messageId;
    return result;
  };

  for (let index = 1; index <= 2; index += 1) {
    const result = send(index, "same-state");
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.delivery.state, "queued");
  }
  const stalled = send(3, "same-state");
  assert.equal(stalled.ok, true);
  if (stalled.ok) assert.equal(stalled.delivery.state, "held-no-progress");
  assert.equal(delivered.length, 2);
  assert.equal(runtime.snapshot().tasks[0]?.state, "active", "one agent's message-derived progress does not overwrite shared task status");

  const otherAgent = runtime.sendFromHandle("claude", "claude-code", {
    to: "codex", taskId: "shared-task-1", conversationId: "shared-conversation-1",
    summary: "I have an independent observation.", idempotencyKey: "other-agent-progress",
    progressFingerprint: "same-state", progressKind: "observation", replyToMessageId: previousMessageId,
  });
  assert.equal(otherAgent.ok, true);
  if (otherAgent.ok) assert.equal(otherAgent.delivery.state, "queued", "a different agent starts its own progress streak");
  assert.equal(delivered.length, 3);

  const resumed = send(4, "new-state", "operation-completed");
  assert.equal(resumed.ok, true);
  if (resumed.ok) assert.equal(resumed.delivery.state, "queued");
  assert.equal(delivered.length, 4);
  assert.equal(runtime.snapshot().tasks[0]?.state, "active");
});

test("restored sender progress stays scoped to its sender across broker restart", () => {
  const priorMessages = Array.from({ length: 4 }, (_, index) => ({
    messageId: `prior-message-${index + 1}`,
    taskId: "shared-task-restore",
    conversationId: "shared-conversation-restore",
    progressFingerprint: "same-state",
    progressKind: "observation" as const,
    summary: "The same page is still visible.",
    createdAt: index + 1,
  }));
  let deliveryCount = 0;
  const runtime = createMultiplayerRuntime({
    roster,
    now: () => 10,
    knownMessageReferences: priorMessages.map((message) => ({
      messageId: message.messageId,
      agentId: "agent-codex",
      recipientAgentIds: ["agent-claude"],
      taskId: message.taskId,
      conversationId: message.conversationId,
      replyDepth: 0,
    })),
    priorMessages,
    delivery: () => { deliveryCount += 1; return { ok: true, taskId: "T-restored" }; },
  });
  const result = runtime.sendFromHandle("claude", "claude-code", {
    to: "codex",
    taskId: "shared-task-restore",
    conversationId: "shared-conversation-restore",
    summary: "Still no change.",
    idempotencyKey: "after-restart",
    progressFingerprint: "same-state",
    progressKind: "observation",
    replyToMessageId: "prior-message-4",
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.delivery.state, "queued", "a peer's new sender-scoped streak does not inherit another agent's history");
  assert.equal(deliveryCount, 1);
});

test("legacy shared waiting-agent latches migrate to sender-scoped progress without blocking peers", () => {
  const legacy = createTaskContext({ taskId: "legacy-task", conversationId: "legacy-conversation", runId: roster.runId,
    participants: roster.agents.map(({ agentId, branchId, provider }) => ({ agentId, branchId, provider })), now: 1 });
  for (let index = 0; index < 3; index += 1) legacy.recordProgress({
    witnessId: `legacy-witness-${index}`, kind: "observation", stateFingerprint: "same-state",
    summary: "The prior broker recorded no change.", at: index + 2,
  });
  assert.equal(legacy.snapshot().state, "waiting-agent");
  const references = ["legacy-one", "legacy-two", "legacy-three"].map((messageId, index) => ({
    messageId, agentId: "agent-codex", recipientAgentIds: ["agent-claude"], taskId: "legacy-task",
    conversationId: "legacy-conversation", replyDepth: index,
  }));
  const priorMessages = references.map((reference, index) => ({
    messageId: reference.messageId, agentId: reference.agentId, taskId: reference.taskId,
    conversationId: reference.conversationId, progressFingerprint: "same-state",
    progressKind: "observation" as const, summary: "The prior broker recorded no change.", createdAt: index + 2,
  }));
  let delivered = 0;
  const runtime = createMultiplayerRuntime({ roster, now: () => 20, initialTaskContexts: [legacy.snapshot()],
    knownMessageReferences: references, priorMessages,
    delivery: () => { delivered += 1; return { ok: true, taskId: "T-legacy" }; },
  });
  assert.equal(runtime.snapshot().tasks[0]?.state, "active", "the unattributed legacy latch is cleared during migration");
  assert.equal(runtime.snapshot().tasks[0]?.progress.byAgent.find((item) => item.agentId === "agent-codex")?.noProgressStreak, 2,
    "historical sender progress is reconstructed independently");
  const peer = runtime.sendFromHandle("claude", "claude-code", {
    to: "codex", taskId: "legacy-task", conversationId: "legacy-conversation", summary: "Independent peer update.",
    replyToMessageId: "legacy-three", idempotencyKey: "legacy-peer-reply", progressFingerprint: "peer-state", progressKind: "observation",
  });
  assert.equal(peer.ok, true);
  if (peer.ok) assert.equal(peer.delivery.state, "queued");
  assert.equal(delivered, 1);
});

test("runtime control pauses a task without canceling its run", () => {
  const runtime = createMultiplayerRuntime({ roster, now: () => 100 });
  const sent = runtime.sendFromHandle("codex", "codex", {
    to: "claude", taskId: "task-2", summary: "Work together.",
    progressFingerprint: "work-plan-1", progressKind: "observation",
  });
  assert.equal(sent.ok, true);
  const result = runtime.applyControl({ controlId: "control-1", taskId: "task-2", kind: "pause", summary: "Owner is redirecting.", requestedAt: 110 });
  assert.equal(result.ok, true);
  assert.equal(result.context?.state, "paused-owner");
});

test("task-scoped replies inherit their parent thread and taskless roots are refused", () => {
  const runtime = createMultiplayerRuntime({ roster, now: () => 100 });
  const first = runtime.sendFromHandle("codex", "codex", {
    to: "claude", taskId: "shared-task-3", summary: "Can you verify this observation?",
    progressFingerprint: "page-state-1", progressKind: "observation",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const reply = runtime.sendFromHandle("claude", "claude-code", {
    to: "codex",
    taskId: "shared-task-3",
    summary: "I verified it against the current state.",
    replyToMessageId: first.message.messageId,
    idempotencyKey: "taskless-reply-1",
    progressFingerprint: "page-state-2",
    progressKind: "postcondition-verified",
  });
  assert.equal(reply.ok, true);
  if (reply.ok) {
    assert.equal(reply.message.conversationId, first.message.conversationId);
    assert.equal(reply.message.replyDepth, 1);
  }
  const sameSummaryAfterProgress = runtime.sendFromHandle("codex", "codex", {
    to: "claude",
    taskId: "shared-task-3",
    summary: "Can you verify this observation?",
    replyToMessageId: reply.ok ? reply.message.messageId : first.message.messageId,
    progressFingerprint: "page-state-after-peer-check",
    progressKind: "operation-completed",
  });
  assert.equal(sameSummaryAfterProgress.ok, true);
  if (sameSummaryAfterProgress.ok) assert.equal(sameSummaryAfterProgress.duplicate, false);
  const taskless = runtime.sendFromHandle("codex", "codex", { to: "claude", summary: "A separate quick question." });
  assert.equal(taskless.ok, false);
  if (!taskless.ok) assert.match(taskless.error, /must belong to a shared task/);
  const missingWitness = runtime.sendFromHandle("codex", "codex", { to: "claude", taskId: "shared-task-3", summary: "No evidence attached." });
  assert.equal(missingWitness.ok, false);
  if (!missingWitness.ok) assert.match(missingWitness.error, /progressFingerprint and progressKind/);
});

test("a reply stays bound to the thread's own task even when the replier passes its own different per-recipient task id", () => {
  // M9R creates one inbox task per recipient from a single owner broadcast --
  // there is no shared "room id" the model is told to use, so each agent only
  // knows its own private task id (e.g. Claude's T448 vs Codex's T445 for the
  // "same" conversation). Live repro: Codex's reply carried its own task id
  // and M9R rejected it as bound to a different task, forcing Claude to take
  // over Codex's half of the work instead of the handoff completing cleanly.
  const runtime = createMultiplayerRuntime({ roster, now: () => 100 });
  const first = runtime.sendFromHandle("claude", "claude-code", {
    to: "codex", taskId: "T448", summary: "Proposal: Charleston, $700. Your take?",
    progressFingerprint: "trip-proposal-1", progressKind: "observation",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const reply = runtime.sendFromHandle("codex", "codex", {
    to: "claude",
    taskId: "T445",
    summary: "Agreed: Charleston, $700.",
    replyToMessageId: first.message.messageId,
    idempotencyKey: "trip-reply-1",
    progressFingerprint: "trip-agreement-1",
    progressKind: "observation",
  });
  assert.equal(reply.ok, true);
  if (reply.ok) {
    assert.equal(reply.message.taskId, "T448");
    assert.equal(reply.message.conversationId, first.message.conversationId);
    assert.equal(reply.message.replyDepth, 1);
  }
});

test("legacy taskless messages can only continue through an exact known parent", () => {
  const runtime = createMultiplayerRuntime({
    roster,
    now: () => 100,
    knownMessageReferences: [{
      messageId: "legacy-root-message",
      agentId: "agent-codex",
      recipientAgentIds: ["agent-claude"],
      replyDepth: 0,
    }],
  });
  const reply = runtime.sendFromHandle("claude", "claude-code", {
    to: "codex",
    summary: "I am continuing the exact legacy thread.",
    replyToMessageId: "legacy-root-message",
    idempotencyKey: "legacy-reply-1",
  });
  assert.equal(reply.ok, true);
  if (reply.ok) {
    assert.equal(reply.message.replyToMessageId, "legacy-root-message");
    assert.equal(reply.message.taskId, undefined);
    assert.equal(reply.message.conversationId, undefined);
    assert.equal(reply.message.replyDepth, 1);
  }
  const newRoot = runtime.sendFromHandle("codex", "codex", {
    to: "claude",
    summary: "A new taskless root must still be refused.",
  });
  assert.equal(newRoot.ok, false);
});

test("owner broker queues one durable peer conversation item and returns its real task id", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-a2a-owner-"));
  const store = createLocalStore(root);
  let restartedStore: ReturnType<typeof createLocalStore> | undefined;
  const identity = await store.issueIdentity("codex", "codex", "codex-session");
  const claudeIdentity = await store.issueIdentity("claude", "claude-code", "claude-session");
  const outsiderIdentity = await store.issueIdentity("opencode", "opencode", "opencode-session");
  let taskClock = Date.now();
  let deliveryCount = 0;
  const inboxDelivery = createMultiplayerInboxDelivery({
    store,
    agents: roster.agents.map((agent) => ({ handle: agent.handle!, agentId: agent.agentId })),
    sessionIdOf: (handle) => handle === "codex" ? "codex-session" : "claude-session",
  });
  const runtime = createMultiplayerRuntime({
    roster,
    now: () => taskClock,
    initialTaskContexts: store.listMultiplayerTaskContexts(),
    persistTaskContext: (context) => store.setMultiplayerTaskContext(context),
    delivery: (message, context) => {
      deliveryCount += 1;
      return inboxDelivery(message, context);
    },
  });
  try {
    const input = {
      action: "a2a",
      token: identity.token,
      to: "claude",
      summary: "Verify the structured sidecar.",
      taskId: "task-owner-1",
      idempotencyKey: "owner-sidecar-1",
      details: { source: "owner test", verified: true },
      progressFingerprint: "owner-observed-1",
      progressKind: "observation",
    } as const;
    const first = await applyAgentMcpStoreMutation(store, input, runtime);
    assert.equal(first.status, 200);
    assert.equal(first.body.ok, true);
    assert.equal(first.body.duplicate, false);
    assert.deepEqual(first.body.recipientAgentIds, ["agent-claude"]);
    assert.equal(typeof (first.body.message as { messageId?: unknown } | undefined)?.messageId, "string");
    const firstMessageId = (first.body.message as { messageId: string }).messageId;
    const firstDelivery = await settledDelivery(runtime, firstMessageId);
    assert.deepEqual(firstDelivery, { state: "queued", taskId: "T1", created: true });
    const stored = store.getTask("T1");
    assert.equal(stored?.coordination?.intent, "message");
    assert.equal(stored?.a2a?.conversationId, (first.body.message as { conversationId: string }).conversationId);
    assert.equal(stored?.a2a?.messageId, first.body.messageId);
    assert.equal(stored?.fromSession, "codex-session");
    assert.equal(stored?.delivery?.state, "deferred");
    assert.equal(stored?.a2a?.wireMessage?.details?.verified, true);

    const claim = await applyAgentMcpStoreMutation(store, {
      action: "claim_work",
      token: identity.token,
      taskId: "task-owner-1",
      assignmentId: "sidecar-claim-1",
      workKey: "sidecar-verify",
      summary: "Verify the owner broker sidecar and inspect its durable receipt.",
    }, runtime);
    assert.equal(claim.status, 200);
    assert.equal((claim.body.context as { assignments: Array<{ agentId: string; status: string }> }).assignments[0]?.agentId, "agent-codex");
    const conflictingClaim = await applyAgentMcpStoreMutation(store, {
      action: "claim_work",
      token: claudeIdentity.token,
      taskId: "task-owner-1",
      assignmentId: "sidecar-claim-2",
      workKey: "sidecar-verify",
      summary: "Verify the same owner broker sidecar.",
    }, runtime);
    assert.equal(conflictingClaim.status, 409);
    const sharedState = await applyAgentMcpStoreMutation(store, { action: "task_state", token: claudeIdentity.token, taskId: "task-owner-1" }, runtime);
    assert.equal(sharedState.status, 200);
    assert.equal((sharedState.body.context as { assignments: Array<{ assignmentId: string }> }).assignments[0]?.assignmentId, "sidecar-claim-1");
    const replayed = await inboxDelivery(first.body.message as import("../src/lib/native/multiplayer-contract").A2AMessage);
    assert.deepEqual(replayed, { ok: true, taskId: "T1", created: false, state: "already-present" });
    const firstMessage = first.body.message as { messageId: string; conversationId: string };
    const fullReply = "I verified the sidecar against the shared task state. ".repeat(12) + "All receipts matched.";
    const reply = await applyAgentMcpStoreMutation(store, {
      action: "a2a",
      token: claudeIdentity.token,
      to: "codex",
      summary: "I verified the sidecar against the shared task state.",
      details: { messageText: fullReply },
      taskId: "task-owner-1",
      conversationId: firstMessage.conversationId,
      replyToMessageId: firstMessage.messageId,
      idempotencyKey: "claude-sidecar-reply-1",
      progressFingerprint: "claude-verified-1",
      progressKind: "postcondition-verified",
    }, runtime);
    assert.equal(reply.status, 200);
    const replyMessageId = (reply.body.message as { messageId: string }).messageId;
    const replyDelivery = await settledDelivery(runtime, replyMessageId);
    assert.equal(replyDelivery.state, "queued");
    assert.equal(replyDelivery.taskId, "T2");
    assert.equal(store.getTask("T2")?.fromSession, "claude-session");
    assert.equal(store.getTask("T2")?.a2a?.replyToMessageId, firstMessage.messageId);
    const claudeTranscript = renderA2AConversation(store.snapshot().tasks, stored!.a2a!.conversationId, { handle: "claude", sessionId: "claude-session" });
    const codexTranscript = renderA2AConversation(store.snapshot().tasks, stored!.a2a!.conversationId, { handle: "codex", sessionId: "codex-session" });
    assert.match(claudeTranscript.text, /Verify the structured sidecar/);
    assert.match(claudeTranscript.text, /I verified the sidecar/);
    assert.match(claudeTranscript.text, /"verified":true/);
    assert.match(codexTranscript.text, /Verify the structured sidecar/);
    assert.match(codexTranscript.text, /I verified the sidecar/);
    assert.ok(claudeTranscript.text.includes(fullReply));
    assert.ok(codexTranscript.text.includes(fullReply));
    assert.equal(renderA2AConversation(store.snapshot().tasks, stored!.a2a!.conversationId, { handle: "opencode", sessionId: "opencode-session" }).count, 0);

    const completedWork = await applyAgentMcpStoreMutation(store, {
      action: "complete_work",
      token: identity.token,
      taskId: "task-owner-1",
      assignmentId: "sidecar-claim-1",
    }, runtime);
    assert.equal(completedWork.status, 200);
    assert.equal((completedWork.body.context as { assignments: Array<{ status: string }> }).assignments[0]?.status, "completed");
    const wrongOwnerRelease = await applyAgentMcpStoreMutation(store, {
      action: "release_work",
      token: claudeIdentity.token,
      taskId: "task-owner-1",
      assignmentId: "sidecar-claim-1",
    }, runtime);
    assert.equal(wrongOwnerRelease.status, 409);

    const duplicate = await applyAgentMcpStoreMutation(store, input, runtime);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(duplicate.body.messageId, first.body.messageId);
    assert.equal(deliveryCount, 2);
    assert.equal(store.snapshot().tasks.length, 2);

    const boardUpdate = await applyAgentMcpStoreMutation(store, {
      action: "task_update",
      token: claudeIdentity.token,
      taskId: "task-owner-1",
      intent: "Inspect the shared output",
      goal: "Confirm the result and report evidence",
      lease: { operation: "claim", surfaceId: "surface-stable-1", label: "Main work surface", ttlMs: 60_000 },
      result: { resultId: "result-1", summary: "The output matches the requested value." },
    }, runtime);
    assert.equal(boardUpdate.status, 200);
    const boardContext = boardUpdate.body.context as import("../src/lib/native/multiplayer-task-context").TaskContext;
    assert.equal(boardContext.agentStatuses.find((status) => status.agentId === "agent-claude")?.intent, "Inspect the shared output");
    assert.equal(boardContext.windowLeases[0]?.surfaceId, "surface-stable-1");
    assert.equal(boardContext.resultReports[0]?.provenance, "agent-reported");
    assert.ok(store.getMultiplayerTaskContext("task-owner-1"), "successful board response waits for the durable local-store write");
    const parallelInterest = await applyAgentMcpStoreMutation(store, {
      action: "task_update", token: identity.token, taskId: "task-owner-1",
      lease: { operation: "claim", surfaceId: "surface-stable-1", label: "Main work surface" },
    }, runtime);
    assert.equal(parallelInterest.status, 200, "advisory window interest does not become a dispatch lock");
    assert.equal((parallelInterest.body.context as import("../src/lib/native/multiplayer-task-context").TaskContext).windowLeases.length, 2,
      "the board makes concurrent interest in one surface visible to both agents");
    const surfaceId = "surface-stable-1";
    const write = (agent: typeof identity, surface = surfaceId) => runtime.beginWindowWrite(agent, "task-owner-1", surface);
    const updateWriter = (agent: typeof identity, writer: import("../src/lib/native/multiplayer-task-context").WindowWriterRequest) =>
      applyAgentMcpStoreMutation(store, { action: "task_update", token: agent.token, taskId: "task-owner-1", writer }, runtime);
    assert.equal(write(identity).ok, false, "co-editors must acquire the writer before dispatch");
    assert.equal(write(claudeIdentity, "another-window").ok, true, "separate windows remain independent");
    const unobserved = await applyAgentMcpStoreMutation(store, { action: "task_update", token: identity.token, taskId: "task-owner-1",
      writer: { operation: "request", surfaceId } }, runtime, () => false);
    assert.equal(unobserved.status, 409, "an interest alone cannot request a writer without an observed attachment");
    assert.equal((await updateWriter(identity, { operation: "request", surfaceId })).status, 200);
    assert.equal((await updateWriter(claudeIdentity, { operation: "request", surfaceId })).status, 200);
    assert.equal(write(claudeIdentity).ok, false, "a pending request does not confer write access");
    assert.equal(write({ ...identity, sessionId: "other-session" }).ok, false, "another session cannot borrow the writer");
    const currentWrite = write(identity);
    assert.ok(currentWrite.ok && currentWrite.finish);
    assert.equal((await updateWriter(identity, { operation: "grant", surfaceId, agentId: "agent-claude" })).status, 409);
    currentWrite.finish();
    assert.equal((await updateWriter(identity, { operation: "grant", surfaceId, agentId: "agent-claude" })).status, 200);
    assert.equal(write(identity).ok, false, "the previous writer cannot continue editing");
    const nextWrite = write(claudeIdentity);
    assert.ok(nextWrite.ok && nextWrite.finish);
    nextWrite.finish();
    assert.equal(runtime.readTaskContext(identity, "task-owner-1").context?.windowWriters?.[0]?.agentId, "agent-claude");
    assert.equal((await updateWriter(claudeIdentity, { operation: "release", surfaceId })).status, 200);
    assert.equal(write(claudeIdentity).ok, false);
    assert.equal((await updateWriter(claudeIdentity, { operation: "request", surfaceId })).status, 200);
    taskClock += 30_001;
    assert.equal(write(claudeIdentity).ok, false, "the pen expires while the window interests are still live");
    assert.deepEqual(runtime.readTaskContext(claudeIdentity, "task-owner-1").context?.windowWriters, []);
    const outsiderRead = await applyAgentMcpStoreMutation(store, { action: "task_state", token: outsiderIdentity.token, taskId: "task-owner-1" }, runtime);
    assert.equal(outsiderRead.status, 404, "a configured roster agent cannot inspect a task until it has joined that task");
    const outsiderUpdate = await applyAgentMcpStoreMutation(store, {
      action: "task_update", token: outsiderIdentity.token, taskId: "task-owner-1", intent: "Inspect another agent's work",
    }, runtime);
    assert.equal(outsiderUpdate.status, 409, "unjoined agents cannot mutate the task board");

    const reopened = restartedStore = createLocalStore(root);
    const persistedTasks = restartedStore.snapshot().tasks;
    const restartedInboxDelivery = createMultiplayerInboxDelivery({
      store: restartedStore,
      agents: roster.agents.map((agent) => ({ handle: agent.handle!, agentId: agent.agentId })),
      sessionIdOf: (handle) => handle === "codex" ? "codex-session" : "claude-session",
    });
    const restoredRuntime = createMultiplayerRuntime({
      roster,
      initialTaskContexts: restartedStore.listMultiplayerTaskContexts(),
      persistTaskContext: (context) => reopened.setMultiplayerTaskContext(context),
      knownMessages: persistedTasks.flatMap((task) => task.a2a?.wireMessage ? [task.a2a.wireMessage] : []),
      knownMessageReferences: persistedTasks.flatMap((task) => task.a2a ? [{
        messageId: task.a2a.messageId,
        agentId: task.a2a.senderAgentId,
        recipientAgentIds: [task.a2a.recipientAgentId],
        taskId: task.a2a.taskId,
        conversationId: task.a2a.conversationId,
        replyDepth: task.a2a.replyDepth,
      }] : []),
      priorMessages: persistedTasks.flatMap((task) => task.a2a?.progressFingerprint && task.a2a.progressKind ? [{
        messageId: task.a2a.messageId,
        agentId: task.a2a.senderAgentId,
        taskId: task.a2a.taskId,
        conversationId: task.a2a.conversationId,
        progressFingerprint: task.a2a.progressFingerprint,
        progressKind: task.a2a.progressKind,
        summary: task.a2a.summary,
        createdAt: Date.parse(task.createdAt),
      }] : []),
      delivery: restartedInboxDelivery,
    });
    const restoredState = restoredRuntime.readTaskContext(claudeIdentity, "task-owner-1");
    assert.equal(restoredState.ok, true);
    assert.equal(restoredState.context?.assignments[0]?.status, "completed");
    assert.equal(restoredState.context?.agentStatuses.find((status) => status.agentId === "agent-claude")?.goal, "Confirm the result and report evidence");
    const retryAfterRestart = restoredRuntime.sendFromHandle("codex", "codex", input);
    assert.equal(retryAfterRestart.ok, true);
    if (retryAfterRestart.ok) {
      assert.equal(retryAfterRestart.duplicate, true);
      assert.equal(retryAfterRestart.message.messageId, first.body.messageId);
      const retryDelivery = await settledDelivery(restoredRuntime, retryAfterRestart.message.messageId);
      assert.deepEqual(retryDelivery, { state: "already-present", taskId: "T1", created: false });
    }
    assert.equal(store.snapshot().tasks.length, 2, "a broker restart retry must not create a second recipient turn");
  } finally {
    restartedStore?.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a delegation always has durable message identity instead of an inline turn on an unrelated active broadcast", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-a2a-durable-"));
  const store = createLocalStore(root);
  let inlineTurns = 0;
  const options = { store, agents: roster.agents.map(agent => ({ handle: agent.handle!, agentId: agent.agentId })),
    sessionIdOf: (handle: string) => `${handle}-session`,
    wakeRecipient: () => { inlineTurns++; return { ok: true }; } };
  const runtime = createMultiplayerRuntime({ roster, delivery: createMultiplayerInboxDelivery(options) });
  try {
    const oldSender = (await store.addTask({ from: "you", to: "claude", goal: "Old shared work", origin: "human_typed", idempotencyKey: "old-sender", broadcastId: "old-broadcast" })).task;
    const oldRecipient = (await store.addTask({ from: "you", to: "codex", goal: "Old shared work", origin: "human_typed", idempotencyKey: "old-recipient", broadcastId: "old-broadcast" })).task;
    const current = (await store.addTask({ from: "you", to: "claude", goal: "Current independent work", origin: "human_typed", idempotencyKey: "current-sender", broadcastId: "current-broadcast" })).task;
    const sent = runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: current.id, summary: "Please check this new result", kind: "delegate",
      progressFingerprint: "new-result", progressKind: "postcondition-verified" });
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    const sentDelivery = await settledDelivery(runtime, sent.message.messageId);
    const stored = store.getTask(sentDelivery.taskId!)!;
    assert.equal(stored.a2a?.messageId, sent.message.messageId);
    assert.equal(stored.a2a?.taskId, current.id);
    assert.equal(stored.targetSession, "codex-session");
    assert.equal(inlineTurns, 0);
    assert.equal(store.getTask(oldRecipient.id)?.deliveredAt, undefined);
    assert.equal(store.getTask(oldSender.id)?.resultSummary, undefined);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("a shared-broadcast conversation stays durable and retries do not create another message or assignment", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-a2a-broadcast-"));
  const store = createLocalStore(root);
  const runtime = createMultiplayerRuntime({ roster, delivery: createMultiplayerInboxDelivery({ store,
    agents: roster.agents.map(agent => ({ handle: agent.handle!, agentId: agent.agentId })),
    sessionIdOf: handle => handle === "codex" ? "codex-session" : "claude-session" }) });
  try {
    const sender = (await store.addTask({ from: "you", to: "claude", goal: "Shared work", origin: "human_typed", idempotencyKey: "sender", broadcastId: "shared" })).task;
    const recipient = (await store.addTask({ from: "you", to: "codex", goal: "Shared work", origin: "human_typed", idempotencyKey: "recipient", broadcastId: "shared" })).task;
    const message = { to: "codex", taskId: sender.id, summary: "Please verify the result independently", kind: "verification-request" as const,
      progressFingerprint: "artifact-ready", progressKind: "artifact-changed" as const, idempotencyKey: "one-check" };
    const sent = runtime.sendFromHandle("claude", "claude-code", message);
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    const sentDelivery = await settledDelivery(runtime, sent.message.messageId);
    assert.equal(sentDelivery.created, true);
    assert.notEqual(sentDelivery.taskId, recipient.id);
    const stored = store.getTask(sentDelivery.taskId!)!;
    assert.equal(stored.coordination?.intent, "message", "the inbox record is conversation context, not a second ownership claim");
    assert.equal(stored.a2a?.taskId, sender.id);
    assert.equal(stored.delivery?.state, "deferred");
    assert.equal(stored.targetSession, "codex-session");
    const retry = runtime.sendFromHandle("claude", "claude-code", message);
    assert.equal(retry.ok, true);
    if (retry.ok) {
      assert.equal(retry.duplicate, true);
      const retryDelivery = await settledDelivery(runtime, retry.message.messageId);
      assert.equal(retryDelivery.taskId, stored.id);
    }
    assert.equal(store.tasksFor("codex").length, 2);
    assert.equal(store.getTask(recipient.id)?.resultSummary, undefined);
    assert.equal(store.getTask(recipient.id)?.deliveredAt, undefined, "persisting peer context does not start or replay the owner's assignment");
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("a teammate delegation still creates a new task when the recipient has no matching broadcast", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-a2a-no-broadcast-"));
  const store = createLocalStore(root);
  const inboxDelivery = createMultiplayerInboxDelivery({
    store,
    agents: roster.agents.map((agent) => ({ handle: agent.handle!, agentId: agent.agentId })),
    sessionIdOf: (handle) => handle === "codex" ? "codex-session" : "claude-session",
  });
  const runtime = createMultiplayerRuntime({ roster, delivery: inboxDelivery });
  try {
    // Claude has an active broadcast-tagged task, but Codex was never part of that broadcast --
    // a genuine first-time delegation must still create a task for Codex, not be suppressed.
    await store.addTask({
      from: "you", to: "claude", goal: "solo broadcast", origin: "human_typed",
      idempotencyKey: "solo-claude-1", broadcastId: "bcast-solo",
    });
    const result = runtime.sendFromHandle("claude", "claude-code", {
      to: "codex", taskId: "shared-room-2", summary: "Please pick a number.", kind: "delegate",
      progressFingerprint: "p-2", progressKind: "observation", idempotencyKey: "delegate-2",
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      const resultDelivery = await settledDelivery(runtime, result.message.messageId);
      assert.equal(resultDelivery.created, true);
    }
    assert.equal(store.tasksFor("codex").length, 1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a window-writer lease is released the instant the real task ends, even with no explicit multiplayer completion control", async () => {
  // Batch 5 of the 2026-12-08 stale-state audit: a shared task context's own state machine only
  // transitions on an explicit multiplayer control (applyControl) or context.complete() -- nothing
  // previously tied it to the real LocalStore task's own lifecycle. If the owner cancels/completes
  // the task through any path that doesn't also send that control, the context (and the window-writer
  // lease it gates, via liveWriter()'s `context.state !== "active"` check) would stay "active" forever,
  // bricking the fence for both agents. Confirmed as a real gap, not a hypothetical: createMultiplayerRuntime
  // had zero dependency on the LocalStore's task state before this batch.
  const root = mkdtempSync(join(tmpdir(), "m9r-writer-lease-task-end-"));
  const store = createLocalStore(root);
  const identity = await store.issueIdentity("codex", "codex", "codex-session");
  const claudeIdentity = await store.issueIdentity("claude", "claude-code", "claude-session");
  const inboxDelivery = createMultiplayerInboxDelivery({
    store,
    agents: roster.agents.map((agent) => ({ handle: agent.handle!, agentId: agent.agentId })),
    sessionIdOf: (handle) => handle === "codex" ? "codex-session" : "claude-session",
  });
  const runtime = createMultiplayerRuntime({
    roster,
    initialTaskContexts: store.listMultiplayerTaskContexts(),
    persistTaskContext: (context) => store.setMultiplayerTaskContext(context),
    delivery: inboxDelivery,
    lifecycleEvents: store.lifecycleEvents,
    getTask: store.getTask,
  });
  try {
    const taskId = "task-writer-lease-1";
    const sent = await applyAgentMcpStoreMutation(store, {
      action: "a2a", token: identity.token, to: "claude", summary: "Let's co-edit the shared surface.",
      taskId, idempotencyKey: "writer-lease-1",
      progressFingerprint: "writer-lease-1", progressKind: "observation",
    }, runtime);
    assert.equal(sent.status, 200);
    const settled = await settledDelivery(runtime, (sent.body as { message: { messageId: string } }).message.messageId);
    const realTaskId = settled.taskId!;
    assert.equal(typeof realTaskId, "string");
    const surfaceId = "surface-writer-lease";
    const claim = (agent: typeof identity) => applyAgentMcpStoreMutation(store, {
      action: "task_update", token: agent.token, taskId,
      lease: { operation: "claim", surfaceId, label: "Shared surface" },
    }, runtime);
    assert.equal((await claim(identity)).status, 200);
    assert.equal((await claim(claudeIdentity)).status, 200);
    const requestWriter = (agent: typeof identity) => applyAgentMcpStoreMutation(store, {
      action: "task_update", token: agent.token, taskId, writer: { operation: "request", surfaceId },
    }, runtime);
    // The first requester for a surface with no existing writer becomes its holder immediately
    // (see updateWindowWriter's "request" branch) -- that alone is enough to create the live lease
    // this test needs; no second agent or grant handoff is required to prove the Batch 5 fix.
    assert.equal((await requestWriter(identity)).status, 200);
    const beforeCancel = runtime.readTaskContext(identity, taskId);
    assert.equal(beforeCancel.context?.windowWriters?.[0]?.agentId, "agent-codex", "the writer lease must be live before the task ends");

    await store.cancelTask(realTaskId, "owner stopped the task");
    await new Promise((resolve) => setImmediate(resolve));

    const afterCancel = runtime.readTaskContext(identity, taskId);
    // The fix calls the same context.complete() used elsewhere rather than threading the real task's
    // specific end reason through -- liveWriter() only cares that the context is no longer "active",
    // so this is a deliberately narrow, honest scope: it releases the lease, it does not try to make
    // the shared context's terminal state mirror the real task's exact end reason.
    assert.equal(afterCancel.context?.state, "completed", "the shared context must become terminal on the committed task-ended event, with no explicit multiplayer control sent");
    assert.deepEqual(afterCancel.context?.windowWriters, [], "the writer lease must be released once the context is terminal");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("active-observation queues coordinates once in the busy recipient inbox", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-active-update-"));
  const store = createLocalStore(root);
  try {
    const runtime = createMultiplayerRuntime({ roster, recipientActive: id => id === "agent-codex",
      delivery: createMultiplayerInboxDelivery({ store, agents: roster.agents }) });
    const send = () => runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: "T924",
      kind: "update", summary: "Edge canvas (240,260)", progressKind: "observation",
      progressFingerprint: "canvas-coordinates", idempotencyKey: "coords" });
    const sent = send();
    assert.ok(sent.ok);
    assert.equal((await settledDelivery(runtime, sent.message.messageId)).state, "queued");
    assert.ok(send().ok);
    assert.deepEqual(store.tasksFor("codex").map(t => t.delivery?.state), ["deferred"]);
    const follow = () => runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: "T924",
      kind: "update", summary: "Screen ready", progressKind: "artifact-changed", progressFingerprint: "screen" });
    const next = follow();
    assert.ok(next.ok, JSON.stringify(next));
    assert.equal(next.message.replyToMessageId, sent.message.messageId);
    assert.equal((await settledDelivery(runtime, next.message.messageId)).state, "queued");
    const retry = follow();
    assert.ok(retry.ok && retry.duplicate);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("internal A2A messages never appear on the desktop", async () => {
  const { createWebUiBridge } = await import("../src/lib/native/web-ui-bridge");
  let now = Date.now();
  const ui = createWebUiBridge({ now: () => now });
  const runtime = createMultiplayerRuntime({ roster });
  assert.equal("whisper" in ui, false);
  try {
    const send = () => runtime.sendFromHandle("claude", "claude-code", { to: "codex", taskId: "T31",
      kind: "update", summary: "private coordinates", progressKind: "observation", progressFingerprint: "drawing" });
    assert.ok(send().ok && send().ok);
    const items = ui.snapshot().annotations;
    assert.equal(items?.length ?? 0, 0);
    now += 5000;
    assert.equal(ui.snapshot().annotations?.length ?? 0, 0);
  } finally { ui.close(); }
});

test("concurrent team messages queue mixed kinds and distinct peers once after a peer settles", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-peer-"));
  const store = createLocalStore(root);
  try {
    const agents = [...roster.agents, {agentId:"agent-opencode", branchId:"branch-opencode", provider:"opencode", handle:"opencode"}];
    const runtime = createMultiplayerRuntime({roster:{...roster, agents}, recipientActive:()=>false,
      getTask:()=>({to:"claude",deliveredSession:"session-claude"}),
      delivery:createMultiplayerInboxDelivery({store, agents})});
    const {token} = await store.issueIdentity("claude","claude-code","session-claude");
    const send = (to:string, kind:string) => applyAgentMcpStoreMutation(store, {action:"a2a", token, to, kind,
      taskId:"T973", summary:kind+to, progressFingerprint:kind+to, progressKind:"observation"}, runtime);
    const results = await Promise.all([send("codex","help-request"),send("opencode","update"),send("codex","update"),send("codex","update")]);
    for(const m of runtime.snapshot().a2a) await settledDelivery(runtime,m.messageId);
    assert.deepEqual(results.map(r=>r.status),[200,200,200,200]);
    assert.equal(store.tasksFor("codex").length,2);
    assert.equal(store.tasksFor("opencode").length,1);
  } finally {store.close();rmSync(root,{recursive:true,force:true});}
});

test("ending a peer inbox task preserves a running owner root until it ends", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-live-root-"));
  const store = createLocalStore(root);
  try {
    const taskId = (await store.addTask({from:"you",to:"claude",goal:"coordinate",origin:"human_typed",idempotencyKey:"owner"})).task.id;
    const runtime = createMultiplayerRuntime({roster, lifecycleEvents:store.lifecycleEvents, getTask:store.getTask,
      contextTasks:()=>store.snapshot().tasks,
      delivery:createMultiplayerInboxDelivery({store,agents:roster.agents})});
    const first = runtime.sendFromHandle("claude","claude-code",{taskId,to:"codex",summary:"check",kind:"help-request",
      progressKind:"observation",progressFingerprint:"first"});
    assert.ok(first.ok);
    const peer = await settledDelivery(runtime,first.message.messageId);
    await store.cancelTask(peer.taskId!,"end peer only");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(runtime.snapshot().tasks[0]?.state,"active");
    await store.cancelTask(taskId,"end root");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(runtime.snapshot().tasks[0]?.state,"completed");
  } finally {store.close();rmSync(root,{recursive:true,force:true});}
});

test("T981 peer settlement keeps the owner request routable and completed retries never requeue", async () => {
  const root=mkdtempSync(join(tmpdir(),"m9r-981-"));
  const store=createLocalStore(root);
  try {
    const owner=async (to:string,session:string)=>{
      const {task}=await store.addTask({from:"you",to,origin:"human_typed",goal:"coordinate",ownerRequestId:"pill-981",idempotencyKey:to});
      await store.markDelivered([task.id],session);
      return task.id;
    };
    const peer=(await store.issueIdentity("codex","codex","x1")).token;
    const sender=(await store.issueIdentity("claude","claude-code","c1")).token;
    const active=await owner("codex","x1"), taskId=await owner("claude","c1");
    const runtime=createMultiplayerRuntime({roster,lifecycleEvents:store.lifecycleEvents,getTask:store.getTask,
      contextTasks:()=>store.snapshot().tasks,
      delivery:createMultiplayerInboxDelivery({store,agents:roster.agents,sessionIdOf:h=>h==="codex"?"x1":"c1"})});
    const send=(token:string,to:string,replyToMessageId?:string)=>applyAgentMcpStoreMutation(store,
      {action:"a2a",token,to,taskId,kind:"update",summary:"score "+to,progressKind:"observation",progressFingerprint:to,replyToMessageId},runtime);
    const first=await send(sender,"codex");
    const id=(first.body as {messageId:string}).messageId;
    const inbox=(await settledDelivery(runtime,id)).taskId!;
    const finish=async(token:string,id:string)=>{
      assert.ok((await store.recordTaskResult(token,id,"done",{status:"completed",remainingWork:[]})).ok);
      await new Promise(resolve=>setImmediate(resolve));
    };
    await finish(sender,taskId);
    await store.markDelivered([inbox],"x1");
    await finish(peer,inbox);
    const reply=()=>send(peer,"claude",id);
    const results=await Promise.all([reply(),reply()]);
    assert.deepEqual(results.map(r=>r.status),[200,200],JSON.stringify(results[0].body));
    const next=(await settledDelivery(runtime,(results[0].body as {messageId:string}).messageId)).taskId!;
    assert.ok(next);
    await store.markDelivered([next],"c1");
    await finish(sender,next);
    await finish(peer,active);
    assert.equal(runtime.snapshot().tasks[0].state,"completed");
    assert.equal((await reply()).status,200);
    assert.equal((await send(peer,"claude")).status,409,"a closed context still rejects new work");
    assert.equal(store.tasksFor("claude").filter(t=>t.a2a).length,1);
  } finally {store.close();rmSync(root,{recursive:true,force:true});}
});
