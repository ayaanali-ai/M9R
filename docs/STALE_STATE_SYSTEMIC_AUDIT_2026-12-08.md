# Systemic stale-state audit — 2026-12-08

Written for Codex to execute against. This is not a new theory — it is backed by git
history below. Read it in full before touching code. The owner has run audits like
this before that went nowhere; the difference this time has to be that every claim
here is tied to a commit, and the remediation plan ends in a concrete invariant that
gets enforced by a test, not in prose.

## 1. The owner's complaint, stated precisely

Not "Calculator is broken." The actual pattern, observed directly by the owner over
more than a month: a fix lands, the symptom goes away, then an unrelated fix in a
different area causes the *same class* of bug to resurface — sometimes in the exact
same app, sometimes in a different one. This is not paranoia or lost context. It is
visible in `git log` as a repeating shape of commit, not a one-off.

## 2. Hard evidence this is real, not anecdotal

Three independent bug classes, each fixed, re-broken, and fixed again, across weeks:

**Cursor lifecycle (agent cursor overlay show/hide/reap correctness).** At least
eight separate commits over the last two months, each believing it was *the* fix:

```
11af9030  Fix stale-anchor stall on popup clicks, false cursor-timeout errors, and wire the native cursor overlay live
2f93e900  Latency item 4: cache stage policy reads, split cursor-hide reaper from grant reaper
4760ba40  Retry a failed cursor-hide instead of silently orphaning the marker
1e3338e9  Add a bounded safety net so a stuck task cannot hold its cursor forever
311ac847  Fix two cursor-lifecycle races that left agent cursors lingering
9c336212  Stop priming an agent cursor/bubble for a task already dead at the receipt level
23f932b7  Debounce the cursor reaper's reap-on-inactive check            (tonight)
450cd72f  Exempt terminal task completion from the cursor reaper debounce (tonight)
```

**Stale observation/revision handling (an action refused because the window state
moved since it was last observed).**

```
38ebdb32  Make m9r_stage_action carry its own observed mutation revision forward
c45e0320  Rebase stale actions by stable control identity
85d876fa  fix(runtime): stop desktop actions from sabotaging themselves
d8c85587  Let element-agnostic actions rebase across a stale revision instead of refusing (tonight)
```

`c45e0320` added rebase-on-stale-revision for element-targeted actions. It was never
extended to element-agnostic actions (key presses, hotkeys) — that gap sat
unnoticed for however long it's been live, and tonight it fully blocked an agent
from typing into Notepad at all. **A partial fix to a staleness bug, not generalized
to the whole class, is exactly how this keeps recurring.**

**Window/app identity resolution (binding the right window to the right launched
app).** ~37 commits in two months touching `windows-installed-apps.ts`,
`task-stage-apps.ts`, and `installed_apps.rs` — many literally titled `fix:`,
`fix(stage):`, `fix(desktop):` for variations of the same underlying problem
(resolving which window belongs to which launched app):

```
d8b7fd5b f2c6f791 f712ecb7 7765f0b6 08c2c202 1e0a20b2 664a59e0 371ec29c
a68975b5 24e5aca2 5cfddd89 dc9df480 7a204149 009ba52c 71bb209a 3539d614
6b787a71 5fae5471 28e8f77e c0d9627f 83902ab7 bf6f57e5 d58c3afb ddec82e2
9e73036c eb7dd08f 9830e60f 6900c74f e15505f7 93e2d8da bb94ebdd 1286e8bd
892fbeb9 ... (full list via: git log --oneline --since="2 months ago" -- \
  src/lib/native/windows-installed-apps.ts src/lib/native/task-stage-apps.ts \
  native-input-host/src/installed_apps.rs)
```

Tonight's specific regression (`08c2c202`, "Replace PowerShell app discovery with
native inventory") silently removed a previously-working PowerShell-based fallback
and replaced it with a native Rust path that had an unresolved intermittent bug
(returns zero packaged apps with no error). The fix tonight (`d8b7fd5b`) was to
re-add the PowerShell path as a fallback — i.e., **we re-invented a fix that had
already existed and been removed**, because nothing flagged that the removal was a
regression until a user noticed Calculator stopped working.

## 3. Root cause (traced in full, independently verified twice)

This section was first written from a 4-subsystem pass, then independently
re-audited and expanded by a second pass (full table in §6 Phase 0). The second
pass found the real count is closer to **20 independent mechanisms**, not 4 — the
four below are the highest-risk subset (they've each already caused a user-visible
bug), not the full inventory. Both passes agree on the conclusion: no shared
source of truth, no shared lifecycle event.

- `cua-stage-driver.ts`: `agentSessions`, `cursorSessionNames`,
  `cursorOverlayPresentations`, `cursorPresentationWork`, `desktopCaptures`,
  `appVisualFrames`, `popupVisualFrames`, `desktopInputTargets`,
  `observedElements`, `nativeObservedElements`, `nativeObservedComplete`
  (declared ~:1123-1260). Cleanup is ad hoc `.delete()` calls scattered through
  individual functions (e.g. `closeAgentCursor` ~:1912), never a shared sweep.
- `task-desktop-stage.ts`: `ownedApps`, `appAttachments`,
  `observedRegionRevisions`, `observedSurfaceRevisions`,
  `observedSurfaceMutationRevisions`, `activeAgentCursors`,
  `cursorPresentationTask`, `cursorAuthFailures`, `cursorHideFailures`,
  `cursorInactiveTicks` (~:649-718), governed by two independent timers:
  `grantReaper` (2000ms, ~:2114) and `cursorReaper` (250ms, ~:2146).
- `computer-use-mcp.ts`: `records`, `issuedTargetRevisions`, `logicalTargets`,
  `changeBaselines`, `pendingActionReview`, `consecutiveActionRefusals`
  (~:900-912). Its only expiry mechanism, `pruneTargets()` (~:944), is a pure
  LRU size-cap plus a bare TTL on `changeBaselines`. **It never once checks
  whether the task a target belongs to is even still running.**
- `managed-provider-owner.ts`: `active`, `queuedOwnerPrompts`,
  `bootstrappedGenerations`, `pendingAcceptance`, `fenced`, `connectionPauses`,
  `exactPauses`, `dispatchingCandidates` (~:337-350, :544, :576, :613), governed
  by its own `bridgeTimer` (150ms, ~:1297) and a separate `retirementTimer`.

`local-store.ts` does hold a real `Task` model with authoritative
`lifecycle.state` / `receipt.state` / `approval` / `delivery.state`. Only
`task-desktop-stage.ts`'s `taskActive()` (~:384) actually reads it. The other
three subsystems above answer "is this still valid" using a **different axis
entirely**: `computer-use-mcp.ts` uses cache size/TTL, `managed-provider-owner.ts`
uses **provider process generation** (not the task at all — see §4),
`cua-stage-driver.ts` has no lifecycle concept whatsoever.

There is no event bus. `local-store.ts` exposes task state only as a pollable
`getTask()`, never as something you can subscribe to. Every subsystem that
needs to react to a task ending had to invent its own polling reaper to fake
that subscription — and the ones that didn't bother (`computer-use-mcp.ts`,
`managed-provider-owner.ts`'s bootstrap logic) just silently use the wrong axis.

## 4. The specific mechanism behind tonight's "Codex stuck believing a stale
instruction" bug

`managed-provider-owner.ts:699-824` (`runTask`). Grounding/bootstrap instructions
(M9R's own system prompt: capabilities, safety rules, tool usage) are sent to
Codex/OpenCode **once per underlying provider process generation**, not once per
task (the comment at ~:786-789 explains Claude gets this differently, via its own
persistent system prompt at process creation — Codex/OpenCode do not expose an
equivalent hook):

```ts
const needsBootstrap = profile.provider !== "claude-code"
  && bootstrappedGenerations.get(profile.connectionId) !== generation;   // ~:790-791
...
const providerPrompt = needsBootstrap ? `${context.prompt}\n\n${turnText}` : turnText;  // ~:794
```

One long-running Codex conversation is reused across many separate M9R tasks as
long as the process generation doesn't change. If anything earlier in that
conversation ever caused the model to believe a constraint applied ("describe
only," a stuck refusal, anything), **nothing ever re-asserts the truth to it**
for any task after that, until the process happens to restart for an unrelated
reason. There is no drift detection (e.g., "the agent just refused to act for no
M9R-side reason, force a re-bootstrap") and no per-task re-grounding.

**Confirmed vs. not confirmed (verified by a second, independent pass):** the
process-generation gating itself is confirmed, present in the current source
exactly as described above. What is *not* established by any evidence gathered
so far is that this mechanism specifically caused the one observed refusal —
that remains the leading, plausible theory, not a proven cause. Treat it as the
first thing to instrument/verify once Phase 2d below is reached, not as a closed
case.

## 5. Why fixes don't stick — the actual mechanics, not vibes

1. **Partial fixes, not closed classes.** `c45e0320` fixed stale-revision rebase
   for element-targeted actions and never extended it to element-agnostic ones.
   The bug class ("stale revision blocks an action that didn't need to care")
   was never fully closed, so it recurred in a different corner of the same
   surface, months later, under demo pressure.
2. **No test asserts the invariant, only the symptom.** Every fix commit above
   almost certainly has a test proving *that specific repro* now passes. None of
   them assert the general invariant ("no action kind can be permanently
   stale-blocked with no recovery path," or "a cursor registration can never be
   torn down by a single transient tick"). A new code path can trivially violate
   an invariant nobody encoded as a test.
3. **A regression can look like a feature commit.** `08c2c202` read as "replace
   PowerShell with native inventory" — a clean rewrite, not flagged as touching a
   known-fragile area. The PowerShell path it removed wasn't just an
   implementation detail, it was a working fallback for exactly this failure
   mode. Nothing in the codebase marks "this is the third fix for this exact
   failure mode, treat changes here as high-risk."
4. **Four unrelated staleness mechanisms mean four places to remember to fix.**
   Fixing the reaper in `task-desktop-stage.ts` does nothing for the completely
   separate staleness logic in `computer-use-mcp.ts` or `cua-stage-driver.ts`,
   even though they are, structurally, the same kind of bug. Each one has to be
   independently rediscovered.
5. **Build/install traceability gap** (flagged already in
   `docs/BUILD_AND_MARKETING_PRIORITY_LIST.md` Part 2): 160+ timestamped
   candidate folders under `engine/candidates/` with no index of which one is
   last owner-confirmed-good. This doesn't cause the bugs, but it makes it
   genuinely hard to know, under pressure, whether a fix that was committed is
   the fix that's actually running — which has already caused real confusion
   once (that doc's own words: "today's wrong-install confusion").

## 6. What Codex should actually do with this (in order — do not skip ahead)

**Phase 0 — do not start coding yet.** Confirm the inventory above is complete:
grep the whole native layer for every `setInterval`/`Map`/`Set` keyed by
session/task/target id, and for every place that answers some variant of "is this
still valid." Produce one single table: mechanism, file:line, what axis it uses
(task lifecycle / TTL / size cap / process generation / nothing), what it cleans
up. If this table doesn't match or exceeds what's listed in §3, the inventory in
this doc was incomplete — fix the doc, not just the code.

### Phase 0 — source-checked inventory (2026-12-08)

Audited the current `src/lib/native/` TypeScript layer and `native-input-host/src/`
for intervals, identifier-keyed maps/sets, validity predicates, expiry checks,
and cleanup paths. The original four rows remain important, but they are **not a
complete inventory**: related lifecycle state also exists in owner-work policy,
provider runtime, MCP task selection/delivery, OpenCode session hooks, web-broker
claims, Windows stage caches, and the Rust cursor host. No source edits were made
as part of this phase.

| Mechanism | File:line | Validity / expiry axis | What it cleans up (and boundary) |
|---|---|---|---|
| Cursor registrations, presentation identities/work, desktop input targets; desktop/app/popup captures; observed UIA generations | `src/lib/native/cua-stage-driver.ts:1123-1260` | **Nothing** for task lifecycle. Some entries have capacity bounds (popup frames 64, input targets 128, app frames/observations 64, observation history 4); desktop/app frame references also have 30s age checks when consumed. | `closeAgentCursor` deletes session/name/work/input-target state (`:4544-4550`); shutdown clears only a subset (`:4555-4560`). No common task-ended sweep. Several retained maps (including observation histories, popup frames, queued presentation work) are not cleared by shutdown. |
| Task-scoped stage ownership, per-task inputs/timings/stops, app attachments, observed surface/region revisions, cursors and cursor failure/inactivity counters | `src/lib/native/task-desktop-stage.ts:341-342,434,468-470,508,649-718` | Mixed: `taskActive()` reads task existence/result/lifecycle/receipt synchronously from `LocalStore` (`:384-401`); cursor reaper additionally uses max age/inactive-tick debounce (`:2146-2227`). Other revision/attachment/queue maps use explicit invalidation and have no shared task lifecycle axis. | Per-operation, task-finally and app-close paths delete pieces; grant reaper every 2s and cursor reaper every 250ms (`:2114-2227`) reconcile task/cursor state; both intervals cleared on shutdown (`:2230-2231`). Cleanup can lag until the next tick. |
| Foreground authorization grants grouped by owner/task/session/window | `src/lib/native/owner-work-mode.ts:73-76,94-121` | Task lifecycle predicate supplied by caller plus owner-work-mode revision; revocation runs when a grant is used and in `task-desktop-stage`'s 2s reaper. | Removes grants on inactive task, mode revision change, explicit revoke, and empty turn (`:94-149`). No store event subscription; task end is observed by predicate/poll/use. |
| Computer-use targets, logical target index, issued revisions, post-action review/refusal/verification state, observation baselines | `src/lib/native/computer-use-mcp.ts:900-912` | Target validity is target revision/identity/task matching during action. **No current-task-lifecycle check** for the owning task. Records/revisions are removed by target LRU cap (256); baselines have 120s TTL and size cap. | `pruneTargets` (`:944-952`) bounds records and baselines; target revision history is bounded per target. Review/failure counters are cleared on successful review/action paths. Ending the task itself does not invalidate all its state. |
| Per-provider active turn, queued owner prompts, bootstrap generation, pending acceptance and task fence | `src/lib/native/managed-provider-owner.ts:337-350,544-613` | Active/fenced work is keyed by provider connection or task; late provider events check `fenced` and current active task. Grounding for Codex/OpenCode is keyed to **process generation**, not task (`:790-800`). | Active task/fence and pending acceptance are retired through task dispatch completion/stop paths; connection queues/pause promises are cleared in their respective paths. A 150ms bridge and 5-minute stale-task retirement run at `:1297-1318`. No common task lifecycle event subscription. |
| Provider runtime connection entries and active task binding | `src/lib/native/managed-provider-runtime.ts:69,92-162` | **Process generation** guards runtime callbacks; one active `taskId` prevents overlapping tasks on a connection. | Generation mismatch/stopping/active-task mismatch reject updates; task completion/stop clears binding in runtime methods. This is a provider-local guard, not a general store lifecycle notification. |
| Durable tasks, lifecycle transitions, provider claims/bindings and active provider turns | `src/lib/native/local-store.ts:76-100,549-600,1336-1378,2284-2366` | **Authoritative task lifecycle/receipt** predicates exist for assignments; claims/turns use TTL plus process liveness. `getTask()` is a read API. | Mutations persist state; stale claims are retired on claim/binding operations. No exported synchronous `subscribeTask` / `task-ended` / `session-reset` API was found. Store transition writes therefore do not notify the other in-memory subsystems. |
| In-flight Claude session deliveries | `src/lib/native/claude-delivery.ts:80-84,132-149` | Session occupancy while delivery is in progress; not a persisted task-ended subscription. | Active session entry is released by delivery completion/failure cleanup. |
| Delivery-pump provider in-flight work and deduplicated per-task issue state | `src/lib/native/task-delivery-pump.ts:81-85,91-106` | In-flight provider promise; task eligibility is recalculated from store snapshot and age/receipt/result predicates on each tick. | In-flight entry removed in `finally`; issue key removed on a successful offer. `lastIssueByTask` has no explicit task-ended pruning in this factory. |
| MCP selected task per provider session | `src/lib/native/mcp-server.ts:682-723` | Revalidated against currently pending tasks on each resolution; explicit task IDs are checked against pending state. | Stale selection is deleted on next resolution when it is no longer pending. No push notification on task end. |
| OpenCode session bootstrap/poller/directory/active-task caches | `src/lib/native/web-setup-core.ts:194-199,490-531,745-769` | Session identity and provider lifecycle events; poller cache cap 256. Active task is tied to `sessionID`; no store task lifecycle subscription. | Pollers stop on session deletion; bootstrap/directory entries are dropped on delete/compaction; active-task entries clear on settlement/idle/error. Timer is per session at 1.5s (`:517`). |
| Web broker session/tab/claim/approval/typed-value state | `src/lib/native/web-broker-core.ts:420-468,496-497,537-548,588-590,1229-1248` | Claim, approval, and typed-value TTL; tab/session/actor identity. Some expiration is filtered or removed only when the corresponding API is accessed. | Per-tab/session cleanup and claim/approval resolution remove state; there is no single task-ended sweep for all session-associated data. |
| Web UI bridge per-agent/thread/command state and streaming text buffers | `src/lib/native/web-ui-bridge.ts:462-480` | Provider/session snapshots, command request IDs, and typed-value expiry; flush timers are per live stream. | Entry-specific message, stream completion, command dedupe, and bridge shutdown paths; not keyed to a shared task-ended notification. |
| Multiplayer task contexts, delivery receipts, pending context writes and active writers | `src/lib/native/multiplayer-runtime.ts:184-191,488-490` | Multiplayer task/context revision and ownership/lease state, distinct from LocalStore task lifecycle. | Context release/retirement and write settlement paths; no LocalStore task-ended subscription. |
| A2A task↔conversation index and message/reference registries | `src/lib/native/multiplayer-a2a.ts:123-131,186` | Conversation/task identity and message/idempotency identity. | Router close and conversation/message lifecycle paths; separate from the LocalStore event lifecycle. |
| Multiplayer action/cancellation/run-coordination state | `src/lib/native/multiplayer-run-coordinator.ts:193-200` | Run/action/agent/branch identifiers and coordinator completion/cancel state. | Completion/cancel and coordinator shutdown paths; this is scoped run state rather than a general task event source. |
| Multiplayer mutation transactions, receipts, surface/region revisions | `src/lib/native/multiplayer-mutation-scheduler.ts:224-230,358-417,482-544` | Mutation lease TTL, abort signal, and surface/region revisions. | Expired/aborted transactions are finalized and receipts are retained/pruned by scheduler policy; keyed to mutation operations/surfaces, not LocalStore task end. |
| Provider input streams, cursor overlay pending acknowledgments and visible marker IDs | `src/lib/native/agent-input-stream.ts:59`; `src/lib/native/agent-cursor-overlay-host.ts:202-207` | Stream/presentation/request identity and process/ack timeout; no LocalStore lifecycle check. | Explicit stream close; explicit marker hide/host close; pending requests settle on ack, timeout, or process exit. A lost task-end call is outside these registries' validity model. |
| Pending controls for live provider sessions | `src/lib/native/live-session-core.ts:230` | Request correlation ID and per-request timeout. | Settles/rejects and removes pending entries on provider response, timeout, or session close. |
| Live web-provider slots and task↔exchange witnesses | `src/lib/native/web-live-sessions.ts:545,1183,1369` | Slot/provider session state and exchange identity; bridge polling interval is `BRIDGE_MS`. | Active task and slot fields are cleared in provider lifecycle paths; bridge stops on owner shutdown. No direct LocalStore task-ended subscription. |
| Foreground-monitor leases by monitor, native stream hosts, and short-lived window-structure cache | `src/lib/native/windows-desktop-stage.ts:558-560,849-850` | Task-owned leases are checked by lease membership and task/mode policy; tree cache uses a 250ms TTL. | Lease released on operation handoff/finally; cached tree invalidated after mutations; streams close explicitly. |
| Window structure cache and pending native stage requests | `src/lib/native/windows-desktop-stage.ts:849-850,908-920,2079,2150-2225` | 250ms UI-tree TTL; request timeout/deadline and correlation ID. Stage ownership predicates delegate task checks to `taskActive` (`:1117-1122,1416-1435`). | Cache entries invalidated after mutations; in-flight requests removed on response/timeout. Stage task assignment cleanup combines persisted stage/process identity and `taskActive`. |
| Rust cursor overlay agent-state map and animation records | `native-input-host/src/cursor_overlay.rs:20,210,238-350` | Presentation identity and animation timing only; the host does not consult the LocalStore task lifecycle. | Explicit show/move/say/hide/clear commands mutate/remove presentation state. A lost/missed terminal hide has no store-driven recovery source in this process. |
| OpenCode folder attachment | `src/lib/native/opencode-session-core.ts:58` | Provider session identity | Tracks folder association per attached session. |
| Browser coordinator sessions and browser authority | `src/lib/native/web-coordinator-core.ts:50`; `src/lib/native/web-authority-core.ts:233-234` | Session deadline and browser authority | Expires coordinator sessions and tracks grant requests and grants. |
| Multiplayer target identity and operation ownership | `src/lib/native/multiplayer-target-identity.ts:167-169` | Binding and operation ownership | Invalidates superseded target bindings. |
| Other native intervals checked | `feed-writer.ts:200-207`; `local-presence-heartbeat.ts:101`; `managed-provider-owner.ts:1297,1309`; `mcp-stdio-supervisor.ts:298`; `multiplayer-dispatch-fence.ts:662`; `native-commands.ts:1151`; `owner-work-mode.ts:255`; `process-liveness.ts:43`; `provider-update-monitor.ts:200`; `task-desktop-stage.ts:1381,2114,2146`; `web-live-sessions.ts:1369`; `web-setup-core.ts:517` | Mostly polling/heartbeat, preference revision, process liveness, mutation lease, connection refresh, task cancellation or bounded retirement. Not a shared task-ended event source. | Each timer has its own cancellation/stop path. The 250ms cursor and 2s grant reapers are the task-desktop cleanup loops; the others do not globally reconcile all task/session maps. Test/worker-only intervals were also found and excluded from product lifecycle behavior. |

**Inventory conclusion:** the document's §3 is a useful high-risk subset, not a
complete native-layer inventory. More importantly, the premise that only one
subsystem reads authoritative task state is too narrow: `owner-work-mode.ts`,
`windows-desktop-stage.ts` (through injected `taskActive`), `mcp-server.ts`, the
delivery pump, and `local-store.ts` assignment/claim logic also evaluate task or
session validity. They still do not share a synchronous task lifecycle event
source. The audit's §4 bootstrap-by-process-generation finding is confirmed in
the current source. This discrepancy should be carried into Phase 1 design: do
not assume every map can be cleared merely on `task-ended`; distinguish
task-owned state, session-owned state, connection-owned state, and bounded
observation caches first.

**Phase 1 — one event source.** Turn `local-store.ts`'s task mutations
(`recordTaskResult`, `cancelTask`, `pauseTask`, `setApproval`, delivery-state
changes, etc.) into an actual event emitter: `task-started`, `task-ended`,
`session-reset`. `getTask()` can stay for polling reads; the new thing is that
ending a task fires exactly once, synchronously observable by subscribers.

**Production topology constraint (confirmed by the second pass, must be designed
in from the start, not bolted on):** the production broker runs a worker-backed
`LocalStore` (`ae9d9802`; `scripts/m9r-web-broker.ts:80,246,320`). The
broker-side mirror installs a committed revision via
`local-store-worker.ts:109-129` *before* acknowledging the write back to the
caller. A subscriber that only fires inside the worker thread's own local
callback is not sufficient — the event must be observable at the point the
committed revision is installed in the broker-side mirror, before that
acknowledgement, or a subscriber outside the worker can still observe a task as
"ended" before the mirror it reads from has caught up. Design the event source
as a property of the committed-revision install path itself, not as a plain
in-process `EventEmitter` bolted onto the existing `LocalStore` object.

Also distinguish, per the second pass: task-end, authorization revocation,
session reset, observation supersession, and resource TTL are five genuinely
different transitions, not one. Task-owned state should invalidate on the
committed task-lifecycle event. Observation freshness, renderer ack deadlines,
and lease TTLs are orthogonal safeguards and should stay as independent
timeouts — collapsing everything onto one event would be wrong, not just hard.
Test synchronous logical revocation (the task is now invalid) and asynchronous
native acknowledgement (the cursor overlay/native host has confirmed the hide)
as two separate invariants, not one: for input already dispatched before a task
ends, completion must block any *new* dispatch and must reject an in-flight call
before dispatch wherever cancellation is still physically possible.

**Phase 2 — migrate one subsystem at a time, each ending in a test of the
invariant, not the symptom.** Suggested order (lowest risk first):
   a. `task-desktop-stage.ts`'s cursor reaper: replace the 250ms poll with a
      subscription to `task-ended`. Test: "a cursor is torn down exactly once,
      synchronously, when its task ends — never before, regardless of timing."
   b. `computer-use-mcp.ts`'s target/revision tracking: on `task-ended`, drop
      every target/revision belonging to that task immediately, independent of
      the LRU/TTL. Test: "no action against a target can ever succeed after its
      owning task has ended, regardless of cache size or TTL state."
   c. `cua-stage-driver.ts`'s scattered maps: same pattern — subscribe, don't
      poll or guess.
   d. `managed-provider-owner.ts`: decouple grounding/bootstrap from process
      generation. Re-send grounding (or a short capability reminder) on every
      `task-started`, not once per process generation. Add a drift signal: if a
      provider refuses to act citing a constraint M9R never actually imposed,
      force a re-bootstrap on the next task rather than letting it compound.

**Phase 3 — close the loop on "regression doesn't look like a regression."** Any
PR touching one of these four files that *removes* a previously-added fallback,
retry, or special-case (not just changes it) should require an explicit note in
the commit message naming which prior bug/commit introduced the thing being
removed, and why it's safe to remove now. This is process, not code, and it is
the cheapest part of this plan to actually do.

**Do not consider this done when the four files above merely "look cleaner."**
It is done when: (1) the table from Phase 0 has zero entries using an axis other
than the shared event source, and (2) each invariant test from Phase 2 can be
shown failing against the pre-refactor code and passing after.

## 7. Status — Phase 0 is CLOSED, Phase 1 has not started

**Phase 0 (inventory + fact-check): complete, independently verified twice.**
Everything the second pass found or corrected has been folded into §3, §4, and
the Phase 1 design note above — this is now one reconciled document, not a brief
plus bolted-on corrections. Specifically closed out:
- Full ~20-mechanism inventory confirmed (§3); the original 4 are the
  already-proven-dangerous subset, not the whole surface.
- The Codex-refusal "cause" claim in §4 was downgraded from asserted fact to
  explicitly-unproven theory, per the correction above.
- Application-identity churn confirmed at **39 commits** (not ~37) from October
  8 through this checkout; `08c2c202` retained an error-path fallback, and
  `d8b7fd5b`'s gap was specifically an empty *global* packaged inventory on a
  successful native response — the live reproduction is recorded in that
  commit. The intermittent COM behavior itself was not reproduced in a fresh
  checkout (expected — it's intermittent).
- The worker-backed production broker topology (§6 Phase 1) is now a named
  design constraint, not an afterthought.

**Baseline test state before any Phase 1 code (for the record):** task-desktop-stage,
managed-provider queue, LocalStore worker, and computer-use-program suites
passed (115 tests); the Windows installed-app suite passed (16 tests). The
broader desktop-stage suite failed; isolated rerun reproduced one pre-existing
failure — a contract assertion expecting background launch to stay
attach-only. This failure exists on `main` independent of tonight's work and
should be triaged on its own before or alongside Phase 1, so Phase 1's own test
runs aren't muddied by an unrelated pre-existing red test.

**Phase 1, 2, 3: not started.** No runtime code has changed as part of this
audit. This is a genuine go/no-go decision point, not a formality: Phase 1
touches the production broker's committed-write path directly (see the
worker-backed constraint above), which is real-money infrastructure code, not
a UI tweak. Get an explicit go-ahead before writing Phase 1 code, and do it
with the same test-before-code discipline this audit itself followed.

**Standing process rule (Phase 3, enact immediately, costs nothing):** any PR
touching the files named in §3/§6 that *removes* a previously-added fallback,
retry, or special-case — not just changes it — must name the commit/bug that
introduced the thing being removed and explain why the original failure
remains covered some other way. This alone would have caught `08c2c202`'s
regression before it shipped.


## 8. Full-history native desktop-agent bug inventory

Audit snapshot `d8c85587`, December 8, 2026. Scope is every locally reachable ref in `git log --all` for `src/lib/native/`, `scripts/m9r-*`, and the Rust `native-input-host/`. The scoped history contains 695 unique commits, starting September 3, 2026. A case-insensitive commit-message search for fixes, regressions, stale state, failures, recovery, retries, races, crashes, stuck work, fallback, guards and refusals returned 391 candidates. I cross-checked the unfiltered subjects for repairs phrased as behavior changes. The table groups source, test and commit evidence into 33 recurring problem families. Some rows group related symptoms that had independent causes. A multi-fix commit can appear in several rows. Diagnostic-only, test-only, roll-up and feature-introduction commits are generally excluded from the repair counts.

**Counting.** Each row counts distinct listed corrective changes. Mirrors with the same author timestamp and subject share one count and display both hashes. Timestamped entries are Git author times with their recorded UTC offset. † means at least one listed hash is reachable from a local `release-*` or `m9r-engine-v*` tag. The release-tagged subtotal counts corrective changes present in tagged ancestry. A tag establishes source inclusion in that lineage. Deployment, installation, whether a later release superseded the change, and the number of times users hit the bug require separate records. The table therefore gives repair counts and release evidence. Incident counts are lower bounds where the trace or commit actually identifies separate incidents. Untagged changes may have been installed from other builds. Unreachable, shallow or unpublished history cannot be inspected through these refs.

| Bug class | User-visible symptom | Times fixed and dated commits | Root cause, recurrence and evidence | Mechanism from §6 | Proposed fix | Phase 1 coverage |
| --- | --- | --- | --- | --- | --- | --- |
| Cursor ownership and teardown | Marker lingers, disappears mid-turn, or never arrives. | **17 changes / 16 release-tagged**<br>2026-10-10 05:57:03-05:00 `dbfd83c3` †<br>2026-11-01 13:45:55-06:00 `9e73036c` †<br>2026-11-06 10:47:48-06:00 `5d3db284` †<br>2026-11-07 18:25:53-06:00 `11af9030`<br>2026-11-09 23:14:47-06:00 `a9b33fc7` †<br>2026-11-11 15:17:35-06:00 `2f93e900` †<br>2026-11-12 18:06:45-06:00 `4760ba40` †<br>2026-11-12 18:45:11-06:00 `ec45ef23` †<br>2026-11-12 22:25:49-06:00 `1e3338e9` †<br>2026-11-13 20:28:33-06:00 `2228261a` †<br>2026-11-15 12:09:48-06:00 `311ac847` †<br>2026-11-15 15:51:13-06:00 `37ed798d` †<br>2026-11-15 20:01:20-06:00 `9c336212` †<br>2026-11-16 14:23:04-06:00 `8cc873f8` †<br>2026-11-17 10:41:14-06:00 `1dafd8c5` †<br>2026-12-08 11:34:16-06:00 `23f932b7` †<br>2026-12-08 11:41:00-06:00 `450cd72f` † | Confirmed in code and broker reports. Hide ACK, terminal receipt, in-flight presentation and transient inactivity were repaired on different paths. | Stage cursor, driver cursor, native overlay | Commit-driven logical release, generation-safe hide ACK/retry | Partial |
| Cursor rendering, positioning and chatter | Marker stalls, points at the wrong control, or cannot display teammate bubbles. | **16 changes / 14 release-tagged**<br>2026-10-26 22:27:09-05:00 `a33fbc90`<br>2026-10-26 23:54:43-05:00 `1434b672`<br>2026-10-30 17:02:47-05:00 `46772423` †<br>2026-11-05 18:24:48-06:00 `0ed7eaae` †<br>2026-11-08 03:32:27-06:00 `5fa56dae` †<br>2026-11-10 23:48:50-06:00 `4654e2c5` †<br>2026-11-11 19:49:28-06:00 `3aa08008` †<br>2026-11-12 22:05:18-06:00 `6ce9591f` †<br>2026-11-13 00:12:53-06:00 `56adb46c` †<br>2026-11-13 22:54:24-06:00 `d075d893` †<br>2026-11-14 14:06:38-06:00 `a8ca64f1` †<br>2026-11-15 10:48:56-06:00 `6d9ae94b` †<br>2026-11-15 15:14:28-06:00 `8fceb9b0` †<br>2026-11-19 12:58:15-06:00 `b30b162e` †<br>2026-12-03 19:46:14-06:00 `038a5a91` †<br>2026-12-06 15:06:56-06:00 `4e4c7ea9` † | Confirmed paths differ across renderer readiness, cursor identity and movement; earlier fixes could leave the other paths unchanged. | Driver cursor, overlay host, Rust overlay, A2A | Exercise renderer restart, late ACK, popup geometry and cross-task bubble routing | Separate |
| Helper and MCP process cleanup | Ghost helpers stay alive, block exit, or cleanup risks killing an active helper. | **8 changes / 8 release-tagged**<br>2026-10-04 14:03:25-05:00 `a5ffc549` †<br>2026-11-10 19:15:09-06:00 `689965b8/90f5cd96` †<br>2026-11-13 00:12:59-06:00 `4867132b` †<br>2026-11-21 17:39:01-06:00 `a9d1fd9d` †<br>2026-11-29 14:04:28-06:00 `6a22db18` †<br>2026-11-29 17:13:49-06:00 `a3e98e94` †<br>2026-12-03 22:14:10-06:00 `3ff9181f` †<br>2026-12-03 22:36:19-06:00 `1fe9952f` † | Confirmed exact-process and orphan-detection gaps. Later changes narrow process identity and move sweeps off the broker loop. | Native streams and helper liveness | Verify PID, image, start time and parent before asynchronous cleanup | Separate |
| Stale observation and action rebase | A valid click, keypress or hotkey is blocked after a UI refresh or prior action. | **15 changes / 15 release-tagged**<br>2026-11-01 19:55:28-06:00 `85d876fa` †<br>2026-11-02 00:53:26-06:00 `2945f6c2` †<br>2026-11-02 15:07:52-06:00 `e1914533` †<br>2026-11-05 16:05:20-06:00 `5c0a95d6` †<br>2026-11-12 15:47:03-06:00 `1f421207` †<br>2026-11-13 18:59:11-06:00 `e5d1f2d6` †<br>2026-11-13 22:45:53-06:00 `7616da22` †<br>2026-11-15 19:36:33-06:00 `38ebdb32` †<br>2026-11-16 01:20:45-06:00 `add5af7e` †<br>2026-11-16 02:05:43-06:00 `45b30aff` †<br>2026-11-29 13:57:13-06:00 `d5211b32` †<br>2026-11-29 18:37:32-06:00 `07cf4d75` †<br>2026-11-29 22:45:54-06:00 `99157e45` †<br>2026-12-04 14:00:02-06:00 `c45e0320` †<br>2026-12-08 13:03:35-06:00 `d8c85587` † | Confirmed. Stable control rebase omitted element-agnostic actions, and action/capture cache revisions advanced at different points. | Driver and MCP observation revisions | Test every action class across revision changes and require stable target/mutation identity | Separate |
| Native observation quality and geometry | Controls disappear, screenshots mismatch clicks, or the agent asks for a view it already has. | **9 changes / 9 release-tagged**<br>2026-10-09 18:09:32-05:00 `cd10d65d` †<br>2026-10-10 19:16:02-05:00 `ed766485` †<br>2026-11-04 21:05:52-06:00 `3046cea9` †<br>2026-11-04 21:19:58-06:00 `37cdea36` †<br>2026-11-18 23:04:23-06:00 `aeed9c29` †<br>2026-11-20 11:41:07-06:00 `4e7ce9b6` †<br>2026-11-20 16:51:30-06:00 `868f68a3` †<br>2026-11-29 13:45:27-06:00 `fe8cdc95` †<br>2026-11-29 13:49:29-06:00 `4a151a9e` † | Confirmed capture capability and geometry bugs; visual evidence and UIA have different scopes. | Driver frames, Windows UI tree | Verify frame coordinates, capability retention and visual fallback | Separate |
| App inventory and alias identity | Calculator or Terminal cannot be found, or a compatibility stub wins over the real app. | **14 changes / 13 release-tagged**<br>2026-10-10 00:49:55-05:00 `892fbeb9` †<br>2026-10-10 01:01:58-05:00 `1286e8bd` †<br>2026-10-10 02:35:46-05:00 `bb94ebdd` †<br>2026-10-10 04:05:42-05:00 `93e2d8da` †<br>2026-10-10 04:17:45-05:00 `e15505f7` †<br>2026-10-10 04:25:23-05:00 `6900c74f` †<br>2026-10-10 11:48:03-05:00 `9830e60f` †<br>2026-10-26 22:51:32-05:00 `eb7dd08f` †<br>2026-11-15 18:23:18-06:00 `7a204149` †<br>2026-11-15 19:55:27-06:00 `f56ffc33` †<br>2026-11-30 13:01:57-06:00 `9cf9bf52`<br>2026-12-07 22:38:39-06:00 `f2c6f791` †<br>2026-12-07 23:21:33-06:00 `33b0177c` †<br>2026-12-08 09:39:22-06:00 `d8b7fd5b` † | Confirmed. Error fallback survived native rewrite; success with empty global packaged inventory did not trigger it until restored. Native COM zero-result cause unproven. | Stage apps and installed-app inventory | Test empty-success inventory, distinguish expected query miss and preserve narrow fallback | Separate |
| Window binding, launch and reuse | An app is visible but cannot be selected, opens twice, or the wrong window is controlled. | **18 changes / 18 release-tagged**<br>2026-10-07 18:23:02-05:00 `eaeee865` †<br>2026-10-11 10:26:58-05:00 `3eaf6755` †<br>2026-11-01 14:05:47-06:00 `ddec82e2` †<br>2026-11-01 17:30:10-06:00 `e6d1b0e3` †<br>2026-11-02 01:18:12-06:00 `d58c3afb` †<br>2026-11-02 13:21:46-06:00 `e91415fc` †<br>2026-11-02 13:58:46-06:00 `d5b5315a` †<br>2026-11-02 14:11:10-06:00 `bf6f57e5` †<br>2026-11-03 10:59:05-06:00 `76d0f528` †<br>2026-11-04 20:27:10-06:00 `3539d614` †<br>2026-11-06 02:05:06-06:00 `ccd71b79` †<br>2026-11-28 20:28:58-06:00 `24e5aca2` †<br>2026-12-04 02:40:31-06:00 `2a379653` †<br>2026-12-04 22:21:36-06:00 `f4ce64ac` †<br>2026-12-05 18:28:07-06:00 `0e451d45` †<br>2026-12-05 23:20:48-06:00 `7765f0b6` †<br>2026-12-06 19:03:21-06:00 `f712ecb7` †<br>2026-12-07 17:30:06-06:00 `c1ffc3cf` † | Confirmed. PID-based launch tracking missed frame-hosted apps and launcher-to-window identity changes; later recovery used exact identity. | Stage attachments, window claims and native scope | Test frame hosts, process replacement, competing windows and exact HWND binding | Partial |
| Background launch and existing-window intent | Launch unexpectedly refuses, selects the wrong candidate, or starts an app the owner asked to reuse. | **9 changes / 9 release-tagged**<br>2026-11-10 02:11:24-06:00 `53aa6020/e32ff373` †<br>2026-11-18 15:47:36-06:00 `d2f20ae4` †<br>2026-11-18 22:52:32-06:00 `cfe1dc13` †<br>2026-11-18 23:09:17-06:00 `206d88f1` †<br>2026-12-01 13:49:02-06:00 `e8930c0c` †<br>2026-12-01 19:54:53-06:00 `a68975b5` †<br>2026-12-04 01:20:14-06:00 `371ec29c` †<br>2026-12-04 14:32:43-06:00 `1e0a20b2` †<br>2026-12-05 23:20:48-06:00 `7765f0b6` † | Confirmed contract drift. Attach-only default was replaced by explicit existing-target intent, and mode semantics changed. | Stage apps and MCP routing | Exercise cold launch, several candidates and explicit existing-only selection | Separate |
| Window claim retention and capacity | A finished task blocks another agent or the owner from controlling an open window. | **5 changes / 5 release-tagged**<br>2026-10-30 18:40:32-05:00 `5e0d23a4` †<br>2026-11-02 14:37:01-06:00 `64513be5` †<br>2026-11-02 14:57:52-06:00 `8fbd1c81` †<br>2026-11-04 21:59:50-06:00 `e2f24bd9` †<br>2026-11-04 22:04:14-06:00 `e419c241` † | Confirmed. Process lifetime and fixed registry ceilings missed ended tasks and stale assignments. | Stage ownership and multiplayer bindings | Release task claims on committed end while preserving live assignments | Partial |
| Semantic action outcome and Calculator inputs | Clicks on a verified app may fail or produce uncertain results; arithmetic needs a fresh attempt. | **12 changes / 12 release-tagged**<br>2026-11-05 16:05:20-06:00 `5c0a95d6` †<br>2026-11-05 16:56:52-06:00 `135429e8` †<br>2026-11-06 11:15:28-06:00 `42e15191` †<br>2026-11-13 14:01:40-06:00 `d1691ce0` †<br>2026-11-25 17:16:54-06:00 `e6e63600` †<br>2026-11-25 17:52:53-06:00 `c6169a92` †<br>2026-11-29 00:19:58-06:00 `3dbd10ae` †<br>2026-12-03 16:13:06-06:00 `fc92855b` †<br>2026-12-03 22:00:29-06:00 `78ac9100` †<br>2026-12-03 23:58:44-06:00 `0ef68db8` †<br>2026-12-04 14:06:21-06:00 `b1123dfb` †<br>2026-12-07 17:30:06-06:00 `c1ffc3cf` † | Confirmed Rust/TypeScript nullability mismatch in the activation response introduced by f4ce64ac. The raw packet was not retained, so the exact incident payload and which action produced the observed digit remain unverified. Prior Calculator work verified rendered values and did not cover this response shape. | Windows native semantic dispatch, MCP post-action review | Capture redacted failed field and add native/TS codec and Calculator end-to-end cases | Separate |
| Text delivery, focus and edit semantics | Typed text is missing, garbled, appended instead of replaced, or enters the wrong field. | **16 changes / 16 release-tagged**<br>2026-11-01 16:11:59-06:00 `84a4399a` †<br>2026-11-01 23:26:38-06:00 `ea225178` †<br>2026-11-02 20:22:00-06:00 `21db6c81` †<br>2026-11-06 23:29:33-06:00 `5c1870ab` †<br>2026-11-09 21:09:58-06:00 `b4e26662/82603c7c` †<br>2026-11-10 20:13:01-06:00 `7179dc8b` †<br>2026-11-12 18:05:03-06:00 `92e5cb02` †<br>2026-11-13 22:33:29-06:00 `32d5b8ca` †<br>2026-11-14 02:17:22-06:00 `bab3ec4c` †<br>2026-11-14 03:00:31-06:00 `74a0ce3a` †<br>2026-11-14 14:06:38-06:00 `a8ca64f1` †<br>2026-11-14 14:29:54-06:00 `8939fea3` †<br>2026-11-14 14:56:41-06:00 `ae39347c` †<br>2026-11-15 15:15:40-06:00 `63a8b32c` †<br>2026-11-19 12:25:45-06:00 `3595ddfd` †<br>2026-11-20 16:31:23-06:00 `fbbf50d2` † | Confirmed distinct gaps in signal forwarding, pacing, Edit detection, postcondition and focus. Successful transport alone missed app-level effect. | Native input streams, stage target binding and action evidence | Verify text effects on exact control across input channels and preserve bounded recovery | Separate |
| Input routing, foreground arbitration and pointer | Agent cannot click or type, steals focus, or stops when the owner moves the pointer. | **17 changes / 16 release-tagged**<br>2026-10-19 22:36:41-05:00 `5f447ba7`<br>2026-10-31 14:28:44-05:00 `4a59da91` †<br>2026-11-01 17:19:36-06:00 `c8b86c1f` †<br>2026-11-02 12:08:20-06:00 `55e8a93e` †<br>2026-11-02 12:57:58-06:00 `ea98cec8` †<br>2026-11-02 19:15:13-06:00 `83902ab7` †<br>2026-11-02 19:38:07-06:00 `f995492d` †<br>2026-11-02 22:24:18-06:00 `0bb27806` †<br>2026-11-05 17:37:23-06:00 `f29e0daf` †<br>2026-11-06 03:00:32-06:00 `860a6f57` †<br>2026-11-07 12:42:07-06:00 `5fa51309` †<br>2026-11-08 22:16:57-06:00 `a1441a37` †<br>2026-11-11 13:54:40-06:00 `ccb6f774` †<br>2026-11-13 00:49:37-06:00 `5a065664` †<br>2026-11-13 13:56:06-06:00 `1ad3ea8b` †<br>2026-11-16 14:29:54-06:00 `20d0b7b5` †<br>2026-11-18 13:02:40-06:00 `54da22ab` † | Confirmed dispatch and schema gaps; foreground lease and background policy require their own checks. | Foreground input lease, native dispatch and owner work mode | Test each action kind and focus boundary under contention | Separate |
| Save dialogs and artifact verification | Agent saves the wrong file, loses content, or reports an unverified artifact as complete. | **6 changes / 6 release-tagged**<br>2026-11-06 02:39:22-06:00 `abf3d8c1` †<br>2026-11-06 11:18:27-06:00 `2b780fe2` †<br>2026-11-06 11:19:40-06:00 `66bdf706` †<br>2026-11-06 11:21:41-06:00 `9c1d68ae` †<br>2026-11-20 16:15:21-06:00 `88620ce5` †<br>2026-12-04 14:21:47-06:00 `c76751bb` † | Confirmed code paths; distinct target selection and outcome verification gaps. | Stage app/dialog identity and action evidence | Verify selected document, saved path and final content before completion | Separate |
| Program timeout and uncertain dispatch | Input arrives after timeout, or a later action is blocked by an ambiguous earlier one. | **8 changes / 8 release-tagged**<br>2026-10-31 15:47:29-05:00 `25706c56` †<br>2026-11-01 23:44:33-06:00 `fce10e17` †<br>2026-11-02 19:34:34-06:00 `de9ac930` †<br>2026-11-02 23:22:24-06:00 `7adf72d5` †<br>2026-11-13 15:42:21-06:00 `06e7d63c` †<br>2026-12-02 22:25:22-06:00 `f3e5c625` †<br>2026-12-02 22:56:20-06:00 `baa4f554` †<br>2026-12-03 22:33:09-06:00 `b8594084` † | Confirmed. Program timeout did not always reach native work and uncertain markers blocked unrelated work. | Mutation fence, operation receipts, input cancellation | Propagate cancellation to dispatch and scope recovery to the exact operation | Partial |
| Action evidence, effect review and false completion | Agent reports success without acting, or action review blocks legitimate progress. | **13 changes / 13 release-tagged**<br>2026-11-12 17:09:24-06:00 `ae4466da` †<br>2026-11-13 17:25:51-06:00 `d639519b` †<br>2026-11-13 17:52:32-06:00 `81d3deab` †<br>2026-11-13 23:27:32-06:00 `20dbd64e` †<br>2026-11-13 23:58:56-06:00 `7dd4936e` †<br>2026-11-14 22:51:15-06:00 `acda987b` †<br>2026-11-17 21:28:12-06:00 `7dcd73bf` †<br>2026-12-03 16:39:31-06:00 `ec6a83cf` †<br>2026-12-03 18:19:35-06:00 `8697df08` †<br>2026-12-03 22:00:29-06:00 `78ac9100` †<br>2026-12-03 22:09:10-06:00 `f7391554` †<br>2026-12-03 23:58:44-06:00 `0ef68db8` †<br>2026-12-07 20:04:33-06:00 `cda35241` † | Confirmed. Tool calls, action effects, completion and prompt evidence were correlated differently; successful button effects could still leave review pending. | MCP review, receipts, feed/task status | Correlate task and operation evidence and distinguish dispatch, effect and completion | Separate |
| Owner action requests routed as conversation | An unmistakable desktop task gets a text-only refusal. | **3 changes / 3 release-tagged**<br>2026-11-28 22:51:21-06:00 `75a7e505` †<br>2026-12-05 13:26:29-06:00 `b5060285` †<br>2026-12-07 18:13:54-06:00 `0592b9d0` † | Confirmed live on Dec 8. Name stripping and selected lead-ins were fixed, but the acknowledgement prefix Okay now go ahead and still falls through. No bootstrap failure is needed to explain this refusal. | Managed provider owner, owner turn routing | Test the exact payload and classify actionable requests before adding conversation instructions | Separate |
| Provider grounding, tool registration and stale instructions | Provider has no M9R tools, uses a retired tool or lacks expected grounding. | **9 changes / 5 release-tagged**<br>2026-09-26 20:09:27-05:00 `38c74702` †<br>2026-10-02 14:16:50-05:00 `1c1f15c8`<br>2026-10-04 11:36:13-05:00 `a0a9df18` †<br>2026-10-16 13:35:46-05:00 `e1463f06/f720e4a6`<br>2026-10-17 18:53:11-05:00 `d53d1200`<br>2026-10-21 17:13:33-05:00 `0ae4eed6`<br>2026-11-03 17:23:25-06:00 `25f5655e` †<br>2026-11-06 16:12:06-06:00 `595f3703` †<br>2026-11-23 13:02:32-06:00 `04e86c37` † | Confirmed separate registration and stale-instruction failures. Generation gating is confirmed in source; no causal link to the Dec 8 text-only turn. | Provider generation and MCP identity | Validate tools and grounding on each eligible task and preserve provider-specific compatibility | Partial |
| Session identity, resume and reconnect | Work appears offline, goes to the wrong chat, or reconnects to a conversation the owner did not pick. | **16 changes / 10 release-tagged**<br>2026-09-20 13:09:31-05:00 `9dd08105` †<br>2026-09-22 00:20:38-05:00 `cfd13c2e` †<br>2026-10-02 14:22:26-05:00 `24916742`<br>2026-10-09 01:17:50-05:00 `17fd05c4` †<br>2026-10-09 01:37:59-05:00 `79eec05c` †<br>2026-10-16 12:21:17-05:00 `90f5b17b`<br>2026-10-21 00:33:15-05:00 `91872fa5`<br>2026-10-21 16:56:25-05:00 `023f2707`<br>2026-10-21 17:15:26-05:00 `0bf353a2`<br>2026-10-22 20:00:37-05:00 `2ecc2b5e`<br>2026-10-31 15:00:52-05:00 `04e9ed31` †<br>2026-10-31 21:46:27-05:00 `a78e7de9` †<br>2026-11-01 03:24:33-06:00 `8b3e52ef` †<br>2026-11-01 11:12:05-06:00 `21b63ec6` †<br>2026-11-06 16:12:06-06:00 `595f3703` †<br>2026-11-06 22:12:10-06:00 `69502ac9/910c49fa` † | Confirmed code and historical records. Exact session/claim and process identity were patched independently. | Provider claims, bindings, live-session bridge | Fence old bindings on exact reset and verify resumed session identity | Partial |
| Delivery, replay and wakeup | Messages disappear, are replayed, never wake a recipient, or reach a stale session. | **20 changes / 17 release-tagged**<br>2026-09-22 12:22:18-05:00 `bcedfa06` †<br>2026-10-02 14:16:50-05:00 `1c1f15c8`<br>2026-10-07 14:04:39-05:00 `d3d76098` †<br>2026-10-07 17:59:53-05:00 `39423284` †<br>2026-10-10 00:01:07-05:00 `b4bc3f42` †<br>2026-10-19 22:42:33-05:00 `61469d95`<br>2026-10-21 23:33:54-05:00 `76b935be`<br>2026-10-31 13:07:21-05:00 `4be036db` †<br>2026-10-31 15:00:52-05:00 `04e9ed31` †<br>2026-11-01 05:40:38-06:00 `fe142475` †<br>2026-11-01 05:52:37-06:00 `93a99042` †<br>2026-11-01 13:55:38-06:00 `909141ff` †<br>2026-11-01 17:51:10-06:00 `9a906d88` †<br>2026-11-01 21:43:50-06:00 `a298df56` †<br>2026-11-01 22:09:14-06:00 `2de35f6a` †<br>2026-11-11 14:01:04-06:00 `5e31c38a` †<br>2026-11-12 23:24:35-06:00 `8a725827` †<br>2026-11-15 15:29:28-06:00 `3321dea3` †<br>2026-11-15 19:24:08-06:00 `43ddec84` †<br>2026-11-16 17:04:33-06:00 `aa9e5dd5` † | Confirmed. Inbox dedupe, retry safety, wakeup and receipt settlement are different stages; stopping replay did not ensure queued work was offered. | Delivery pump, MCP selection, provider bridge, receipts | Test exactly-once offer semantics and durable uncertain delivery with a real resume path | Partial |
| Task scoping, continuation and aging | New work is blocked, picked up as the wrong task, or loses paused context. | **16 changes / 10 release-tagged**<br>2026-10-14 04:08:03-05:00 `0c7d7e5d`<br>2026-10-14 05:42:06-05:00 `99a20e3c`<br>2026-10-17 19:05:14-05:00 `edd70541`<br>2026-10-17 19:12:34-05:00 `22593eff`<br>2026-10-17 19:42:42-05:00 `8cdba1c2`<br>2026-10-29 19:32:12-05:00 `c41e9ecb` †<br>2026-11-02 15:52:58-06:00 `3dab55b0` †<br>2026-11-04 20:30:48-06:00 `b8a82f54` †<br>2026-11-13 23:53:01-06:00 `fd9f25d8` †<br>2026-11-14 17:38:36-06:00 `e2aae672` †<br>2026-11-15 18:40:45-06:00 `b0013abe` †<br>2026-11-15 19:31:51-06:00 `308799ce` †<br>2026-11-16 01:28:34-06:00 `ba25314d` †<br>2026-11-16 15:30:10-06:00 `73360a95` †<br>2026-11-16 22:31:01-06:00 `d1a0b01e` †<br>2026-11-30 12:54:10-06:00 `6a094806` | Confirmed. A pinned turn, a paused work lineage and aged inbox eligibility have different identity rules. | MCP selection, task context, managed owner | Keep exact turn/task bindings and test explicit continuation after retirement and restart | Partial |
| Pause, cancel and incomplete results | Paused work keeps running or cannot finish later; a queued follow-up runs after Stop. | **9 changes / 9 release-tagged**<br>2026-10-29 20:03:49-05:00 `b38d14d0` †<br>2026-10-31 15:38:23-05:00 `0c9076d2` †<br>2026-10-31 22:31:55-05:00 `0704a768` †<br>2026-11-09 21:09:58-06:00 `b4e26662` †<br>2026-11-11 19:47:05-06:00 `189d0d34` †<br>2026-11-13 00:36:59-06:00 `7d67d1cd` †<br>2026-12-03 13:44:49-06:00 `7d226608` †<br>2026-12-03 16:13:06-06:00 `fc92855b` †<br>2026-12-03 16:42:52-06:00 `02869e67` † | Confirmed. Incomplete and explicit pause were collapsed in result handling; queued delivery and provider process stop were separate. | Store lifecycle, provider queue, stage cancellation | Fence cancelled execution and preserve reconcilable incomplete receipt semantics | Partial |
| A2A approval, routing and answer-back | Delegation says sent when blocked, replies go to a wrong recipient, or a confirmed reply looks unconfirmed. | **11 changes / 10 release-tagged**<br>2026-09-21 18:10:58-05:00 `60f5235a` †<br>2026-10-30 22:01:21-05:00 `218cf844` †<br>2026-11-13 23:35:14-06:00 `a2f1bdd7` †<br>2026-11-14 17:38:36-06:00 `e2aae672` †<br>2026-11-15 19:24:08-06:00 `43ddec84` †<br>2026-11-16 01:42:35-06:00 `a49f7ee6` †<br>2026-11-16 14:10:11-06:00 `975116cb` †<br>2026-11-16 14:13:49-06:00 `d82fb470` †<br>2026-11-16 22:05:54-06:00 `1e3862aa` †<br>2026-11-16 22:09:04-06:00 `d32728e0` †<br>2026-11-30 13:01:57-06:00 `9cf9bf52` | Confirmed specific routing and receipt gaps. Separate selected recipients, verified reply identity and provider delivery acknowledgment. | A2A index, delivery and approval | Verify exact lineage, session and accepted receipt across round trips | Separate |
| Shared multiplayer ownership and fences | Agents fight over a window, unrelated tasks block, or one failed write bricks the fence. | **8 changes / 8 release-tagged**<br>2026-10-07 05:07:52-05:00 `536a019d` †<br>2026-10-29 18:42:08-05:00 `2eec9acc` †<br>2026-10-31 15:47:29-05:00 `25706c56` †<br>2026-11-02 19:34:34-06:00 `de9ac930` †<br>2026-11-15 19:17:34-06:00 `30ec810f` †<br>2026-11-20 15:15:07-06:00 `a7f99e70` †<br>2026-12-07 11:19:28-06:00 `ae9d9802` †<br>2026-12-07 13:32:54-06:00 `2e257c8c` † | Confirmed. Wrong coordination identity, unresolved lease lifetime and persistence failures required different repairs. | Multiplayer scheduler, dispatch lease, writer ownership | Test cross-process contention and rollback with exact window/task identity | Partial |
| Local store locks, latency and integrity | Desktop stalls, writes fail as busy, or committed state disappears or is read stale. | **18 changes / 18 release-tagged**<br>2026-10-27 12:51:20-05:00 `6c567149` †<br>2026-11-10 19:15:09-06:00 `689965b8/90f5cd96` †<br>2026-11-10 22:06:25-06:00 `36d1cbf5` †<br>2026-11-10 22:20:08-06:00 `19715b78` †<br>2026-11-13 20:00:41-06:00 `447a9a0c` †<br>2026-11-13 20:06:37-06:00 `0967f387` †<br>2026-11-16 18:19:05-06:00 `30eb6e96` †<br>2026-11-18 23:14:47-06:00 `6c1c9e15` †<br>2026-11-19 22:20:42-06:00 `bb0da912` †<br>2026-11-19 22:26:08-06:00 `5be8dfd9` †<br>2026-11-20 15:38:14-06:00 `e4418fc9` †<br>2026-11-29 13:58:39-06:00 `b3e9d1ff` †<br>2026-11-29 17:39:07-06:00 `fe7e3a5a` †<br>2026-11-30 23:05:12-06:00 `a545708c` †<br>2026-12-02 23:19:53-06:00 `c6143efd` †<br>2026-12-06 14:24:08-06:00 `86159765` †<br>2026-12-06 15:06:56-06:00 `4e4c7ea9` †<br>2026-12-07 11:19:28-06:00 `ae9d9802` † | Confirmed. State growth, orphan locks, atomic replace fingerprint and synchronous writer work were distinct contributors. | LocalStore revisions, worker, receipt persistence | Exercise loaded writer, retry/recovery, capacity and revision visibility | Separate |
| Memory, notes and file rollback | Notes fail to save or close, retained context is missing, or undo restores incorrect data. | **6 changes / 6 release-tagged**<br>2026-11-06 11:19:40-06:00 `66bdf706` †<br>2026-11-16 15:30:10-06:00 `73360a95` †<br>2026-11-16 22:31:01-06:00 `d1a0b01e` †<br>2026-12-02 23:19:53-06:00 `c6143efd` †<br>2026-12-03 00:05:51-06:00 `3cb9570b` †<br>2026-12-07 11:19:28-06:00 `ae9d9802` † | Confirmed Gate 3 corruption fix and storage/notes lifecycle gaps. Some entries are design introductions that established protection. | LocalStore, page notes, filesystem receipts | Verify path/content identity, atomic writes and crash/restart rollback | Separate |
| Broker latency, watchdog and shutdown | Actions stall, healthy work appears hung, or shutdown reports success too early. | **18 changes / 18 release-tagged**<br>2026-10-10 03:31:03-05:00 `5ef5a7e0` †<br>2026-10-31 02:40:23-05:00 `2ae2f12f` †<br>2026-10-31 13:07:21-05:00 `4be036db` †<br>2026-11-11 22:24:13-06:00 `7d74632f` †<br>2026-11-11 22:54:25-06:00 `a762a81a` †<br>2026-11-13 14:06:15-06:00 `a9cec3a7` †<br>2026-11-13 14:08:15-06:00 `19299ee2` †<br>2026-11-13 14:17:13-06:00 `fe3c5078` †<br>2026-11-13 14:18:27-06:00 `80702e3a` †<br>2026-11-19 12:38:08-06:00 `29373143` †<br>2026-11-28 22:51:21-06:00 `75a7e505` †<br>2026-11-29 14:04:28-06:00 `6a22db18` †<br>2026-11-29 14:07:07-06:00 `7d2c6e9f` †<br>2026-11-29 17:54:58-06:00 `5b1fbd37` †<br>2026-11-30 13:48:35-06:00 `ecb95965` †<br>2026-11-30 14:02:35-06:00 `5d9484ee` †<br>2026-12-01 23:37:57-06:00 `1be09d83` †<br>2026-12-03 22:21:55-06:00 `7dcc2fd3` † | Confirmed blocking waits and redundant captures; timeout widening alone misses broker contention. | Broker health, watchers, native action requests | Test latency budget under load and retain truthful shutdown/ack semantics | Separate |
| Managed provider failures and startup | Provider hangs, cannot switch models or cannot accept work after a restart. | **9 changes / 8 release-tagged**<br>2026-09-14 15:33:37-05:00 `7b7b2842` †<br>2026-10-07 13:41:44-05:00 `a208e46f` †<br>2026-10-10 04:51:11-05:00 `5ee0302c` †<br>2026-10-19 22:42:33-05:00 `61469d95`<br>2026-10-30 19:20:37-05:00 `b8639c62` †<br>2026-10-31 22:31:55-05:00 `0704a768` †<br>2026-11-03 11:21:47-06:00 `3a06508f` †<br>2026-11-06 18:48:08-06:00 `ec5c69dd` †<br>2026-11-23 13:02:32-06:00 `04e86c37` † | Confirmed code paths. Model catalog, authentication diagnostics and provider liveness are separate. | Provider process generation and reconciliation | Improve capability/startup probes and bound startup waits | Separate |
| Installer, updater and release continuity | Update strands the broker, omits the pill, leaves the wrong runtime or fails on a locked executable. | **24 changes / 21 release-tagged**<br>2026-10-03 17:50:23-05:00 `8d59e0a0` †<br>2026-10-04 02:23:47-05:00 `031d0a99` †<br>2026-10-04 12:12:37-05:00 `e37c7ce5` †<br>2026-10-04 12:34:48-05:00 `cc5134e5` †<br>2026-10-05 23:10:12-05:00 `62499ca9` †<br>2026-10-08 22:24:53-05:00 `9f1da982` †<br>2026-10-09 02:51:05-05:00 `6f6246ae` †<br>2026-10-09 17:31:40-05:00 `9376a099` †<br>2026-10-10 16:50:54-05:00 `0f5ed56c` †<br>2026-10-10 17:29:20-05:00 `6a4d0d23` †<br>2026-10-10 19:16:02-05:00 `ed766485` †<br>2026-10-15 19:06:20-05:00 `6dd37b72/c5eb72b7`<br>2026-10-22 22:23:58-05:00 `58d8858a/3b4a7de1`<br>2026-10-22 22:53:44-05:00 `a5674734/e5d9fd95`<br>2026-10-31 22:40:45-05:00 `b71b24f4` †<br>2026-10-31 22:50:01-05:00 `c5a25558` †<br>2026-10-31 23:00:44-05:00 `4658097b` †<br>2026-10-31 23:12:50-05:00 `ad7c7882` †<br>2026-11-01 02:41:02-06:00 `699dcc72` †<br>2026-11-03 14:38:15-06:00 `89ba3d31` †<br>2026-11-03 14:39:22-06:00 `6744624b` †<br>2026-11-03 15:51:09-06:00 `ee730a6b` †<br>2026-11-06 21:58:38-06:00 `c086d199` †<br>2026-12-02 21:24:20-06:00 `7dbd174e` † | Confirmed packaging and replacement paths. Different failures required recovery, ownership or artifact identity checks. | Runtime promotion, broker process liveness, feed | Test interrupted update, process ownership and installed hash against tag | Separate |
| Pill presentation and stream state | Pill freezes, shows stale status, truncates replies, or repeats a completed step. | **12 changes / 12 release-tagged**<br>2026-09-22 00:57:07-05:00 `f64494a7` †<br>2026-10-03 21:40:55-05:00 `f37503fa` †<br>2026-10-30 16:58:47-05:00 `4f79720e` †<br>2026-11-03 12:10:56-06:00 `1cce1933` †<br>2026-11-14 22:51:15-06:00 `acda987b` †<br>2026-11-17 21:28:12-06:00 `7dcd73bf` †<br>2026-11-20 11:04:33-06:00 `80d96373` †<br>2026-11-20 12:47:31-06:00 `b5642f5d` †<br>2026-11-23 13:02:32-06:00 `04e86c37` †<br>2026-11-29 22:40:01-06:00 `a59fe592` †<br>2026-12-01 13:49:59-06:00 `f1fe1a18` †<br>2026-12-03 16:42:52-06:00 `02869e67` † | Confirmed stream buffering and UI lifecycle fixes; earlier fixes addressed different rendering/state paths. | Web UI bridge, feed writer, provider stream | Verify snapshot sequence, complete stream text and cleared status on completion | Partial |
| Legacy browser routing and tab behavior | Browser route opens the wrong browser, cannot find the expected tab, or loops on repeated reads. | **10 changes / 8 release-tagged**<br>2026-09-26 17:39:52-05:00 `3ab590d0` †<br>2026-09-26 18:52:14-05:00 `0e647d66` †<br>2026-09-26 19:06:16-05:00 `1d0bf7ac` †<br>2026-10-01 01:52:29-05:00 `3948299a` †<br>2026-10-04 11:36:13-05:00 `a0a9df18` †<br>2026-10-17 18:53:11-05:00 `d53d1200`<br>2026-10-17 19:42:42-05:00 `8cdba1c2`<br>2026-11-02 00:00:48-06:00 `e4375dcf` †<br>2026-11-02 00:20:49-06:00 `4908faaf` †<br>2026-11-02 01:18:12-06:00 `d58c3afb` † | Confirmed historical routes and stale defaults. Retired route incidents are legacy evidence. | Browser broker, tab/session identity and native app route | Test native-only browser guidance and exact current tab/window selection | Separate |
| Approval and action policy scope | Routine actions are blocked, or privileged actions get the wrong approval scope. | **6 changes / 5 release-tagged**<br>2026-09-21 14:01:06-05:00 `411198d8` †<br>2026-10-12 23:55:22-05:00 `87f523ad` †<br>2026-10-17 22:06:22-05:00 `34ba867e`<br>2026-11-08 14:47:00-06:00 `3a46aa9d` †<br>2026-11-15 19:24:08-06:00 `43ddec84` †<br>2026-11-29 22:45:54-06:00 `99157e45` † | Confirmed policy and validation gaps at different layers. | Owner grants, approval and action policy | Assert trusted approval provenance, exact task scope and explicit revocation | Partial |
| Packaging, build and SDK entrypoints | Packaged terminal or desktop actions fail even when development checks pass. | **9 changes / 8 release-tagged**<br>2026-09-04 14:23:40-05:00 `2c5867f0`<br>2026-09-26 15:56:58-05:00 `459842b4` †<br>2026-09-26 20:09:27-05:00 `38c74702` †<br>2026-11-02 01:27:37-06:00 `4deba118` †<br>2026-11-05 00:52:25-06:00 `1386c5ec` †<br>2026-11-14 00:38:48-06:00 `1033f800` †<br>2026-11-14 01:08:15-06:00 `bd9a6456` †<br>2026-11-16 18:09:54-06:00 `ef1bbbae` †<br>2026-11-29 18:37:29-06:00 `b0a42910` † | Confirmed package/SDK mismatch and missing production wiring. | Managed startup and native helper boundary | Smoke-test packaged entrypoints against pinned dependencies | Separate |
| Action tool schema and ref interoperability | Agent cannot send an action using the shape or reference it inferred from the observation. | **5 changes / 5 release-tagged**<br>2026-11-02 22:24:18-06:00 `0bb27806` †<br>2026-11-13 13:56:06-06:00 `1ad3ea8b` †<br>2026-11-16 01:20:45-06:00 `add5af7e` †<br>2026-11-16 02:05:43-06:00 `45b30aff` †<br>2026-11-29 18:37:32-06:00 `07cf4d75` † | Confirmed T756: two distinct argument errors before the native response failure. Earlier action schema and ref mapping fixes did not prevent this tool-pair mismatch. | MCP target references and observation routing | Give clients one canonical action envelope and test observation-to-action examples against the registered schema | Separate |

### December 8 incident traces

**Calculator, T756, 13:18–13:20 CST.** The Codex rollout opened and observed the exact Calculator window. It then hit two separate pre-dispatch argument errors at 13:18:45 and 13:18:57. The first computer-action envelope was invalid. The next stage-action call passed an unsupported `snapshotId` inside the action. At 13:19:03, a schema-valid `click_element` returned an uncertain result with “invalid native semantic action result.” The next observation showed 1. The first keyboard calculation entered `4 × 8` and observed 32 at 13:19:48. The second cleared Calculator and explicitly entered `47 × 8`, observing 376 at 13:20:26 and recording the result at 13:20:29. That is **one affected task, three rejected or uncertain action calls, and two keyboard calculation attempts**. The first keyboard attempt omitted the digit 7 in the tool sequence. There is no evidence that Windows dropped a sent 7. Earlier packaged-app discovery failures in the broker log are a separate incident family. T756 had already attached to Calculator when these errors occurred.

There is a concrete native response contract regression. [Rust activation](/C:/RunLeak/runleak/native-input-host/src/shell_accessibility.rs:1248) always includes `stateVerification` in the successful response. Its [verification helper and test](/C:/RunLeak/runleak/native-input-host/src/shell_accessibility.rs:1466) show that an ordinary Invoke control can yield `None`, serialized as JSON `null`. [The TypeScript decoder](/C:/RunLeak/runleak/src/lib/native/windows-desktop-stage.ts:1035) permits omission, then rejects an explicit null and throws the exact uncertain-input error in the trace. The source pair reproduces the decoder failure for an ordinary Invoke response. The live log lacks the original helper packet, so the specific null field in that packet remains unverified. `f4ce64ac` introduced the response/decoder path. Its earliest containing local release tag is `release-f4ce64a at 2026-12-04T22:21:47-06:00`. The earlier Calculator value-verification fix `42e15191` first appears under `release-20261110-recovery at 2026-11-10T19:49:28-06:00`. The current task is a recurrence of unreliable semantic input and verification, with a specific codec defect and a separate tool-schema gap. The proposed test should cross the actual Rust/TypeScript wire contract for ordinary stateless buttons and preserve observation-based effect verification.

**Codex, 13:23:38–13:23:41 CST.** The same rollout captured the next request verbatim. It began “@codex Okay now go ahead and open the notepad…” The very same provider input was prefixed with the broker's owner-conversation instruction to reply in text and perform no actions. Codex echoed that restriction in its refusal at 13:23:40. There were no tool calls in the refused turn. [The owner UI](/C:/RunLeak/runleak/src/lib/native/web-ui-bridge.ts:974) invokes `ownerTurnIntent`. Running [that classifier](/C:/RunLeak/runleak/src/lib/native/logical-task-context.ts:51) against the observed lead-in returns `conversation` with and without the mention. It returns `work` for the bare imperative. [The managed owner](/C:/RunLeak/runleak/src/lib/native/managed-provider-owner.ts:648) adds the exact wrapper observed in the rollout. This establishes the causal route for the refusal. The process-generation branch controls whether additional grounding is prepended. Changing its cadence alone would leave the incorrectly selected conversation wrapper in the current prompt.

This is **one directly verified December 8 refusal** in a recurring routing family. The earlier fix `b5060285` covers chip-selected recipients plus plain-name addresses and appears under `release-b5060285 at 2026-12-05T13:26:29-06:00`. `0592b9d0` documents a live reply-only refusal from another natural lead-in and appears under `release-20261207-calc-diagnostic at 2026-12-07T18:42:48-06:00`. Neither handles the observed acknowledgment plus imperative. Count at least two recorded refusal incidents across December 7–8. The December 5 commit documents another failing request shape, with no independent incident count established here. Add an end-to-end payload regression that proves the quoted December 8 request reaches the work path without weakening the real conversation guard.

Both traces come from the local Codex rollout for the session starting at 13:16:31 CST (`01a25716-03c0-7970-9ab1-ba00c12d49ef`) and the matching `~/.m9r/mcp-calls.log` entries. The report records the relevant observations and times without copying the full transcript or credentials.

**Decision boundary.** Phase 1 supplies committed task and authority transitions. Of the current two incidents, the routing fix and the Calculator codec and tool-schema fixes each need separate work. §8 records diagnosis only. Phase 1 remains on hold.

## 9. Ordered execution plan

Phase 1 is the first remaining runtime change on the lifecycle dependency path. Across the 33 families, the shared requirement is to invalidate an ended execution, withdrawn authorization, or reset session at the committed boundary. Cursor and window ownership, target references, provider execution and multiplayer task ownership all depend on that contract. App discovery, native wire formats, action schemas, storage correctness, and owner-intent classification have their own causes and need no lifecycle event. Keep those batches independently reviewable and runnable. Implementation beyond the two fixes below is pending owner approval.

### Independent fixes completed

- **Calculator native result** — `c551656d`. The new driver regression sends the actual Rust response shape with `stateVerification: null`. Before the fix, the TypeScript decoder threw the same uncertain-dispatch error observed in T756. It now accepts null as absent verification, preserves a populated verification object, and reports the single native invocation without claiming a verified effect. The driver suite passed all 114 tests. T756's separate tool-argument errors remain in batch 6.
- **Owner request routed as text-only** — `50e5eb40`. The pill-to-provider regression sends the recorded follow-up after work and conversation on the same connection. Before the fix, it reached the provider with the text-only wrapper. It now creates the next work task. The test still exercises the guard for genuine conversation. The task-context and managed-provider queue suites passed all 38 tests.

### Batch order and dependencies

| Order | Batch and main code paths | Dependency and acceptance criteria |
| --- | --- | --- |
| 1 | **Committed lifecycle source.** `local-store.ts`, `local-store-worker.ts`, broker wiring and worker/direct-store tests. | First on the lifecycle path. Show that an installed snapshot and its transition are synchronously visible before write acknowledgment. Cover startup, rejected writes, repeated results, multi-task commits, explicit retry, and the direct-store fallback. Publish the five distinct invalidation types described in §6 and the reviewed design, with observation supersession and resource expiry owned by their own producers. |
| 2 | **Stage ownership and cancellation.** `task-desktop-stage.ts`, owner-work grants, native cursor presentation and stage attachment ownership. | Requires 1. Migrate cursor ownership, window claims, task-scoped grants and cancellable pre-dispatch work together. Commit invalidation once, preserve valid cursor handoff, and verify native hide acknowledgment separately with bounded retry. Session-owned native streams survive ordinary task end. |
| 3 | **Target cache and dispatch authority.** `computer-use-mcp.ts`, `cua-stage-driver.ts`, broker dispatch and MCP stdio bridge. | Requires 1 and uses batch 2's pre-dispatch cancellation boundary. Drop all attempt-owned targets and references on task end, and fence in-flight observations before they can repopulate them. Test a delayed or disconnected MCP subscriber against the broker's authoritative dispatch check. Keep revision rebasing, LRU and TTL as separate safeguards. |
| 4 | **Provider, delivery and task continuity.** Managed owner/runtime, MCP task selection, delivery pump, task receipts, and A2A routing. | Requires 1 for task and session subscribers. Preserve explicit retries and incomplete-result reconciliation. Test Stop with queued work, exact-session reconnect, a newer task arriving mid-turn, and two tasks in one provider generation. Reassert grounding at task dispatch. Verify tool registration and stale standing instructions in the same provider test matrix. The owner-intent fix is complete. |
| 5 | **Multiplayer ownership and operation settlement.** Dispatch fence, mutation scheduler, task context and shared-window writers. | Requires 1 and the boundaries from 2–3. Release task ownership on committed end, keep lease expiry and uncertain dispatch recovery in the fence, and test concurrent agents plus a failed persistence attempt. Batch 4 owns A2A delivery and answer receipts. |
| 6 | **Native action, observation and effect contracts.** MCP schemas, CUA observation driver, native input host and window stage. | Independent of 1. Own observation freshness, ref interoperability, text delivery, focus arbitration and observed effects. Close the two remaining T756 schema errors with end-to-end calls using the advertised tool envelopes. Run representative Windows tests for stateless and stateful buttons, text replacement, popup/Save As routing, frame geometry, and honest completion evidence. Batch 3 owns task-end invalidation. |
| 7 | **App discovery and exact window binding.** Installed-app discovery, app selection policy, native inventory and stage attachment. | Independent of 1 for discovery, launch and binding. Test successful empty packaged inventory, legacy stubs, frame-hosted windows, cold launch and existing-only intent. Batch 2 owns claim lifetime. |
| 8 | **Persistence, process health and release reliability.** LocalStore persistence, memory/notes and file rollback, broker watchdog, native/MCP helper supervision, installer and packaged entrypoints. | Independent fault tests can run alongside 1. Serialize overlapping writes to the same store/broker files with batches 1 and 5. Exercise lock and crash recovery, undo correctness, helper identity, broker shutdown, interrupted installs and packaged startup. Batch 1 owns lifecycle publication. Batch 5 owns shared-operation recovery semantics. |
| 9 | **Deferred presentation and legacy compatibility.** Cursor motion/chatter, pill presentation and retired browser route. | No lifecycle prerequisite for cosmetic work. Defer cursor animation, bubble polish and historical browser behavior. Preserve a targeted test for missing cursor presentation, truthful live status, and current native browser routing where they affect operation. |

### Disposition of every §8 family

**Subscriber** means the committed source enables the listed migration in batches 2–5. **Separate** means the remaining defect needs its own change and tests. Where a family has both, the row assigns each part to one batch.

| §8 bug family | Disposition |
| --- | --- |
| Cursor ownership and teardown | **Subscriber 2.** End or transfer the exact task registration synchronously. Keep hide acknowledgment and retry in the same stage change. |
| Cursor rendering, positioning and chatter | **Separate 6** for missing presentation or misleading action position. **Defer 9** for motion and chatter polish. |
| Helper and MCP process cleanup | **Separate 8.** Exact process identity, parent exit, and supervised shutdown. |
| Stale observation and action rebase | **Subscriber 3** for ended attempts. **Separate 6** for live revisions, refreshes and action-kind coverage. |
| Native observation quality and geometry | **Separate 6.** Preserve geometry, observation provenance, capability scope, and capture fallback. |
| App inventory and alias identity | **Separate 7.** Cover alias/stub precedence and packaged discovery fallback. |
| Window binding, launch and reuse | **Separate 7.** Resolve the exact live window. **Subscriber 2** owns when that claim ends. |
| Background launch and existing-window intent | **Separate 7.** Exercise all launch/select modes, including the documented existing-only override. |
| Window claim retention and capacity | **Subscriber 2.** Release ended claims and keep capacity independent of task lifetime. |
| Semantic action outcome and Calculator inputs | **Fixed** for the null response. **Separate 6** for wider semantic effect verification and the remaining Calculator workflow coverage. |
| Text delivery, focus and edit semantics | **Separate 6.** Verify delivery to the exact field and the replacement or append effect. |
| Input routing, foreground arbitration and pointer | **Separate 6.** Verify focus policy and channel selection under contention. |
| Save dialogs and artifact verification | **Separate 6.** Bind the exact dialog and verify the saved file. Batch 8 owns durable undo. |
| Program timeout and uncertain dispatch | **Subscriber 2–3** for task-end cancellation before dispatch. **Separate 5** for action deadlines, uncertain receipts and settlement. |
| Action evidence, effect review and false completion | **Subscriber 3** clears attempt-owned review state. **Separate 6** verifies effects and correlates completion evidence. |
| Owner action requests routed as conversation | **Fixed.** The recorded affirmative lead-in now reaches the work path. Retain the integration case in batch 4's provider matrix. |
| Provider grounding, tool registration and stale instructions | **Subscriber 4** establishes the task boundary for grounding. **Separate work in 4** covers provider-specific registration and standing-instruction compatibility. |
| Session identity, resume and reconnect | **Subscriber 4** invalidates exact old bindings. **Separate work in 4** verifies reconnect and session selection. |
| Delivery, replay and wakeup | **Subscriber 4** fences offers for ended work. **Separate work in 4** verifies receipt reconciliation, retry, deduplication, and idle wakeup. |
| Task scoping, continuation and aging | **Subscriber 4** clears ended selections. **Separate work in 4** preserves explicit continuation, aging and pinned lineage. |
| Pause, cancel and incomplete results | **Subscriber 2–4** propagates committed execution loss. **Separate work in 4** keeps incomplete results reconcilable and verifies queue and interrupt behavior. |
| A2A approval, routing and answer-back | **Separate 4.** Verify recipient, session, task lineage and durable answer receipts. |
| Shared multiplayer ownership and fences | **Subscriber 5** releases task-owned writers. **Separate work in 5** covers lease expiry, fairness and recovery after failed writes. |
| Local store locks, latency and integrity | **Separate 8.** Test lock contention, capacity and recovery. Batch 1 publishes installed commits. |
| Memory, notes and file rollback | **Separate 8.** Verify author/path attribution, writes and undo across restarts. |
| Broker latency, watchdog and shutdown | **Separate 8.** Exercise overloaded but healthy work, bounded waits and truthful process exit. Batch 6 owns redundant action captures. |
| Managed provider failures and startup | **Separate 4** for provider readiness, authentication and model discovery. Batch 8 owns packaged startup and process health. |
| Installer, updater and release continuity | **Separate 8.** Test interrupted replacement and prove installed runtime provenance. |
| Pill presentation and stream state | **Subscriber 4** for clearing ended work where status derives from a committed task. **Separate 9** for dropped or truncated provider text. **Defer 9** for visual polish. |
| Legacy browser routing and tab behavior | **Separate 6** for current native routing or wrong-window behavior. **Defer 9** for retired extension behavior. |
| Approval and action policy scope | **Subscriber 2** withdraws effective grants. **Separate 6** tests scope, provenance and action-policy decisions. |
| Packaging, build and SDK entrypoints | **Separate 8.** Smoke-test shipped entrypoints with pinned dependencies. |
| Action tool schema and ref interoperability | **Separate 6.** Validate real tool schemas against observation outputs and action examples. Batch 3 handles lifetime of issued refs. |

Run the regression for each batch against the old behavior before implementation. Record the failure and subsequent pass. Use the standing fallback-removal rule in §7 in every affected review. Phase 1 remains at the design approval gate.

## 10. Batch 1 — committed lifecycle source: implemented and tested

Landed, not yet released or installed. New module [`task-lifecycle-events.ts`](/C:/RunLeak/runleak/src/lib/native/task-lifecycle-events.ts) exposes a `TaskLifecycleBus` (`store.lifecycleEvents`) emitting typed `task-started` / `task-ended` / `authorization-revoked` events, derived by diffing before/after task snapshots against a shared pure predicate (`isTaskLifecycleActive`, extracted into `inbox-core.ts` as the exact mirror of `task-desktop-stage.ts`'s existing `taskActive()` check, so the new source and the old polling code agree on "active" by construction, not by coincidence).

Publish points, matching the production-topology constraint from §6/§7 (publish after commit, before acknowledgment):
- **Direct JSON-fallback path** — `local-store.ts`'s `update()`, right after `renameWithRetry` succeeds.
- **Direct SQLite path** (the default engine) — `update()`'s `updateSqlite()`, inside `afterCommit`, which the existing code already documented as running "after COMMIT."
- **Worker-backed production broker mirror** — `local-store-worker.ts`'s `state-commit` message handler, diffing the previous installed snapshot against the new one and publishing on the mirror's own bus, before the matching `result` message (the write's acknowledgment) can be processed as a later, separate worker message. The very first `state-commit` (startup baseline) is not diffed — there is no prior commit to transition from.

**Proof, not assertion:** [`scripts/task-lifecycle-events.test.ts`](/C:/RunLeak/runleak/scripts/task-lifecycle-events.test.ts), 3 tests, all passing — pure diff-function unit coverage (start/end/revoke/retry), a direct-store test asserting a subscriber's synchronous callback sees `store.getTask()` already reflecting the committed write, and a worker-backed test proving the same property through the actual production mirror path, not a stand-in. The full existing suite (`local-store-worker`, `local-store-sqlite`, `local-store-mutation-receipts`, `task-desktop-stage`, `computer-use-program`: 112 tests) passed unchanged after this addition — this is a pure addition with no existing write path altered.

**Not done yet, deliberately separate per §7's own instruction:** no subscriber has been migrated. `task-desktop-stage.ts`'s cursor reaper still polls `taskActive()` on its 250ms interval; `computer-use-mcp.ts`'s target cache still uses `pruneTargets()` alone. Batches 2 and 3 (migrating those two to subscribe instead of poll) are the next, separate commits — each needs its own before/after regression test per the plan above, not a bundled change.

## 11. Batch 2 — cursor reaper migrated to the event source

Landed, not yet released or installed. `task-desktop-stage.ts`'s cursor reaper now subscribes to `store.lifecycleEvents` and reaps a cursor the instant a `task-ended` event lands — synchronously with the commit, not on the next 250ms sample. The 250ms poll is kept, deliberately, as the backstop for two cases the event does not cover: the `CURSOR_MAX_LIFETIME_MS` TTL expiry (never an event, by design — see §6's "five distinct transitions") and any store not wired to the lifecycle bus (a test double, for instance). `ownerWorkPolicy.revokeTask` (task-scoped grant revocation) rides the same event path as a side effect, since it already lived inside the reap routine being migrated.

**Scope check against the original Batch 2 description ("stage ownership and cancellation... migrate cursor ownership, window claims, task-scoped grants"):** window claim release (`ownedApps.delete`) was checked and found to have no equivalent polling loop in this file — it releases synchronously on explicit discard/close calls, not on a timer, so there was nothing stale-by-polling to migrate there. If window-claim staleness turns out to be a real, separate bug, it belongs in Batch 7 (window binding) or its own fix, not folded into this one on the assumption that it must exist.

**Proof:** new test `a completed task's cursor is hidden immediately on the committed task-ended event, not after waiting for the poll` in `scripts/task-desktop-stage.test.ts`, asserting the hide happens in under 100ms — well under one 250ms poll tick — instead of up to ~500ms under the old debounce. Full repo suite: 3077/3077 passed.

## 12. Batch 3 — computer-use target cache migrated to the event source

Landed, not yet released or installed. `computer-use-mcp.ts`'s observed-target cache (`records`, the map behind every issued `targetId`/`control ref`) now subscribes to `store.lifecycleEvents` and drops every record belonging to a task the instant that task's `task-ended` event lands — `ComputerUseMcpDeps.store`'s type was widened to optionally carry `lifecycleEvents`, and the real production wiring (`mcp-server.ts` passing `store: deps.store`, the full `LocalStore`) already supplies it with no further change needed there.

**Why this is a real fix, not redundant plumbing:** `pruneTargets()` was, and remains, a pure capacity/TTL cap — it has never once consulted task state. Before this change, a target record for an already-ended task attempt stayed fully resolvable until LRU eviction or the next unrelated observation happened to reuse that exact logical key; nothing tore it down on task end at all, unlike the cursor case where polling at least eventually caught it. An in-flight observation racing the task's own end could even recreate the record afterward, with nothing left to ever remove it again.

**Proof, including a reproduce-before/pass-after check against the actual bug, not just the new test passing:** new test `a target observed for a task is invalidated the instant that task ends, not on the next LRU/TTL pass` in `scripts/computer-execution-loop.test.ts`. Stashing the fix and rerunning confirmed the failure mode directly: without it, a click issued against the exact un-superseded revision of a target whose task had already been canceled still dispatched (`dispatchStatus: "dispatched"`) — a real stale-after-end action, not a hypothetical. With the fix, the same action resolves as `not-dispatched` with no native dispatch call made. Full repo suite: 3078/3078 passed.

## 13. Batch 4 — task-created event added; bridgeOnce's A2A poll migrated

Landed, not yet released or installed. This batch required a real design extension, not just another subscriber migration, and was checked in on before implementation: the Batch 1 bus only emitted `task-started`/`task-ended`/`authorization-revoked`, none of which fire the instant a brand-new task is merely created (as opposed to becoming active). Added a fourth kind, `task-created`, emitted exactly once per task id the moment it first exists in a committed snapshot — deliberately distinct from `task-started`, since a task awaiting approval still exists without being active yet.

**What it fixes:** `managed-provider-owner.ts`'s `bridgeOnce()` scans for new agent-to-agent candidate messages on a 150ms timer. Its own existing code comment already said: *"True push delivery (fire on the store write instead of polling at all) needs an audit of every 'agent_initiated' task-write call site and is tracked separately."* That is a second, independently-confirmed instance of the same pattern as the cursor and target-cache cases. `bridgeOnce()` now also runs immediately on a committed `task-created` event.

**Honest limit, stated rather than hidden:** the 150ms poll is kept, not removed, because it still covers a case the event cannot: a candidate created while its target connection is busy or paused only becomes eligible later, when that connection's own availability changes — a connection-state transition, not a task-lifecycle one. This batch speeds up the common case (a fresh, already-eligible candidate); it does not claim to have eliminated the poll.

**Proof, reproduce-before/pass-after:** new test `a fresh already-approved A2A candidate is bridged on the committed task-created event, not after waiting for bridgeOnce's 150ms poll` in `scripts/managed-provider-owner-queue.test.ts`. Stashing the fix and rerunning reproduced the real old latency directly: delivery took 104ms (waiting on the poll). With the fix, under 100ms. Full repo suite: 3079/3079 passed.

## 14. Batch 5 — stale multiplayer window-writer leases released on task-ended

Landed, not yet released or installed. This is the "shared multiplayer ownership and fences" bug family from §8, confirmed and fixed at its actual root: `createMultiplayerRuntime` (`src/lib/native/multiplayer-runtime.ts`) had **no dependency at all** on the real LocalStore task's lifecycle before this batch. A shared task context's own state machine (`multiplayer-task-context.ts`) only transitions to a terminal state through an explicit multiplayer completion control (`applyControl`) or a direct `complete()` call -- nothing tied it to the real task ending. The window-writer lease that gates co-editing of a shared surface (`liveWriter()`'s `context.state !== "active"` check) is read straight off that same context state. If the owner canceled or completed a task through any path that didn't also send a matching multiplayer control -- which is most paths, since multiplayer controls are a narrow, explicit protocol -- the context stayed `"active"` and the lease stayed held forever, with nothing left to release it. That is a real, previously-unfixed instance of "one failed write bricks the fence," not a hypothetical.

**A second, genuinely separate finding surfaced while fixing this:** a shared task context is keyed by the a2a correlation `taskId` a caller passes in (`contextFor()` is always called with `message.taskId`), which is a **different string** from the real LocalStore task id for any A2A-delivered task. A naive "subscribe to task-ended and look up `contexts.get(realTaskId)`" fix would silently no-op for every A2A-delivered task -- exactly the kind of looks-fixed-but-isn't gap this whole audit exists to stop. The fix instead resolves `task.a2a?.taskId ?? taskId` via a new optional `getTask` dependency before the lookup.

**What it fixes:** subscribes to the committed `task-ended` event (from Batch 1's bus) and calls the matching context's existing `complete()` method the instant the real task ends -- releasing the lease by construction, since `liveWriter()` already treats any non-`"active"` state as dead. Deliberately does not try to map the real task's specific end reason (canceled/failed/paused/etc.) onto the context's own terminal vocabulary, which only recognizes `"completed"`/`"canceled"` as terminal (see `terminal()` in `multiplayer-task-context.ts`) -- `complete()` is the one call that already exists and is already correct for "no longer active," so this stays narrow rather than inventing new terminal-state semantics the rest of the module doesn't have.

**Proof, reproduce-before/pass-after:** new test `a window-writer lease is released the instant the real task ends, even with no explicit multiplayer completion control` in `scripts/multiplayer-runtime.test.ts`. Stashing the fix and rerunning reproduced the real bug directly: the lease stayed `"active"` forever after `store.cancelTask()`. With the fix, the context goes terminal and the lease list empties. Full repo suite: 3080/3080 passed.

## 15. Batch 8 (first entry) — stale-delivery reconciliation no longer rides the periodic retirement tick

Landed, not yet released or installed. Found live on 2026-12-09 running Claude and OpenCode
concurrently as a real multiplayer test, not from code review: Claude's own heavy turn starved the
broker's event loop long enough that OpenCode's delivery-settle write (the Dec 8 delivery-race fix
from earlier that same day) hadn't landed yet when `managed-provider-owner.ts`'s 5-minute
`retirementTimer` ticked. That tick called `store.reconcileStaleDeliveries()` in addition to
`retireStaleTasks()` -- a bundling that predates this audit (comment cited "Confirmed live on
2026-11-13" for the bloat-control need, but `reconcileStaleDeliveries` was folded into the same
timer with no equivalent justification). `reconcileStaleDeliveries`'s own contract (`local-store.ts`)
is to fence a claim left behind by a **dead** broker, meant to run once, before any new provider
connection starts -- its 60-second staleness age is only safe to trust at that exact moment, when a
fresh process has no prior claims of its own. Riding the periodic tick broke that assumption: a
claim that was merely slow (event-loop starvation under concurrent agent load, not a dead process)
got wrongly fenced as `"uncertain"` with the message "the broker restarted" -- it never did, same
PID throughout, confirmed against the live broker health log.

**What it fixes:** the periodic `retirementTimer` now calls only `retireStaleTasks()` (bloat
control, which never depended on the dead-broker assumption). `reconcileStaleDeliveries()` runs
exactly where it always correctly ran: once, in `owner.start()`, before any provider connection is
established.

**Proof, reproduce-before/pass-after:** new test `the periodic retirement tick never fences a live,
still-sending delivery as if the broker had restarted` in `scripts/managed-provider-owner-queue.test.ts`.
Temporarily reintroducing the old bundled call (with a new `retirementIntervalMs` test seam added to
drive the real timer fast enough to observe without a real 5-minute wait) reproduced the exact bug:
a claim aged past 60 seconds while still legitimately `"sending"` got fenced to `"uncertain"`. With
the fix, the same claim stays `"sending"`. Full repo suite: 3081/3081 passed.

## 16. Batch 8 (second entry) — page-notes lock no longer reclaims a live owner by age alone

Landed, not yet released or installed. Found by direct code review on 2026-12-09, same day as the
first Batch 8 entry's live reproduction, while auditing "Memory, notes and file rollback" per this
audit's own disposition table: `page-notes-store.ts`'s cross-process lock (each agent runs its own
MCP server process against the same store root -- see `webMcpServerCommand()` -- so this lock is
cross-process, not just cross-task) reclaimed a held lock purely by age (`LOCK_STALE_MS = 15_000`),
the exact mistake `local-store.ts`'s own cross-process lock already explicitly rejects in its own
comment: "Age is not evidence of a crash. Never remove another writer's lock." A holder merely slow
(disk I/O contention, or the same CPU-starvation mechanism that produced this batch's first entry)
rather than dead would have its lock stolen mid-critical-section by a second agent's process, letting
two processes read-then-append against the same append-only log from stale, non-overlapping snapshots.

**What it fixes:** the lock now records its owning pid (`owner.json` inside the lock directory, same
shape as `local-store.ts`'s own owner record) and only reclaims a lock whose owner is verifiably dead
(`process.kill(pid, 0)` throwing `ESRCH`), mirroring `local-store.ts`'s already-established pattern
for this exact lock type. A lock whose owner cannot be verified (unreadable/missing owner record) is
no longer treated as permission to steal it -- the caller waits out the bounded `LOCK_WAIT_MS` and
fails with a "busy" error instead, preserving the lock for inspection, same tradeoff `local-store.ts`
already made.

**Proof, reproduce-before/pass-after:** two new tests in `scripts/page-notes-store.test.ts` --
`a lock whose owner process is still alive is never stolen just because it looks old` (fakes an old
mtime on a lock owned by the test's own live pid; must reject with "busy", never proceed) and
`a lock whose owner process has actually died is reclaimed and the write proceeds` (owner pid that
cannot be running; must reclaim and succeed). Reverting to the old age-only check reproduced both
failures directly: the live-owner lock was wrongly stolen immediately, and the dead-owner lock (too
fresh to be "stale" by age) was never reclaimed at all, timing out as "busy" instead. With the fix,
both behave correctly. Full repo suite: 3083/3083 passed.

## 17. Batch 6 (first entry) — T756's unsupported-`snapshotId` schema rejection closed

Landed, not yet released or installed. From the "Action tool schema and ref interoperability"
family (row 390 of §8's disposition table): T756 hit two distinct pre-dispatch argument errors
before the native response failure. The second -- "the next stage-action call passed an unsupported
`snapshotId` inside the action" -- is a real, closable schema gap, not a model mistake to work
around. `m9r_computer_use`'s own element locator (`computer-use-contract.ts:93-98,115`) pairs every
`ref` with a required `snapshotId`. `m9r_stage_action`'s five ref-based actions (`click_element`,
`scroll_element`, `read_value`, `replace_element`, `append_element`) take a bare `ref` with no
`snapshotId` field at all, and both the MCP schema (`mcp-server.ts`, `.strict()`) and the second,
independent validation layer (`task-stage-actions.ts`'s `parseTaskStageAction`, an explicit
allowed-fields allowlist) hard-reject any unknown key. A model that had just resolved a ref through
one M9R tool's locator shape and carried the same `ref`+`snapshotId` pair into the other tool --
exactly what the T756 trace shows -- gets an opaque "Invalid stage action fields" rejection with no
signal of why.

**What it fixes:** both of `m9r_stage_action`'s independent validation layers now accept (and
silently ignore) an optional `snapshotId` on all five ref-based actions, each documented inline as
"not needed here -- this ref is already re-resolved by stable identity, not by snapshot generation."
This does not add new behavior or weaken the existing stable-identity rebase (`c45e0320`'s "stable
control rebase by identity", already generation-agnostic by design) -- it only stops a harmless,
well-formed field from being treated as invalid input across the whole tool pair, closing this exact
confusion for every future ref-based call, not just a one-off retry.

**Proof, reproduce-before/pass-after:** new test `a ref-based action carrying a snapshotId from
another M9R tool's locator shape is accepted, not rejected (T756)` in
`scripts/task-stage-actions.test.ts`, covering all five affected action kinds. Stashing the fix and
rerunning reproduced the exact T756 failure directly: `Error: Invalid stage action fields.` thrown
from `task-stage-actions.ts:162`. With the fix, all five kinds parse successfully and still carry
their `ref` through unchanged. Full repo suite: 3090/3090 passed.

**Not yet addressed from T756, deliberately separate:** the trace's *first* pre-dispatch error ("the
first computer-action envelope was invalid") was not independently reproduced or root-caused in this
entry -- the available trace does not pin down the exact malformed shape beyond "invalid envelope,"
and inventing a plausible-sounding cause here would be exactly the kind of looks-fixed-but-isn't gap
this audit exists to stop. The original `~/.m9r/mcp-calls.log` entries have since rotated past that
window, so this specific incident's exact payload cannot be recovered; flagged for a follow-up Batch
6 entry only if a reproducible payload resurfaces. The remaining Batch 6 families (native observation
quality/geometry, text delivery/focus semantics, action evidence/false-completion, legacy browser
routing, approval/action policy scope) are also not yet started.

## 18. Batch 6 (second entry) — Save As evidence reported the wrong path when the app silently appended an extension

Landed, not yet released or installed. From the "Save dialogs and artifact verification" family
(row 370 of §8's disposition table: "Verify selected document, saved path and final content before
completion"). `cua-stage-driver.ts`'s `saveAs()` already had thorough handling for the case where
Notepad (and the common Windows Save As dialog with "Save as type: Text Documents (*.txt)") silently
appends ".txt" to an extensionless requested filename -- it already checked both the requested path
and the `.txt`-appended alternate path (`altPath`) when confirming persistence. But the evidence it
returned on every code path, including the final success path, unconditionally reported
`path: target.path` -- the originally *requested* path -- even when that exact path never existed on
disk and only the alt path did. A caller trusting the tool's own result (`m9r_stage_action`'s
description: "Its result proves exact-path persistence only") would be told the file exists at a
path that was never written, while the real file sits one character away at a path the result never
mentions.

**What it fixes:** `statTargetOrAlt()` now returns which of the two paths actually resolved, not just
whether one did. The final evidence (and the earlier "destination already exists, preserved" partial
return) now reports whichever path's stat actually matched -- the alt `.txt` path when that's the one
on disk, the originally requested path otherwise. No change to the persistence-confirmation logic
itself, only to what the result honestly claims was persisted.

**Proof, reproduce-before/pass-after:** new test `generic Save As reports the path the file actually
landed at when the app silently appends an extension` in `scripts/cua-stage-driver.test.ts`. Stashing
the fix and rerunning reproduced the bug directly: the result claimed `path: ".../notes/house"` (the
requested, nonexistent path) while the real file was at `.../notes/house.txt`. With the fix, the
result correctly reports the `.txt` path and filename. Full repo suite: 3091/3091 passed.

## 19. Batch 6 (third entry) — scroll_element no longer takes a redundant pixel screenshot

Landed, not yet released or installed. From the "Broker latency, watchdog and shutdown" row of §8's
disposition table, which names this exact item: "Batch 6 owns redundant action captures."
`m9r_stage_action`'s own tool description states the contract plainly: "Semantic UIA actions default
to structured post-action evidence without screenshot delivery; pixel/coordinate actions retain
visual evidence." `click_element`, `replace_element`, and `append_element` all honor this --
each defaults to a structure-only capture (or no capture at all, for append) unless the caller
explicitly passes `captureOnSuccess: true`. `scroll_element`'s successful-semantic-scroll branch had
the condition backwards: it defaulted to a full pixel capture (`stageCapture(await captureWindow(), now)`)
on every call, and only switched to structure-only when the caller explicitly passed
`captureOnSuccess: false` -- the one action of the four that silently broke its own tool's documented
contract, paying for an unnecessary screenshot on every background scroll.

**What it fixes:** `scrollElement`'s semantic-success branch now uses the same
`structureFirst = options.captureOnSuccess !== true` condition as `replaceElement`, so pixels are
opt-in, not the default, matching the documented contract and the other three semantic actions.

**Proof, reproduce-before/pass-after:** extended test `UIA scroll-container refs expose progress and
move one headless increment with post-action evidence` in `scripts/cua-stage-driver.test.ts` with a
before/after `captureWindow` call-count assertion (matching the existing pattern used for
`click_element`'s own capture-shape test). Stashing the fix and rerunning reproduced the bug directly:
one redundant `captureWindow` native call per scroll. With the fix, zero. Full repo suite: 3091/3091
passed.


## 20. Batch 6 (fourth entry) — replace_element never moved the M9R cursor to the field

From the "Cursor rendering, positioning and chatter" row of §8's disposition table: "marker stalls,
points at the wrong control" (the missing-presentation half of that row, not the deferred motion/
chatter polish half). `click_element` and `scroll_element` both move the M9R cursor overlay to the
target element's screen point right after resolving the ref, before the native dispatch even runs --
so the owner sees where the agent is about to act. `replace_element`'s semantic UIA setValue path
(the one actually used whenever `invokeWindowElement` is available, i.e. essentially every normal
case) had no such move at all. It only showed a cursor cue after a successful dispatch, via
`showVerifiedEdit`, and only when the dispatch's own read-back confirmed the value
(`semantic.valueConfirmed === true`). A dispatched-but-unconfirmed replace -- a real, common outcome,
not an edge case -- left the cursor marker wherever it last was, silently, for the whole action.

**What it fixes:** `replaceElement` now moves the cursor to the field's screen point immediately
after the ref resolves and before the semantic dispatch, matching `click_element`/`scroll_element`.
The existing post-dispatch `showVerifiedEdit` cue is unchanged.

**Proof, reproduce-before/pass-after:** new test `replace_element moves the M9R cursor to the field
before dispatch, even when the value is not yet confirmed` in `scripts/cua-stage-driver.test.ts`,
using `state.valueConfirmed: false` to force the unconfirmed case. Stashing the fix and rerunning
reproduced the bug directly: zero cursor-overlay move calls for the whole action. With the fix, the
cursor moves as expected. Full repo suite: 3092/3092 passed.

## 21. Batch 6 (fifth entry) — point-based control invocation rejected Rust's null state verification

From the "Semantic action outcome and Calculator inputs" row of §8's disposition table: "Clicks on a
verified app may fail or produce uncertain results; arithmetic needs a fresh attempt." The row's own
notes say the previously-fixed nullability mismatch only covered the ref-based `invokeWindowElement`
response shape; "prior Calculator work verified rendered values and did not cover this response
shape" for the point-based route.

`windows-desktop-stage.ts`'s `pointControl()` validates the native `control.stateVerification` field
with `control.stateVerification !== undefined && (!control.stateVerification || ...)`. Rust serializes
"no pattern to verify" as an explicit JSON `null` for a stateless control -- the exact same shape
`invokeWindowElement`'s `semanticAction.stateVerification` already handles correctly elsewhere in this
same file (`stateVerification == null ? {} : { stateVerification }`, with the comment "Rust
serializes absent state verification as null for stateless controls"). `pointControl`'s guard used a
strict `!== undefined` check instead of `!= null`, so `null !== undefined` was true, and the inner
`!control.stateVerification` check (null is falsy) made the whole condition true -- rejecting every
stateless control invoked through this point-based route with "Windows returned an invalid
accessibility control," even though Windows had genuinely dispatched the click. This route is live:
it backs at-point UIA activation and menu invocation in `cua-stage-driver.ts`, which includes clicking
a known point on a stateless push button -- Calculator's digit buttons are exactly this shape.

**What it fixes:** `pointControl`'s validation now treats `null` the same as absent, matching the
already-fixed `invokeWindowElement` codec, and normalizes a null `stateVerification` to `undefined`
on the way out instead of passing the raw `null` through.

**Proof, reproduce-before/pass-after:** new test `a stateless control invoked by point accepts Rust's
null state verification, not just an absent field` in `scripts/windows-desktop-stage.test.ts`. Stashing
the fix and rerunning reproduced the bug directly: `Error: Windows returned an invalid accessibility
control.` at `pointControl`. With the fix, the invocation succeeds and `stateVerification` normalizes
to `undefined`. Full repo suite: 3093/3093 passed.

## 22. Batch 7 (first entry) — selectTargetAppWindow's zIndex tie-break was reversed

From "Window binding, launch and reuse" (Batch 7): "Resolve the exact live window." Row 439's own
type doc comment on `StageAppWindowCandidate.zOrder` is explicit: "Zero-based Win32 top-to-bottom
EnumWindows order (smaller is nearer the foreground)." `selectTargetAppWindow`'s tie-break correctly
sorts ascending on `zOrder` to honor that. Its fallback for candidates carrying `zIndex` instead (a
stringified version of the same value -- `cua-stage-driver.ts` populates it directly from
`window.zOrder`) sorted descending (`rightZ - leftZ`), the opposite convention: it picked the
most-backgrounded match, not the nearest-foreground one, whenever no exact foreground pid/windowId
match was available. All five current real call sites (`task-desktop-stage.ts`) only ever populate
`zOrder`, not `zIndex`, so this exact branch isn't reachable with today's data flow -- but it is live,
reachable code reading the function's own documented contract backwards, one candidate-source change
away from a real misbinding.

**What it fixes:** the `zIndex` fallback now sorts ascending (`leftZ - rightZ`), matching `zOrder`'s
direction and the type's own documented convention.

**Proof, reproduce-before/pass-after:** new test `exact app windows carrying zIndex instead of zOrder
still prefer the nearest-foreground match` in `scripts/task-browser-launch.test.ts`. Stashing the fix
and rerunning reproduced the bug directly: the function picked the window with the higher (more
backgrounded) zIndex. With the fix, it picks the lower one. Full repo suite: 3094/3094 passed.

## 23. Execution status — 2026-12-10

This section supersedes the “not started / pending approval” statements in §§7
and 9 for work executed on `codex/recovery-build-20261110`. Those statements
remain as historical context for the December 8 audit; they are no longer the
current status. This is a development checkout, not a release acceptance.

**Implemented in this pass:**
- Committed task-lifecycle events are now delivered to late subscribers with an
  initial active-task snapshot, for both direct LocalStore and the worker-mirror
  topology. The snapshot is separate from later commit notifications. Regression
  coverage exercises both topologies.
- Provider grounding is reasserted at each new work task rather than only once
  per provider-process generation; genuine conversation turns retain the
  conversation guard. Exact pill→owner routing and the two-provider task case
  have regression coverage.
- The dynamic MCP stage-text schema now matches the parser/driver limit (5,000
  characters), with a registered-schema contract test.
- Installer SHA-256 failure coverage now exercises the actual verifier offline,
  avoiding a live GitHub 404; the stable-install integration remains gated on an
  owner-promoted engine identity.
- The tagged-release workflow now fails closed unless
  `M9R_UPDATE_SIGNING_PRIVATE_KEY_BASE64` is configured, signs the versioned
  update manifest, and publishes both manifest and signature assets. The secret
  could not be confirmed from this environment; no release was published.

**Not implemented:** a shared trusted per-turn capability across persistent
Codex/OpenCode/Claude MCP sessions. Session identity alone cannot distinguish
owner conversation from tool activity. A partial capability migration was
removed because prompt binding and dispatch-boundary enforcement were not
complete. No authorization guard was weakened. The dropped-character report
still lacks a reproducer and fix. No whole-family claim is made: §8’s 33 family
inventory remains a set of distinct failure classes, and many proposed
family-specific runtime/Windows acceptance items remain open. The cursor
orphan sweep has since been hardened against process-query errors and parent
PID reuse; live Windows restart/kill acceptance remains outstanding.

**Verification on the dirty development tree:** npm run check:full passed
TypeScript typechecking and all 3,108 discovered tests (3,107 passed, 1
intentionally skipped, 0 failed). git diff --check passed. Installer-specific
suite: 9 passed, 1 skipped (owner-promoted runtime prerequisite). These results
are development checks only; they do not replace the locked build/install flow,
Windows live acceptance, provider live runs, release signing-secret setup, or
owner promotion.

## 24. Follow-up implementation — 2026-12-10

After the first full check, review found additional bounded defects and
conformance gaps; these changes are included in the same dirty development
tree:

- Plain roster extraction now enforces whole-handle boundaries, supports an
  Oxford-comma list, and does not mistake the configured handle `an` for a
  substring of the separator `and`. When a message begins with an explicit
  `@agent`, a natural co-recipient such as “take OpenCode with you” is included
  without inferring agents from arbitrary prose.
- Task classification now treats natural implementation verbs such as
  `implement`, `work on`, and `debug` as work, including after an “Okay” lead-in.
  This prevents implementation requests from reaching the text-only
  owner-conversation path. The regression corpus covers those exact forms.
- Stop parsing now handles contractions such as “I’ve told you to stop.”
- Cursor orphan cleanup uses fail-closed process queries and verifies that the
  parent process creation time predates the renderer and remains the same
  immediately before termination. A query failure skips that candidate. This
  still requires live Windows verification.
- The release signer enforces Ed25519 and, in the release workflow, verifies
  the generated signature against `release-assets/update-public-key.pem` before
  writing either asset. Mismatched or unsupported keys fail without output.
+ Registered `m9r_stage_action` schemas are now tested jointly with the native
  parser for representative observation refs, snapshot IDs, action kinds and
  invalid inputs. UI tests that observe async completion now await it instead
  of relying on scheduler timing.
- The provider supervisor rejects late events from an old runtime generation
  after a replacement becomes ready; a regression reproduced the stale event
  before the fix and verifies that the replacement readiness proof remains
  usable.
- The A2A round-trip test now covers a paused/resumed recipient, exact answer
  delivery, LocalStore close/reopen, idempotent answer replay, and refusal of a
  stale session for the same handle.
- Fragmented Codex app-server output is checked through managed owner events
  and pill state, including standalone characters, spaces, a newline, and
  accented text. It confirms that this pipeline preserves the exact completed
  text; it does not reproduce the reported live input loss.
