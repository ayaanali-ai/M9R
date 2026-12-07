# B3 UI Automation, batching, and intent audit

This note records the source-level B3 changes and the limits of what the automated gates prove.

## UI Automation calls

- `desktop_structure` and `window_structure` create one `IUIAutomationCacheRequest` and enumerate with `*BuildCache` tree-walker calls. Their bulk serializers (`walk_desktop_elements` and `walk_window_element`) use `Cached*` properties and cached patterns.
- The two depth-limit child checks now call `GetFirstChildElementBuildCache`, so even the truncation check uses the same cache request.
- `cached_scroll_state` reads scroll values through a cached pattern. The `uia-cache-contract.test.ts` test guards these bulk paths against `Current*` property reads.
- Remaining `Current*` calls are confined to live target/action paths: point hit-testing (`control_at_point`), fresh value/activation/scroll operations (`invoke_window_element`, `scroll_pattern_state`), and caret/appended-text geometry (`editor_caret_point`, `appended_text_point`, `text_range_point`). Those reads need to reflect the live target immediately around an action; converting them to an older cache would weaken dispatch and verification checks.

## Coordinates and batched actions

- The desktop-stage suite already exercises capture-size to target-window reprojection, cross-window drag identity, and stale-HWND refusal. B3 does not relax those guards.
- The exact named-button background sequence is bounded to 1–16 steps. It still requires one fresh exact target revision per dispatched action, stops on uncertainty, and now returns each step's revision and AX change summary.
- Existing semantic action responses omit screenshots by default. They retain pixels for explicit requests, point actions, errors, or incomplete-structure recovery evidence.

## Intent and trust boundary

- `universal-intent-resolver.ts` no longer infers a channel or action from task wording and no longer supplies a route plan. It only extracts narrow safety constraints and echoes a supplied observed-target hint; the model chooses the computer-use channel.
- Computer observations mark their structure, controls, titles, OCR-visible text, and pixels as untrusted data with no instruction authority. Page text is also separately labeled in the web-UI prompt path.
- Before a semantic click on a commit-like control, the broker checks the human owner's assigned task text. A model-supplied `allowSubmit: true` cannot override that independent check. Prompt-injection fixtures cover submit, send, publish, purchase, payment, deletion, and transfer labels, plus explicit owner authorization.

## `selectionPath` resolution

The previous punch-list wording was ambiguous: the only identifier was a pure helper in `provider-model-selection-store.ts` that derived the on-disk filename for the user's provider model/effort preference. It was not mutable task/window-selection state. The helper is now named `selectionFilePath` to describe its purpose. Active provider state remains owner-process memory; the selected model/effort preference remains durably stored so it survives restart. This resolves the wording without silently resetting the user's chosen model.

## Exit-gate evidence still required

Automated tests can establish the source contracts above, but cannot establish on-machine UIA p95, Calculator/Notepad/Chrome latency/token reduction, or a native prompt-injection rate across provider runs. Those require task receipts from the installed runtime. No numeric improvement is claimed without those measurements.

## Owner acceptance run — T665 Calculator (2026-12-01)

The owner reports that `127 × 43` completed successfully on the installed
candidate `187ab0dcfc87610a0956ad20650f259711ef11fd5c6259b74935140f214c955f`.
The local broker trace spans 67.9 seconds from its first T665 request to its
last recorded broker return; this is a lower bound on end-to-end task time,
not a full user-send-to-completion measurement. It records 7 input dispatches,
22 accessibility reads (399 ms mean, 1,010 ms max), and 7 cursor-position
events. These readings miss B3's <80 ms p95 target. The stage timing slice
does not provide a reliable screenshot count, so screenshot usage remains
unknown for this run. Treat T665 as a successful result with a latency/read
baseline, not as B3 acceptance.

### m9r_computer_observe failure-rate finding — 2026-12-02

Counting every `m9r_computer_observe` call logged in `mcp-calls.log` across
every task since the last reinstall: **32 of 79 calls (40%) returned
`outcome: "tool-error"`.** Two distinct failure shapes, both reproducible
across multiple tasks and days (T656, T659, T663, T671, T672):

1. **Fast-fail (~12-800ms, ~107-108 byte error).** No corresponding
   `/web/stage/prepare` entry appears in `broker.log` for these calls at all,
   meaning the throw happens before or very early inside
   `observeDesktop()`/`prepare()` in `task-desktop-stage.ts` — most often the
   very next tool call after `m9r_stage_app`, suggesting a race between the
   stage finishing its own launch/attach bookkeeping and the immediate
   follow-up `observe` call. The model always retries ~4 seconds later and
   succeeds, so it is self-healing but burns a tool call, a retry round
   trip, and provider latency on every occurrence.
2. **Slow-fail (~2.2s, ~160 byte error).** Here the broker's own
   `/web/stage/prepare` and `/web/stage/action` sub-calls both logged
   `outcome: "ok"` with normal timings, so the throw happens *after* a
   successful round trip, inside `computer-use-mcp.ts`'s own post-processing
   in `observeDesktop()` (the actionable-leaves/structure-completeness
   logic past the point this audit read to). Not yet root-caused.

This was not previously measured anywhere in this file's acceptance runs
(T665/T666/T667/T670/T671 above record UIA read latency and screenshot
counts, not MCP-level tool-error outcomes). A 40% observe failure rate is a
concrete, measured instance of the exit-gate's latency/reduction targets
being missed, not just "not yet proven" — it is actively costing extra
round trips on top of the already-missed `<80ms` p95. Recommend this be the
first thing revisited when B3 work resumes.

### Cross-phase acceptance matrix — owner direction, 2026-12-01

For applicable app tasks, test three starting states: (1) target window already
open and visible, (2) target window already open but minimized, and (3) no
target window open so the agent must launch it. Record each starting state,
actual HWND/app selected, first-action and completion times, action/read/capture
counts, result verification, and any hang or recovery. The earlier T665 trace
does not establish which starting state applied.

### Owner acceptance run — T666 minimized Calculator (2026-12-01)

The owner reports this run started with Calculator already open and minimized,
and that the task completed in roughly the same time as T665. The broker trace
measures 72.4 seconds from first T666 broker request to final recorded broker
return (again, a lower bound on end-to-end time). It records 7 input
dispatches, 25 accessibility reads (430 ms mean, 941 ms max), and 7
cursor-position events. Compared with T665, the broker-observed span is 4.5
seconds longer and there are 3 more accessibility reads. This is no measured
latency improvement. The trace records registered-window and visual-evidence
inspection, but does not persist the target HWND or whether that HWND was
minimized at selection time, so minimized-window attachment is owner-reported
and not independently proven by this receipt.

### Owner acceptance run — T667 visible Calculator (2026-12-01)

The owner reports this run used an already-open, visible Calculator and took
about 62 seconds. The broker trace spans 59.9 seconds from first T667 request
to final broker return, consistent with that estimate but still only a
broker-side span. It records 7 input dispatches, 22 accessibility reads (455
ms mean, 1,157 ms max), and 7 cursor-position events. This is 8.0 seconds
shorter than T665 and 12.5 seconds shorter than T666, while retaining the
same seven input dispatches and the same accessibility-read count as T665;
the mean read time is higher than both prior runs. The trace therefore shows
a faster overall run but no reduction in observation count or UIA read cost.
The final `/web/mcp/store` return occurred 6.65 seconds after the last
Calculator input dispatch, matching the owner's note about task finalization
after the calculation. Screenshot count remains unavailable in this trace.

For Phase B5 multiplayer acceptance, include agents collaborating on the same
window/tab as well as independent surfaces. Permit parallel planning and
non-mutating analysis on a shared surface; coordinate mutations through the
surface lease, then verify no focus steals, duplicate/conflicting actions, or
cross-agent stop failures.

### Remaining B3 source closeout — 2026-12-01

- Batched button-effect verification now makes at most one bounded follow-up
  UIA structure read after the action's returned fresh observation. The fresh
  read is checked immediately for the requested effect; it no longer waits for
  a later poll iteration to recognize success. This reduces redundant full-tree
  reads without removing the screenshot fallback or weakening revision/window
  identity checks.
- The legacy `m9r_stage_action` response now records a distinct
  `image-delivery` stage event for images actually returned to the provider,
  including count and encoded/decoded byte totals. This closes the telemetry
  hole where stage captures could be returned as MCP image blocks but omitted
  from delivered-image accounting.
- Regression coverage asserts the bounded structure-read count and validates
  legacy stage-action image-delivery accounting.
- Verification: focused computer-execution/MCP tests 84/84; `npm run
  check:native` typecheck clean and 470/470 tests; `npm run
  test:desktop-stage` 203/203.

These source changes do not, by themselves, satisfy the B3 installed-runtime
exit gate. The remaining gates are measured against the installed candidate:
UIA p95 below 80 ms, at least 50% wall-time and token reduction on the defined
Calculator/Notepad/Chrome comparisons, and provider-run injection fixtures.
The next integrated acceptance pass must record the installed build identity,
task timing, route/action/read/capture/image-delivery counts, and outcome. Do not
claim an improvement where provider token counters or an equivalent source of
truth are unavailable.

### T670 integrated Calculator + Notepad evidence and follow-up source fixes — 2026-12-01

The owner reports the installed candidate completed the multi-app task. The
receipt identifies build `742f85fa171bdd1431a19aa60ab0df27a667de774e18d2db7e18a12d59d41e7e`.
Task creation to completion was 162.3 seconds; first input dispatch began 53.0
seconds after task creation. The task returned the verified Calculator result
5,461, though the 400-character retained result summary cut off the Notepad
portion. There were 19 provider-event gaps totaling 155.4 seconds (largest
18.4 seconds), 22 window-scoped UIA reads (406 ms mean, 680 ms p95), 13 action
operations, two app-stage calls, and two launches totaling 21.2 seconds.

The task generated 12 captures (~1.10 MB decoded) but delivered zero image
blocks to the provider. This exposed a source-level mismatch: semantic click,
replace, and scroll dispatches had not set `captureOnSuccess: false` for the
owner-preview route, so the native stage captured pixels which the semantic
MCP adapter then omitted. The default is now explicitly structure-first;
explicit screenshot requests, incomplete-structure recovery, and visual-only
actions retain their existing pixel fallback. `m9r_stage_app` now returns a
bounded app-selection receipt rather than serializing its native screenshot as
hundreds of KB of base64 text; it directs the agent to one fresh observation.
The retained task result cap is now 2,000 characters while automatic agent
context injection remains independently capped. Route refusal text now names
the incompatible background-mode case and explicitly prevents blind retries;
MCP failure telemetry records only safe action kind and requested mode labels.
The optional program tool now recommends batching deterministic, grounded short
sequences without forcing that route for ambiguous or judgment-heavy work.

These fixes address avoidable local capture/payload/retry costs. They do not
prove that T670's 155.4 seconds of provider-event gaps or 680 ms UIA p95 are
resolved; those remain runtime acceptance measurements, and provider latency
is not fully controlled by M9R. Re-run the same integrated task on the rebuilt
installed candidate before claiming an end-to-end improvement.

### T671 installed Calculator + Notepad follow-up — 2026-12-01

The owner reports the task took roughly 2–3 minutes. The receipt completed in
189.4 seconds on runtime build
`dc7bd8e37931f89ebc5632104149786e516b6af99af010f641fa9719d70c0618`.
Calculator displayed `5,461`; the agent found the exact requested text already
in Notepad's unsaved tab, reused it, and did not create a duplicate. This is a
successful state-reuse result.

The trace also reproduced a source-level routing gap: the agent requested
background launch for both apps even though the owner did not ask to avoid
focus. Background launch is attach-only, so Calculator's first attempt spent
23.2 seconds resolving/matching before refusing; Notepad repeated the pattern
for 10.3 seconds. The task guidance said owner-preview was the normal mode, but
`resolveTaskStageMode` only overrode the agent's preference when the goal
explicitly required an existing window. Ordinary app tasks therefore still
trusted a model-selected background route. The broker now keeps successful
background attachment when an exact existing target is available. If a
background launch proves there is no matching window, it releases the
pre-dispatch claim and retries once in owner-preview inside the same broker
call, unless the owner's task requires an existing instance or explicitly
forbids activation. Tests cover those boundaries.

The task still does not close B3's runtime gates: it recorded 28 UIA reads
(12.55 seconds total; about 448 ms mean, so the `<80 ms` p95 gate is not met),
10 action operations, 2 local captures, and zero image blocks delivered to the
provider. Sixteen provider-tool-event gaps totaled 182.3 seconds; this metric
is a wall-clock interval around provider tool events, not a direct measure of
model reasoning. The source routing fix has only focused test evidence so far;
it requires a fresh installed run to prove it removes the extra provider retry.
Latency/token reduction and provider-run safety fixtures remain open. Do not
mark B3 complete based on this source fix or T671's successful result.
