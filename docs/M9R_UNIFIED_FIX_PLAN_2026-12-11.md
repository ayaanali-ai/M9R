# M9R unified fix plan — 2026-12-11

**This is the single source of truth going forward.** It merges three independent audits run today:

1. [M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md](M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md) — 22 findings (Opus subagent, read-only).
2. [M9R_MASTER_RECONCILIATION_AUDIT_2026-12-11.md](M9R_MASTER_RECONCILIATION_AUDIT_2026-12-11.md) — reconciles the 33-family ledger against #1, plus a dedicated cursor-overlay audit (14 findings, Opus subagent, read-only).
3. [M9R_GEMINI_CROSSCHECK_AUDIT_2026-12-11.md](M9R_GEMINI_CROSSCHECK_AUDIT_2026-12-11.md) — Gemini's independent line-by-line verification of #1 against real source, plus 9 additional bugs neither Opus pass caught.

No code has been changed by any of these three. Everything below is what to actually do, in order,
deduplicated and merged across all three. When a finding appears in more than one audit, it's listed
once here with every source that confirmed it.

## Scope decision (confirmed by all three audits independently)

- **Do NOT rewrite M9R as a whole.** Single-agent execution (native-input-host, UIA cache, SQLite
  worker store, MCP transport, installer) is salvageable and converging with targeted fixes.
- **DO rewrite one subsystem from scratch:** multiplayer/owner-workflow coordination. ~4,000 lines
  across 8-9 files → ~800-1,000 lines, one task graph, one dispatcher, one "is this done" check, two
  unambiguous handoff primitives instead of two conflicting ones.
- **Cursor overlay:** mostly patchable. One confirmed one-line inversion bug causes the "vanishes
  mid-task" symptom; the "never moves on keyboard/observe" behavior is a scoped redesign of the
  TypeScript presence layer only (the Rust renderer itself is sound, keep it).
- **Everything else** (UIA/latency, window binding, installer, packaging): patchable as-is, lower
  priority than the above two.

---

## PHASE 0 — Do first, before anything else (fast, standalone, unblocks live testing)

1. **Cursor overlay C1 — fix the inverted orphan-sweep check.**
   `src/lib/native/agent-cursor-overlay-host.ts:122-133`, scheduled from
   `scripts/m9r-web-broker.ts:251`. The check currently kills a helper only when its parent (the
   live broker) still exists, and skips real orphans — backwards from what the comments say and
   what the function is supposed to do. This is the direct, confirmed cause of the cursor
   disappearing mid-task. Fix: invert the condition. Replace the existing regex-based test
   (`scripts/agent-cursor-overlay-host.test.ts:251-293`) with one that actually executes the
   decision against fake process rows, since the current test encodes the same bug and can't catch
   it.
2. **Cursor overlay C2 — recover after the helper dies.**
   `agent-cursor-overlay-host.ts:325-337` clears presentation flags but the stage keeps
   `cursorPresentationTask`, so nothing ever re-shows the marker after a helper restart. Clear that
   state on helper death and re-send known markers at their last position after respawn.
3. **Window-ownership lockout (Gemini new bug #1, P0).**
   `multiplayer-dispatch-fence.ts`'s `finish()` no longer calls `targetRegistry.forget()` after a
   commit (removed by the recent `P1-02` fix), so `owners.get(key).agentId` stays pointed at
   whichever agent committed first — permanently locking every other agent out of that window.
   `reconcileClosedWindows()` doesn't call `forget()` either, so this never self-heals. Fix: call
   `targetRegistry.forget()` on a clean `finish()`, and in `reconcileClosedWindows()` once a window
   is confirmed closed.
4. **Workflow creation silently breaks at scale (Gemini new bug #2, P0).**
   `createOwnerWorkflow()` in `local-store.ts` never calls `pruneTasks()` before checking
   `MAX_STORED_TASKS` (2,000), unlike `addTask()`, which does. Once the store's task history
   (including old, completed tasks) nears that cap, every new team workflow fails permanently with
   "There is no room to record another team request." Fix: call `pruneTasks()` (or reuse
   `addTask()`'s pruning path) before that capacity check.
5. **Hung provider wedges forever (Gemini new bug #3, P0).**
   In `managed-provider-owner.ts`'s `runTask()`, the 60-second `confirmationWatchdog` only stamps
   `delivery.confirmationUncertainAt` when a provider goes silent after `submitted` — it never
   changes delivery/receipt state, never interrupts the provider, never frees `active`. Fix: on
   watchdog fire, actually transition delivery/receipt state (e.g. to a "stuck" status that frees
   the connection and surfaces to the workflow) instead of only recording a timestamp nothing reads.

These five are independent of the coordination-layer rewrite below and should land first — #1/#2
make the cursor usable for any further live testing, and #3/#4/#5 remove outright permanent-hang
footguns that would otherwise corrupt any test of the rewritten coordination layer too.

---

## PHASE 1 — Multiplayer/owner-workflow coordination: full rewrite

This replaces, not patches, the following files (all three audits agree none of them should survive
as-is):
`owner-workflow.ts`, `multiplayer-runtime.ts`, `multiplayer-a2a.ts`, `multiplayer-inbox-delivery.ts`,
`multiplayer-run-coordinator.ts`, `multiplayer-task-context.ts`, `multiplayer-surface.ts`,
`multiplayer-target-identity.ts`, plus the workflow/bridge/pump/queue code inside
`managed-provider-owner.ts` and the `unfinishedAssignment` hooks inside `local-store.ts`.

### 1A. Write the tests first — before any replacement code

Non-negotiable, per all three audits' explicit diagnosis that skipping this is *why* every prior fix
round made things worse. Six end-to-end integration tests, each exercising the real pipeline
(`m9r_send`/`m9r_team_message`/MCP `m9r_result`), not faked internals:

1. A → B sequential handoff on the same shared window (e.g. both writing to one Notepad).
2. A → B → A (one agent appears in two steps of the same workflow).
3. Two agents working in parallel on independent, non-conflicting goals.
4. Pause and resume mid-workflow.
5. Cancel mid-workflow with in-flight peer traffic still arriving.
6. Broker restart mid-step and mid-synthesis.

Keep all six green on every commit from here forward. Turn on
`@typescript-eslint/no-floating-promises` as a build error at the same time (confirmed still absent;
directly implicated in at least one unawaited-write bug found today).

### 1B. The replacement design

1. **One durable `Workflow`/`Step` DAG**, in normalized tables, not a flat `tasks` array with two
   disagreeing views (`workflow.branches` vs `workflow.steps` — their desync is finding MP#5 /
   Gemini's `orderedBranchBusy` bug below). One status enum per step
   (`pending | ready | running | completed | failed | canceled`). Supports A→B→A natively (today's
   code hard-rejects it — Gemini new bug #7).
2. **One single-threaded per-connection dispatcher actor**, replacing the four dispatch paths that
   currently race each other and permanently fail whichever one loses the race
   (`deliverOwnerTurn`/`drainOwnerPrompts`, `deliver()`, `pumpOwnerWorkflows`→`deliverOwnerTask`,
   `bridgeOnce`→`deliver`). This also fixes: the paused-agent branches that fail permanently (MP#9),
   the synthesis-can-double-launch bug (MP#12), and the `shouldReusePausedTask` hijack that runs on
   every branch because `predecessor` is never passed (MP#22, confirmed by Gemini).
3. **Two unambiguous handoff primitives, replacing the two conflicting mechanisms that exist today**
   (`m9r_send`'s free-form parent/child messaging vs `m9r_team_message`'s separate inbox path):
   - `post_note` — writes to a shared workflow blackboard. Never blocks completion, never spawns a
     competing turn. Fixes the evidence-rebroadcast loop (MP#2, worse than first reported per
     Gemini — every boundary call currently triggers a full write even on a no-op read) and the
     duplicate-evidence-in-one-prompt issue (MP#17).
   - `handoff_step` — atomically completes the sender's current step and marks the successor step
     ready. This is what directly removes `unfinishedAssignment`'s deadlock (MP#1, the actual root
     cause of the 6x-redispatch bug from today's live run), the step-folding hack and its orphaned
     `workflow.branches` entries (MP#5), and the duplicate-work case when a handoff doesn't carry
     lineage (MP#4).
4. **One "is this done" check**, replacing the five-plus places that currently decide it
   independently and disagree (`workflowEvidence`, `unfinishedAssignment`, receipt/lifecycle state,
   `pendingWorkflowReviews`, multiplayer task-context state — Gemini's "6+ overlapping fields across
   4 subsystems" finding). This single check also resolves: the synthesis-races-review bug that
   mislabels working branches as "Unverified" (MP#3 — Gemini: this race is lost *almost always*, not
   occasionally); the later-completion-never-reviewed bug (MP#13); and the three-different-predicates
   problem for "is this a workflow branch at all" (MP#11, plus Gemini's finding that `afterTool` and
   `runTask` use two different predicates today, so folded steps and plain replies get inconsistent
   treatment).
5. **One window-mutation fence**, replacing the two competing ownership systems found across both
   audits: `multiplayer-runtime.ts`'s opt-in `windowWriters` (which silently grants zero enforcement
   whenever fewer than 2 agents are registered as interested — Gemini new bug #4) and
   `multiplayer-target-identity.ts`'s permanent `owners` map (the PHASE 0 #3 lockout bug, plus
   Gemini's found `inFlight`-leak immortal-lock bug when a caller throws before `finish()`). Build
   one short-lived per-region fence that releases cleanly on commit/abort or timeout, and correctly
   fences `desktop|physical` identities against `desktop-window` ones (a gap both audits flagged as
   still present in the current code).
6. Fix the execution-order parsing while rebuilding the prompt-construction path: today's "first
   name mentioned" heuristic plus its regex classifier both break on natural phrasing like leading
   `@mentions` (MP#16, confirmed worse by Gemini) and silently fall back to uncoordinated independent
   tasks when a sentence doesn't match any rule. Also fix the ordered prompt's self-contradiction —
   it tells the model to "leave teammate steps for their turn" directly next to the owner's own
   instruction to hand off (MP#21) — by having one prompt-construction path instead of two
   disagreeing instructions layered on top of each other.
7. Fix cancellation to cover non-step traffic: today's cancel only walks `ownerWorkflowSteps()`, so
   reply tasks, `m9r_team_message` tasks, orphaned folded steps, and queued A2A deliveries all keep
   running after a workflow is "canceled" (MP#15). The rewritten cancel should walk the single DAG's
   full set of in-flight work, not a partial view of it.
8. Remove or wire up the dead scaffolding found during the audits rather than carrying it into the
   rewrite: `multiplayer-run-coordinator.ts` (built, only `snapshot()` ever called on it) and
   `multiplayer-surface.ts` are both unused; `persistContext()` always returns `true`, making every
   `if (!persistContext(...))` guard in the codebase dead code (MP#18/#19).
9. Fix the remaining small correctness bugs Gemini found in the MCP surface while this layer is open
   for rewrite anyway: `replace_element`/`clipboard_write` schema caps still at 500 chars vs the
   5,000 used elsewhere; two unawaited store writes in `m9r_inbox`'s fallback path; and the retried-
   delivery-attempt rejection bug (`claimedOwnerAttempt` hardcodes `attempts === 1`, so any task
   needing a second delivery attempt gets a legitimate `m9r_result` rejected).
10. Fix the heartbeat-race leftover in the fence code: `terminal`/`clearHeartbeat()` are still
    assigned *after* `await persist(...)` finishes, so a heartbeat firing mid-commit can still poison
    `unresolvedScopes` on an otherwise fully successful commit (Gemini, confirmed in source).
11. Fix the chatter-bubble drop: `multiplayer-cursor-chatter.ts` explicitly discards `message.taskId`
    and then fails closed whenever one agent handle has more than one active cursor session, silently
    dropping teammate chatter bubbles — plausibly the direct cause of the earlier-reported "chatter
    bubble never fired" live-test finding. Carry a real session-scoped identity through instead of
    discarding it.

### 1C. Known-stale timeout assumptions to bring into the rewrite, not copy forward

- The current 30-minute hard task-age budget actively retires undispatched later branches of long
  ordered workflows (MP#14, confirmed worse by Gemini — `retireStaleTasks()` is an active destructive
  sweep, not passive aging). The rewritten DAG needs a workflow-level timeout model that doesn't
  treat "hasn't been dispatched yet because it's waiting on an earlier step" the same as "abandoned."
- "Any task ending in a conversation marks the whole shared context terminal" (MP#10) was rated
  "flaky" by the first audit but Gemini confirmed it's **deterministic** in ordered mode — step 1
  finishing always kills the shared context before step 2 can use it. This must be designed out of
  the new shared-context model from the start, not patched after.

---

## PHASE 2 — Cursor overlay: the remaining redesign (after Phase 0's quick fixes land)

Phase 0 fixed the two crashes (helper getting killed, no recovery after death). What's left is a
genuine scope/design decision, not a bug fix:

1. **Decide the actual presence contract** (owner decision needed, not just engineering): today's
   rule is "never move the cursor unless it's a verified action target," which by design leaves the
   cursor motionless during observation/thinking (most of a task's duration) and on keyboard-only
   routes with no remembered click point. Recommended default to approve: move to the observed
   window/element on observe; move before dispatch on any element action (already true for clicks);
   for keyboard, use the UIA-focused element's bounds instead of requiring a prior click; add a
   distinct idle/"thinking" indicator so a motionless cursor during a long UIA read doesn't look
   stuck.
2. Rebuild the TypeScript presence layer (`agentSessions`/`cursorOverlayPresentations`/priming/reaper
   logic) around whatever contract is approved in step 1, as one state machine per agent fed by
   task-lifecycle events and action receipts — not ~15 scattered call sites across a 4,732-line
   driver file deciding independently. The Rust renderer (`cursor_overlay.rs`) stays as-is; it's
   confirmed sound (zero errors on every acknowledged move since task T700).
3. Stop requiring a fresh, visible pill heartbeat before the first cursor display, and stop wiping
   the stored `position` on every re-ensure call — both contribute to the marker never appearing at
   all on hidden-pill or keyboard-only tasks, and to the chatter-bubble suppression noted above.
4. Fix the Rust `pulse` animation's stale-start-point bug (glides from the previous glide's recorded
   start instead of the marker's actual current position, causing a visible snap-back) and add a
   test for it — this is new code from today with zero coverage.
5. Pick one chatter renderer and delete the other — the native `say` bubble and the full-monitor
   always-on-top Tauri WebView both fire for the same event today, with inconsistent text-length
   limits (48 vs 160 chars) between them.
6. Fix the diagnostics gap so this kind of bug is visible without a live-log forensic session next
   time: the dispatch-diagnostic log only instruments code paths live tasks never actually take, and
   broker stderr (where `[cursor-lifecycle]` messages go) has been silently empty since mid-November.

---

## PHASE 3 — Everything else (lower priority, confirmed patchable as-is by all three audits)

Not blocking a basic demo, but real and tracked:

- Store/broker: the "SQLite" store rewrites one 3.45MB blob on every single write, and the installed
  broker shows event-loop stalls of 2-10 seconds. This is the third subsystem flagged for an eventual
  rewrite (a real row-level store), separate from the coordination-layer rewrite above — not started
  yet, not blocking the Phase 1 work, but the reason the broker feels sluggish during any multi-step
  task.
- UIA/latency, window binding, text delivery, save dialogs, and the rest of the 33-family ledger:
  largely "source implemented, unverified" — these stay patchable in place, unaffected by anything
  above, and get worked one family at a time with a real installed-run acceptance test per family
  (not just a source-code review) going forward.
- Areas no audit has covered yet at all (flagged, not yet scoped): the Tauri overlay shell beyond
  launch/workspace, dictation, the pill UI beyond message rendering, native input dispatch at the
  Win32 layer, the provider adapters as a unit, a real security/authorization review of the identity
  tokens and localhost broker HTTP surface, the Next.js/Supabase cloud-notes path, multi-monitor/DPI
  behavior, and onboarding (doesn't exist yet).

---

## Process rule going forward (all three audits independently cite the lack of this as the actual
root cause of "every fix creates a new bug")

- One writer per subsystem at a time. No more alternating agents editing the same coordination files
  with opposing intent inside the same 30-file commits.
- No mixed-subsystem mega-commits. A fix to cursor presence and a fix to workflow dispatch are two
  commits, not one.
- Every fix needs a behavioral test shown failing first, not a test that only checks that "some
  update happened" (the exact gap that let two of the most recent "fixes" in this repo each
  immediately cause a new P0 bug next door).
- No family or phase is marked done on source review alone — it needs an actual installed, live run
  before it's closed. (Confirmed: as of today, 0 of 33 families in the historical ledger have that.)
