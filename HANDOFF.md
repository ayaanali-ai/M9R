# M9R Handoff (single shared state for Claude Code <-> Codex)

Read this at the start of every session; update it before ending every session.

## Current state
- Trunk branch: `codex/recovery-build-20261110` (from `scripts/trunk-branch.txt`)
- Base HEAD before Section 1 cleanup: `aff1a59d` (three owner-workflow coordination fixes + 6 e2e baseline tests)
- Safety tag: `backup/pre-cleanup-2026-12-11` (annotated, on `aff1a59d`)

## Stabilization roadmap
- [x] **Section 1:** Repo safety, agent contract & zero-risk subtraction (this pass)
- [x] **Section 2 (mechanical gates, this pass):** no-floating-promises (Gate 2A), exact counts + zero-new-skips (Gate 2B), 10 MB event-loop + handle-cleanup test (Gate 2C)
  - [x] Fault-injection recovery tests: `scripts/daemon-fault-recovery.test.ts` (Section 3A-1)
  - [ ] Still open: captured Win11 UIA fixtures
- [ ] **Section 3:** P0 single-agent, storage, safety & rollback fixes — foreground-input-lease, process-liveness, atomic-file, approval-commands handle leaks, rollback.ts Git fix, runtime-install-transaction + replaceRuntimeFile, computer-use-policy + web-ui-bridge control/redact fixes, 40% observe failure rate + Win11 Save As/Notepad
- [ ] **Section 4:** Multiplayer & owner-workflow coordination rewrite (~900 lines replacing ~4,000+): 6 E2E invariant tests first (done: `scripts/owner-workflow-coordination.e2e.test.ts`) -> 1 SQLite workflow DAG + 1 per-connection dispatcher actor + post_note/handoff_step + 1 short-lived window fence
- [ ] **Section 5:** Clean-machine install/rollback verification & first live acceptance receipts

## Known open finding (from Phase 1 baseline, not fixed)
`owner.resume()` uses a "steer" continuation that does not revive a workflow branch that was genuinely paused while nothing is active (no new provider turn is sent). Belongs to Section 4. Also: pausing in the same tick a branch's final provider "result" is landing can fence that turn and skip its auto-review.

## Worktrees (after `git worktree prune`; 9 stale registrations were pruned)
"Clean" = no uncommitted changes outside `engine/candidates/`. Clean does NOT prove the branch's commits are merged or pushed — owner must confirm before removal. Nothing was removed.

| path | branch | state | safe to remove |
|---|---|---|---|
| C:/RunLeak/M9R | m9r-work | dirty (7) | no |
| .claude/worktrees/agent-a16c8c8f3d5ebe93f | worktree-agent-a16c8c8f3d5ebe93f | dirty (2) | no |
| .claude/worktrees/agent-aa0b7b89a66277c5e | worktree-agent-aa0b7b89a66277c5e | dirty (26) | no |
| .claude/worktrees/agent-ad37e69dff34e9215 | worktree-agent-ad37e69dff34e9215 | dirty (2) | no |
| .claude/worktrees/agent-ad3b37ef22ade8bb0 | worktree-agent-ad3b37ef22ade8bb0 | dirty (7) | no |
| .claude/worktrees/agent-adbb51c4eb640e470 | worktree-agent-adbb51c4eb640e470 | dirty (2) | no |
| .claude/worktrees/restore-managed-provider | codex/m9r-21-item-audit-close-20261017 | dirty (6) | no |
| .oathlock/worktrees/codex-context-loading | codex/codex-context-loading | dirty (6) | no |
| .oathlock/worktrees/immersive-homepage | codex/immersive-homepage | dirty (28) | no |
| .workcache/m9r-desktop-home-recovery | codex/site-recovery-20261207-desktop-home | dirty (10) | no |
| .workcache/m9r-live-site | codex/website-item-2-compact-flow | clean | yes, if branch merged/pushed |
| .worktrees/background-foreground-behavior | codex/background-foreground-behavior | clean | yes, if branch merged/pushed |
| .worktrees/combined-candidate-20261109 | codex/recovery-full-multiplayer-20261109 | clean | yes, if branch merged/pushed |
| .worktrees/demo-ready-20261110 | codex/demo-ready-20261110 | clean | yes, if branch merged/pushed |
| .worktrees/install-a2a-10175ace | codex/recovery-a2a-m9r-cursor-20261109 | dirty (25) | no |
| .worktrees/main-sync-20261015 | codex/main-sync-20261015 | clean | yes, if branch merged/pushed |
| .worktrees/multiplayer-ready-review | codex/multiplayer-release-candidate | clean | yes, if branch merged/pushed |
| .worktrees/multiplayer-stream-runtime | codex/multiplayer-stream-runtime | clean | yes, if branch merged/pushed |
| .worktrees/pill-1229 | (detached 3595ddfd) | clean | yes, if commit reachable elsewhere |
| .worktrees/quality-pass-20261109 | codex/quality-pass-20261109 | dirty (2) | no |
| .worktrees/recovery-a2a-m9r-cursor-20261109 | codex/recovery-a2a-m9r-cursor-clean-20261109 | dirty (24) | no |
| .worktrees/recovery-t228-mode-removal | codex/recovery-t228-mode-removal | clean | yes, if branch merged/pushed |
| .worktrees/release-candidate-20261108 | falsifying-tests-chrome-gmail-20261109 | dirty (3) | no |
| .worktrees/rollback-d0cf9e88-review-20261110 | (detached d0cf9e88) | clean | yes, if commit reachable elsewhere |
| .worktrees/typecheck-fix-20261015 | codex/fix-root-typecheck-20261015 | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-aware-prototype | prototype/aware-generator | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-background-input | feat/background-input-channels | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-claude-fixes | claude/one-pill | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-cursor-anim-wt | feat/cursor-overlay-move-anim | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-dashboard | claude/dashboard-v2 | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-jev | claude/jev-assign | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-launch | launch/m9r-pill-rooms-dashboard | dirty (7) | no |
| C:/RunLeak/runleak-pill-app | fix/pill-dictation-and-workspace-window | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-track-b | codex/track-b-openbot | dirty (15) | no |
| C:/RunLeak/wt-audit-extract | codex-audit-extracted | clean | yes, if branch merged/pushed |
| C:/RunLeak/wt-audit-old | (detached bca2457d) | clean | yes, if commit reachable elsewhere |
| C:/tmp/oathlock-recording-deploy | (detached f60745bd) | dirty (2) | no |

(Relative paths are under `C:/RunLeak/runleak/`.)

## Dead/Legacy Modules Audited (Grep Results)
Nothing below was deleted in this pass.

- **`src/lib/native/web-live-sessions.ts` (1,423 lines):** still imported by live code. `managed-provider-owner.ts` imports `CODEX_WEB_PREFACE, opencodeExePath, projectRoomId, sharedProjectMemory, webAgentPrompt, webMcpServerCommand, writeWebMcpConfig, WebAgentConfig, WebLiveSessionsDeps`; `scripts/m9r-web-broker.ts` imports `loadAgentsConfig, projectRoomId`. Also imported by tests (`logical-task-context.test.ts`, `native-store-and-hook.test.ts`, `web-live-sessions.test.ts`) and gated in `scripts/implementation-order-gate.mjs`. **`createWebLiveSessions` (line 517 to EOF) has no production caller** — only `scripts/web-live-sessions.test.ts` calls it, and `production-boundary.test.ts` asserts the broker does NOT reference it. -> Needs Safe Extraction: move the live exports into a small module, then delete `createWebLiveSessions` and its test.
- **`src/lib/native/multiplayer-run-coordinator.ts`:** imported by `src/lib/native/multiplayer-runtime.ts` (live) and its own test; listed in `scripts/build-cli.mjs` and the implementation-order gate. Not dead.
- **`src/lib/native/multiplayer-surface.ts`:** no importer in `src/`. Referenced only by `scripts/multiplayer-surface.test.ts` and the `scripts/build-cli.mjs` module list. Likely dead in production -> candidate for removal with its test and the build-cli entry (needs `build-cli.mjs` edit, out of scope for Section 1).
- **`pill/chatter.html`, `pill/src/chatter.ts`, `pill/src/chatter.css`:** NOT dead. `pill/vite.config.ts:24` builds the `chatter` entry and `overlay/src-tauri/tauri.conf.json:52` loads `chatter.html`; `overlay/src-tauri/src/main.rs` drives a `chatter` window.
- **`hook/` (Rust crate: Cargo.toml, src, target):** the shipped `m9r-hook.exe` is retired (`scripts/install-m9r.test.mjs` asserts it is never installed). No `package.json`/workflow/Cargo reference to the crate found. `scripts/build-engine.mjs:228` and `n1/n2-acceptance.mjs` reference the JS `m9r-hook.js`, not this crate. -> Candidate for removal; confirm with owner. (`hook/target` is build output.)

### Needs Safe Extraction / Removal
- `createWebLiveSessions` in `web-live-sessions.ts` (see above).
- `multiplayer-surface.ts` + `scripts/multiplayer-surface.test.ts` + `build-cli.mjs` module-list entry.
- `hook/` Rust crate.

### Deletion candidates NOT removed because they are referenced
- `oathlock-session.md` — used by `scripts/agent-run-cli.test.ts` (lines 162-257).
- `examples/sample-traces/oathlock-{clean,messy}-coding-agent.{json,jsonl}` — used by `scripts/export-oathlock-trace.ts`, `scripts/analyze-oathlock-trace.ts`, `scripts/oathlock-trace-fixtures.test.ts`.
- Docs kept in `docs/` because code/README references them: `CHATTER_MESSAGE_TEMPLATE_RULES.md`, `INSTALL_EXTENSION.md`, `SECURITY.md`, `M9R_CUMULATIVE_RELIABILITY_AND_DEMO_TRACKER_2026-10-10.md` (`build-engine.mjs`), `OPEN_CORE_*.md` + `PUBLIC_RELEASE_ALLOWLIST.md` (open-core release scripts).
- Also kept (current work, deliberate): `M9R_MASTER_RECONCILIATION_AUDIT_2026-12-11.md`, `M9R_GEMINI_CROSSCHECK_AUDIT_2026-12-11.md`, `M9R_UNIFIED_FIX_PLAN_2026-12-11.md`. These were not on the keep-list but are the active Section 4 inputs (the e2e test file cites two of them).

### Removed this pass (zero references in src/ scripts/ overlay/ pill/ package.json .github/)
- `docs/recovery/*.zip` (4), `docs/recovery/pill-installed-c6169a92{,-portraits.md}`, `docs/recovery/pill-preview-3ed31da1/`
- `diagnostics/M9R_WP0_*` (20 files), `diagnostics/checkpoints/` (3 files)
- `prototypes/aware/` (3 files; code survives on branch `prototype/aware-generator`)
- 62 unreferenced top-level docs moved to `docs/archive/` via `git mv`.

## Section 2 results (2026-12-11)
### Gate 2A: `@typescript-eslint/no-floating-promises` (hard error)
- Config: `eslint.config.mjs` (type-aware `projectService`) over `src/**/*.ts(x)` and `scripts/m9r-*.ts` (1,010 files). Runner: `scripts/lint-floating-promises.mjs` (`npm run lint:native`). Wired into `check:native`, `check:full` (`codeCheckPlan`), `.github/workflows/ci.yml`, and Guard 3B in `scripts/build-candidate.mjs` (after `tsc`, before any compile). `BUILD_INSTALL_FLOW.md` Guard 3B updated.
- Initial violations (before any code edit): **112** in 26 files. 41 of them were top-level `node:test` `test(...)` calls (the runner owns that promise) — handled by `allowForKnownSafeCalls` for `node:test`, not by any disable comment. The other **71** were real and are fixed. Zero `eslint-disable` comments were added.
- Real bugs among them: `claude-delivery.ts` assigned `const recovered = store.reconcileLiveProviderConnection(...)` (a Promise) and tested `!recovered`, which is always false, so a failed recovery never revoked the identity. `hook-handler.ts` wrapped the same async call in `try/catch` without awaiting, so its `catch` could never fire.
- Awaited (durable state / lifecycle): `approval-commands.ts` (`runTasks`, `runTaskLog`, `runDecision` now async), `m9r-cli.ts` (issue/revoke identity), `mcp-server.ts` (`markResultShown`, `setCursor`), `task-desktop-stage.ts` (`pauseTask`), `codex-watch.ts` (`refresh()` now async), `feed-writer.ts`, `claude-delivery.ts`, `hook-handler.ts`, and most sites in `managed-provider-owner.ts`.
- Explicit `.catch` / surfaced to the owner (synchronous call sites that cannot await): `web-ui-bridge.ts` (`pauseAgent` helper reports a failed pause to the owner), `managed-provider-owner.ts` (`persistInBackground` for stop/cancel/pause-all; `recordTaskRuntimeBuild`/`recordTaskProviderUsage` are telemetry), `web-live-sessions.ts` (dead in production; `inBackground`), UI components, `mission-relay-client.ts` reconnect resends, `owner-pipe.ts`, `web-broker-core.ts`.
- Deliberate non-await: `managed-provider-owner.ts` `recordTaskRuntimeBuild` in `runTask` stays off the await path, because a pause can land during an extra round trip before `pausedConnections.delete` runs.
### Gate 2B: exact counts + zero new skips
- `scripts/run-test-suite.mjs` prints `tests / pass / fail / cancelled / skipped / todo` per batch and in `TEST_TOTAL`; `scripts/check-code.mjs` copies the exact counts into `.workcache/code-check/<run>/report.json` and prints `CHECK_TEST_COUNTS`.
- Any skipped test not in `ALLOWED_SKIPPED_TESTS` (`scripts/test-suite-runner-core.mjs`) fails the suite by name (`TEST_SKIP_VIOLATION`), as does any `cancelled` test. The allowlist holds the one owner-promoted installer test (`install-m9r.test.mjs`, "standalone package consent, setup, integrity, and uninstall paths"), which is not in the `all` manifest today.
- Verified live: a dummy `test.skip` in `m9r-compatibility.test.ts` made `node scripts/run-test-suite.mjs native` print `TEST_SKIP_VIOLATION ... DUMMY ZERO-NEW-SKIPS PROBE` and exit 1 while every node batch exited 0. The dummy was removed.
- Risk to know: `engine-mcp-smoke.test.ts` skips when `engine/dist/m9r-engine.exe` is absent. It is not in the manifest today, so it cannot trip the gate; if it is ever added, a clean-machine build (Section 5) will need the engine built first.
### Gate 2C: `scripts/local-store-performance-gate.test.ts` (registered in `test-files.json` and `NATIVE_TEST_FILES`; run isolated)
- Real worker-backed SQLite store, 10,325,414-byte state (450 tasks x 64 stage timings, 2,500 receipts), 2 writers x 6 rounds, task polls every 25 ms, full-state `snapshot()` every 100 ms, `monitorEventLoopDelay({ resolution: 10 })`.
- Measured: **p50 16.679 / p95 21.955 / p99 24.150 / max 24.183 ms** (budgets: p99 < 50, max < 150). Not a Section 3 blocker. Note `monitorEventLoopDelay` includes the 10 ms timer resolution, so an idle loop reads ~10-17 ms.
- Handle cleanup: a directly opened `LocalStore` closed with `close()` and then `rmSync(dir, { recursive: true, force: false, maxRetries: 0 })` succeeds on the first try. A control run without `close()` fails with `EPERM`, so the check is sensitive.

## Section 3A-1 results (OS primitives + daemon fault-injection gate)
- `check:full`/`check:native` now run in two phases (`codeCheckPlan`): the tests alone, then typecheck + floating-promise lint in parallel. The 2026-12-11 548 s `oathlock-watchdog` stall was the type-aware lint and `tsc` saturating the CPU beside 20 s timer tests.
- `process-liveness.ts`: pid validated up front (`isProcessAlive(0)`, `(1.5)`, `(NaN)` were reported ALIVE before: signal 0 is the caller's own process group, and a non-integer throws a non-ESRCH error). New `isProcessAliveAsync` (bounded async `execFile`); `startParentLivenessWatchdog` now uses it with an in-flight guard (no sync `powershell.exe` on the event loop). Sync `isProcessAlive` stays for the store's sync lease checks (`local-store.ts`) and still blocks up to 5 s on a Windows EPERM — those sync callers remain open for Section 3B/4.
- `foreground-input-lease.ts`: shared async liveness; an `owner.json` naming our OWN pid but a token we do not hold is debris, not a live holder (`heldTokens`); release atomically renames the lock to a `.gone-<uuid>` sibling before deleting; stale reclaim does the same with a re-check of the renamed directory and ENOENT-as-reclaimed; the stale-reclaim branch is bounded by the 20 s acquire deadline; a second lease instance on the same path re-enters from inside a leased operation (`heldLockPaths` AsyncLocalStorage). Known residual: a rename cannot be compare-and-swapped, so a still narrower reclaim race remains by construction (documented in code); a failed graveyard delete leaves a `<lock>.gone-*` sibling.
- `process-tree-termination.ts`: pid validated (never `taskkill` for `0`, negatives, fractions or our own pid), absolute `%SystemRoot%\System32\taskkill.exe`, timer `unref()`, throwing fallback contained, returns a `Promise<void>` (callers `void` it).
- `atomic-file.ts`: `renameStateFileAsync` (timer backoff). Migrated: `desktop-pill-state` publish (`writeDesktopPillStateAsync`, serialized latest-wins, used by the broker's 150 ms snapshot timer). Audited and NOT migrated (synchronous callers behind synchronous interfaces, rare writes, worst case ~110 ms): `task-desktop-stage` policy, `windows-desktop-stage` registry (under a sync file lock), `browser-space-ledger`, `owner-work-mode`, and the CLI-process-only `native-commands`/`m9r-cli`.
- `multiplayer-dispatch-fence.ts`: `beginSettling()` clears the heartbeat synchronously before every awaited receipt write (`commit`, `abort`, `release`, `markUncertain`) and `markUncertain` is shared, so a tick during `await persist(committed)` can no longer write an `uncertain` receipt over a successful commit.
- New gate `scripts/daemon-fault-recovery.test.ts` (+ `process-liveness.test.ts`), registered in `test-files.json` and `NATIVE_TEST_FILES`. Closes the Section 2 "fault-injection recovery tests" item. Captured Win11 UIA fixtures remain open.

## Section 3A-2 results (CLI handle leaks + rollback)
- `approval-commands.ts`: ten commands (`runPurgeStaleApprovals`, `runTasks`, `runDecision`, `runAllow`, `runSessions`, `runSessionsJson`, `runLink`, `runUnlink`, `runRules`, `runRevoke`) leaked a SQLite handle each (`EPERM` when the state dir was removed); all close now (`withStore`). `runTasks` counts and lists pending approvals across ALL tasks, not just the last 20. `runDecision` applies the decision only if the task is STILL pending, atomically (`LocalStore.setApproval(id, approval, expected)`), and reports `deferred`/`skipped` Codex deliveries. `runReconnectProvider` is now async: requires a human context, launches through a shell on Windows (`.cmd` shims), and reports failure for a spawn error or fast non-zero exit instead of claiming success. Callers: broker `pillActions.reconnect` now `await`s it.
- **Spec premise did not match the code.** The rollback code ALREADY did not run `git reset --hard <stash sha>`: undo uses `git read-tree --reset -u <ref>` (HEAD and the branch pointer never move), checks the recorded branch, anchors stash objects under `refs/m9r/rollback/`, refuses capture on a dirty tree when `stash create` fails, and picks the OLDEST snapshot. Those scenarios (a: dirty undo is a working-tree edit and not a WIP merge, c: branch switch refused, d: retry picks the original) pass against both the old and new code; they are now regression guards in the gate. `headSha`/`stashRef` fields were NOT added (`ref` already is one or the other and `hadUncommittedChanges` says which); `reset --hard headSha` + `stash apply --index` was deliberately not adopted because it would discard any commits the task made.
- Real rollback gaps fixed in `rollback.ts`: a clean-tree HEAD baseline is now pinned too (a rewritten branch could orphan it) and every retry's pin is released after a revert (only the first snapshot's pin was); capture refuses when `stash create` succeeded but returned nothing while `status` lists tracked edits; revert refuses when the current branch cannot be read (it used to proceed); the ledger trim uses `renameStateFile` (also retries `EACCES`; the old retry spun the CPU and skipped it). Not needed, so not done: a fallback git identity for `stash create` (git supplies its own "git stash" identity; verified with `user.useConfigOnly`).
- **Gate hole found and closed:** the only two tests living under `src/` (`foreground-input-lease.test.ts`, `rollback.test.ts`) were never run by `run-test-suite` (it reads `scripts/` only). Both moved to `scripts/` (`foreground-input-lease.test.ts`, `rollback-git.test.ts`) and registered, along with the new `approval-commands.test.ts`. The 3A-1 lease tests I edited there had therefore not been in any gate until now.
- Perf-gate note: `local-store-perf.test.ts` (cached-read p99 < 1 ms) is environmentally noisy on this shared machine: 0.26 / 1.24 / 2.09 ms on three consecutive runs with this commit's `local-store.ts` change REVERTED, 0.10 ms on a quiet run. Not caused by this work; the budget is unchanged.

## Section 3A-3 results (runtime installer rollback + config merging)
- **Most of the 3A-3 prompt was already true in the code** (verified by reading, and by tests that pass on both old and new code): `runtime-install-transaction.ts` already wrote its journal atomically (`writeFileAtomic` + Windows retry), persisted a per-file `applied` flag before mutating, verified rollback against `previousSha256`, compared the target case-insensitively on win32, isolated per-transaction failures, and did not claim "Preserved transaction" after pruning it; `replaceRuntimeFile` already retried EPERM/EBUSY/EACCES and guarded its `finally` cleanup; `install-core.ts` already escaped \n \r \t, regex-escaped the server name, scoped the marker to the header that follows it, took a `target` in `standingInstructionStatus`, matched hooks by `(marker, matcher)`, deleted `timeout`, used `WindowsIdentity.GetCurrent().Name` and `-TaskPath`. `hashLocalBrokerScheduledTaskDefinition` deliberately does NOT prefer `userSid` over `userId` (the code's own comment explains why a SID-preferring stored hash would false-drift) — left as is.
- Real gaps fixed, each with a test that failed first: **runtime transaction** — a failing final rollback journal write no longer masks the original update error; recovery skips a well-formed journal for a SIBLING target (and `hasPendingRuntimeTransaction` no longer counts it) instead of failing the pass; recovery now undoes interrupted updates NEWEST first (oldest-first ended at a middle state); an `applied`-less legacy journal removes a new-file target only if it is byte-identical to what that update installed (it used to delete anything at the path); `applied:false` skips existed:true entries too; prune now discards >24 h abandoned `preparing` directories (recovery already did) and retries `unlink`/`rmdir`/`rm` on Windows. **Codex config.toml** — CRLF files made the marker unrecognizable (`.` does not match `\r`), so every run rewrote the block, duplicated the marker and mixed line endings; the comment sitting directly above the NEXT table was swallowed into our block and deleted on replace/remove; TOML strings now escape every control character (\uXXXX), not only \n \r \t. **Hooks** — a changed `matcher` left the old group beside the new one (both fired); stale managed groups are now dropped, user hooks and still-wanted matchers untouched.
- Deliberately NOT changed: `applyStandingInstruction` still rewrites a CRLF block to the canonical LF block (an existing test, "tolerate CRLF line endings", pins that; only `standingInstructionStatus` is CRLF-tolerant by design).
- **Gate coverage hole (important):** `scripts/test-files.json` registers 273 of 458 test files; ~190 are in no gate at all (`check:full` and Guard 3C run only the manifest). Many guard code we touch (`web-ui-bridge`, `multiplayer-mutation-scheduler`, `runtime-install-transaction`, `native-codex-watch`, and the Phase 1 `owner-workflow-coordination.e2e`). This pass registered twelve that pass: `runtime-install-transaction`, `native-codex-watch`, `owner-workflow-coordination.e2e`, `web-ui-bridge`, `web-broker-server`, `task-delivery-pump`, `task-lifecycle-events`, `local-store-mutation-receipts`, `multiplayer-mutation-scheduler`, `multiplayer-target-identity`, `runtime-build-identity`, `owner-work-mode-lifecycle`. `native-codex-watch.test.ts` had 5 pre-existing failures (it compared the async `tick()` promise to a number); fixed with `await`. Still unregistered AND failing for unrelated reasons: `stage-operation-receipts` (3) and `owner-work-mode` (2) fail teardown with `EPERM` on an unclosed store handle (the same leak class as 3A-2). **Next: a dedicated pass to run every unregistered file, triage, and register or retire each.**
- Not exercised by the gate: `install-m9r.test.mjs` / `install-audit-runtime.test.mjs` (installer) and any real-installer behavior; `replaceRuntimeFile` is module-private and has no direct test.

## Section 3A-4 results (test triage + manifest completeness guard + check:native speed)
- **check:native 586 s -> 92 s** (tests 79 s, floating-promise lint 8 s warm, native typecheck 9 s incremental). Before: tests ~175 s incl. 71 s of real-git `rollback-git`, typecheck 63 s, lint 408 s because the type-aware lint built a TypeScript program over the whole repo (1,008 files) — building that program, not linting files, was the cost. Now `npm run lint:native` (= `--scope=native --cache`) lints only `src/lib/native/**` + `scripts/m9r-*.ts` (179 files) against a narrow program (`eslint.native-floating.config.mjs`, `scripts/tsconfig.native-lint.json`): ~84 s cold, ~13 s warm. The full 1,008-file, uncached gate is `npm run lint:floating-promises` and is what CI, Guard 3B and `check:full` run. The two configs share one rule definition (`eslint.floating-promises.shared.mjs`). Caveat: ESLint's content cache can miss a violation caused by a TYPE change in another file, so the cached local run can be falsely green; the uncached full gate cannot. `rollback-git` (16 real-git tests) stays in `all`/Guard 3C but left `NATIVE_TEST_FILES`. Slowest native files standalone: task-desktop-stage 38 s, mcp-inbox 30 s, web-ui-bridge 19 s, cua-stage-driver 18 s, managed-provider-owner-queue 13 s.
- **Triage of the 187 unregistered test files** (each statically inspected before anything ran): **A native/broker/core runtime 68** (62 registered, 6 quarantined), **B web/mission/room/bench/separate-package 102** (excluded, with the npm script that runs each where one exists), **C live/manual/artifact/real-process 17** (never run), **D retired 6** (the six historical delivery-contract files that `run-test-suite.mjs` hard-coded as skipped; they are now recorded in the exclusion manifest and the hard-coded list is gone). Category A ran only in an isolated temp HOME/USERPROFILE/APPDATA/M9R_HOME sandbox with no live launcher.
- Registered (62): a2a-thread-format, agent-input-stream, browser-space-ledger, codex-app-server-adapter, cross-agent-capture-core, cross-agent-capture-setup-core, desktop-pill-presence, engine-build-transaction, engine-update-core, finding-ledger-core, hosted-agent-session-core, inbox-core-bracket-injection, legacy-browser-extension-cleanup-core, memory-export-core, multiplayer-action-policy, multiplayer-contract, multiplayer-presence, multiplayer-run-coordinator, multiplayer-surface, native-cloud-memory, native-control-region, native-dispatch-contract, native-event-attribution, native-input-channels, native-resume-command, native-risk, native-session-activity, observation-capability-carryover, observation-modality-ledger, observation-modality-stats, opencode-capture-backfill, opencode-cli-core, opencode-daemon, opencode-result, opencode-session-core, page-notes-core, pill-humanize, production-boundary, provider-health, provider-model-picker, raw-mention-hook-capture, ripgrep-search-flag-injection, room-relay-core, stage-operation-receipts, stage-save-as, task-completion-contract, turn-scheduler-core, ui-tree-cache, universal-intent-resolver, universal-intent, vendor-launch-core, web-approval-core, web-authority-cli, web-authority-store, web-authority, web-broker-client-stage, web-broker-runtime, web-opencode-acp, web-powers-core, web-powers-mcp, web-setup-core, workflow-preferences.
- Fixed to register: `native-input-channels`, `observation-capability-carryover`, `observation-modality-stats`, `stage-operation-receipts`, `task-completion-contract` — each leaked an open LocalStore handle into its own teardown (EPERM); they now use `scripts/test-store-cleanup.ts` (tracks and closes stores before `rmSync`).
- **Quarantined (Category A, deeper pre-existing failures; recorded in `test-manifest-exclusions.json` with reasons, for Sections 3B/4):** `owner-work-mode` (2/6) and `stage-popup-click-gate` (5/5): both now hit `DesktopInputNotDispatchedError(target-identity)` "Attach or launch the exact app with m9r_stage_app…" — the fixtures predate the exact-app-handle requirement (3B); `page-notes-mcp` (1/3): expects "/token is malformed/", tool now says "M9R could not verify this agent connection" (needs an owner decision); `native-event-sync` (2/2): ENOENT on `.m9r/sync/<id>.json` (stale since the async store migration); `task-stage-notice` (1/3): EPERM teardown persists even after the test closes its store — a handle is opened inside the code under test; `opencode-identity-plugin` (3/14): fails under an isolated HOME.
- **Disclosure:** `m9r-native-agent-loop` and `m9r-native-provider-adapter` were first classified A, and DID run in the sandbox. Static scan missed that they load `.env.local` and (via a dynamic import) query the configured Supabase backend's credential service. They issued a read-only lookup for a non-existent workspace id and wrote nothing; both are now Category C and will not be run again outside a deliberate live session.
- **New guard:** `scripts/test-manifest-completeness.test.ts` (in `test-files.json` and `NATIVE_TEST_FILES`) fails if any test file git knows about (tracked, or new and not ignored) is in neither `scripts/test-files.json` nor `scripts/test-manifest-exclusions.json`, if an exclusion has no category/reason, is stale, or overlaps the gated manifest. Proven against a dummy `scripts/_dummy-unregistered.test.ts`.
- **Runner bug found by the zero-new-skips gate:** `testSummary` read the first `skipped N` anywhere in a batch's output, so a test that merely printed "[memory-export] skipped 1 duplicate archived session" counted as a skipped test. It now anchors to the reporter's own summary line (last match); a unit test pins it. The runner also now prints `TEST_SKIP_EVIDENCE` when node reports a skip it cannot name.
- `install-m9r.test.mjs` was NOT registered even though its single skip is allowlisted: it runs the real PowerShell installer against a built `engine/dist` package with HKCU/process side effects, so it is Category C (run with `npm run test:installer` on a prepared machine).
- AGENTS.md Section 3 gained rule 7: no real OS side effects, live auth CLIs, browser tabs or real `~/.m9r` writes when proving a test fails against pre-fix code.
- Next: Section 3B.

## Last Session Handoff
- Model: Claude Sonnet 5.5 (`claude-sonnet-5-5`)
- Last commit before this pass: `6d3404a9` (Section 3A-3)
- Section 2 commit: see `git log -1 --format=%h` for "ci: enforce no-floating-promises, zero-new-skips, and 10MB event-loop gate (Section 2)"
- Next exact step: Section 3B (`computer-use-policy.ts`, `web-ui-bridge.ts` control/redact, `stage-save-as.ts`, `cua-stage-driver.ts`, the 40% observe failure rate, Win11 Save As/Notepad), each with a failing test first; the quarantined `owner-work-mode` and `stage-popup-click-gate` belong to it (exact-app-handle requirement).

## Website design re-entry — 2026-12-11
- Canonical root remains `C:\RunLeak\runleak` on `codex/recovery-build-20261110` at `6d3404a9`. Preserve the existing uncommitted reliability changes; there are no website source edits in this root tree.
- `src/app/page.tsx:1-9` renders `ReferenceHome` and only handles `invite` and `waitlist` query parameters. `?preview=desktop-home` does not select another design; localhost currently serves the existing M9R homepage.
- The clean saved website line is branch `codex/website-item-2-compact-flow` at `77c261d7`, listed in the prior handoff at `.workcache/m9r-live-site`. Its Dec 5 work includes the logo-led hero, blank folder-card preview, compact/softened folder cards, and manifesto/footer collage.
- A separate Dec 7 desktop-home recovery tree is listed at `.workcache/m9r-desktop-home-recovery` on `codex/site-recovery-20261207-desktop-home`, with 10 uncommitted changes in the prior handoff. It has not been inspected or changed in this session because the current repo instruction confines work to the canonical root.
- Stash `178f3c0d` (Dec 6, “unrelated-website-collage-wip-stash-for-build-4”) contains an experimental `DesktopHome` and desktop-pin assets: a head-shaped field of tiny folder glyphs, seven image tiles, an old Finder-style menu, and folder dialogs with “Open folder” links. This is an older concept and was not applied.
- No SD-card/slot implementation was found in the current root source, the clean Dec 5 website branch, or that Dec 6 stash. The exact slot work may be among the 10 uncommitted desktop-home changes; those remain uninspected.
- Local preview was restarted from the canonical root and returned HTTP 200 at `http://localhost:3000/?preview=desktop-home`; it is the `ReferenceHome` page, not the unreconciled desktop-home work.
- Clean saved website branch preview is running at http://localhost:3001/?preview=desktop-home (HTTP 200, Next 16.3.8 webpack using the root dependency install); the root preview remains on port 3000. Opening a visible browser tab failed because the CUA kernel could not write its assets.

## Active website source of truth — 2026-12-11
- The user supplied “M9R Website — Final Build Document — Dec 11” and states it supersedes every earlier website brief. Use it as the sole design/copy source; the existing localhost:3000 homepage is slated for replacement.
- This turn was a read/understand pass only. No website source or visual assets were changed.
- Target experience: a physical-feeling desktop canvas (layered metal/chrome/frosted glass), portrait head logo as inspected hero, free blackletter headline, six colored SD-card navigation items on the left and liquid-glass waitlist card on the right. One-click card insertion into the bottom reader slot opens one draggable frosted window; Join always opens the waitlist.
- Build exact window copy/content from the brief. Preserve $17 for first 500 then $27; never invent the claimed count. Use the specified type, colors, motion, bottom keyboard/menu/sound, fake app dock/windows, light CRT edge, and gradient footer.
- Hard exclusions: old homepage routes, folder pyramid/cards as navigation, “Open folder”, top bar, notch, head mosaic, product screenshots, generated logo/images, made-up copy/prices/stats, and big footer wordmark.
- Before implementation, review the referenced images/package and supplied logo assets. Surface the brief’s internal ambiguities at planning time: notch is excluded while a typing indicator is described for a notch; Pricing specifies a card-level “Join to lock in $17” while every window is also specified to end with one Join pill; Baker/Natalie style mapping is not explicit; mobile layout beyond responsiveness is not detailed. Do not guess these details.
- Active local preview for design work is localhost:3000. The previously opened port-3001 branch preview is not the selected design target.

## Website build order — static base first (2026-12-11)
1. Establish the responsive desktop canvas and safe geometry: viewport, light CRT frame, and screen zones. No interactions.
2. Build the background materials in layers: warm off-white base, faint brushed metal, blurred CSS chrome reflection, then the translucent frosted band.
3. Compose the static hero: correctly proportioned head logo, blackletter headline, exact mono specs/status, ruler ticks, and static plus marks.
4. Place the static SD-card rail, right-side waitlist card, reader slot, keyboard/dock footprints, and verify spacing/clipping at desktop and mobile sizes.
5. Build the below-fold gradient footer and its exact small-print content.
6. Define static SD-card, window chrome, Bakers/Natalie card, waitlist, and fake-app visuals with only the approved copy; no click or animation wiring yet.
7. Review screenshots of the static composition against the supplied references; revise the base before adding behavior. Resolve or explicitly flag the brief's ambiguities (typing indicator vs deferred notch, Pricing CTA vs one Join pill, Bakers/Natalie mapping, and mobile layout specifics).
8. After the visual base is accepted, add interactions in dependency order: card insert/eject and one-window lifecycle/drag/close; Join/waitlist form; keyboard reveal/typing/click sound; dock and fake apps/calculator; then hover, cursor, motion, logo breathing, and footer drift.
9. Finish with exact-copy/pricing/link and exclusion checks, plus responsive and interaction review.

Current preview status: user-requested `localhost:3000` was restarted and verified via `http://127.0.0.1:3000/` (HTTP 200). It serves the current homepage, not the new static base. No website source code was changed in this session.

## Website build step 1 — screen geometry (2026-12-11)
- Implemented the first approved slice on `/`: responsive screen canvas, CSS grid zones reserved for the left rail / hero / waitlist / bottom controls, and the thin 16px desktop CRT border with a soft vignette. Mobile reflows at 700px to a rail/hero row, waitlist row, and bottom-controls row. This is geometry only; no visible content or interactions were added.
- Files: `src/app/page.tsx`, `src/app/DesktopScreen.tsx`, `src/app/desktop-screen.module.css` (+94 lines, 0 deleted). Existing invite and waitlist query routes still render `ReferenceHome`.
- Verification: `npx tsc --noEmit -p .` passed; `git diff --check -- src/app/page.tsx` passed. Browser showed the root page as “M9R — The air between agents”; responsive geometry checked at 811x686 and 390x844; no browser console warnings/errors. No regression test applies to this static layout-only addition.
- Localhost: dev server at `http://localhost:3000/` returned HTTP 200 and is left running.
- Status: source-only (preview verified; no production build or install).

## Fresh-start website package reviewed (2026-12-11)
- Read all three package documents in full (`00-README-START-HERE.md`, `00-QUALITY-BAR-PASTE-TO-CODEX.md`, `01-BUILD-DOC.md`), all reference images in `references/`, `new-pins/`, and `logo/`, the full TentUI component + README + registry, and the full older folder-card component + usage + README. Confirmed the registry-embedded TentUI source exactly matches the standalone TSX.
- The final build document remains the design/copy source. The quality bar adds strict craft/performance requirements, especially spring-like choreography, reduced motion, designed focus/error states, and responsive hierarchy. No code was changed in this review.
- Package has 15 named reference images plus two new-pin images and the supplied logo. DERM has no still image; the Bakers X card images are missing. The logo asset in the package visibly uses orange material; keep the hero image swappable and confirm before recoloring or substituting if its orange conflicts with the final palette.
- Older folder-card reference is not to be copied wholesale: it is a generated-art frosted folder with add-file/menu/“Open folder” behavior, while the final spec calls for SD cards, specified cards/windows, no generated art, and no “Open folder”. The final spec's typing-indicator-in-notch direction conflicts with its explicit no-notch rule; defer until resolved.
- Extracted reference images were reviewed from a temporary `.workcache` folder and removed afterward. No assets were copied into the website.
