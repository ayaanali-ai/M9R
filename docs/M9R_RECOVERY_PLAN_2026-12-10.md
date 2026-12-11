# M9R reliability recovery plan — 2026-12-10

Status: active implementation plan. This document is the ordered reference for the computer-use and multiplayer recovery work. It records the evidence, the implementation order, and the proof required to call each step complete. It does not replace [`BUILD_INSTALL_FLOW.md`](../BUILD_INSTALL_FLOW.md), which remains the only build/install procedure.

## Purpose and guardrails

M9R has had repeated failures across routing, provider delivery, desktop actions, shared-window ownership, cursor presentation, state persistence, latency, and packaging. The objective is to make a task's identity and lifecycle consistent across those boundaries, then turn each recurring correction into an enforceable contract and a live acceptance check.

This is a recovery plan, not a promise of zero future defects. A source change, a passing static check, a candidate build, an install, and an accepted live run are separate states and must be recorded separately. Never infer live success from a commit or release tag.

**Acceptance sequencing:** the owner wants implementation of the ranked order completed before any test run or live acceptance. Until then, record source status and static review only; defer behavioral tests, candidate builds, installation, and live runs to the final acceptance phase.

The user should not need M9R-specific commands or exact trigger phrases. Automatic coordination is M9R broker behavior. Do not add app-specific recipes as a substitute for a shared desktop contract.

## Identity model

Every owner submission receives a generated, idempotent message identity (`requestId` at the UI boundary, persisted as `ownerRequestId` on task records). This is an internal receipt key for delivery, replies, retries, and status; it does not decide whether the text is a message or a task and is never shown as required user syntax.

Each provider turn and execution attempt has its own identity beneath the message. A `workflowId` groups work only when agents are cooperating on one outcome or sharing dependencies/resources. For example, two separate answers to a question sent to Codex and OpenCode share the owner `messageId` but do not need a shared-work workflow. A Calculator-to-Notepad handoff is one workflow with linked assignments, messages, window claims, actions, and results. Selecting multiple agents alone must not create a shared computer-work workflow.

The workflow ID is a correlation and authorization root, not an agent, a prompt, a classifier, or a permission to act. A new owner submission is a new message. It does not silently continue an older workflow. Retries of the same submission reuse its receipt; explicit new work gets a new message/workflow identity.

## Confirmed evidence

### T775–T780 owner demo

- The owner workflow started at 2026-12-10 10:19:38 p.m. Central. OpenCode's Notepad replacement action occurred at 10:24:57 p.m., about 5m19s later. The 10:31 p.m. completion was later receipt/report bookkeeping, not when the text first appeared.
- The Notepad write used a complete 39-element UI Automation read and one `uia-element` `replace_element` action. It was an atomic edit, with one cursor-position event before dispatch. This confirms OpenCode used the common UIA path; it does not show screenshot-only behavior.
- Codex performed seven Calculator keyboard inputs totaling about 422 ms of native dispatch, but had zero cursor-position events. The keyboard path only positions the cursor when it has a verified editable-field target; Calculator's keyboard actions had none.
- The final note contains both Roman lines, but the records do not establish that the agents typed separate lines in turn. The Codex report says it could not edit the Notepad window while OpenCode owned it.
- The workflow sent the same full task text to both branches, started them concurrently, and had no ordered shared-note checkpoints. A plain peer message and a later structured team message acquired different lineage/window ownership roots.
- OpenCode acted while its provider delivery was still marked unconfirmed. A 60-second owner acceptance timeout fenced the task despite authenticated work. A later result attempt failed with HTTP 403; its response body was not retained. The note was later reported complete.
- The user-visible “Shared request recorded” line is emitted by M9R's own UI bridge and is unnecessary internal status.

### Earlier records and recurring history

[`STALE_STATE_SYSTEMIC_AUDIT_2026-12-08.md`](STALE_STATE_SYSTEMIC_AUDIT_2026-12-08.md) inventories 33 native desktop/runtime failure families from 695 locally reachable commits, starting September 3. The table counts corrective changes, not user incidents; a single repair can appear in more than one family. Release-tag ancestry does not prove installation. The same audit finds multiple independent task/session/window/cursor state registries and no single lifecycle event source.

Retained local runtime evidence covers 539 task records and 1,401 MCP calls in the retained window, with no retained `event_history` rows. This supports the cited recent-run findings but cannot count all incidents since September 3. Exact old incident totals are unknown where runtime evidence was not retained.

### Concrete latency causes

- T773 repeatedly walked a 313-element UIA tree. Several reads took 14–23 seconds; one post-hotkey read took 54.6 seconds and failed. Clipboard-read attempts also triggered full UIA reads lasting roughly 31–45 seconds.
- UI-tree caching is in shadow mode by default and still performs the native UIA fetch. Do not enable trusted caching globally until freshness, reference identity, and mutation invalidation are proven.
- T777 waited about 132 seconds in the queue. T775's seven OS input dispatches totaled 422 ms, so those native inputs do not explain its multi-minute wall time.
- Some provider/tool timing gaps include work other than model reasoning and overlap with other spans. Retain the traces, but separate the waits on one critical path rather than summing overlapping durations.

## Ordered implementation plan

Completion means source work, required checks, candidate, installation, and live acceptance are all recorded. Until those gates pass, mark the item in progress or blocked with the specific evidence needed.

### P0-A — Unify message, attempt, workflow, and window lineage

**Status: source implemented, unverified.**

Carry one generated message ID through the owner submission and its receipts. Carry one workflow root through all linked agent turns, peer messages, window claims, action receipts, results, and descendants. Separate a single agent turn from a multi-agent workflow; do not infer shared work from recipient count. Retries must be idempotent, and a new owner message must not silently join an older workflow. Keep tool authority broker-side and preserve approval policy.

**Required proof:** ordinary one-agent turns; multi-agent independent replies; natural-language shared work; handoff through both peer-message paths; retries; reconnect/restart; same-window writer conflict; wrong session or generation; late result; descendant cancellation. Assert the same root is visible to receipt, stage/window, action, and result records.

**Files likely involved:** `logical-task-context.ts`, `web-ui-bridge.ts`, `owner-workflow.ts`, `local-store.ts`, `task-desktop-stage.ts`, `multiplayer-runtime.ts`, inbox/A2A routing, and their callers.

### P0-B — Make provider submission and active-work receipts truthful

**Status: source implemented, unverified.**

Represent queued, transport-submitted, provider-confirmed, authenticated-active, and settled/result as distinct milestones for one exact attempt. OpenCode's lazy ACP iterator must report actual transport submission at the RPC boundary, not iterator creation. An authenticated tool/action call pinned to the attempt proves active work even if the provider has not yielded a stream event. A timeout may fence only an attempt with no confirmed submission or authorized active work; it must not fence already dispatched native input. On broker restart, distinguish a safely resumable provider turn from an uncertain in-flight desktop mutation; never blindly replay uncertain input. Keep “provider never accepted/picked up the task” aging separate from process-restart loss, and record the reason an attempt expired. Late events may settle the original attempt without restoring action authority.

**Required proof:** lazy iterator not yet consumed; real ACP submission; provider with no early text event but an authenticated tool action; provider that never submits; timeout before submission; timeout during an uncertain native dispatch; duplicate/late events; wrong session/generation; provider restart; result after durable inbox delivery delay. Preserve idempotent action receipts and existing approval checks.

**Files likely involved:** `web-opencode-acp.ts`, `acp-stdio-adapter.ts`, `managed-provider-adapters.ts`, `managed-provider-owner.ts`, `inbox-core.ts`, `local-store.ts`, `multiplayer-runtime.ts`, and provider/session tests.

### P0-C — Model actual automatic coordination and ordered shared work

**Status: durable task-graph source implemented; verification remains.**

The composer uses natural-language resource, dependency, collaboration, and named-agent cues; selecting multiple recipients alone does not create shared work. The broker persists assignment steps, ordered dependencies, and agent-created child handoffs with parent edges. A step may target the same agent as another step. It records generation-bound resource keys as actions claim them, while the existing mutation fence and per-window queue continue to serialize real writes. Handoff evidence has separate offered and acknowledged state; retries return unacknowledged evidence. Settled workflow bodies compact to request fingerprints, completed-but-unreviewed results remain reported as unverified, and interrupted synthesis returns to collection for replay. Initial order comes from the owner request and subsequent edges from authenticated task lineage; no optional synthesis grants authority or decides whether native actions proceed. Multi-round behavior remains to be accepted.

**Design contract:** represent shared work as a broker-owned durable graph of assignment steps, not a list of unique agents. Each step has a stable task/step ID, assigned provider, dependency edges, generation-bound resource keys when observed, and a result/evidence state. A provider may own multiple steps. Dispatch only ordered steps whose predecessors have settled; parallelize independent owner assignments and serialize conflicting mutations through the resource fence. The broker validates identity and task lineage, applies existing approval policy, and authorizes dispatch. Retries preserve completed evidence; late results cannot revive canceled authority. User wording remains ordinary language; provider tool calls are implementation details, not user syntax.

Create distinct assignments and checkpoints from the user's natural request. The M9R broker coordinates; there is no extra lead-agent provider. Keep independent replies independent. For shared resources, establish a stable window generation and a fair single-writer handoff. Preserve verified partial progress; reconcile late branch results before closing the workflow. Do not let optional external synthesis decide whether the workflow actually completed.

**Acceptance:** Codex and OpenCode each perform one verified edit on the same note under separate writer grants; their handoff is acknowledged once; a retry cannot lose or duplicate it; a casual question to both does not create shared computer work; one agent can receive multiple dependent steps (including A→B→A); independent steps can run concurrently; restart preserves reported results and replays optional synthesis; settled-workflow volume does not permanently block new work; no “coverage gap” discards a verified result.

### P0-E — Make safety refusals and resource waits precise

**Status: source implemented, unverified.**

Keep legitimate policy, approval, stale-target, duplicate-action, cancellation, and uncertain-dispatch protections. Approval requests now carry the exact owner task ID; workflow and individual cancellation withdraw only approvals for the canceled task IDs, including queued descendants. Deliberately global pause/stop still withdraws all approvals. The computer-use breaker is now checked after identity/task/revision validation and keyed by authenticated task attempt, logical observation scope, and physical target; it counts post-dispatch effect-verification failures only. Proven pre-dispatch refusals and resource-busy outcomes do not consume that budget [`web-ui-bridge.ts`](../src/lib/native/web-ui-bridge.ts), [`computer-use-mcp.ts`](../src/lib/native/computer-use-mcp.ts). Window-board writer conflicts and mutation-fence lease conflicts map to one stable busy gate. Provider-facing retry guidance preserves distinct wait, same-operation receipt reconciliation, fresh-observation, new-operation-ID, and stop/policy outcomes [`computer-use-recovery.ts`](../src/lib/native/computer-use-recovery.ts). These are source changes; incident frequency and runtime behavior remain unverified.

Use one canonical resource arbitration contract with typed outcomes (wait/busy, stale target, approval required, policy denial, confirmed not dispatched, dispatched/uncertain). Count only outcomes that warrant a breaker against the relevant exact attempt/resource; a confirmed no-dispatch recovery must not masquerade as an uncertain effect, while dispatched or uncertain input still requires reconciliation before replay. Bind approval cancellation to the exact work it belongs to. Preserve all existing safety semantics while narrowing accidental scope.

**Acceptance:** cancelling one workflow leaves another task's approval intact and cancels its descendants; several stale/schema failures followed by a fresh valid action do not exhaust its action budget; a dispatched-but-unverified action cannot replay; same-window writers serialize, independent windows proceed, and revocation/cancellation wakes queued work without dispatch.

### P0-D — Tie visible cursor/activity to real actions

**Status: source implemented across pointer, keyboard, and semantic edit cues; verification remains.**

Keyboard actions now request a non-blocking cue immediately after dispatch and before the post-action capture. When the same exact window has a previously observed field point, the cue animates the marker to that point; otherwise it pulses at the last confirmed marker point and does not invent movement. Semantic replacement and append use one edit cue with verified insertion geometry when available, or the observed field edge. Replace-mode typing now also emits one edit cue, including popup and desktop routes. The stage uses async-local action context to correlate action ID, target surface, native route/outcome, and renderer acknowledgment. Existing pointer routes continue to present verified targets and drag progress. Cursor feedback failures do not change the underlying desktop action result. Windows frame capture, DPI, stop, overlay restart, and end-to-end correlation remain to be accepted.

Drive cursor presentation from the exact native action receipt. Include action ID, target/window generation, verified target geometry or focus/caret evidence, route, dispatch outcome, effect, and presentation acknowledgment. Pointer actions move to verified targets; keyboard actions show verified focus/caret or a truthful activity cue; an atomic replace produces one update cue. Do not fabricate pointer movement. A successful frame ACK means presentation, not completed motion.

**Acceptance:** frame captures for Calculator pointer and keyboard actions, atomic and incremental Notepad edits, two-agent writer handoff, multi-monitor/DPI, window movement, cancellation, and overlay restart. Correlate action and frame with the same ID.

### P1-A — Remove measured latency causes

Clipboard writes and reads now avoid a full post-action window refresh. The write result remains explicitly unverified, and the MCP response no longer reports a missing window observation as an action failure. Post-action UIA now has a cooperative 500 ms traversal budget and reports when that budget truncates evidence; an individual blocked Windows UIA/COM call cannot be interrupted by this budget. Owner-prompt queue intervals and workflow-branch waits now record distinct reasons (active provider, paused provider, earlier owner prompt, unmet dependency, or ordered workflow); workflow synthesis capacity wait and synthesis duration are recorded separately from provider execution. App resolution, window inventory, window binding, dispatch, and post-action observations already have separate timed phases. Prior app-window reuse still requires a fresh live identity check, so the optimization does not reuse stale HWND evidence.

T773's repeated full UIA traversals cost 14–23 seconds, one failed read took 54.6 seconds, and clipboard-related attempts triggered 31–45 second full reads. This source pass removes the unnecessary clipboard refresh and bounds post-action UIA traversal while retaining partial status and exact-action postconditions. Targeted known-control reads remain the preferred route. Queue timing now separates owner-prompt wait, workflow dependency/order waits, provider busy/paused waits, synthesis-capacity wait, and synthesis execution. Existing idle transitions already wake provider delivery, so no competing wake loop was added. T777's 132 seconds is historical evidence to explain, not proof that the current 150 ms fallback is responsible. App open-or-reuse is already timed and reuses prior ownership only after fresh process/window/app identity validation. Native input dispatch was only 422 ms total across seven T775 inputs. Optional cross-workflow synthesis has a 45-second deadline and is now measured separately from desktop execution; its deadline was not shortened without evidence about the quality/latency tradeoff. Cursor priming already runs asynchronously; it was not duplicated.

**Acceptance:** matched cold/warm Windows runs and provider matrix with queue wait, provider submission, first action, app resolution, UIA, screenshot, dispatch, verification, and presentation on one non-overlapping critical path. Compare correctness and recovery along with speed.

### P1-B — Close recurring families as enforceable invariants

The [reliability evidence ledger](M9R_RELIABILITY_EVIDENCE_LEDGER.md) assigns all 33 historical families a stable ID, subsystem owner, invariant, regression entry point, and evidence log for source, package, and installed runs. It records which owner routing, release signing, and legacy browser findings were superseded.

Maintain one live ledger for all 33 families: reproduction, owner, affected path, invariant, regression case, package/build, and installed acceptance receipt. Reconcile old audit claims against current source and tests: the December 8 owner-routing conversation-classifier incident was followed by routing changes, so old classifier comments and audit status need an explicit superseding note; the release workflow now signs/verifies the update manifest, so the earlier “workflow never signs” claim is stale. Keep current findings distinct from historical incidents. Prefer type/schema/API constraints and deterministic checks over growing prose-only instructions. Enumerate legacy routes and callers before retiring any compatibility path; acceptance documents for retired routes should be labeled historical. Explicitly mark old audit sections superseded when status changes.

**Acceptance:** every family has a current status, evidence link, owner, and a test or justified non-automated acceptance procedure. No family is called fixed solely because a similarly named patch exists.

### P1-C — Fix CI, worktree, and release organization

CI now includes the recovery branch for pushes and pull requests and checks the configured desktop branch against `scripts/trunk-branch.txt`. Tagged Windows releases validate the stable version and source ancestry before building and pass that version to packaging and signing. Stable packaging continues to check the accepted runtime identity. GitHub branch protection and actual workflow execution need operational verification. The local inventory found 47 worktree registrations, including 9 Git marked as prunable. Keep that cleanup outside the release path and review each registration before removing it.

Historical audit snapshot (not the current working-tree state): `codex/recovery-build-20261110`, tagged commit `8fde225e`, 593 commits ahead of local `main`, 673 ahead / 4 behind `origin/main`. Do not merge this branch into `main` as part of this work. Git records many additional worktrees, some prunable, while the build policy says one working folder/no long-lived worktrees; inventory and resolve that policy mismatch without bulk deletion.

Ubuntu typecheck/lint and Windows release/candidate pathways exercise different gates. Require fast checks on the declared trunk, Windows packaged acceptance for native and provider changes, and a live installed acceptance run before calling the demo ready. Preserve the accepted runtime identity in the published package. Record source commit, candidate hash, install receipt, runtime build ID, and live task IDs separately. Follow [`BUILD_INSTALL_FLOW.md`](../BUILD_INSTALL_FLOW.md) exactly for any later build or install.

**Acceptance:** a clean trunk commit triggers required fast gates; a Windows candidate includes its intended behavioral checks; package/install/runtime hashes match; the approved install path and rollback are unambiguous; a live demo record links back to source and candidate.

## Reference engineering pattern

Lauren Tan's public Grok Bot talks describe a foundation-first loop: constrain architecture and APIs; turn recurring corrections into lint/types/tests; give agents a reusable app driver and user-facing feature map; inspect runtime artifacts; use formal/property checks for stateful behavior; then automate more of the flow. Her reported PR numbers are not a target for M9R. The transferable part is to make the next recurrence mechanically harder and verify the actual product. See [AI Engineer talk](https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine) and [Y Combinator interview](https://www.youtube.com/watch?v=y1-9yeYLJUo).

## Expanded cross-month audit — 2026-12-11

This read-only pass reconciled current source with the retained [33-family history](STALE_STATE_SYSTEMIC_AUDIT_2026-12-08.md), [task-history report](TASK_HISTORY_BUG_REPORT_2026-11-30.md), [reliability punch list](RELIABILITY_AUDIT_PUNCHLIST_2026-11-29.md), [B3 UIA audit](B3_UIA_INTENT_SAFETY_AUDIT.md), and the December 10 implementation record. It adds evidence and order changes; it does not certify any family as closed.

### Historical evidence and what it establishes

- The 33-family history searched 695 locally reachable scoped commits from September 3 and reviewed 391 fix/regression/recovery candidate subjects. These are repair-history counts, not incident counts. Highly repeated repair classes include cursor ownership/teardown (17 changes), cursor rendering/positioning (16), stale observation/action rebase (15), app inventory/alias identity (14), window binding/launch/reuse (18), helper cleanup (8), and shared multiplayer ownership/fences (8). Release-tag ancestry proves source inclusion only, not installation or runtime use.
- The November 30 task-history report covered 455 retained tasks from October 27 through November 30. It counted 93 broker-restart/no-live-turn failures (first Oct 28, last Nov 30) and 38 tasks aged out before a provider result (Nov 14–29). These are distinct delivery/resumption classes and must remain separate in P0-B. Current restart handling records some interrupted attempts as uncertain rather than replaying them, but no safe resume/settlement proof is recorded here. The same report identified four state-lock/manual-restart incidents, recurring app/window binding failures, and multiplayer handoff stalls across T211/T233/T301/T310/T473–474/T635–639.
- December 8 task evidence T756 describes one affected task, three rejected or uncertain calls, and two calculator attempts. An omitted `7` is visible in the first tool sequence; it does not prove that Windows dropped an OS-dispatched character. The December 10 T775–T780 demo record separately proves a roughly 5m19s wait to the first Notepad write, one complete UIA read plus atomic replace, 422ms total Calculator native input dispatch, and zero Codex cursor-position events. It does not prove that line-by-line handoff was accepted or that OpenCode used screenshot-only automation.

### Additional current-source defects and status gaps

- The source changes in this continuation address the owner-workflow lifecycle findings: the 128 limit applies to active workflows; older settled bodies compact to idempotency fingerprints; handoff acknowledgments are persisted; graph cancellation/recovery includes child steps; and synthesis interruption reopens collection without discarding completed evidence. These changes remain unverified until deferred behavioral/restart acceptance. Compact fingerprints still accumulate in LocalStore, so total storage remains governed by its overall capacity policy.
- P0-E source changes now bind approval cancellation to task IDs, scope the action breaker to task attempt/resource, and keep pre-dispatch refusal separate from effect-verification failure. The shared-window board writer gate and mutation-fence lease now surface one busy class. They remain unverified until the listed cancellation, resource, and uncertainty acceptance cases pass.
- The durable step graph links initial ordered assignments and authenticated peer-task handoffs. The mutation fence protects physical dispatch; explicit task-board writer grants remain a separate collaboration policy, not a second physical lease.
- Historical T773/T777/T775 measurements establish that UIA observation and queueing dominate native input cost for those runs; they do not identify the cause of every later latency increase. Current idle-transition wake exists, so measure actual provider occupancy, pause, owner queue priority, ordered workflow blocking, and synthesis delay separately. Synthesis's 45-second deadline affects final response delivery; it is not evidence of slow desktop dispatch.
- The [reliability evidence ledger](M9R_RELIABILITY_EVIDENCE_LEDGER.md) records superseded release signing, owner routing, and extension browser findings. CI now includes the recovery branch alongside `main`.
- The reported live dropped-character issue remains unresolved. Existing fragmented-output tests prove completed Codex text survives the app-server/pill stream; they do not prove Windows input delivery. A future trace must separate model/tool text generation, MCP request serialization, native key dispatch, app effect, and displayed text before attributing the loss.

### All 33 historical families: current evidence reconciliation

“Source” means a relevant code change exists; “focused check” proves only the named path/case; “installed” means a named build/run was reported, not whole-family closure. No row below has whole-family installed acceptance. Dates are the last relevant repairs in the historical table unless the newer commit is listed. Counts are corrective changes / changes present in local release-tag ancestry, not incidents.

| # | Family | Repairs / tagged; last relevant change | Current evidence and proof still due |
|---:|---|---|---|
| 1 | Cursor ownership and teardown | 17 / 16; Dec 8 `450cd72f` | Source and focused lifecycle reaper; verify renderer restart and exact hide across process exit. |
| 2 | Cursor rendering, positioning and chatter | 16 / 14; Dec 6 `4e4c7ea9` | P0-D source and earlier focused UIA replacement check; verify pointer, keyboard, append, DPI, cancellation, and frame evidence. |
| 3 | Helper and MCP process cleanup | 8 / 8; Dec 3 `1fe9952f` | Source hardening; verify helper termination/parent replacement and cleanup during packaged restart. |
| 4 | Stale observation and action rebase | 15 / 15; Dec 8 `d8c85587` | Source and focused task-end invalidation; verify attempt boundaries, stale references, and refresh without inappropriate breaker escalation. |
| 5 | Native observation quality and geometry | 9 / 9; Nov 29 `4a151a9e` | Narrow source/check evidence; verify partial UIA, coordinate fallback, geometry invalidation, and bounded reads. |
| 6 | App inventory and alias identity | 14 / 13; Dec 8 `d8b7fd5b` | Source fallback; verify packaged/legacy apps, alias collisions, and negative-cache behavior. |
| 7 | Window binding, launch and reuse | 18 / 18; Dec 9 `c8dd2bb2` (historical last: Dec 7 `c1ffc3cf`) | Source and focused stacking fix; verify frame hosts, process replacement, competing windows, and exact binding. |
| 8 | Background launch and existing-window intent | 9 / 9; Dec 5 `7765f0b6` | Source modes; verify existing-only, open-or-reuse, and focus preservation in cold/warm runs. |
| 9 | Window claim retention and capacity | 5 / 5; Nov 4 `e419c241` | Source task-end cleanup; verify repeated turnover, retention limits, and active-claim handoff. |
| 10 | Semantic action outcome and Calculator inputs | 12 / 12; Dec 7 `c1ffc3cf` | Source/focused null-outcome codec; verify packaged actions and observed effects for stateless/stateful controls. |
| 11 | Text delivery, focus and edit semantics | 16 / 16; Nov 20 `fbbf50d2` | Source edit paths; live dropped-character issue unresolved. Verify exact-field effects through each route. |
| 12 | Input routing, foreground arbitration and pointer | 17 / 16; Nov 18 `54da22ab` | Source policy; verify physical contention, foreground activation, pointer restoration, and protected actions. |
| 13 | Save dialogs and artifact verification | 6 / 6; Dec 4 `c76751bb` | Focused source/check evidence; verify dialog ownership, durable contents, and rollback in package. |
| 14 | Program timeout and uncertain dispatch | 8 / 8; Dec 3 `b8594084` | Source/focused fencing; verify abort before, during, and after native dispatch but before acknowledgment. |
| 15 | Action evidence, effect review and false completion | 13 / 13; Dec 7 `cda35241` | P0-E scopes the breaker and excludes pre-dispatch refusals. Verify safe recovery and honest settlement. |
| 16 | Owner action requests routed as conversation | 3 / 3; Dec 10 `952d6700` (historical: Dec 7 `0592b9d0`) | Later source changes and affirmative lead-in checks; verify actual packaged transport and correct stale audit/comment wording. |
| 17 | Provider grounding, tool registration and stale instructions | 9 / 5; Nov 23 `04e86c37` | Per-task grounding/schema source checks; verify tool discovery, exact-turn authority, and stale-instruction recovery across providers. |
| 18 | Session identity, resume and reconnect | 16 / 10; Nov 6 `69502ac9` / `910c49fa` | Focused late-generation-event check; verify wrong-session refusal and positive reconnect for each provider. |
| 19 | Delivery, replay and wakeup | 20 / 17; Nov 16 `aa9e5dd5` | Prior lifecycle/wake checks; P0-B receipts need packaged submission/confirmation/active/timeout and safe restart proof. |
| 20 | Task scoping, continuation and aging | 16 / 10; Nov 30 `6a094806` | Lifecycle and lineage source checks; verify continuation, expiry, retry, and new-attempt authority across transports. |
| 21 | Pause, cancel and incomplete results | 9 / 9; Dec 3 `02869e67` | Lifecycle/A2A pause checks; descendant cancellation and unrelated approval isolation remain open. |
| 22 | A2A approval, routing and answer-back | 11 / 10; Nov 30 `9cf9bf52` | Focused pause/reopen/replay checks; verify acknowledged workflow checkpoints and same-root plain/structured peer routes. |
| 23 | Shared multiplayer ownership and fences | 8 / 8; Dec 7 `2e257c8c` | Task-end cleanup and bounded workflow source; verify one resource arbiter, grants, fairness, and uncertain settlement. |
| 24 | Local store locks, latency and integrity | 18 / 18; Dec 7 `ae9d9802` | Store/lifecycle checks; verify installed contention, crash recovery, migration, and capacity. |
| 25 | Memory, notes and file rollback | 6 / 6; Dec 7 `ae9d9802` | Narrow live-lock-owner check; durable undo and restart-safe write integrity unresolved. |
| 26 | Broker latency, watchdog and shutdown | 18 / 18; Dec 10 `763ab209` (historical: Dec 3 `7dcc2fd3`) | New shutdown diagnostics; verify overloaded-but-healthy worker, cancellation, and process exit. Latency cause ranking remains partial. |
| 27 | Managed provider failures and startup | 9 / 8; Nov 23 `04e86c37` | Reconnect/readiness source and focused checks; verify installed auth/model discovery and silent/unavailable provider paths. |
| 28 | Installer, updater and release continuity | 24 / 21; Dec 10 `76b43af0` (historical: Dec 2 `7dbd174e`) | Narrow updater failure and acceptance evidence; verify interrupted replacement, fresh signed release, and runtime provenance. |
| 29 | Pill presentation and stream state | 12 / 12; Dec 9 `bbe60704` (historical: Dec 3 `02869e67`) | Fragmented-output/startup source checks and narrow installed reboot fix; investigate native input loss separately from stream rendering. |
| 30 | Legacy browser routing and tab behavior | 10 / 8; Nov 2 `d58c3afb` | Extension route intentionally retired; verify native browser-window flow in current package and label extension acceptance historical. |
| 31 | Approval and action policy scope | 6 / 5; Nov 29 `99157e45` | P0-E scopes withdrawal to canceled task IDs. Verify exact scope while preserving authorization gates. |
| 32 | Packaging, build and SDK entrypoints | 9 / 8; Dec 10 `8fde225e` | Later packaging source; verify shipped CLI/MCP/native dependencies, signed artifact, candidate parity, and CI on declared trunk. |
| 33 | Action tool schema and ref interoperability | 5 / 5; Nov 29 `07cf4d75` | Snapshot/text schema focused checks; verify installed provider envelopes, native ref lifecycle, and remaining optional fields. |

This matrix is intentionally conservative. It identifies relevant changes and remaining evidence; it does not assert that every family is currently failing. Exact live recurrence frequency is unavailable for most rows, and no family is closed by its repair count or tagged ancestry.

### Coverage boundary

This audit is broad across retained M9R history, task reports, current source routes, workflows, and design docs, but it is not a literal proof of every executable line or every user incident. Retained runtime evidence has gaps (including missing historical event rows); task reports stop at their snapshot dates; local Git refs cannot reveal unreachable/unpublished commits; and this pass did not inspect a live installed binary or reproduce behavior. Existing `npm run check:full` evidence (3,107 passed, 1 skipped on an older dirty checkout) is not current acceptance and was not rerun, per the owner's sequencing instruction. Plan status means source-evidence state only until final checks, packaged identity, install, and live acceptance are recorded.

**Order update:** finish P0-A through P0-E source work in dependency order, with graph-backed P0-C before shared-window acceptance; then complete P1-A latency isolation, P1-B recurrence/status reconciliation, and P1-C trunk/shipping alignment. Only after the full ordered implementation is complete should the deferred test and live-acceptance phase begin. Implementation and proof requirements remain explicit in each P0/P1 section.

## Current execution record

| Item | State | Evidence / next gate |
|---|---|---|
| Audit evidence and ordered plan | Recorded | This document plus the timestamped [33-family audit](STALE_STATE_SYSTEMIC_AUDIT_2026-12-08.md). |
| P0-A message/attempt/workflow lineage | Source implemented, unverified | `ownerRequestId` now propagates from owner sends to task records and peer descendants; an existing owner workflow ID propagates through peer lineage and coordination roots. Multiple selected recipients no longer automatically create an owner workflow. Static review only; required identity/retry/window tests and live acceptance remain. |
| P0-B provider submission/active receipts | Source implemented, unverified | ACP reports submission at the adapter RPC call boundary; managed owner records submitted and authenticated-active receipts, and uses a separate confirmation watchdog. Reconcile the historical restart-loss and provider-aging families separately; static review only, and safe restart settlement/resumption remains unproven. |
| P0-C automatic coordination | Durable task-graph source implemented, unverified | Owner assignments and peer child tasks become graph steps with dependencies/resource evidence; unacknowledged handoffs retry; settled bodies compact; restart preserves reported work and retries synthesis. Confirm A→B→A, delivery retry, descendant cancellation, capacity, and restart behavior. |
| P0-D action-linked cursor presentation | Source implemented, unverified | Action timing carries action ID, target surface, route/outcome, and renderer acknowledgment. Keyboard pulses are truthful activity cues; semantic edits cue their observed edit point. Confirm native keyboard, replace, append, pointer, DPI, cancellation, and overlay restart on Windows. |
| P0-E precise safety refusals/resource waits | Source implemented, unverified | Approval withdrawals are task-ID scoped, including workflow descendants; breaker accounting tracks post-dispatch verification failures under the task attempt and physical target; busy-resource refusals expose `wait`. Verify unrelated approvals survive cancellation, stale/schema errors do not exhaust the breaker, uncertain mutations never replay, same-window writers serialize, independent windows proceed, and cancellation wakes queued work without dispatch. |
| P1-A latency causes | Source implemented, unverified | Clipboard reads/writes avoid full window refresh; writes remain unverified. Post-action UIA has a cooperative 500 ms traversal budget with explicit truncation. Queue wait reasons and workflow synthesis queue/runtime are separate timings; app resolution and action phases already have separate timings and validated reuse. A blocked individual COM call cannot be preempted. Matched cold/warm provider runs and installed latency impact remain unverified. |
| P1-B family invariants and ledger | Ledger recorded | All 33 families have owners, invariants, and regression entry points. Record exact check and installed receipts for the accepted build. |
| P1-C CI/release organization | Source implemented, unverified | Recovery branch CI triggers and stable release ancestry/version gates are in source. Verify required checks on GitHub, accepted runtime and published artifact identity, and installation through the locked flow. |

This plan is intentionally ordered. A later item must not be called done because a neighboring subsystem received a fix. Each item closes only when its own required proof is recorded.
