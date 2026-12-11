# M9R owner-workflow / multiplayer coordination audit — 2026-12-11

Read-only audit (Opus subagent), branch `codex/recovery-build-20261110`. No code changes made by
this pass. Scope: the owner-workflow/multiplayer coordination layer only (who goes when, whether a
step is done, handoffs, final synthesis) — not single-agent desktop action execution, which already
works and was out of scope.

Context: 3 bugs were found and fixed earlier the same day in a separate, narrower audit (see
[M9R_RECOVERY_PLAN_2026-12-10.md](M9R_RECOVERY_PLAN_2026-12-10.md) and this repo's commit history,
`e5a127f1`). This audit was commissioned afterward because a live re-test surfaced a 4th, unfixed
bug (one agent's root task re-entering 6-7 times for what should be one turn), and the owner asked
for one exhaustive pass instead of continuing to fix bugs one at a time as live runs happened to
surface them.

## Verdict

22 distinct problems found. The subsystem does not have one bug at a time; it has a design flaw:
it runs two coordination mechanisms that disagree with each other (M9R's own broker-owned step
graph, and agents sending each other free-form handoff messages), and "is this step done?" is
decided independently, and inconsistently, in at least five places:
`workflowEvidence`, `unfinishedAssignment`, receipt/lifecycle state, the in-memory
`pendingWorkflowReviews` map, and the multiplayer task-context state.

**No tests exist for this feature.** `f69ccf72` (2026-12-10, "Add managed owner team workflows")
added the whole workflow layer with none. The three fix commits since then added none either. No
test file in the repo mentions `createOwnerWorkflow`, `deliverOwnerWorkflow`,
`claimOwnerWorkflowEvidence`, or `ownerWorkflowExecution`.

## Bug #4 root-caused (why Codex's root task re-entered ~7 times)

Two mechanisms stacked:

**A. The handoff sender cannot complete while the recipient is still working.**
`unfinishedAssignment` (`local-store.ts:87-103`, refusal at `:4229-4231`) refuses `m9r_result` for a
task that still has a live child assignment. The moment Codex sends work to OpenCode via `m9r_send`,
its own root task gets a `parentTaskId` relationship that makes `recordTaskResult` refuse completion
until OpenCode's handoff task settles. Codex can only keep its turn open and poll, or self-report
incomplete (which marks the step a gap even if everything actually succeeded).

**B. Every tool call during that wait re-sends the full, unacknowledged team evidence.**
`claimOwnerWorkflowEvidence` (`local-store.ts:2090-2105`) returns all complete evidence not yet
acknowledged, not just evidence new since the last call. The `offered` list is recorded but never
used to filter. Only `runTask` (`managed-provider-owner.ts:922-927`) ever acknowledges evidence, and
only the batch claimed at the start of a turn. So once OpenCode's step completes mid-Codex-turn, the
same "new team evidence" JSON gets appended to every later tool result in that turn via the
`afterTool` hook (`mcp-server.ts:210-233`, which runs on `m9r_task_state`, `m9r_agents`,
`m9r_claim_work`, `m9r_computer_observe/action`, `m9r_team_message`, `m9r_note`, etc.), and the model
re-narrates it each time. Each non-empty claim also rewrites the store.

**C. Separate extra turns** stack on top from reply-task delivery (`queueAgentReply` /
`local-store.ts:4136-4158`) and from every `m9r_team_message` becoming its own deliverable inbox
task (`multiplayer-inbox-delivery.ts:38-45`), each of which `bridgeOnce` delivers as a fresh turn
unless explicitly marked handled.

To distinguish which mechanism dominates a given run: compare the count of
`claim_workflow_evidence` calls against the count of distinct `runId`s for the task. Many claims in
one `runId` = mechanisms A/B. Multiple `runId`s = mechanism C.

## Findings (severity: Blocks demo / Flaky / Misleading)

1. **Handoff sender cannot complete** — `local-store.ts:87-103, 4229-4231`; `mcp-server.ts:1076`;
   `web-broker-server.ts:418-432`. Any `m9r_send` or delegate-kind `m9r_team_message` from a live
   branch blocks the sender's own completion on the recipient. In ordered mode the handed-off step
   also depends on the sender, so the two wait on each other; only the fact that `bridgeOnce` ignores
   dependencies (#6) prevents outright deadlock. Confirmed. **Blocks demo** — primary cause of bug #4.
2. **Mid-turn evidence is never acknowledged, so it's re-sent on every boundary tool call** —
   `local-store.ts:2098-2103`; `mcp-server.ts:226-231`; `managed-provider-owner.ts:922-927`.
   Confirmed. **Blocks demo** (re-narration loop, prompt bloat).
3. **Synthesis races branch review; the final branch is almost always marked "Unverified"** —
   `m9r_result` marks the receipt completed immediately (`local-store.ts:4275`); the review is only
   queued when the provider's later `result` event arrives (`managed-provider-owner.ts:1059-1063`).
   In between, the 150ms pump can see `reported` evidence, treat `evidence.length === steps.length`
   as satisfied (`:1571`), and claim synthesis early. `reviewOwnerWorkflowBranch` only works while the
   workflow is `collecting` (`local-store.ts:2083`), so the review silently fails and gets deleted
   anyway (`:1465`). Result: a workflow that fully succeeded gets marked "incomplete"/"Unverified
   branch report." Confirmed. **Blocks demo.**
4. **Duplicate work when a handoff doesn't get workflow lineage** — if Codex completes first and
   *then* sends the handoff, or the goal is a protected action, `delegationParentFor` returns nothing
   (`local-store.ts:3308, 3312`), so no fold happens; `m9r_team_message` handoffs never have a parent
   at all (`multiplayer-inbox-delivery.ts:38`). The pump still dispatches the recipient's original
   step AND `bridgeOnce` delivers the unlineaged handoff, so the recipient does the step twice.
   Confirmed. **Blocks demo.**
5. **Today's step-folding fix (bug #3) can swallow an agent's real assignment** —
   `local-store.ts:1960-1975` folds *any* lineage-bearing peer message (a question, a status note,
   not just a deliberate handoff) into the recipient's undispatched owner step. The recipient then
   gets only the raw peer text (via `bridgeOnce`'s terse "answer in a sentence or two" prompt or
   `structuredPeerPrompt`) instead of the owner's actual goal — no ordered "assignment N of M" framing,
   no owner authority. The original step's entry in `workflow.branches` is orphaned forever (cancel
   iterates `steps`, not `branches` — `local-store.ts:2173` — so it's never cleaned up) and shows up
   permanently in progress displays as "1 of 2." Triggers in parallel mode whenever the recipient
   happens to be busy when the fold would otherwise apply. Confirmed. **Blocks demo** (silently wrong
   work done) and **misleading**.
6. **`bridgeOnce` ignores step dependencies** — `managed-provider-owner.ts:1647-1656`. Handed-off
   steps are delivered whenever the recipient is idle, regardless of `dependsOn`; the ordered
   guarantee only actually applies to the original owner branches the pump dispatches (`:1540`).
   Confirmed. **Flaky.**
7. **The pump and `bridgeOnce` race to start the same idle agent; the loser fails permanently** —
   `bridgeOnce` launches the pump (`:1637`) then synchronously runs peer delivery for the same idle
   agent (`:1641-1677`). `deliverOwnerTask` awaits `ownerTurnPrompt` before `runTask` sets `active`;
   in that window, `deliver()` can claim and start a room turn for the same connection. The losing
   branch then fails permanently — `runTask` throws "already handling another turn," caught and
   recorded as `failed` (`:1441-1444`, and the `:1374-1377` variant has the same effect; `deliver()`
   `:1323-1324` fails the room task in the opposite race). The owner-prompt queue (`drainOwnerPrompts`)
   races the pump the same way (it shifts the queue before awaiting, so the pump's queue-length guard
   at `:1556` passes). Most likely to hit right as one branch finishes. Confirmed. **Flaky**, high
   impact (a branch silently becomes a permanent gap).
8. **Handed-off steps have no guaranteed end state** — only `kind === "owner"` auto-records an
   incomplete result when a turn ends without `m9r_result` (`:1093`). A room-delivered handed-off
   step whose agent forgets `m9r_result` stays open forever (it's already `deliveredAt`, so nothing
   re-delivers it); there's no workflow-level timeout, and reconciliation only runs once, at startup
   (`:1477-1488`). The workflow never synthesizes until ~30 minutes of stale-task retirement.
   Confirmed. **Blocks demo** whenever the recipient skips `m9r_result`.
9. **A paused agent's workflow branches fail permanently** — the pump's pre-check (`:1556`) doesn't
   check `pausedConnections`; `deliverOwnerTask` then returns "is paused" (`:1358-1360`), and the
   pump calls `recordTaskFailure` (`:1561-1562`). Pausing one agent mid-workflow turns all of its
   future steps into gaps. Confirmed. **Flaky.**
10. **Any task ending in a conversation marks the whole shared context terminal** —
    `multiplayer-runtime.ts:265-276`. A `task-ended` event for any task sharing `a2a.taskId` X
    (including reason `paused`) completes shared context X; the first peer message handled, or the
    canonical root branch ending (always true for the first step in ordered mode —
    `sharedBroadcastRoot`, `:123-145`), makes later `m9r_team_message`/`claimWork` fail with
    "already terminal" (`:492`). Mapping confirmed; real-world frequency depends on usage. **Flaky.**
11. **Non-step tasks are treated as workflow branches** — `isWorkflowBranch` keys only on the
    presence of `ownerWorkflowId` (`:888`). Reply tasks, team-message tasks, and messages sent after
    the workflow already ended (inbox delivery copies `ownerWorkflowId` without checking workflow
    state — `multiplayer-inbox-delivery.ts:45`) all get their text hidden from the user, get the
    "recorded findings"/"unresolved" banners, and trigger pointless evidence claims/reviews.
    Confirmed. **Misleading**, and feeds the bug #4 noise directly.
12. **Synthesis can launch twice for one workflow** — `:1570-1584`; nothing checks
    `workflowSynthesis.has(workflow.id)` before launching, so a second pump tick before the first
    claim commits overwrites the AbortController; the losing run's `finally` (`:1629`) deletes the map
    entry while the first run is still in flight, so cancel can no longer abort it and the
    concurrency cap undercounts. The store-level claim prevents a second answer from actually being
    produced. Confirmed, low severity. **Flaky.**
13. **A later completion of a task is never reviewed** — if T1 is reported incomplete (because of
    #1) and later completed during a different turn (e.g. a reply-task turn R1), the review attaches
    to R1, not T1 (`:1059-1062`, keyed by the current turn's task). T1 stays "reported"/unverified
    permanently, and synthesis may already have run on the gap. Confirmed. **Flaky.**
14. **Ordered workflows have a hard 30-minute budget** — all branch tasks are created up front when
    the workflow is created (`local-store.ts:2057-2067`); `deliverOwnerTask` (`:1353`) and
    `claimProviderDelivery` (`:2404`) refuse tasks older than `inboxMaxAgeMs` (30 minutes). Later
    steps in a long ordered chain can fail as "stale" before they ever run. Confirmed. **Flaky** for
    long-running workflows.
15. **Cancel misses workflow traffic that isn't a step** — `cancelSharedOwnerWorkflow` (`:1831-1848`);
    `local-store.ts:2166-2181` only cover step tasks. Reply tasks, team-message tasks, the orphaned
    folded step from #5, and queued A2A deliveries all still get delivered by `bridgeOnce` after
    cancellation, so agents keep working on a request the owner already canceled. Confirmed.
    **Flaky.**
16. **Execution order is "first name mentioned," not actual meaning** —
    `managed-provider-owner.ts:1807-1811` sorts agents by first mention in the owner's text.
    "OpenCode should go after Codex" runs OpenCode first. The classifier itself
    (`owner-workflow.ts:56-76`, `ownerWorkflowExecution`) is brittle: "Codex do X and OpenCode do Y
    with the result" matches no rule and silently falls back to independent, uncoordinated tasks.
    Confirmed. **Blocks demo** for some natural phrasings — this is a real risk for exactly the kind
    of plain-English instruction the feature is supposed to support without special syntax.
17. **The same evidence appears twice in one prompt** — the ordered prompt's `prior` JSON
    (`:525-537`) and `runTask`'s "Team findings" block (`:899-905`) carry the same evidence.
    Confirmed. **Misleading**; compounds the re-narration noise from #2.
18. **Persistence failures are never actually reported** — `persistContext` always returns `true`
    (`multiplayer-runtime.ts:249-260`), so every `if (!persistContext(...))` guard in the codebase is
    dead code; a real persistence failure is silently swallowed instead of surfaced at the point it
    happens. Confirmed. **Misleading.**
19. **The run coordinator is built but never actually used** — `multiplayer-runtime.ts:199`
    constructs it, but only `snapshot()` is ever called on it; no workflow cancellation goes through
    it. Confirmed. Dead code that reads as a safety mechanism but isn't one.
20. **`stopAll` cannot be undone without a broker restart** — sets `halted.value = true` (`:1990`)
    and nothing ever resets it; workflows, the pump, and settlement flushing stay dead until the
    broker restarts. Pending answers/reviews are also dropped (flush returns early, `:1460`).
    Confirmed. **Flaky.**
21. **The ordered prompt contradicts the owner's own wording** — the ordered prompt tells the agent
    to "leave teammate steps for their turn," while the owner's instruction literally says "hand off
    to OpenCode." The model is given two different handoff mechanisms (the broker's step graph vs.
    agent-to-agent `m9r_send`) and picks the peer-message one, which is what triggers #1, #4, and #5.
    This is a design contradiction, not a code bug. **Blocks demo.**
22. **Words like "instead"/"actually" can pull in unrelated paused work** — `ownerTurnPrompt`
    (`:518`) runs `shouldReusePausedTask` over the whole workflow goal text; a goal containing those
    words can link a branch to an unrelated, previously-paused owner task. Suspected/plausible,
    not fully traced end-to-end. Low severity.

## Ranked fix order (from the auditing agent)

1. **#2** — return only newly offered evidence and acknowledge it on the MCP side. Stops the bug #4
   symptom immediately.
2. **#1** — don't block a workflow branch's completion on its own handoff; or redefine a handoff as
   completing this step and starting its successor, not a side-channel message.
3. **#7** — one per-connection dispatch reservation shared by the pump, `bridgeOnce`, and the owner
   queue, so two dispatchers can never both claim the same idle agent.
4. **#3** — review inside `recordTaskResult` itself (or allow reviews while synthesizing); don't let
   synthesis start on merely `reported` (not yet reviewed) evidence.
5. **#8** — an automatic incomplete result for room-delivered handed-off steps, plus a real
   workflow-level timeout, not just 30-minute stale-task retirement.
6. **#4 and #5 together** — fold only explicit, structured handoffs (not any lineage-bearing
   message); when folding, carry the owner's actual goal and authority forward, keep
   `workflow.branches` in sync, and cancel the orphaned original step. Separately, de-duplicate the
   case where a handoff doesn't get lineage at all.
7. **#11** — decide "is this a workflow branch" by actual step membership in the graph, not by the
   mere presence of `ownerWorkflowId` on a task.
8. **#9, #10, #15.**
9. **#12, #13, #14, #16, #20.**
10. **#17 through #22.**
11. **Add tests for every item above.** None currently exist for this feature at all.

## Can targeted fixes make this reliable?

Fixes 1-5 will likely make the narrow "Codex then OpenCode, report back" demo work. **They will not
make the subsystem reliable in general.** The step graph M9R schedules and the free-form handoffs
agents send themselves actively compete: those handoffs carry blocking-parent semantics
(`unfinishedAssignment`), fold side effects, and a dispatch path (`bridgeOnce`) that ignores the
graph entirely. Reliability requires a redesign where:

- the broker owns one step graph, full stop;
- a handoff is a structured "complete my step, start the successor" action, not a free-form message
  with side effects on a parallel bookkeeping system;
- one place, and only one place, decides "is this done";
- one dispatcher per agent connection (no second path that can race it).

## Coverage

**Read in full:** `owner-workflow.ts`, `managed-provider-owner.ts`, the listed `local-store.ts`
workflow methods and their helpers (`addTask` lineage/fold, `recordTaskResult`/`queueAgentReply`,
`delegationParentFor`, `claimProviderDelivery`, `setDelivery`, `recordOwnerProviderActivity`,
`unfinishedAssignment`), `multiplayer-runtime.ts`, `multiplayer-a2a.ts`,
`multiplayer-inbox-delivery.ts`, `multiplayer-run-coordinator.ts`, `multiplayer-dispatch-fence.ts`,
and the relevant `mcp-server.ts` tool handlers including `afterTool`. Diffs reviewed: `f69ccf72`,
`af61125c`, and the cancel wiring.

**Only skimmed:** `multiplayer-mutation-scheduler.ts` — this and the dispatch fence are the
desktop-input physical-fencing layer, scoped out of this audit (it's downstream of coordination, not
part of it); no coordination-layer issues were found there, but it was not read exhaustively.

**Not covered by this audit at all:** everything outside owner-workflow/multiplayer coordination —
cursor overlay, UIA/latency work, installer/updater, packaging, pill UI beyond message rendering.
See the 33-family ledger in [M9R_RECOVERY_PLAN_2026-12-10.md](M9R_RECOVERY_PLAN_2026-12-10.md) for
those.
