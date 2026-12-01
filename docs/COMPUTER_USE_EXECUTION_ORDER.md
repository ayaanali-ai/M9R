# Computer-use execution reconciliation

Date: 2026-11-28
Branch: `codex/recovery-build-20261110`

This file reconciles the current checkout before the ordered computer-use work. The
installed fallback remains `c6169a92` / `release-20261125-cursor-settle` with runtime
build `f4e4e926854998fc0938a2b967c08c054f57c6c6b949d7bfd6d99ec42de8f3f7`. The
current checkout is not the installed build. Do not promote this source to the
installed app until the locked flow in `BUILD_INSTALL_FLOW.md` and owner acceptance
are complete.

## Preserved recovery evidence

`docs/recovery/` contains a dirty-source archive, the installed-pill baseline and
portrait patch, recovered fourth-tab screenshots/assets, source archives for the
recovered preview, and notes on the dictation and installed builds. These are
recovery artifacts, not build inputs. The expanded installed/preview snapshots are
kept with copied `node_modules` ignored. Byte Canvas assets and preview code remain
parked in the working tree and are out of scope for this execution.

## Current source map

The following uncommitted source is present and must be reviewed as work in progress,
not assumed correct or release-ready:

- **Windows computer-use observation and dispatch:**
  `src/lib/native/{computer-use-contract,computer-use-mcp,cua-stage-driver,mcp-server,task-completion-contract,task-desktop-stage,task-stage-actions,task-stage-apps,task-stage-notice,windows-desktop-stage}.ts`;
  `native-input-host/src/{shell_accessibility,windows_stage}.rs`;
  focused regressions in `scripts/{cua-stage-driver,mcp-inbox,task-completion-contract,task-stage-notice}.test.ts`.
  Includes structured reads, bounded subtrees, semantic scrolling, coordinate/frame
  checks, completion/receipt changes, and app-window selection work. Review for
  overlap, stale evidence, proof of effects, and correct fallback behavior.
- **Cursor presentation:** `native-input-host/src/cursor_overlay.rs`. Source-only;
  needs event/timing/cleanup review and later bounded CPU acceptance.
- **Dictation and composer:** `overlay/src-tauri/src/{main.rs,native_dictation.rs,tauri.conf.json}`;
  `pill/src/core/{humanize,speech,transport}.ts`; `pill/src/views/composer.ts`.
  Recovery notes describe local Whisper `tiny.en-q5_1`, session-scoped interim text,
  and final-only insertion. Windows mic behavior and latency are not yet verified.
- **Pill and conversation:** `pill/src/{island/island.ts,main.ts,shells/desktop.ts,style.css,views/agent-drum.ts,views/identity.ts,views/sidebar.ts,views/views.ts}`.
  Review the actual current entry path and preserve the existing product interaction
  contract. Do not wire the parked Byte workspace preview into the shipping notch.
- **Separate reference homepage:** `src/components/reference/{ReferenceHome.tsx,ReferenceHome.module.css}`,
  `src/components/reference/DesktopBar.tsx`, and `public/reference-innerwebs/` assets.
  Keep this separate from the pill/runtime work; do not let it enter a pill-focused
  candidate by broad staging.
- **Parked Byte experiment:** `pill/src/{browser-workspace-preview.ts,browser-workspace-preview.css,views/byte-canvas.ts,views/byte-canvas.css,views/byte-samples.ts,views/byte-stage.ts,views/workspace-nav.ts}`
  and `pill/src/assets/byte-*`. `pill/src/main.ts` mounts the browser workspace only
  on a development preview path. Keep parked; do not implement it in steps 2–7.
- **Local-only scratch:** `PROGRESS_NOTES.md` is ignored by existing policy; `.vite*.log`
  files are generated logs and ignored. The durable execution order is recorded here
  and in `PROGRESS_NOTES.md`.

The minimized-window slice was committed separately as `dc9f480` (`Reuse minimized
existing app windows`). It adds opt-in minimized-window inventory, reads normal
bounds with `GetWindowPlacement`, and restores the exact selected HWND in owner
preview instead of opening a duplicate. Its focused selector regression is in source.
This does not prove broader exact-target acceptance, and no candidate build or
installation has occurred.

## Baseline and evidence limits

T645 is the owner-observed Strawberry Park / YouTube failure against installed
baseline `c6169a92`. It took about 315.5 seconds end to end, with first visible action
at 5.10 seconds. Recorded phases include 33 UIA reads / 51.02 seconds, six captures /
1.42 seconds, 70 overlapping think intervals / 308.72 seconds, 16 actions / 87.20
seconds (two volume actions errored), seven cursor-position calls / 414 ms, and 11
post-action observations / 4.39 seconds. Two stage receipts were uncertain and the
owner receipt remained uncertain. The run does not establish that captions, theater
mode, or maximum volume succeeded. See `PROGRESS_NOTES.md` section “Local trace
inspection — Strawberry Park baseline T645” for full evidence and caveats.

These are accumulated phase durations, not mutually exclusive wall-clock buckets,
and they do not measure CPU. The trace omits generated image bytes delivered,
per-process CPU/working-set deltas, UIA read purpose, target identity per operation,
and full cursor coordinates. Capture generation and image delivery must be counted
separately; do not infer CPU from operation count or duration.

## Ordered implementation (items 1–7)

Source labels: **HC** HeyClicky, **HCU** Microsoft Hybrid Computer Use, **AD** Vercel
Agent Desktop, **OA** OpenAdapt, and **M9R** our existing product requirements.
These references inform the implementation; they do not prove universal capability.

1. **Reconcile and preserve source; establish the baseline.** [M9R; informed by HC/HCU/AD/OA]
   Keep the installed release as fallback, distinguish source already present from
   missing behavior, and preserve T645 as the before-state. Defer new benchmarking
   until the integrated implementation; collect matched Windows metrics at the final
   acceptance gate.
2. **Conversation turns and work-item intent routing.** [HC + M9R]
   Route each owner message as question/guidance, new work, steer/update, status, or
   stop/cancel while retaining durable IDs and receipts for real jobs. Reuse current
   workflow/message foundations; do not add an extra model-classifier call. Verify
   recipient/target, deduplication, acknowledgements, redirects, reconnect/compaction,
   and root/child completion.
3. **Exact target and fresh evidence on Windows.** [HCU + AD + M9R]
   Complete minimized/existing-window selection, tab/window identity, snapshot-scoped
   references, mutation/frame revisions, safe refusal for stale/ambiguous targets,
   compact UIA and visual fallback, and actual-effect plus foreground verification.
   Cover multiple same-app windows, moved/minimized windows, dialogs, browser tabs,
   Electron, and canvas.
4. **Reduce unnecessary turns and screenshot cost.** [HCU + AD + M9R]
   Reuse complete fresh observations, use compact diffs and bounded subtree reads, and
   use bounded sequences where the next action is known. T648's background button
   helper generated seven per-click screenshots that were never delivered. The native
   background click path already preferred structure and the historical trace did not
   capture the fallback reason. In current source, an unrelated unlabeled control can
   trigger a second capture request after a complete native read. For the named-button
   sequence, use uniquely matching effect evidence from the same complete native
   window observation and retain the general partial-tree status. Continue past an
   already satisfied first-step condition only after fresh same-window confirmation
   and an owned-dialog check. Each dispatched step still requires its own effect.
   Return the final verified revision and effect so the caller can inspect its cached
   subtree without paying for another full observation. Cached inspection keeps the
   current task, target and revision binding. Use a bounded live subtree only when
   the cached structure cannot answer the question. Existing change summaries report
   bounded differences against the prior observation and keep action refs scoped to
   the current revision.
   Keep the `m9r_computer_program` image-delivery path as a separate acceptance item.
   Its response assembles bounded images from both observe and act. Each attachment
   maps to its call, evidence scope, available revision and byte counts. A prior-popup
   capture is associated with the input revision rather than a later target revision.
   Per-call omissions identify where the aggregate or inner budget was reached.
   Verify receipt of those images
   with a real provider session. Close the program queue on failure, exit, or
   deadline. A program action continues only when its receipt confirms dispatch
   and an observed or verified effect without an error. A refusal ends the
   program and leaves its receipt available for inspection or reconciliation.
   Record the reason and parent of observation/capture events and measure generated
   captures separately from delivered images/bytes and provider usage. Retain evidence
   needed for ambiguity, owned dialogs, visual controls, or verification. Compare
   matched tasks without regressing correctness and recovery.
   Route choice must remain capability-driven per target/action/mode; do not make one
   adapter globally mandatory. A typed refusal may justify at most one alternate
   route only when it proves zero dispatch and fresh evidence independently advertises
   that alternative for the same target. Never switch after uncertain dispatch. Owner
   focus/input changes cancel further foreground mutations while preserving target
   identity and receipts; continue only through a confirmed background-safe capability,
   otherwise pause. Keep accessibility and screenshots complementary: one structured
   read first when useful, paired or single bounded visual fallback when incomplete or
   pixel evidence is needed, and no repeated unchanged reads/captures. Acceptance must
   record image generation, delivered bytes, provider usage when available, route
   attempts/refusals, and first-action latency separately.
5. **Delivery, completion, recovery, and safe parallel work.** [M9R + HCU + AD]
   Verify solo first, one owner per conflicting edit, serialize shared focus/pointer/
   keyboard, allow independent-target concurrency, make stop/steer/blocked truthful,
   recover lost acknowledgements without replaying uncertain mutations, and confirm
   shared owner-workflow completion. Verify overlay crash and hang behavior here.
   Retain Calculator/Notepad; add browser search and
   verification, unfamiliar UI, Save As, and Paint/canvas coverage.
6. **One guarded repeat-work recipe pilot.** [OA + M9R]
   After steps 2–5 acceptance, add one opt-in versioned recipe on the existing
   broker/program, operation IDs, permissions, and receipts. Validate preconditions,
   consequential effects, final read-back, and safe stop on drift. Do not add another
   desktop runtime or per-site training.
7. **Pill and dictation, after runtime gates.** [HC + M9R]
   Complete one-surface conversation/activity, undo, stop/steer/handbacks, cursor
   entrance/cleanup, settings/model picker, and concurrency display. Verify Windows
   Whisper/composer shortcut and mic paths, quick release, repeated holds, trailing
   words, first model load, unavailable/denied input, and release-to-editable-draft
   latency. Tie feedback to real events.

## Steps 4 and 5 follow-up: latency and runtime health

T649's completed receipt verifies `127 × 43 = 5461` in the reused Calculator.
The owner receipt covered about 95 seconds. The broker spent 13.49 seconds
inside the phase labeled `launch`, even though it attached to an existing app.
The provider's seven-button call took 51.66 seconds. The trace has 16 window
accessibility reads, eight empty popup inventories (10.32 seconds of recorded
accessibility work in total), seven UIA dispatches
(2.57 seconds total), seven cursor-position calls (0.41 seconds total), and one
initial generated/delivered screenshot. The seven clicks produced no screenshots.
No alternate action route was used. T648 had nine generated captures and two
delivered images, but also included an extra no-op batch. The two runs establish
less capture work, without establishing a matched speed improvement.

The existing-window path warms the native stage host, primes cursor presentation,
claims a durable operation receipt, resolves the app, checks the live window
inventory, attaches the uniquely identified window, and settles the receipt.
Windows app discovery can run a PowerShell inventory on a cache miss. The old
trace cannot tell how much of T649's selection time was spent there. New spans distinguish these
boundaries and expose stage inspection and the approval gate within clicks.
The element approval lookup reuses the stage's verified window binding while
the click still re-inspects the window, resolves the live control, dispatches and
checks its effect. Keep pre/post UIA reads and popup checks until an equivalent
freshness and verification contract can be demonstrated.

Task receipts now union retained stage timestamps. Retired or trimmed intervals
are explicitly marked as missing or partial. Provider event gaps can include
tool execution. Use the transcript efficiency report to separate tool wall time
outside recorded stages from time with no attribution. These fields never
imply that provider reasoning was measured.

The cursor helper also logged a 2-second readiness deadline firing 8.76 seconds
after spawn at 01:15 Central. The replacement reported ready 551 ms after its
spawn. This preceded T649 by more than four minutes and does not explain the
Calculator timings or the reported overlay hangs. The new helper logs separate
timeout overshoot from spawn-to-timeout elapsed time and split slow stage-helper
requests into queue, start acknowledgement and response intervals. Broker health records
share the existing presence poll and retain throttled broker CPU/RSS, poll gaps,
the last pill PID, heartbeat freshness and the Tauri main-thread pulse. The
main-thread pulse is a liveness check, not a test that WebView painted a frame.
No matching Windows hang dump was accessible for this run.

For the integrated Windows acceptance pass, follow the locked build and install
flow and record the installed build ID, owner receipt, provider transcript timing,
broker and cursor logs, and the existing bounded process sampler output. Use
matched cold and warm Calculator runs with the same visible/minimized state and
the same provider/model. Verify the same window, complete result, no duplicate
dispatch, screen-image counts, and stage coverage. Then verify the existing
Notepad, popup, Paint and browser cases and the separate composed-program image
delivery check. If the overlay becomes unresponsive, preserve the timestamp,
heartbeat, main-thread pulse, process state, broker poll gap and available
Windows Application/WER evidence before restarting. Treat unexplained hangs,
missing runtime identity or unverified effects as incomplete acceptance.

## Explicitly deferred

The owner accepted deferring item 8 and related capabilities until later: memory
research, integrations/Google Workspace, cross-machine replies, proactive routines,
Byte Canvas, onboarding, and desktop account work. None is part of steps 2–7.

## Validation and release boundary

Do not rebuild or run the full suite for each micro-change. Add focused regressions as
implementation lands, then perform the integrated typecheck, aggregate suite, source
pill build, tagged candidate, artifact/runtime verification, and one owner-dispatched
acceptance pass using the required Windows task/resource measurements. Follow
`BUILD_INSTALL_FLOW.md`; only claim a stage complete when its evidence exists. The
T645 before-state is the baseline; do not run repeated live trials before an
instrumented combined build is ready.

## Implementation checkpoints — 2026-11-28

Source slices 2–7 were committed in sequence on `codex/recovery-build-20261110`:

| Item | Commit | Source-level checkpoint |
| --- | --- | --- |
| 1. Reconcile/preserve | `09619bc4` | Installed fallback and recovery archives recorded; no build/install. |
| 2. Conversation/work routing | `f3c62001` | 99 focused owner/bridge/MCP cases passed. |
| 3. Exact target/fresh evidence | `5cfddd89`, `144cab4d` | 214 focused CUA/MCP/Windows/selector/program cases plus 4 selection regressions; corrected notice assertions passed 2/2. |
| 4. Observation/image/resource cost | `da1371f0` | 48 focused cases and scoped native TypeScript passed; sampler plumbing was checked for three Windows sample points. |
| 5. Completion/recovery/parallel safety | `00a3885e` | Scoped native TypeScript passed; focused safety cases cover uncertainty fences, overlapping physical input, and owner branch completion. The first combined focused run had one stale item-3 notice assertion, fixed and checked separately. |
| 6. Repeat-work recipe | `bc58b7c8` | Recipe fixtures passed 3/3; program/execution profile passed 31/31 before the final HWND regression; scoped native TypeScript passed. Live pilot pending. |
| 7. Pill/local dictation | `36c7598c` | Focused suite passed 76/76; pill and native TypeScript passed; rustfmt parsed the changed Rust files. The final clean-tree aggregate suite also passed the pill-state suite after preview work was isolated. |

All of these are source-level checks, not live acceptance. The item 4 sampler is
opt-in and reports process CPU-time/working-set deltas plus optional system CPU;
T645 still has no historical CPU samples. Item 6 is opt-in and only runs for a
matching owner-authored recipe request. Actual Windows app selection, browser
tab/popup behavior, real microphone/shortcut behavior, recipe operation, and a
matched performance comparison against T645 remain pending the integrated owner
acceptance pass.

The checkout still contains unrelated, uncommitted browser-preview, Byte,
reference-homepage, and attachment experiments. Preserve them outside the
candidate source during the locked clean-tree build; do not silently include or
delete them.

For the final Windows pass, start `scripts/measure-computer-use-resources.ps1`
just before dispatching the owner task. Set `-DurationSeconds` to cover the run
and use `-AdditionalProcessName` to add the exact provider and target process
names. The defaults sample M9R processes once per second. The sampler accepts
500–5000 ms intervals and 1–900 seconds. It lengthens the interval when needed
to stay within 300 samples and tracks at most 256 process generations. CPU time
is the delta between Windows cumulative samples for the same PID and start time.
Working-set delta uses the first and last sample, and peak is the largest sampled
working set. A process seen only once has no delta. `-IncludeSystemCpu` adds
optional utilization context from `GetSystemTimes`. Its value is `null` when
unavailable. On hosts with more than 64 logical processors, Windows may return
only the sampler's processor group. The JSON contains only process and resource metrics.

Use the task log’s `window-capture` and `post-action-observation` image counters
for generated PNGs, and `image-delivery` for MCP attachments. Each reports count,
decoded bytes, base64 payload bytes, and omissions where applicable. Use the
separate provider usage record for available token and cost counters. T645 did
not record these measurements, so historical deltas are unavailable.

In the integrated pass, compare a background button sequence against T648 and
check the first-step skip, effect receipts, same-window binding, final revision
reuse and any capture-fallback reasons. Confirm that an owned dialog or incomplete
effect prevents automatic continuation and still supplies evidence when available.
Exercise a program with both observe and act images. Match actual provider
attachments to the MCP evidence indices and compare omission, generated capture
and delivery totals separately from provider usage. Record missing provider
counters as unavailable.

Run the Windows scenarios solo before overlapping sessions. Retain the
Calculator-to-Notepad transfer and compare the independently calculated value,
the Calculator display, and the saved note. For the browser, use an existing
Chrome or Edge window, search, open the exact requested result, and verify the
title and source evidence on the destination. Include an unfamiliar UI control
and confirm its visible effect. In an owned Save As dialog, verify the chosen
filename, then reopen the exact path and inspect its content. In Paint, verify
the actual drawing in the reopened file. In the overlap check, let two agents
work in independent windows, then attempt a conflicting edit and a shared
pointer or keyboard action. Check task and operation receipts after stopping or
redirecting one agent. The shared request closes after every owner-addressed
branch reports completion. Preserve uncertainty until a fresh scoped observation
supports the next action.

The recipe pilot uses the existing `m9r_computer_program` tool. Select one
English Windows Calculator window in background mode and prepare its display
with the left operand and no pending operation. Send an explicit owner message
such as `@codex Run recipe calculator-multiply-v1 for 127 × 43`. A matching
`recipe` argument runs the versioned sequence with stable operation IDs, read-back
after each input, and a final check of the displayed product. The pilot stops if
the window, control, display, or receipt cannot be verified. Compare it with the
ordinary Calculator path during the integrated Windows acceptance run.

## Integrated candidate checkpoint — 2026-11-28

The ordered source work is committed through `cf46e2aa` on the designated branch.
Unrelated browser-preview, Byte, homepage, and attachment experiments are safely
preserved in `stash@{0}`; the candidate source tree is clean.

`npm run build:candidate` completed successfully for candidate
`2026-11-29T00-01-08-454Z-cf46e2aa` after the sandbox denied loopback connections
for the first test attempt. The permitted rerun passed the full typecheck and
aggregate behavioral gate, built the CLI, engine, native input host, pill, and
Tauri overlay from source, and verified the runtime/artifact manifest, pill hash,
package checksum, and clean source commit. Candidate runtime build ID is
`6f134c7f9edcd6496bd7d0a47d7cdcf357111d72d4d33970a499140d7e97592f`; package
SHA-256 is `546236294c2193b2fea7e710f422b9f238511ea02fdeb6f1ef1a308f6e549f61`.
Separately, `cargo test --manifest-path native-input-host/Cargo.toml` passed all
51 unit tests, including cursor movement and cleanup coverage.

This is still a local candidate, not a stable/public release. After the owner
requested installation for testing, local tag
`release-20261128-computer-use-order-v1` was created on the exact source commit
in the candidate receipt, and the normal consent-driven local-candidate installer
completed. It installed to `%USERPROFILE%\.m9r\bin`, registered the managed
broker and sign-in startup entry, and launched the desktop pill. The installed
pill SHA-256 matches the candidate (`aa9129c477a5482d9230342a7966d36f9345e6057ea6e7697c3ef1f9af4455b3`);
the installed runtime reports the candidate build ID and source commit. The
installer reports the broker running and the pill startup record is `running`.

The integrated Windows owner acceptance pass above remains open: visually verify
the notch, existing/minimized browser selection, live browser verification and
unfamiliar controls, mic permissions/shortcut/quick release/trailing words/first
model load/draft latency, the Calculator recipe, Save As and Paint reopen checks,
conflicting and independent parallel work, and matched resource measurements
against T645. These tests happen against the installed local candidate before any
stable/public promotion. The computer-use UI helper could not initialize in this
session, so no screenshot-based visual confirmation is claimed here.
