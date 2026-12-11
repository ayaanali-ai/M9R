# Gemini independent cross-check of the M9R multiplayer/coordination audits — 2026-12-11

Independent verification run by the owner in a separate Gemini chat (the same one that originally
produced the 33-family ledger), given the exported docs + source bundle generated this session.
Gemini flagged that the export was truncated mid-file inside `mcp-server.ts`, so it could not read
the tails of `mcp-server.ts`, `web-broker-server.ts`, `agent-cursor-overlay-host.ts`,
`task-desktop-stage.ts`, `cursor_overlay.rs`, or the trailing commit log — anything depending on
those is marked "unverified from source" in its own report and is not treated as confirmed here.

## Headline result

**All 22 findings in [M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md](M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md)
verified as real against the actual source — none hallucinated.** Four are worse than originally
stated (#2, #3, #10, #14), one upgraded from "suspected" to confirmed (#22), two have minor
corrections (#5, #20). Gemini also found **9 additional bugs** neither prior audit caught, and
reached the **same architectural verdict independently**: don't rewrite M9R as a whole — rewrite
one named subsystem (multiplayer/owner-workflow coordination), keep everything else.

## Corrections/upgrades to the existing 22 findings

- **#2 (unacknowledged evidence loop) — worse:** every boundary tool call triggers a full SQLite
  write even when nothing changed, because `claimOwnerWorkflowEvidence`'s persist guard is
  `result.length > 0`, not "is this actually new."
- **#3 (synthesis races review) — worse:** because `m9r_result` commits before the provider's
  terminal event queues the review, **the final branch loses this race nearly 100% of the time**,
  not occasionally.
- **#5 (step-folding) — correction + extra bug:** `m9r_team_message` never sets `parentTaskId`, so
  folding actually happens via `m9r_send` → `bridgeOnce`'s terse prompt, not via
  `structuredPeerPrompt` as originally described. Additional bug: `orderedBranchBusy` checks
  `workflow.branches` (which still holds the old, pre-fold task id), not `workflow.steps`, so folded
  peer-handoff steps are invisible to ordered-mode serialization.
- **#10 (task-ended marks shared context terminal) — understated:** not "flaky, depends on usage" —
  **deterministic** in every ordered workflow, because branch 1 is always the canonical
  `sharedBroadcastRoot`, so the moment step 1 finishes, the shared context dies before step 2 can
  use it.
- **#14 (30-minute budget) — worse:** `retireStaleTasks()` actively retires undispatched later
  branches after 30 minutes, which is an active destructive action, not passive aging.
- **#16 (first-mention execution order) — worse:** leading `@mentions` (e.g. "@opencode @codex,
  Codex calculate X then pass to OpenCode") break both the ordering heuristic and the
  between-agents classifier simultaneously.
- **#20 (`stopAll` unrecoverable) — slightly overstated:** normal UI "Stop All" actually calls
  `pauseAll()`, which does *not* set the permanent `halted` flag; only the documented hard
  kill-switch `stopAll()` does. Dropping already-computed pending answers/reviews on that path is
  still a real, confirmed defect.
- **#22 (`shouldReusePausedTask` hijack) — upgraded from suspected to confirmed:** `deliverOwnerTask`
  omits `predecessor` entirely when calling `ownerTurnPrompt`, so the reuse-check genuinely runs on
  every workflow branch, not just sometimes.

Cursor-overlay findings could not be independently checked — the relevant files were cut off by the
export truncation. `multiplayer-cursor-chatter.ts`, which was intact, revealed one real issue
neither audit flagged: it explicitly drops `message.taskId` as untrusted model output when relaying
chatter, and the identity-uniqueness check fails closed whenever one agent handle has more than one
active cursor session — silently dropping teammate chatter bubbles. This plausibly explains part of
the "chatter bubble never fired" observation from earlier live testing.

## 9 new bugs found, not caught by either prior audit

1. **P0 — the `P1-02` cursor/window-ownership fix permanently locks a second agent out of a shared
   window.** `multiplayer-dispatch-fence.ts`'s `finish()` no longer calls `targetRegistry.forget()`
   after a commit, so `owners.get(key).agentId` stays pointed at whichever agent committed first,
   forever. The intended cleanup path (`reconcileClosedWindows()`) never calls `forget()` either.
2. **P0 — `createOwnerWorkflow()` never calls `pruneTasks()`.** Once the store's task list is near
   `MAX_STORED_TASKS` (2,000) — which can be old, completed history — every new team workflow fails
   permanently with "There is no room to record another team request," even though `addTask()`
   itself does prune correctly elsewhere.
3. **P0 — a hung provider that goes silent after `submitted` wedges forever.** The 60-second
   `confirmationWatchdog` only stamps a timestamp (`confirmationUncertainAt`); it never changes
   delivery/receipt state, never interrupts the provider, never frees `active`. Both that connection
   and anything waiting on it hang indefinitely.
4. **P1 — `beginWindowWrite()` has a silent opt-in bypass.** If fewer than 2 agents are registered as
   "interested" in a surface, it returns `{ok:true}` with zero writer enforcement — if either agent
   skips the explicit lease-claim call, both can write to the same window concurrently with no gate
   at all.
5. **P1 — folded peer-handoff steps land on an isolated task context.** `sharedBroadcastRoot()` only
   matches `human_typed` tasks with a `broadcastId`; a folded handoff (`agent_initiated`, no
   `broadcastId`) gets no root match, so the recipient ends up on a brand-new isolated context
   instead of the shared workflow root — splitting ownership even after the P0-A lineage fix.
6. **P1 — an `inFlight` leak makes a window-writer lock immortal.** If any caller throws before
   calling `finish()`, `liveWriter()` skips its own TTL-expiry and dead-state cleanup, so that lock
   can never be released or handed off short of a broker restart.
7. **P1 — `createOwnerWorkflow()` hard-rejects A→B→A workflows**, which P0-C's own spec explicitly
   requires supporting (one agent appearing in two steps) — `new Set(members).size !== members.length`
   throws before the workflow is even created.
8. **P1 — retried owner-task completions are rejected.** `claimedOwnerAttempt` hardcodes
   `task.delivery.attempts === 1`; any task that needed a second delivery attempt gets its
   legitimate `m9r_result` rejected with "has not been delivered to this session."
9. **P1 — three more inconsistencies in `mcp-server.ts` and `multiplayer-dispatch-fence.ts`:** two
   tool schemas (`replace_element`, `clipboard_write`) are still capped at 500 chars despite other
   schemas being raised to 5,000; two store writes in `m9r_inbox`'s fallback path are unawaited;
   `afterTool` and `runTask` use two different "is this a workflow branch" predicates, so folded
   steps and non-step replies get inconsistent treatment; and the heartbeat-race fix in
   `multiplayer-dispatch-fence.ts` still assigns `terminal`/clears the heartbeat *after* awaiting
   persist, so a heartbeat firing mid-commit can still poison `unresolvedScopes` on an otherwise
   successful commit.

## The same six "two systems decide the same thing" patterns, independently identified

Gemini named this as the actual defining failure pattern of the whole native layer, not just
owner-workflow, and gave six concrete instances with the competing authorities for each: (1) who may
write to a given window right now — 3 competing systems; (2) is this task/step done — 6+ overlapping
fields across 4 subsystems; (3) who owns this provider connection right now — 4 independent
dispatchers; (4) which provider session is a given MCP call from — 7 fallback layers plus 6 separate
tracking arrays; (5) is this task a workflow branch — 3 different predicates; (6) how do two agents
hand off work — two entirely separate mechanisms (`m9r_send` vs `m9r_team_message`) with different,
conflicting side effects.

## Verdict (independently reached, matches the Opus master audit)

**Do not rewrite M9R as a whole.** The single-agent execution core (native-input-host, the UIA cache
contract, the SQLite-worker-backed store, MCP transport, the installer) is salvageable and
converging with targeted fixes.

**Do rewrite one named subsystem:** the multiplayer/owner-workflow coordination layer —
`owner-workflow.ts`, `multiplayer-runtime.ts`, `multiplayer-a2a.ts`, `multiplayer-inbox-delivery.ts`,
`multiplayer-run-coordinator.ts`, `multiplayer-task-context.ts`, `multiplayer-surface.ts`,
`multiplayer-target-identity.ts`, plus the workflow/bridge/pump/queue code inside
`managed-provider-owner.ts` and the `unfinishedAssignment` hooks inside `local-store.ts`.

**Why patching this specific layer provably won't converge** (Gemini's reasoning, not just opinion):
`unfinishedAssignment()` enforces synchronous call-stack semantics ("parent can't finish until its
child does"), while `workflow.steps` enforces sequential DAG semantics ("child can't start until its
parent does") — those two rules are mathematically in tension, and every patch so far has moved the
resulting explosion to a different place (`orderedBranchBusy`, `cancelOwnerWorkflow`,
`sharedBroadcastRoot`, `workflowEvidence`) rather than resolving it. As direct proof: the two most
recent, cleanest fixes in this exact repo (the Dec 8 `task-ended` fix, and the Dec-10/11 window-lock
fix) each closed one documented bug and immediately, deterministically opened a new P0 bug in the
adjacent layer (findings #10 and #1 above). That's the signature of a coupling density patches can no
longer stabilize, not of normal bug-fixing.

**Proposed replacement (Gemini's sketch, roughly 800-1,000 lines replacing ~4,000+):**
1. One durable `Workflow`/`Step` DAG in normalized SQLite tables (not a flat `tasks` array with two
   disagreeing views, `branches` vs `steps`). One status enum per step, supporting A→B→A natively.
2. One single-threaded per-connection dispatcher actor, replacing the four competing dispatch paths
   that currently race each other (`deliverOwnerTurn`, `deliver`, `pumpOwnerWorkflows`, `bridgeOnce`).
3. Two unambiguous handoff primitives instead of two conflicting ones: `post_note` (writes to a
   shared blackboard, never blocks or spawns a competing turn) and `handoff_step` (atomically
   completes the sender's step and marks the successor ready — no deadlock, no folding hacks).
4. One window-mutation fence, replacing the two competing ownership systems (`windowWriters` opt-in
   bypass and the permanent `owners` map) with a single short-lived per-region fence that releases
   cleanly and fences `desktop|physical` against `desktop-window` correctly.
5. **Non-negotiable going forward:** write the 6 end-to-end integration tests *before* writing any
   replacement code (A→B same window; A→B→A; parallel independent answers; pause/resume mid-workflow;
   cancel mid-workflow with in-flight peer traffic; broker restart mid-step/mid-synthesis), and keep
   all 6 green on every commit, alongside turning on `@typescript-eslint/no-floating-promises` as a
   build error.

## Convergence note

Three independent passes — two separate Opus subagent audits in this session, and Gemini's
independent read of the exported source in a separate chat — arrived at the same structural verdict
through different reasoning paths (two using static code reading plus live log evidence, Gemini
using static code reading alone, flagging its own truncation gap rather than guessing past it). That
convergence, especially the matching call on scope (rewrite coordination only, not the whole app), is
stronger evidence than any single pass alone.
