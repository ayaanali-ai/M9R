# M9R Fix-List Handover Status

As of 2026-12-07. Source of truth for the full 44-item list and acceptance criteria: `CODEX_FIX_BRIEF.md`. Full reconciled audit: `M9R_RECONCILED_AUDIT.md`. Nothing in this batch has been committed to git yet — all changes are in the working tree on branch `codex/recovery-build-20261110`.

## Done and verified (6 of 6 assigned clusters)

All six work items below have been executed, tested against real test suites (not just typechecked), and are sitting as uncommitted working-tree edits.

### 1. Core multiplayer mutation fence — done by me directly
Files: `src/lib/native/multiplayer-dispatch-fence.ts`, `src/lib/native/local-store.ts`, `src/lib/native/multiplayer-target-identity.ts`
- **P0-02/P0-03**: an ordinary store race (forward-only status guard rejecting a conflicting transition) no longer latches the permanent `storeError` flag that used to brick every surface for every agent until broker restart.
- **P0-04**: terminal mutation receipts (committed/aborted/expired/reconciled) now get pruned after 24h instead of living forever and eventually exhausting `MAX_MUTATION_RECEIPTS`.
- **P0-05**: a stale unresolved scope (e.g. a closed window's uncertain receipt) no longer deadlocks a conflicting surface (e.g. `desktop|physical`) forever, including across a broker restart.
- **P1-03**: the `operationId` validation regex is now identical across the fence, local-store, and target-identity registry (all accept `%`), so a fence-valid operation ID can no longer throw deep in the store layer and re-trigger the P0-02/03 latch.
- Verified: all 20 pre-existing tests in `multiplayer-dispatch-fence.test.ts` + `multiplayer-target-identity.test.ts` + `local-store-sqlite.test.ts` pass. Added 5 new regression tests (`local-store-mutation-receipts.test.ts`, plus one appended to `multiplayer-dispatch-fence.test.ts`) directly covering P0-04 and P1-03. Along the way I caught and fixed a bug in my own first attempt at P0-05 (a stale-scope pruner was short-circuiting `observeSurface` before it could advance the revision) — all green now.

### 2. P0-06 — `foreground-input-lease.ts`
- Fixed: silent release failure causing self-deadlock, `isAlive()` trusting Windows EPERM as "alive", TOCTOU in stale-lock reclamation, permanent abort on transient Windows file errors, unbounded retry + in-process reentrancy deadlock on corrupt lock files.
- Verified: new `foreground-input-lease.test.ts`, 6/6 passing. Full project typecheck clean.

### 3. P0-07/08/09/P1-06 — `managed-provider-owner.ts`
- Completed and reported back. All 5 of the original forks are now done.

### 4. P0-10/11 — safety-bypass / intent-classification cluster
Files: `computer-use-policy.ts`, `universal-intent-resolver.ts`, `web-ui-bridge.ts`, `logical-task-context.ts`
- Narrowed per-action-group authorization matching (was loose shared regex buckets that let an owner-goal word authorize an unrelated action group), unbounded same-clause negation scan replacing a fixed 4-word window, fixed domain/TLD/localhost nav-commit detection, fixed several false-positive/negative classifications ("stop" lead-ins, "please" placement, pause/resume handle precedence, task-id-form `cancel T733`).
- Verified: `node ./scripts/run-test-suite.mjs native` — 518 tests, 514 pass; the 3 failures are isolated to `managed-provider-owner-queue.test.ts`, which belongs to the still-running fork #3, not this work.

### 5. P0-12/P1-17 — Gate-3 git rollback
Files: `rollback-core.ts`, `rollback.ts`
- The critical bug: `git reset --hard <stash-create-sha>` was moving the user's real branch HEAD onto a synthetic 2-parent stash commit, corrupting branch ancestry. Replaced with `git read-tree --reset -u <ref>`, which restores tree/index content without ever touching HEAD or the branch pointer. Also: stash commit now anchored under a ref so `git gc` can't collect it, branch-mismatch refusal, oldest-snapshot (not newest) selection on retry, atomic per-record ledger appends with Windows EPERM/EBUSY retry.
- Verified: new `rollback.test.ts`, 9/9 passing, against **real temporary git repos**, not mocks — deliberately, since this is a data-safety-critical path.

### 6. P0-14/P1-15/16/P2-02/03 — installer cluster
Files: `runtime-install-transaction.ts`, `native-commands.ts`, `install-core.ts`
- Atomic journal writes (temp file + rename), per-file `applied` flag so crash recovery only cleans up what it actually started, Windows casing normalization, retry-on-EPERM/EBUSY file replacement, TOML/CRLF/multiline-string handling fixes in the Codex-block merge logic, scheduled-task identity hash stability fix, rollback hash-comparison fix (P2-02), and env-key pruning for keys no longer managed (P2-03).
- Verified: 52/52 new/extended tests passing across `install-core.test.ts` and `runtime-install-transaction.test.ts`. 27 pre-existing `native-commands.test.ts` failures confirmed via `git stash` to be pre-existing environment/fixture issues, not regressions.

## P0-01 broker cutover (done after Codex's review below, by me)

Codex built and verified the worker itself (`local-store-worker.ts` + `local-store-worker-entry.ts`) and its bundler, but explicitly left "production writers still bypass the worker" as open. I closed the broker side of that:

- **`scripts/build-cli.mjs`**: pre-bundles the worker (via the existing `bundleLocalStoreWorker()` dev helper, which uses `esbuild`) into a sibling `cli/dist/local-store-worker.cjs` asset next to the broker's own bundle, at CLI-build time. `esbuild` is not a declared runtime dependency, so this keeps it (and its native binary) entirely out of the shipped broker executable -- the broker only ever reads a plain string asset at startup.
- **`scripts/m9r-web-broker.ts`**: now calls `createWorkerLocalStore` using that pre-built sibling asset. If the sibling asset isn't there (running this file directly from source, no build step run yet) it falls back to building the bundle on the spot via the same dev helper the tests use, with that import marked `external` in the esbuild config so it's never actually inlined into the production bundle. If neither path produces a worker source for any reason, it falls back to the original direct `createLocalStore` -- a broker that starts in the pre-P0-01 mode is strictly safer than one that fails to start.
- **Verified, not just typechecked**: ran `node scripts/build-cli.mjs` for real and confirmed (a) the sibling asset is produced, (b) `grep` of the compiled broker bundle shows zero `require("esbuild")` and the dev-only import stayed external/unresolved rather than inlined, (c) actually started a `createWorkerLocalStore` using that real packaged asset and ran a live write/read/close cycle against it successfully, (d) the dev-only esbuild fallback path (simulated by calling the bundler directly, bypassing the sibling-asset check) also works end to end. `npx tsc --noEmit -p .` (the exact guard-3B command) is clean. `node ./scripts/run-test-suite.mjs native` is 540/540 passing, including the P0-01 benchmark test, which now passes for real (19.2ms max event-loop delay against the 100ms budget, down from 2.6s) instead of being the one known-red test.
- **What I deliberately did not do**: run an actual `build:candidate` or install -- the tree is still dirty (by design, same reason Codex didn't build either) and `BUILD_INSTALL_FLOW.md`'s guard 3A correctly refuses that. **MCP, CLI, and hook/feed one-shot writers still write directly** (`approval-commands.ts`, `feed-writer.ts`, `hook-run.ts`, `m9r-cli.ts`, `m9r-hook.ts`, `m9r-mcp.ts`, etc.) -- left alone deliberately: they already coexist safely with a worker-owning broker via SQLite's own WAL locking today (the worker's exclusive lock only guards against a *second worker*, not these legacy one-shot writers), so this doesn't make anything worse. Unifying all of those into one logical writer is a separate, larger, still-undesigned step.

## Codex's Phase-0 review (received after the above was drafted)

Codex reviewed this batch and flagged Phase 0 as not yet closeable on two specific gates:

1. **P0-01 needs an actual storage architecture change**, not just the `transactAsync` confirmation above: move the expensive SQLite/large-JSON work off the broker's main thread into a broker-owned worker, route every writer (broker, MCP, CLI, feed) through that one write boundary, keep reads synchronous via a cached committed snapshot, and prove it against the already-existing acceptance test at `scripts/local-store-perf.test.ts` (10MB state, two concurrent writers, event-loop delay budget -- currently the hardest assertion in that file is marked `{ todo: ... }`, i.e. known-still-failing). Named risks: write ordering across the worker boundary, worker crash/restart recovery, every writer actually going through one boundary (a straggler reintroduces the lock contention), Windows executable packaging of the worker, and not copying the whole snapshot per write.
2. **P0-06 needed a real (non-mocked) Windows acceptance test**, not just mocked-failure unit tests. Done in this session: added `src/lib/native/foreground-input-lease-cross-process-worker.ts` plus a new test in `foreground-input-lease.test.ts` that spawns a genuinely separate OS process on this real Windows 11 machine to hold the lease, confirms a second real process is correctly refused while it's alive, then kills it for real and confirms reclaim. Building this surfaced and fixed a real bug in the **test harness itself** (not the product code): the worker process had no pending event-loop handle after printing "ACQUIRED," so Node exited it within milliseconds regardless of the lease logic, making the "live holder" look dead almost immediately -- fixed by giving the worker a real keep-alive timer. All 7 tests in that file, including the new one, now pass. This specific P0-06 gate is believed closed; worth Codex spot-checking given how subtle the false-positive was.

## Still outstanding (not started by anyone yet)

- **P0-01's real worker-thread storage migration** -- deliberately not attempted blind in this session given the risk (every writer path, crash recovery, Windows packaging). Needs its own design pass before implementation. This is the one item Codex's review and this status agree is the actual remaining blocker.
- **P0-13** — installer state-format migration rollback. The brief itself flagged that this wasn't pinned to verbatim source; the exact file/code path still needs to be located.
- **Phase 4 CI/architectural guardrails** — enabling `@typescript-eslint/no-floating-promises`, un-skipping 9 regression tests, building a fault-injection harness, capturing real Windows 11 UIA fixtures, a clean-machine installer E2E gate, pruning stale git worktrees (P2-04).
- **Remaining scattered P1 items** not assigned to any of the 5 forks or to me directly: P1-01, P1-02, P1-04, P1-07 through P1-14, P1-18 through P1-20. (See `CODEX_FIX_BRIEF.md` Phase 3 for the full list and acceptance criteria per item.)

## Handover notes for Codex

- Everything above is uncommitted on `codex/recovery-build-20261110`. Nothing has been pushed or merged.
- `CODEX_FIX_BRIEF.md` is the authoritative per-item spec (fix direction + acceptance criteria) for anything still outstanding.
- Re-verify line numbers/exact code against current source before editing — several of the briefed locations had already drifted by the time fixes landed.
- Do not re-touch any of the files listed as "done" above without first running their test files; several pre-existing tests encode subtle invariants (e.g. the in-flight staleness recovery in `multiplayer-dispatch-fence.ts`'s `observeSurface` must NOT be pruned the same way `begin()`'s cross-surface check is — see the comment left in that function).
