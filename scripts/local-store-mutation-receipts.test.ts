import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalStore } from "@/lib/native/local-store";

// Regression coverage for P0-04: a terminal (committed/aborted/expired/reconciled) mutation
// receipt used to live forever, so ordinary long-running usage could exhaust
// MAX_MUTATION_RECEIPTS and permanently refuse every future mutation. Terminal receipts older
// than MUTATION_RECEIPT_TERMINAL_RETENTION_MS must be pruned lazily on the next write, while an
// unresolved ("claimed"/"uncertain") receipt -- which still guards a live lease -- must never be
// evicted by age, only by an explicit forward transition.
test("a stale terminal mutation receipt is pruned on the next write, but an unresolved one never ages out (P0-04)", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-receipt-prune-"));
  let clock = 0;
  const store = createLocalStore(root, { now: () => new Date(clock) });
  try {
    const base = { runId: "run1", branchId: "branch1", agentId: "agent1", handle: "codex", provider: "codex", surfaceId: "surface1" };

    await store.recordMutationReceipt({ ...base, operationId: "op-terminal", targetKey: "t1", status: "committed", surfaceRevision: 1 });
    await store.recordMutationReceipt({ ...base, operationId: "op-unresolved", targetKey: "t2", status: "claimed", surfaceRevision: 0 });
    assert.equal(store.listMutationReceipts().length, 2);

    // Far past the 24h terminal retention window.
    clock += 25 * 60 * 60_000;

    // Pruning runs lazily inside the next write for a *new* key; it does not mutate state on a
    // plain read, so the stale terminal receipt is still visible here.
    assert.equal(store.listMutationReceipts().some((r) => r.operationId === "op-terminal"), true);

    await store.recordMutationReceipt({ ...base, operationId: "op-new", targetKey: "t3", status: "committed", surfaceRevision: 2 });
    const after = store.listMutationReceipts();

    assert.equal(after.some((r) => r.operationId === "op-terminal"), false, "a stale terminal receipt must be pruned");
    assert.equal(after.some((r) => r.operationId === "op-unresolved"), true, "an unresolved receipt must never be evicted by age alone");
    assert.equal(after.some((r) => r.operationId === "op-new"), true);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("claimMutationReceipt also prunes stale terminal receipts before checking capacity (P0-04)", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-receipt-prune-claim-"));
  let clock = 0;
  const store = createLocalStore(root, { now: () => new Date(clock) });
  try {
    const base = { runId: "run1", branchId: "branch1", agentId: "agent1", handle: "codex", provider: "codex", surfaceId: "surface1" };
    await store.recordMutationReceipt({ ...base, operationId: "op-terminal", targetKey: "t1", status: "aborted", surfaceRevision: 1 });
    clock += 25 * 60 * 60_000;

    const claim = await store.claimMutationReceipt({ ...base, operationId: "op-claim", targetKey: "t4", surfaceRevision: 0 });
    assert.equal(claim.claimed, true);
    assert.equal(store.listMutationReceipts().some((r) => r.operationId === "op-terminal"), false);
    assert.equal(store.listMutationReceipts().some((r) => r.operationId === "op-claim"), true);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
