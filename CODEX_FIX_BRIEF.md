# Codex Fix Brief — M9R Reconciled Audit Remediation

Full handoff for executing fixes against [`M9R_RECONCILED_AUDIT.md`](./M9R_RECONCILED_AUDIT.md) (the fully-reconciled three-way audit: Gemini static sweep + Opus codebase sweep + Codex live runtime/installer audit, 14 P0 / 20 P1 / 4 P2 defects, all verified against verbatim source). This brief sequences the work into phases, gives per-item fix direction, and states acceptance criteria so each item can be verified independently.

**Ground rules for this pass:**
- Work phase by phase, in order. Do not skip ahead to P1/P2 items while P0s are open.
- Every fix needs a regression test that fails before the fix and passes after, reproducing the exact mechanism described (not just a smoke test).
- Do not touch `web-live-sessions.ts` beyond deleting it (P2-01) — it is confirmed dead code, not a second implementation to maintain.
- Where a fix touches Windows-specific behavior (anything under `src/lib/native/*lease*`, `*process*`, `*save-as*`, `*control-region*`, `native-commands.ts`, `install-core.ts`, `runtime-install-transaction.ts`), validate on a real Windows 10/11 box, not just CI's mocked UIA tree — several bugs in this audit exist specifically because earlier tests used synthetic 2-control mocks instead of real Win11 accessibility trees.
- Flag immediately (don't silently fix) anything in this brief whose described mechanism doesn't match current source — the underlying files may have moved since this audit was taken.

---

## Phase 0 — Stop the Bleeding: Permanent Broker Bricks (P0-01 through P0-09)

These are the "once this happens, the only fix is deleting state.db or restarting" class of bugs. Fix in this phase, in this order, because several share root cause in `local-store.ts` / `multiplayer-dispatch-fence.ts`.

### P0-01 — SQLite single-blob synchronous stall
**Files:** `src/lib/native/local-store-sqlite.ts`, `src/lib/native/local-store.ts`
**Fix direction:**
- Split the single `kv(id=1)` JSON blob into normalized tables — at minimum pull `mutationReceipts` and any per-surface timing data out of the hot blob into their own rows/tables, so a single mutation receipt write doesn't require rewriting 5–10MB.
- Move `DatabaseSync` usage off the main thread (worker_thread) or make writes genuinely async/batched so a write under `BEGIN IMMEDIATE` can't hold the lock for 120–250ms+ while blocking the event loop.
- Establish the broker as sole DB writer (no other process opens the same `state.db` for write) so lock contention across processes isn't a factor at all.
- Raise/tune `wal_autocheckpoint` appropriately once the blob is split, re-measure.
**Acceptance:** New test asserts `eventLoopDelay.maxMs` stays below 100ms under a 10MB state + 2 concurrent writers (see P1-20 — this is the same test infrastructure both items need).

### P0-02 / P0-03 — Heartbeat vs. commit() race / staleInFlightTimeoutMs reconciliation race
**Files:** `src/lib/native/multiplayer-dispatch-fence.ts`, `src/lib/native/local-store.ts`
**Fix direction:**
- The core problem: `recordMutationReceipt()`'s forward-only status guard (`claimed → anything-but-claimed`, `uncertain → reconciled` only) can race against a heartbeat or a reconciliation pass and reject a legitimate terminal write (`committed`/`aborted`), which then causes `dispatch-fence.ts` to see `record.status !== input.status` and latch a **permanent** `storeError`.
- Fix at the latch, not just the race: `dispatch-fence.ts` should never treat "the store already recorded a *different valid terminal status* for this operation" as a fatal, unrecoverable condition. If `record.status` is already a terminal state (`committed`, `aborted`, `reconciled`), that should resolve the in-flight caller's view (it already has an answer), not brick everything else on every other surface.
- Consider tightening the state machine so `uncertain → reconciled` transitions set a flag that a late-arriving `commit()`/`abort()` can still observe and act on (e.g. log + treat as already-resolved) instead of hard-failing.
- Add a cross-process/cross-tab lock or narrower blast radius: a single stale-input bug on one surface should not disable the whole store for every other agent/window.
**Acceptance:** Fault-injection test (see Phase 3 CI guardrails) that deliberately interleaves heartbeat-fires-during-persist and late-commit-after-reconcile, and asserts the broker *does not* enter a permanent `storeError` state — it recovers or degrades gracefully, scoped to the one surface/operation, not globally.

### P0-04 — 10,000-receipt hard cap, no eviction
**Files:** `src/lib/native/local-store.ts`, `src/lib/native/multiplayer-dispatch-fence.ts`
**Fix direction:**
- Add a reaper that prunes terminal receipts (`committed`/`aborted`/`expired`/`reconciled`) past some retention window (age-based, e.g. drop terminal receipts older than N hours/days) instead of keeping them forever.
- `reconcileMutationSurface()` should remove/archive rows it finalizes rather than just mutating status in place.
- Raise the cap only as a safety net after eviction exists — the cap existing at all with zero eviction is the actual defect.
**Acceptance:** Test that pushes well past 10,000 lifetime receipts (with normal commit/abort turnover) and asserts the store keeps accepting new claims because old terminal ones were pruned.

### P0-05 — Dead-window uncertain receipt deadlocks desktop|physical
**Files:** `src/lib/native/multiplayer-dispatch-fence.ts`, `src/lib/native/local-store.ts`
**Fix direction:**
- `observeSurface(physicalDesktop)` needs to also reconcile/clear `unresolvedScopes` entries for windows that no longer exist (closed), not just exact-match `surfaceId`. Cross-reference against a live window enumeration when reconciling the desktop-level surface.
- Ensure this reconciliation also runs on broker startup (since the bug text notes it "replays across restarts") so a stale uncertain receipt from a previous session doesn't deadlock a fresh broker.
**Acceptance:** Test: open a window, claim `desktop-window`, close the window without resolving the claim, restart broker, assert `desktop|physical` claims succeed.

### P0-06 — Foreground input lease: Windows permanent brick + TOCTOU
**File:** `src/lib/native/foreground-input-lease.ts`
**Fix direction (multiple independent sub-bugs, fix all):**
1. `drain()` must not swallow `rmSync` EBUSY/EPERM silently — retry with backoff (mirror the pattern needed in P1-15's `replaceRuntimeFile`), and if still failing, actively invalidate `ownPid` in `owner.json` rather than leaving a lease that `isAlive()` will consider alive forever.
2. Private `isAlive()` must not treat Windows EPERM as "alive" — EPERM from `process.kill(pid, 0)`-equivalent checks on Windows is the expected result for an **exited** PID in several scenarios; distinguish via a more reliable liveness check (e.g. query via `OpenProcess`/`tasklist` semantics already used elsewhere, cross-check against `process-liveness.ts` once P1-13 is fixed there) rather than assuming EPERM = alive.
3. Fix the TOCTOU in concurrent `removeStaleSharedLock()` calls — use an atomic compare-and-delete (check owner PID/generation hasn't changed between staleness check and removal) so a newly-acquired live lock can't be deleted by a racing stale-check.
4. `acquireSharedLease()` must not abort permanently on Windows `STATUS_DELETE_PENDING` EPERM/ENOENT — these are transient delete-pending states; retry with backoff instead of treating as fatal.
5. Partial `owner.json` (write interrupted mid-flight) should not ignore `acquireDeadline` — validate the file is well-formed before trusting it, and don't let in-process re-entrancy deadlock the acquisition queue (a lease-holder re-entering its own acquire path should succeed, not wait on itself).
**Acceptance:** Windows-only integration tests for each of the 5 sub-bugs; this file needs real Windows CI, not just unit tests with mocked fs.

### P0-07 — bridgeOnce() auto-approves "pending" agent-to-agent tasks
**File:** `src/lib/native/managed-provider-owner.ts`
**Fix direction:**
- Remove `"pending"` from the eligibility filter at line ~1148, or — if agent-to-agent delivery genuinely needs to proceed without a human in the loop — check the *reason* the task is pending (consult the same protected-action policy `approval-commands.ts` already enforces) before calling `setApproval(candidate.id, "approved")`. A task pending specifically because it's a protected action (delete/deploy/payment/secret/external message) must never be silently flipped to approved by the 150ms poll.
- Await the `setApproval` call; don't fire-and-forget a security-relevant state transition.
**Acceptance:** Test: create a "pending" task that is a protected action between two live managed sessions, run `bridgeOnce()`, assert it is NOT auto-approved and NOT dispatched.

### P0-08 — Pausing an agent undone within 150ms
**File:** `src/lib/native/managed-provider-owner.ts`
**Fix direction:**
- `bridgeOnce()` and `deliver()` must check `pausedConnections.has(profile.connectionId)` before dispatching anything to that profile, and skip/requeue if paused.
- This is a straightforward missing-guard fix — add the check at both call sites identified in the audit.
**Acceptance:** Test: pause an agent via `stop()`, let two `bridgeOnce()` ticks (300ms) pass with a peer task waiting, assert the agent is still paused and the task was not dispatched.

### P0-09 — requestPause() detached race, pauseExactTask() queue leak, stopAll() fencing gap
**File:** `src/lib/native/managed-provider-owner.ts`
**Fix direction:**
- `requestPause()`: don't return a synchronous boolean while detaching `pauseTask()`/`supervisor.interrupt()` via `void`. Either make the pause truly synchronous-complete before returning, or make callers (`deliverOwnerTurn`, `deliver`) await the actual interrupt completion before dispatching new work to the same connection.
- `pauseExactTask()`: call `dropQueuedOwnerPrompts()` as part of pausing a specific task, matching what `stop()`/`pauseAll()` already do.
- `stopAll()`: align with `shutdown()`'s behavior — fence and cancel the active task even when `connections.get(id)` is absent (don't let a missing connection map entry skip cancellation/fencing).
**Acceptance:** Tests for each of the three sub-bugs; in particular a test that pauses then immediately delivers new work and asserts the old turn is fully stopped before the new one starts.

---

## Phase 1 — Safety & Control-Path Bypasses (P0-10, P0-11, P0-12)

These are the "an agent does something the user didn't actually authorize" class — treat as security bugs, not just correctness bugs.

### P0-10 — Commit-action safety policy bypass (`COMMIT_VERBS`)
**File:** `src/lib/native/computer-use-policy.ts`
**Fix direction:**
- Replace the verb-equivalence-class + first-match approach with per-action-type matching: don't let "Read the post" authorize "Submit & Pay" just because they're grouped. Each protected action (submit/pay/send/deploy/merge/approve/erase/checkout) should match against the specific label text, not a loose equivalence class.
- `hasPositiveCommitIntent()`: widen the negation window well past 4 words/48 chars — a sentence boundary (". ", "! ", "? ", newline) should hard-reset intent scanning, not a fixed token count.
- Add the missing verbs explicitly: "Checkout", "Deploy", "Merge", "Approve", "Erase".
- Fix false positives: "Sign in" and "Accept cookies" should not be blocked as commit actions.
**Acceptance:** Table-driven test covering every example in the audit text (both false-negatives that should now block, and false-positives that should now pass) plus the exact "Read the post. Do not submit" / "Check my pay stub" → authorizes Purchase scenarios.

### P0-11 — Control/intent routing misroutes stops, pauses, and submit flags
**Files:** `src/lib/native/logical-task-context.ts`, `src/lib/native/universal-intent-resolver.ts`, `src/lib/native/web-ui-bridge.ts`, `src/lib/native/managed-provider-owner.ts`
**Resolution basis:** Per the audit, this is disputed and resolved in favor of Gemini's approach — fix via structured UI actions + strict prefix grammar + "steer"→"work" degradation + broker approval gate, NOT Opus's suggested ML/NLU classifier.
**Fix direction:**
- Emergency-stop phrases ("Can you stop", "I've told you to stop", "Stop", "Cancel", "cancel T733") must route to the actual stop/cancel handler, not fall through to "work" or "conversation" intent.
- Fix handle resolution precedence: when the UI has an agent selected in the pill AND the text says "pause codex", the explicit named handle in the text should win over the UI selection — reverse the current precedence.
- Widen `universal-intent-resolver.ts`'s `noSubmit` negation window (same class of bug as P0-10) and don't let generic words like "post"/"finish" globally flip `allowSubmit: true` — scope the check to the actual sentence/clause.
- `deliverOwnerTurn("steer")` with no active/paused task: degrade to "work" intent instead of hard-failing (per the resolution direction noted in the audit).
- Route simple verbs ("Can you please open...", "Close", "Delete", "Scroll", "Press") to their correct structured action instead of falling through to "conversation".
**Acceptance:** Regression suite covering every phrase listed in the audit entry, asserting correct routing for each.

### P0-12 — Gate-3 task undo corrupts Git branch history / destroys uncommitted work
**Files:** `src/lib/native/rollback-core.ts`, `src/lib/native/rollback.ts`
**Fix direction:**
- Never `git reset --hard` onto a `git stash create` SHA directly — that SHA is a synthetic merge commit not meant to become `HEAD`'s ancestor. Instead: capture the stash SHA for reference, and on undo, do a 3-way restore (e.g. `git checkout <stash-sha> -- .` style content restore, or `git stash store` + `git stash pop/apply` semantics) that updates the working tree/index without rewriting branch history.
- Fix the silent fallback: if `git stash create` fails (lock contention, 10s timeout, or `gitReadEnvironment()` stripping needed author config), do NOT silently record `hadUncommittedChanges: false` and proceed as if there was nothing to preserve. Either retry with a corrected environment, surface a hard error so the task doesn't start without a real snapshot, or capture via an alternate mechanism (e.g. a plain diff/patch file) as a fallback that still preserves the state.
**Acceptance:** Tests: (1) assert undo never rewrites branch ancestry / never fast-forwards past the user's actual HEAD lineage; (2) force `git stash create` to fail in a test harness and assert the task either refuses to start or still correctly preserves pre-task state via the fallback path — never silently proceeds claiming nothing needs preserving.

---

## Phase 2 — Installer & Runtime-Transaction Hardening (P0-13, P0-14, P1-15, P1-16, P2-02, P2-03)

### P0-13 — Installer state-format migration rollback loses state on failed upgrade
**Location:** live runtime / installer state-migration path (confirm exact file — audit notes this as Codex-only finding, not yet pinned to verbatim source; locate via `migrateLegacyStateJson` in `local-store-sqlite.ts` and whatever orchestrates it from `native-commands.ts`).
**Fix direction:** Treat the migration itself as a transaction with the same guarantees `runtime-install-transaction.ts` provides for binary files — snapshot the pre-migration `state.json`/`state.db` before mutating, verify post-migration integrity, and on any failure restore the verified snapshot rather than leaving a partially-migrated or lost state file.
**Acceptance:** Fault-injection test: kill the process mid-migration (or force a migration-step exception), restart, assert the prior state is intact and usable, not corrupted or lost.

### P0-14 — Runtime install transaction crash-recovery can brick updates or delete unapplied files
**File:** `src/lib/native/runtime-install-transaction.ts`
**Fix direction:**
- Make `journal()` writes atomic: write to a temp file + `renameSync` onto `transaction.json`, instead of a direct non-atomic `writeFileSync`, so a crash or AV lock mid-write can't leave a corrupt journal that permanently blocks `hasPendingRuntimeTransaction`/`recoverRuntimeTransactions`.
- Fix `recoverRuntimeTransactions()`'s case-sensitive `record.targetDir !== root` comparison — normalize path casing/separators on Windows (same normalization pattern already used correctly in `install-core.ts`'s `matchesLocalBrokerScheduledTaskContract`).
- Persist which files were actually `applied` to the journal itself (not just in-memory), so recovery doesn't blindly `rmSync` `existed: false` targets that were never actually touched because the original install refused to overwrite a pre-existing file.
**Acceptance:** Tests: (1) corrupt journal mid-write via injected crash, assert recovery either repairs or safely no-ops instead of permanently blocking; (2) case-mismatched `targetDir` on Windows still recovers correctly; (3) a file the original transaction legitimately skipped is not deleted during a later recovery pass.

### P1-15 — replaceRuntimeFile + runtime-install-transaction Windows lock fragility
**Files:** `src/lib/native/native-commands.ts`, `src/lib/native/runtime-install-transaction.ts`
**Fix direction:**
- `replaceRuntimeFile()`: widen the retry condition from EPERM-only to `["EPERM", "EBUSY", "EACCES"]` (matching the pattern `atomic-file.ts` already uses — Batch 3 finding referenced in the audit). This alone should significantly reduce real-world install failures from Defender/AV scans.
- Guard the `finally { rmSync(staged, { force: true }); }` — wrap in try/catch so a cleanup failure doesn't mask the actual lock error that caused the retry loop to exit; log but don't let cleanup failure override the real thrown error. Accept the orphaned temp file as a known, logged, cleanable-later condition rather than swallowing the real error.
- `runtime-install-transaction.ts` recovery: wrap each file's recovery step in its own try/catch so one locked file doesn't abort recovery of every other file in the transaction; process recovered journals in a deterministic order (sorted by mtime or transaction ID, not random UUID iteration order); add a cross-process lock around recovery so two broker instances can't race; add retries to `unlinkSync`/`rmSync` calls in the recovery path; add a retention/cleanup pass for "preparing"-status backups that never completed so they don't leak forever.
**Acceptance:** Tests for each: EBUSY/EACCES now retried; orphaned temp file doesn't mask real error; multi-file recovery survives one locked file; "preparing" backups get cleaned up after some bounded time.

### P1-16 — install-core.ts config corruption & uninstall lockouts
**File:** `src/lib/native/install-core.ts`
**Fix direction (each is independent, fix all):**
1. `codexBlockBounds()`: require the `# m9r-mcp` marker comment to be immediately followed (next non-blank line) by `[mcp_servers.<name>]` — don't trust a stray comment anywhere above an unrelated table. Fix the `/^\[/` regex to also match indented table headers (strip leading whitespace before testing, or test against the trimmed line). Don't let a comment immediately preceding the *next* table get captured into the current block's bounds — bound strictly at the blank-line/next-table boundary, excluding leading comments that belong to what follows. Fix `tomlString()` to escape `\n`, `\r`, `\t` (not just `\` and `"`). Fix the multiline-value filter to handle `"""..."""` blocks as a unit rather than filtering only the first line. Normalize line endings (strip `\r` before comparison) so `current === block` comparisons work correctly on CRLF files. Escape `name` before interpolating into `new RegExp(...)`.
2. `standingInstructionStatus()`: accept a `target: StandingTarget` parameter (matching `applyStandingInstruction`) and compare against `standingInstructionBlock(target)` instead of always `"claude"`, so Codex's `AGENTS.md` can correctly report `current: true`. Also normalize CRLF before comparing (and fix `removeStandingInstruction()` to strip `\r\n` as well as `\n`).
3. `mergeHooks()`: match by `(event, matcher)` pair instead of just taking the first `m9r-hook` group found, so two different matchers on the same event don't clobber each other. Include `matcher` in the update-comparison so matcher changes are actually applied, not just ignored after initial install. Fix the `timeoutSec`-removal case: when `spec.timeoutSec === undefined`, explicitly delete `current.timeout` from the merged entry instead of spreading stale `current` over `entry` (which currently retains the old value forever and reports a spurious `changed: true` every run).
4. Scheduled-task hashing: normalize `executable`/`workingDirectory` path casing and `userSid || userId` the same way `matchesLocalBrokerScheduledTaskContract` already does, before hashing in `hashLocalBrokerScheduledTaskDefinition()`, so Windows Task Scheduler's own canonicalization doesn't break ownership detection. Add `-TaskPath $task.TaskPath` to the `Start-ScheduledTask` PowerShell call (every other lifecycle call already has it). Resolve the current user identity via `[Security.Principal.WindowsIdentity]::GetCurrent()` directly instead of `$env:USERDOMAIN\$env:USERNAME`, so Entra ID / Microsoft Account logons resolve correctly.
**Acceptance:** Dedicated unit tests per sub-bug — especially a config.toml round-trip test with a realistic file containing unrelated tables, comments, and CRLF line endings, asserting init/uninstall never touches content outside M9R's own managed block.

### P2-02 — Latent rollback hash-check + misleading error message (cleanup, low urgency but cheap to fix alongside P1-15)
**File:** `src/lib/native/runtime-install-transaction.ts`
**Fix direction:** Change the rollback verification to compare `digest(file.to) !== file.previousSha256` (the recorded hash from when the backup was taken) instead of re-hashing `previous` and comparing live digests. Fix the misleading "Preserved transaction: `<path>`" error message so it isn't emitted after the transaction directory has already been pruned (`keepCount = 0`) — either don't prune before the message is possible, or don't claim preservation when `DEFAULT_COMPLETED_TRANSACTION_RETENTION` is 0.

### P2-03 — Deprecated managed MCP env vars never removed
**File:** `src/lib/native/install-core.ts`
**Fix direction:** Track which env var keys the currently-running M9R version actually manages (e.g. a static allowlist or a marker alongside each managed key), and on `mergeMcpServerJson`/`mergeMcpServerToml`, remove previously-managed keys that the new version no longer specifies, rather than treating every omitted-but-present key as user-owned.

---

## Phase 3 — Remaining P1s (Concurrency Fencing, Windows UIA, Scheduler/Queue Correctness)

Group and fix by file, since several P1s share root cause / touch the same functions.

### Concurrency fencing cluster (P1-01, P1-02, P1-03, P1-04, P1-14)
**Files:** `src/lib/native/multiplayer-mutation-scheduler.ts`, `src/lib/native/multiplayer-dispatch-fence.ts`, `src/lib/native/multiplayer-target-identity.ts`, `src/lib/native/cua-stage-driver.ts`, `src/lib/native/local-store.ts`, `src/lib/native/local-store-sqlite.ts`

- **P1-01:** `fingerprint()` must not include wall-clock timestamps (`createdAt`/`observedAt`) in what it hashes for retry-conflict detection — hash only the semantically stable parts of the operation/target, so a legitimate retry of the same in-flight operation is recognized as the same operation, not told to mint a new ID (which causes double execution).
- **P1-02:** Fix all four bypassed invariants: don't unconditionally echo live `surfaceMutationRevisions[surfaceId]` back into `scheduler.begin()` (this disables whole-surface staleness checking — only pass it through when it's genuinely validated); don't reset `regionRevisions` to 0 on restart (persist or properly reinitialize); don't hardcode `complete = true` in `nativeValueControlRegion()` (only set it true when the UIA tree capture is actually verified complete and untruncated); don't let `forget()` wipe ownership after every single action if the lock is meant to span a sequence of related actions — tie ownership lifetime to the actual scope of the operation, not "after every call."
- **P1-03:** Make `operationId`/`targetKey` validation identical in `dispatch-fence.ts`, `local-store.ts`, and `multiplayer-target-identity.ts` — pick one canonical regex/length limit and share it (e.g. export from one module, import everywhere) so a value that passes the fence can never fail the store. Fix `browserMutationTarget()` to run `validIdentifier` on `regionId` too, and `.trim()` on `tab`. Decide deliberately whether `processGeneration` should split a window into two surfaces, and if not, stop doing so.
- **P1-04:** Fix the `readState()` TOCTOU by reading `revision()` and `readRaw()` inside a single transaction (not two separate autocommit calls) so they can't observe different revisions. Don't return the live `cachedState` object and mutate it in place for `scope === "timing"` before commit — clone before mutating, or commit-then-cache. Consider not fully invalidating the cache on every commit if that's causing unnecessary 5-10MB re-parses — invalidate only the affected scope/section.
- **P1-14:** `registerAgent()`: support shared-session or case-insensitive-duplicate handles properly instead of hard-rejecting with `invalid-agent` — clarify the actual intended uniqueness constraint and relax the check to match it. Fix already-aborted `intent.signal` handling to not return `ok: true` with a dead lease, and clean up abort listeners to prevent the leak. Fix `maxReceipts` eviction to never evict a currently-active receipt, and to never produce a corrupted entry with an undefined key.

**Acceptance:** This cluster especially needs the fault-injection test suite called out in Phase 4 — write it once, exercise all five bugs against it.

### managed-provider-owner.ts remaining P1 (P1-06)
Already substantially covered by the Phase 0 fixes (P0-07/08/09 touch the same file) — fold in while there:
- Fix the TOCTOU in `deliverOwnerTurn()`/`deliver()` where `current`/`queue` are snapshotted before `await makeOwnerTask()` — re-check `active.get(...)` state immediately before acting on it after the await resolves, not just before.
- `bridgeOnce()`: reserve `active`/mark delivery before firing `void deliver(...)`, so the next 150ms tick can't pick up the same candidate again.
- `deliverOwnerTask()`: fix the 3-await TOCTOU on `active`, don't leak the 60s timer if `ownerTurnPrompt()` throws (wrap in try/finally), and actually interrupt the provider on timeout instead of just marking delivery uncertain.
- `cancelOwnerTurn()`: when the active turn is a "conversation"/"room" kind, cancel that turn (not an unrelated older paused owner task).
- `resume()`: when there's no paused task but the connection was paused, still report success (`resumed = true`) for the unpause itself.
- `shutdown()`: call `setOwnerConversationTurn` (not `cancelTask`) for active conversation-kind turns.

### Mention parsing (P1-07)
**Files:** `src/lib/native/web-ui-bridge.ts`, `src/lib/native/mention-core.ts`
- `parseMentions()`: don't hard-abort delivery just because an unknown `@handle` appears anywhere in the message — only the recognized agent mentions should drive routing; unknown handles should pass through as plain text.
- Fix mid-sentence `@claude` incorrectly triggering a broadcast — only treat a mention as a routing directive under the same rules used for a leading/standalone mention, not anywhere in free text.
- `mention-core.ts`: don't drop `@codex`/`@claude` just because a same-named file/folder exists in CWD (this should not affect mention parsing at all — decouple it). Fix mention-boundary handling after commas, Markdown syntax, and smart quotes. Fix the 38-vs-39-char alias off-by-one. Fix double-backtick/tilde code-span handling so mentions inside code spans are correctly excluded/included per whatever the intended rule is.

### web-ui-bridge.ts redaction & state bugs (P1-08)
**File:** `src/lib/native/web-ui-bridge.ts`
- `redact()`: require a higher-entropy/more-specific pattern before treating a typed value as sensitive (current rule — any 2+ char value with digits/punctuation — is far too broad and corrupts ordinary numbers like years). Scope replacement to the stored value's own context rather than a global substring replace across all chat output, so "2026" appearing legitimately elsewhere isn't mangled into "[redacted]26".
- `case "state"`: flush pending `liveSay` deltas before deleting state, not after/instead.
- `seenCommandIds`: shorten or reconsider the 30-minute suppression window for transiently-failed commands — a transient failure shouldn't block retries for half an hour.
- `stateFingerprint()`: fix truncation of older entries if that's dropping needed history.
- Bound `approvalText` growth, and ensure `close()` actually clears/cancels any running `liveSay` timers.

### Real Windows UIA failures (P1-09, P1-10, P1-13)
**Files:** `src/lib/native/stage-save-as.ts`, `src/lib/native/cua-stage-driver.ts`, `src/lib/native/native-control-region.ts`, `src/lib/native/process-liveness.ts`, `src/lib/native/atomic-file.ts`, `src/lib/native/process-tree-termination.ts`

- **P1-09:** `findSaveAsNameField()`: match by `automationId` (`1001`/`FileNameControlHost`) or by label text ("File name"), not by `editable.length === 1` (real `IFileSaveDialog` exposes 4 editable controls: Search, ComboBox, Edit, Save-as-type). `saveAs()`: walk the transitive owner chain (`ownedPopups` recursively, or equivalent) so "Confirm Save As" owned by the Save As dialog itself is found. `classifySaveAsConflict()`: recognize `[Yes][No][Cancel]` dialogs and allow safe dismissal; stop false-positiving on folder paths merely containing the word "replace". Fix the post-`setValue` index-path check to tolerate path autocomplete. Validate `resolveSaveAsTarget()` rejects (or correctly handles) drive-relative paths and unvalidated parent segments. Fix `sameVersion` to catch fast same-size overwrites and Notepad's automatic `.txt` extension. Fix `nativeDocumentAncestor()` to not skip self-documents (Win11 Notepad's `RichEditD2DPT` control) so `verifyDocument` isn't silently bypassed.
- **P1-10:** `nativeValueControlRegion()`: once `automationId` is confirmed unique, don't also hash mutable `role`/`className` into the region identity — these can change on focus/edit and split one control into two regions. `sameNativeControlEpoch()`: don't blindly trust positional Win32/MSAA RuntimeIds; add a fallback match path for when a label mutates.
- **P1-13:** `process-liveness.ts`: replace the synchronous `execFileSync("powershell.exe", ..., { timeout: 5000 })` inside a 5s `setInterval` with an async check (or a Win32 handle/Job Object check via the Rust host, if available) so it can't freeze the main thread in a loop. Return `false` (not `true`) for invalid PIDs (-1/0/NaN). Account for PID reuse (check process start time/handle generation, not just PID number). `atomic-file.ts`: replace the 110ms `Atomics.wait` main-thread freeze with a genuinely async wait, or move the operation off the main thread. `process-tree-termination.ts`: make the termination function properly awaitable (don't return unawaitable void); don't orphan grandchildren when the parent has already exited (enumerate and kill the full tree regardless of parent state); guard against killing a recycled PID (verify identity/start-time before sending kill signal).

**Acceptance:** Per Phase 4, these specifically need real captured Windows 11 UIA JSON fixtures, not synthetic mocks — the audit is explicit that synthetic 2-control mocks are *why* several of these bugs existed undetected.

### Launch-matching fails for singleton/reused-instance apps (P1-21)
**File:** `src/lib/native/task-desktop-stage.ts` (launch-discovery poll loop, `tryAttachLaunchedWindow` / `LAUNCH_POLL_ATTEMPTS` loop)

- Discovered 2026-12-07 via a live multiplayer dry run (Codex's calculator task, taskId T742): `/web/stage/launch` matches a newly-launched window two ways — a new window owned by the just-launched PID, or a window absent from the pre-launch snapshot. Windows 11 singleton/reused-instance apps (Calculator, Settings, Photos, Mail, Clock, and most other packaged/UWP apps) don't spawn a new process or window when launched again — the OS just activates the existing instance under its original PID. Neither matching path can ever succeed for this entire class of app, so the loop burns its full ~55s poll budget, fails, and retries indefinitely (observed: 7+ retries over ~3.5 minutes, then 45s+ more on a second attempt, never succeeding).
- Fix: add a third matching path — when no new-process/new-window match is found, check whether an *existing* window already belongs to the target application identity (by executable/AppUserModelId, not PID) and was just brought to the foreground/activated; treat that as a valid launch match instead of continuing to poll for a window that will never appear.
- This is systemic (any already-running singleton app triggers it), not app-specific, and pre-existing — unrelated to the P0-01/P1-01…14 fixes landed 2026-12-07 (commits `ae9d9802`, `2e257c8c`).

### Forced re-observe round-trip inflates every launch-to-action gap (new, process/protocol item)
**File:** `src/lib/native/mcp-server.ts` (`m9r_stage_action` tool registration, ~line 901)

- Discovered 2026-12-07 via the same dry run: a 17.3s gap with zero broker activity between a successful launch and the first dispatched action (taskId T741). No code-level sleep/cooldown exists anywhere in the stage/launch path (confirmed by direct grep) — the gap is the tool description's own standing instruction ("capture before coordinate input, inspect the result... confirm the field is empty before typing") applying unconditionally, forcing an extra observe round-trip even when the prior tool result already fully described the window's current state. Each forced round-trip adds a full model-inference turn on top of real latency.
- Fix: make the instruction conditional — skip the mandatory re-observe when the state it would re-check was already returned in the immediately preceding tool result (e.g. launch's own response already shows the field is empty/focused).
- Not a regression; not app-specific; applies to every action on every app.

### Inline action confirmation instead of redundant tree reads (ride-along with P1-09/P1-10)
**File:** `src/lib/native/cua-stage-driver.ts` (action dispatch handlers)

- Every action already performs a pre-dispatch and post-dispatch accessibility-read internally (confirmed in code), but only the text-append action turns that into a plain-English confirmation ("Appended the requested text... and verified the complete resulting value."). Every other action (click, generic type/replace, save_as) discards that same data and returns raw structure instead, pushing agents to issue a separate verification read after every action just to confirm their own input landed (observed: Codex burned 23 UIA tree reads on one failed task, partly for this reason).
- Fix: generalize the append action's existing pattern system-wide — diff the specific target control's pre/post state (value, focus, or whatever property is relevant to that action kind) using data already being fetched, and prepend a one-line "confirmed: `<control>` now reads `<value>`" / "confirmed: `<control>` is now focused" string to every action's result text, for any control type or app.
- Acceptance depends on Phase 4 item 4 (real UIA fixtures) to verify confirmation text is actually correct, not just present.

### Scheduler/queue correctness (P1-11, P1-12)
**Files:** `src/lib/native/task-delivery-pump.ts`, `src/lib/native/turn-scheduler-core.ts`
- **P1-11:** Replace the single global busy lock + serial `await adapter(task.id)` with per-agent in-flight tracking so one hung adapter doesn't freeze delivery to every other healthy agent. Replace oldest-first-scan-with-4-offer-cap with round-robin or similar fairness so later tasks/agent #5+ aren't permanently starved behind a stuck head-of-line task. Pass the real `targetSession` into `tick()` (not just `delivery.threadId`) so `sessionHasUnfinishedDelivery` is actually consulted. Don't let failed receipts without `resultSummary` over-block retries indefinitely.
- **P1-12:** `releaseIfStale()`: refresh `turnStartedAt` on every `recordAction()`, not just at registration, so healthy ongoing bursts (e.g. from Codex) aren't evicted as stale. `unregister()`: correctly decrement the cursor when removing an entry at index `< cursor` so waiting agents aren't skipped. Make `snapshot()`/`currentHolder()` genuinely read-only — don't call `ensureHolder()` (which starts `turnStartedAt`) from a read path. Sweep `forLane()` sub-lanes via `releaseIfStale()` too, so they don't leak unboundedly.

### universal-intent-resolver.ts false positives (P1-19)
**File:** `src/lib/native/universal-intent-resolver.ts`
- Fix `navigationCommit` to not block URL-bar Enter for "Open example.com" / "Go to x.com" / "Go to localhost:3000" / unlisted TLDs — broaden the URL-detection heuristic rather than relying on an allowlist of TLDs.
- Fix `inferSystem()` misclassifying "Scroll up and mute speaker" as "increase", and "social media" as a media/audio control match — tighten the keyword matching to avoid incidental substring hits.
- Fix `entities.control` matching 1-character UIA labels via raw `.includes()` — require a minimum label length or word-boundary match. Fix `entities.app` always being undefined when launching from the desktop — populate it from the actual launch context.

### Approval-commands Windows/TOCTOU gaps (P1-18)
**File:** `src/lib/native/approval-commands.ts`
- `runReconnectProvider()`: handle Windows `.cmd` shims (`claude.cmd`/`codex.cmd`) correctly when spawning (use `shell: true` or resolve the `.cmd` explicitly — this is a common Windows `child_process.spawn` gotcha). Don't report success before the spawned process has actually resolved/confirmed. Surface auth URLs to the user instead of hiding them. Add an `isHuman(io)` check where currently missing.
- `runDecision()`: close the TOCTOU window across `await io.confirm()` — re-verify the approval target/state hasn't changed between prompting and acting on the confirmation.
- `runTasks()`: count pending approvals before slicing to the last 20, not after (currently `.slice(-20)` happens first, which can hide pending approvals outside that window).

---

## Phase 4 — CI & Architectural Guardrails (ship alongside / immediately after Phase 0-3)

These prevent regression and catch the next instance of each bug class automatically. Treat as part of "done," not optional follow-up.

1. **Enable `@typescript-eslint/no-floating-promises` as a hard build error.** This single lint rule would have caught P1-05 (leaked SQLite handles / unawaited store writes) and several of the `void`-detached races in `managed-provider-owner.ts` automatically. Turn it on, fix the resulting findings repo-wide (not just the ones named in this audit), and keep it as a permanent CI gate.
2. **Un-skip the 9 regression tests** silently disabled in the SQLite default-flip commit (3 of them are app-launch timing tests). Add a dedicated 10MB-state + 2-concurrent-writer event-loop-lag test asserting `eventLoopDelay.maxMs < 100ms` — this is the acceptance test for P0-01 and P1-20 both.
3. **Add daemon fault-injection recovery tests.** Build a small harness that can inject: `SQLITE_BUSY`, `rmSync` EBUSY, hitting `MAX_MUTATION_RECEIPTS`, and an expired-heartbeat-vs-`commit()` race. For each, assert the broker either cleanly refuses the operation or recovers automatically — never a permanent unrecoverable `storeError` without restart. This single harness is the acceptance test for P0-02, P0-03, P0-04, and should be extended to cover P0-05 and the Phase 3 fencing cluster too.
4. **Replace synthetic 2-control UIA mocks with captured real Windows 11 UIA JSON fixtures** for `stage-save-as`, `native-control-region`, and `cua-stage-driver` tests — capture real trees from Notepad (`RichEditD2DPT`), the real `IFileSaveDialog`, "Confirm Save As", Calculator, and Chrome. This is the acceptance-test prerequisite for the entire P1-09/P1-10 cluster.
5. **Add an isolated build + clean-machine installer E2E & rollback gate**: install → trigger state migration → inject a fault mid-rollback → verify recovery, run on a genuinely clean machine/container image, not a dev box with leftover state. Also prune the 9 stale/merged git worktrees (P2-04) as part of repo hygiene in this same pass.

---

## Suggested Execution Order Summary

1. Phase 0 (P0-01 → P0-09) — broker-bricking races, in file-cluster order (SQLite split first, since P0-02/03/04/05 all build on it)
2. Phase 1 (P0-10, P0-11, P0-12) — safety bypasses, can run in parallel with Phase 0 if staffed separately (different files)
3. Phase 2 (P0-13, P0-14, P1-15, P1-16, P2-02, P2-03) — installer/runtime-transaction cluster, do together since they share files
4. Phase 3 — remaining P1s, grouped by file cluster as laid out above
5. Phase 4 — CI guardrails; the fault-injection harness (#3) and the 10MB event-loop test (#2) should actually be built *during* Phase 0, since they're also the acceptance tests for Phase 0's fixes — don't leave them until the very end.

Full per-item technical detail and status (Confirmed by all three / Found only by X / Disputed-resolved) lives in [`M9R_RECONCILED_AUDIT.md`](./M9R_RECONCILED_AUDIT.md) — treat that file as the source of truth for *what* each defect is; this brief is the *how to fix it* layer on top.
