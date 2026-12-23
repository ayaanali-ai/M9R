# M9R engineering build order

Temporary project tracker for the approved 00–14 plan. Read with [HANDOFF.md](HANDOFF.md) before work. Update the row, evidence and next action after each pass. Remove this file and its handoff link only after final acceptance. Keep release history and test evidence.
**Current position** — [8G scorecard](.workcache/cut8g/evidence.md) and [playback review](.workcache/cut8g/Review%208G.html) cover the original huddle and replay. 8G.1 on 1222f8d3 reached all three physical outcomes. The early YouTube receipt is covered by a local replay. Keep fresh installed confirmation open for demo acceptance.
**Completion rule** — Record source checks, installed identity and live scenario outcomes separately. A green test run or health response alone cannot close a live scenario. The end goal is one hour of independent and collaborative desktop work in a call with no silent failures, duplicated actions or unwanted conversations.

## Cut 8 build order

**First milestone** — Hear Claude and Codex reason together while OpenCode keeps working. Interrupt them, correct one fact, move to typing and hang up. The right person should answer once, the correction should stick and the authorized work should finish. Prove this with the current visuals before investing in character polish.

This is the execution order for Stage 6B. The [00–14 roadmap](#original-0014-roadmap) retains earlier evidence and wider acceptance goals. Cut 8 letters identify checkpoints, each made of separately tested changes.

### 8.0 · Capture the baseline

- [x] **Trace one exchange.** T1127 → T1128. Scribe reported 73 ms. Routing to Claude’s queued reply took 12,777 ms. Codex’s acknowledgement queued 2,949 ms after Claude’s playback release. Connection request, mic readiness, speech end, provider start, first safe phrase, first audio, display and actual cutoff times remain unknown.
- [x] **Choose a repeatable conversation.** Give Claude and Codex different parts of a release checklist. Ask if the release is ready. Include a blocker known to only one agent. Let OpenCode edit a disposable note. Both orders in the isolated bridge fixture started only one provider before the first reply. Repeat with real providers in 8D and 8G.
- [x] **Capture the visual failure.** A native caption reproduced the screenshot gradient within two RGB levels on 1,020 samples. Style changes restored the caption. Removing the hover clip during activation changes still exposed frame paint after the first fix.

### 8A · Fix the Notch boundary

- [x] **First failing test.** [WebView hover and transport](scripts/notch-controls.test.mjs#L10) and [native shoulders](overlay/src-tauri/src/main.rs#L2233) reproduced the false hits. The same expanded geometry now reaches the renderer and GDI.
- [x] Derive interactive geometry from the visible shape at the current scale. Suppress native caption painting on the frameless Notch only. Refresh the origin on move and scale events.
- [ ] WebView2 dev probe passed 150/150 samples each for pixels, Win32, UIA and styles at 1×, 1.25× and 1.5× simulated scale. It exercised focusability, activation messages, glow, resize boundaries and collapse. Negative monitor coordinates passed in Rust. Still verify a physical mixed-DPI display transfer and an actual resize drag on the installed app.

### 8B · Separate the call from the work

- [x] [Solo and huddle](scripts/voice.test.ts#L576) both keep the task before and after receipt. A duplicate result and a late text fragment produce one silent result. Explicit Stop still cancels exactly once.
- [x] [Call teardown](pill/src/core/live-call.ts#L387) releases playback, mic and pending audio. [The floor](src/lib/native/voice-floor.ts#L74) separates owner controls from speech. [Emergency pause](scripts/web-ui-bridge.test.ts#L616) clears the detached target and denies pending approvals.
- [x] [Active desktop routing](src/lib/native/web-ui-bridge.ts#L1352) sends a named question to the addressed teammate. Voice, typed, split and prefixed forms, ambient speech, local reflex, correction and Stop passed.
- [x] [Managed-owner proof](scripts/managed-provider-owner-queue.test.ts#L333) held one task while Codex answered in a reply-only session. Claude returned one result after hang-up. [Call test](scripts/voice.test.ts#L534) rejected stale audio, room frames and disconnects. Providers and devices were simulated. Installed proof follows 8D.

### 8C · Make concurrent conversation work in the Notch

1. [x] **Shared context.** Reuse [existing reply and supersession IDs](src/lib/native/mcp-server.ts#L1073), the [workspace board](src/lib/native/workspace-board.ts#L15) and owner thread. Project the current topic, open questions, decisions, corrections and evidence into bounded context. Keep task-scoped threads distinct. Carry context across speech and typing.
2. [x] **Parallel preparation.** Give eligible peers the owner's request and committed public contributions early. They can prepare independent answers while another agent speaks. Share no private drafts. Never create work, operate tools or grant permission from speculative speech. Preserve one active provider turn per occupied session. A busy agent can respond at a safe checkpoint.
3. [x] **Choose who contributes.** Prioritize the user, then direct questions, material corrections and new verified findings. Silence is valid. Keep one audible speaker and one ready audio successor. Recheck relevance, membership and the latest correction before speaking. Drop stale or duplicate replies on interruption, supersession or a solved question.
4. [x] **Bound the discussion.** Use explicit reply relationships, progress and a finite time/turn budget. End on resolution, no new contribution, user yield or exhaustion. Preserve duplicate protection and stop controls. Never force a roster rotation, scripted acknowledgement or agreement. A teammate cannot impersonate another.
5. [x] **Prove overlap.** Hold both provider replies until both have started, then release them in either order. Verify one speaker at a time. In a separate run, let Claude ask Codex a follow-up without owner relay. Inject a correction, replay a message and time out a peer. Assert no repeated action, unsolicited reply or stuck floor. Repeat as typed messages.

[Overlap in both orders](scripts/managed-provider-owner-queue.test.ts#L289), [busy teammate](scripts/managed-provider-owner-queue.test.ts#L249), [barge-in, corrections and direct questions](scripts/voice.test.ts#L430) passed with isolated connections. The [test record](.workcache/cut8c/evidence.md) covers 17 new cases. Real conversational quality and audible timing remain open for 8D.

### 8D · Make speech and text arrive together

1. [x] **Delivery.** Preserve [speaker attribution](src/lib/native/conversation-reply.ts#L131). Stream only safe, stable phrases. For final-only providers wait for validated output. During calls reveal speech in the existing Notch against playback. Typed replies stay immediate. Keep full results accessible even after an interruption or audio failure.
2. [ ] **Interruption.** Duck and flush locally on VAD. Invalidate old synthesis, queued audio, stale captions and prepared replies together. Preserve the heard prefix. Resume the correct owner request through the existing ambient, reflex or steering routes. Measure the last audible sample.
3. [x] **Connection.** Parallelize required setup after call initiation. Move optional fallback warmups off the critical path. Play soft ringback only during real connection delay. Stop on ready, failure or hang-up. Start the timer at readiness. Remove per-reply chimes. Do not capture mic audio before consent.
4. [ ] **Voices.** Keep stable Claude, Codex and OpenCode identities. Compare expressive ElevenLabs v4 Turbo with the existing Flash path under real account and token constraints. Retain distinct offline voices. On failure, avoid repeating played words or swapping speakers. Test missing key, mid-stream loss, device loss and recovery.

[Playback, barge-in, reconnection and stream loss](scripts/voice.test.ts#L355) passed in controlled tests. Keep interruption and voice acceptance open for measured output and account checks.

**First installed conversation proof after 8D** — Use real BYOS sessions and the existing Notch for five minutes. Ask two teammates to assess the same decision independently while the third edits a disposable document. Give one a new fact, interrupt the answer, correct it in text and ask about it after several turns. End the call during the edit. Verify preparation overlapped, the correction displaced stale replies, silence followed resolution, and the edit finished once. Record the actual words heard and displayed using consented test material. A scripted desktop run alone cannot pass this checkpoint.

**8D.1** — [Debrief](HANDOFF.md#8d-manual-huddle-debrief--2026-12-22--0c10089d). The [installed huddle](.workcache/cut8d1/evidence.md) on b204b649 verified the ring, interruption, corrected build recall, both reviewers during work and completion after hang-up. The subsequent Notch fix was tested by local replay. Check for unsupported assumptions and repeated replies again in 8G. [Auditions and actual playback](.workcache/cut8d1/Listen.html). Character UI starts in 8E.

### 8E · Build one real-time character, then the cast

- [x] Make one full-body 3D character from the original M9R reference. Validate the translucent surface, glowing eyes, small visible sculpted mouth and silhouette in portrait and face crops before adapting the rig to the other two agents. Use Visi as a gesture reference only.
- [x] Reuse the [60 Hz speaker-tagged worklet](pill/src/core/mic-worklet.js#L19) and [existing jaw and gaze signals](pill/src/views/call-characters.ts#L33). Add blink, breath, listening, thinking, interruption, work and completion. Use alignment where available. Apply gentle, staggered glances toward a sustained speaker and respect reduced motion.
- [x] Verify one identity per face, voice and task through rapid handoffs. Measure three characters in WebView2. Keep audio independent of rendering and recover from lost graphics context. Enable Gemini and Hermes only after artwork and distinct voice profiles are assigned.

**Development checkpoint** — [Replay the cast offline](.workcache/cut8e/Meet%20the%20team.html) or [watch the recording](.workcache/cut8e/M9R-8E.mp4). Claude, Codex and OpenCode share one WebGL2 rig. The fourth palette remains unassigned. The isolated portrait run averaged 60.01 Hz. The production call still uses the in-composer row. Test the installed layouts in 8G.

### 8F · Ship two call views

- [x] **Focus** shows one full character with other participants as tappable faces. Manual focus stays pinned. Resize snaps to small, regular or large, approximately 188 × 320, 272 × 470 and 412 × 708 logical pixels. Keep speaker, mic and hang-up icons reachable at every size.
- [x] **Compact** shows animated faces, speaker, elapsed time, mute and hang-up. A labeled, keyboard-accessible top-right button switches views in one action. Keep conversation history in the Notch. Remove the duplicate in-composer cast once the new surface works. No vertical panel.
- [x] Mic mute disables capture. Speaker mute silences playback and keeps text visible. A muted or disconnected speaker must never strand the room waiting for an audio acknowledgement. Pinning a face changes the view only. Recipient selection still belongs to the owner.
- [x] **Placement** uses a tightly bounded call surface sharing the existing session. Snap the group to the nearest of four monitor work-area corners on release. Retain size, corner and mode. Handle taskbar, Notch collisions, DPI and monitor removal. No edge centers or free resting positions.
- [x] Repeat 8A hit tests beside both views and between visible controls. Verify that moving, focusing, muting, collapsing the Notch and toggling modes never creates another mic, audio stream or provider turn.

**Development checkpoint** — [Try the call card offline](.workcache/cut8f/Try%20the%20call%20card.html). Drag the character to move the card. Click or drag the lower grip for Small, Regular or Large. Use the top-right button to switch views and tap a face to pin it. With a card button focused, Alt + an arrow key moves to the corresponding side. [Development evidence](.workcache/cut8f/evidence.md) covers the isolated call and native hit tests. Physical multi-display removal and installed acceptance remain for 8G.

### 8G · Installed acceptance

**December 22 checkpoint** — One live huddle with synthetic input and M9R-only capture lasted 300,214 ms. All three agents worked concurrently for 25.4 s. The card ran at 59.97 fps with zero wrong-speaker jaw frames. Fresh responses took 4.94 s median, and two prepared handoffs took 179 and 230 ms. Notch exposed four routing trailers. Local replay completed the hour with zero graphics losses or stale jaws. No further paid calls.

**Next** — The watchdog and trailer regressions have source coverage. Continue with [the demo build order](#8i-to-8j--demo-build-order). Keep silent-provider recovery intact. Physical sleep/wake remains deferred.

- [ ] Repeat 8D with visuals. Run real Codex on standard Chrome for YouTube latest and theater mode, Claude on Edge for an HN headline and verified scroll, and OpenCode on disposable Notepad text for three lines and replacement. Require 3/3 independently verified outcomes, correct speaker/task identity, zero physical pointer moves, false success, duplicate actions or transparent hit interceptions.
- [ ] Compare cold and warm solo and group calls. Report sample sizes, p50/p95 and worst cases. Separate provider generation, synthesis, playback and rendering. Check [feature proofs](scripts/feature-map.json), muted and offline operation, loss of one provider, explicit stop, sleep/wake and a one-hour mixed conversation/work soak.

| Proposed measurement | Target |
|---|---|
| Click to visible call UI / warm group ready | ≤100 ms / <1 s |
| VAD detection to last audible sample / local reflex dispatch | Each <100 ms |
| Mouth timing / first Notch text relative to audio | Within 50 ms / 100 ms |
| Prepared speaker handoff | Aim for 150–500 ms without inserting delays. Report unprepared waits separately. |
| Visible character motion | 60 fps target. Record frame intervals and dropped frames under load. |
| Hang-up, permissions and routing | Zero work cancellations on hang-up, unauthorized actions, stale audio or misattributed replies |

### 8G.1 and 8H · Installed checkpoints

The owner confirmed that real microphone input works. [T1152–T1160 follow-up](HANDOFF.md#solo-claude-follow-up--t1152t1160) exposed speech delays, long gaps between tools and a timeout during redirection. [8H at e98554e1](HANDOFF.md#8h--execution-and-feedback) passed CI and installation. The last live multiplayer timing sample predates 8H.

- [ ] **8G.1 · Reliability.** The second installed run reached 3/3 physical outcomes. T1167 reported success during a pre-roll. Its verifier now rejects that recorded case. Confirm all three receipts in an unedited installed run. [Checkpoint](HANDOFF.md#8g1--second-installed-huddle-and-pre-roll-regression).
- [ ] **8H · Execution speed.** Both real text fixtures passed exact readback under 500 ms. Local tests cover the two-second speech budget, a busy speaker, joined utterance timings and the verified video shortcut. Measure the final build with real provider, playback and desktop events on the same utterance before demo sign-off.
### 8I to 8J · Demo build order

The demo runs on the owner's Windows PC with standard signed-in browsers and real subscriptions. Fresh-PC installation and broader hardware qualification stay on the release roadmap. The timings below are proposed targets. Use the same machine, comparable load, separate cold and warm results, and report sample counts, median, p95 and worst case. Obtain a new allowance before paid tests.

| Order | Build | What proves it works |
|---|---|---|
| 8I.0 | Measure the installed 8H path. Join last voiced frame, transcript commit, routing, queue, provider start or reuse, first useful clause, first tool, input, verified effect, caption and audio. | Compare the same question with an idle peer, a working peer and all three busy. Attribute delay to the exact stage. Record physical output separately from buffer scheduling. Retest ad versus main-video evidence and the single Send approval with a disposable unsent draft. |
| 8I.1 | Remove repeated provider startup. Measure the [busy voice path](src/lib/native/voice-aside.ts#L39) first. Reuse an isolated, tool-free transport within the call where supported. Release it on teardown. | A repeat question starts without waiting for the edit or restarting the work session. No desktop credentials, stale context, leaked process or duplicated work. |
| 8I.2 | Speak the first useful, stable clause as it arrives. Keep attribution, draft filtering and final-only provider handling. Overlap synthesis with generation. | Aim for ≤2 s median and ≤4 s p95 from end of speech to a useful audible answer for short warm questions. Count provider delay. Exclude chimes and filler. Report slow providers individually. |
| 8I.3 | Tune endpointing and interruption together. Preserve natural pauses, split names, self-correction and short acknowledgements. Distinguish questions, changes to current work, new work, explicit Stop and hang-up. | Measure speech onset to detection separately from detection to cutoff (<100 ms). Interrupt twice, redirect by name, then switch to typing. No lost instructions, stale audio, wrong recipient or unrelated canceled work. |
| 8I.4 | Make teammates use the shared board, verified findings, open questions and corrections across voice and Notch. Prepare one useful successor while the current speaker talks. | A fact known to one teammate changes another's answer. A correction supersedes pending speech. One audible speaker, prepared gaps under 500 ms, silence on resolution. Repeat with speaker order reversed. |
| 8I.5 | Reduce desktop turns across apps. Keep direct local reflexes, promote proven reversible routines through the existing JIT, and use one bounded program for predictable new work. Refresh only the missing evidence. | Change the creator, browser, window and note content. Stale matches miss safely. Measure local dispatch (<100 ms target) separately from verified movement or readback. Require exact edits, no phantom scroll, no false playback claims, no uncertain replay and one approval per consequential action. |
| 8I.6 | Polish the live call under concurrent work. Tune voice delivery, handoffs, captions, facial timing, cursors, approval wording and failure recovery. | Target caption offset ≤100 ms, estimated lip offset ≤50 ms, 60 fps, correct speaker and no raw tool text. Exercise Compact, three card sizes, corner snapping, muted input, a stalled voice and one unavailable peer. Recover without restarting the broker. |
| 8J | Run an uninterrupted five-minute test on the installed build. Use normal phrasing and vary the task details. | Codex plays the actual latest upload in Chrome theater mode. Claude reads and scrolls Edge. OpenCode writes and revises a three-line note. Ask a side question, have peers exchange evidence, interrupt, correct in text, stop one task and hang up during a separate accepted edit. Verify three outcomes against receipts and that the edit finishes once. Repeat with a changed request to rule out a memorized demo. |

Fix the first failed step and repeat that scenario before advancing. Keep the original safety, test and build rules below.

### Rules for each change

- Stay on `main`. No new dependencies, higher ceilings, second floor, polling loop or messaging registry. Keep new helpers ≤400 lines and each bug fix under 250 net lines. Preserve owner authorization, scheduling, fencing, receipts, replay protection, approvals and SQLite schema. Leave website files alone.
- Stub only external effects during failing-first tests. No real desktops, provider calls or writes to the owner's profile during these reproductions. Finish one fix and verify its tests before starting another.
- Reproduce first across real module boundaries with isolated effects. Run `npx tsc --noEmit -p .` and focused tests after each change. Include `npm --prefix pill run typecheck` for pill work and the affected Cargo tests/checks for native changes. Record failures and recovery. Run guardrails and `git diff --check` before closing a checkpoint.
- For installed proofs follow [the build flow](BUILD_INSTALL_FLOW.md). Run `npm run verify:push`, retain the pre-push hook, check CI, use a clean tagged trunk and `npm run install:dev`. Match the installed manifest's source commit to HEAD and its build ID to `/health`. Keep source tests, installed evidence and candidate release acceptance separate.

## What already exists

- Dec 14–15 releases established shared browser binding, queue and dispatch improvements, focus return, agent messaging, caret tracking, an embedded SQLite worker, spatial annotations, and a 2D/3D video stage with export.
- Dec 16–17 releases added native cursor tracking, sketching, local Eyes, document traversal and reflexes, roles and commit-and-reveal, typed input checks, owner authorization, ephemeral Codex sessions, retention and verified incremental builds.
- Stage 6A and the voice patches added local dictation, VAD, Kokoro assets, voice profiles, call controls, floor ownership, routing and diagnostics. Live calls still showed text without audible speech and unsolicited replies. Treat these as open acceptance issues.

## Original 00–14 roadmap

| Phase | State | Work and expected improvement | Proof required before closing |
|---|---|---|---|
| 00 Baseline | Foundation shipped | Preserve SQLite cause, operation identity, queue, lock, preparation and publication timings. Extend existing bounded redacted logs to join call, speaker, session, provider, input, cursor and audio acknowledgments as their phases land. | Reconstruct one multi-agent failure including what was actually displayed and heard. |
| 01A Receipt recovery | Installed, fixture-proven | Attribute actual commits, fence conflicting scopes, refuse false success and protect uncertain input. | T1072/T1073 overlap, lost acknowledgment and refusal tests passed. Live acceptance shared with 01B. |
| 01B Worker recovery | Installed at 03204a90, [3,885 passed](.workcache/phase01b-report.md) | Keep one broker facade, replace a failed writer only after exit, verify its snapshot, retain leases and subscribers, and bound silent replies. No automatic command replay. | Disposable database with overlapping agents, failed first recovery, no idle restart loop, original action blocked and fresh work accepted. Still to validate — the installed release on controlled independent windows. |
| 02 Recovery decisions | Pushed 49b77acb | Bound stale refreshes, transient retries and native dispatch. Cancel by task across input lanes, preserve receipt and approval gates. | 322 focused and 930 native tests passed. [Native report](.workcache/code-check/2026-12-18T20-49-59-669Z-native-e55c7499/report.json). Live T1072/T1073 replay remains pending. |
| 03 Audible voice | Installed 4b0280ec, live acceptance pending | Dedicated offline runtime outside WebView2. Compare native CPU, DirectML and CUDA where available, keep a reliable CPU path, resident voices, prewarming, short clauses, buffering, playback acknowledgment and recovery. Stop handoffs on audio failure. | Hear two distinct introductions through Windows output and confirm both buffers completed. Claude Zira, Codex David, OpenCode bm_george. Require dedicated Gemini and Hermes profiles before enabling them. |
| 04 Conversation | Installed 9ad5db9d, live acceptance pending | Use leading rosters, direct peer questions and explicit handoffs. Keep work separate from spoken replies. One audible speaker and at most one prepared peer. No incidental mentions or forced replies. Bound games and discussions. | Claude asks Codex, Codex answers, silence. Solo question wakes only Claude. Authorized debate stops on request. [104 focused and 939 native tests](.workcache/code-check/2026-12-18T23-10-12-747Z-native-65119742/report.json). [65 seconds of silence](.workcache/phase04/silence.log) with 2, 3 and 6 roster entries. Only three voices are supported. |
| 05 One durable writer | Installed with Phase 06 | Compare receipts under the existing writer lock. Skip unchanged stage/computer writes and encode only changed mutation rows. No schema migration. Real stage/computer changes still serialize the base row. | [941 native tests](.workcache/code-check/2026-12-18T23-37-07-631Z-native-e22bfe0c/report.json), [58 focused](.workcache/phase05/test.log), [4 performance](.workcache/phase05/perf.log). Peak loop delay 21.74 ms. [120-call fixture](.workcache/phase05/measure.mjs) went from 120 to 40 revisions. |
| 06 Desktop latency | Installed 3703f513 | Retain the non-focusing UIA client per worker, validate window ownership inside each native read, prefer complete app trees with popup checks, and shorten frozen task lookups. | [3,912 full tests](.workcache/code-check/2026-12-19T04-08-58-914Z-full-28c076d9/report.json) and 943 native. [Measurements and limits](.workcache/phase06/report.md). [Push CI passed](https://github.com/ayaanali-ai/M9R/actions/runs/50442672054). Installed YouTube and provider timing pending. |
| 07 Embodied Notch | Installed at b2457b4c, live acceptance pending | One playback worklet and one canvas loop for all speakers. Keep audio scheduling and barge-in independent. | [Isolated Chromium](.workcache/phase07/report.md) measured 60 Hz and identical audio samples. Still verify visible WebView2 pacing and audible handoffs in an installed call. |
| Multiplayer (previously 07) | Pending | Keep full messages and attachments, bounded retrieval, accepted through acknowledged delivery states, passive updates, safe checkpoints and exactly one wake for an outstanding reply. Preserve roles, barriers, pause and cancel. | Claude answers 500 ms after Codex finishes. Full answer arrives once, work finishes and both stop. |
| 08 Real-time speech | Pending | Stable partial STT, semantic endpoints, warm sessions, stream useful clauses into TTS and prepare one authorized speaker. Compare supported streaming transports while preserving authentication and subscription choice. | Five-minute conversation with measured endpoint, provider, synthesis, output and handoff timing. |
| 09 Interruptions | Pending | Continuous local listening with echo cancellation, distinguish acknowledgments, cancel generation then fade and flush output. Support push-to-talk, mute, device switching, Bluetooth, sleep and resource cleanup. | Interrupt Claude and redirect to Codex. Old audio and actions stay canceled. |
| 10 Desktop behavior | Pending | Preserve tabs, profiles, documents and unsaved edits. Verify rich editors, submission and save dialogs. Handle ordinary prompts, skip controls and necessary-only cookies. Keep approvals, CAPTCHA handoff and secrets safe. | Find and play a black-hole explainer and lower volume without disturbing existing work. Use plain user-facing progress. |
| 11 Cursor presence | Pending | Prime original native cursors across task starts, confirm first frame and hide, preserve ownership through handoffs, caret and stroke tracking, DPI and physical pointer control. Replace hard active-task expiry with authorization and inactivity checks. | Two cursors appear, survive long work and handoffs, then disappear. Passive messages spawn none. |
| 12 Shared live room | Pending | Bind speech to tasks, Eyes, shared references, spatial sessions and verified action progress. Redirect one agent independently. Keep conversation and action permissions separate. | Claude draws a blue car, Codex adds and resizes wheels, OpenCode animates it, everyone stops safely. |
| 13 Hardening | Pending | Exercise 1, 2, 3 and 6 agents, long calls, heavy history, CPU and RTX, older hardware, multiple monitors, sleep, device and provider outages, interrupted updates, rollback, permissions, retention and emergency withdrawal. | Hour-long soak without stuck agents, duplicate actions, silent audio, ghosts, data loss, unauthorized operations or unbounded growth. |
| 14 Experience | Deferred until reliable | Refine the Phase 07 characters, participant cards, Dot bar, cursor transitions, controls, onboarding and sounds driven by real lifecycle events. | UI matches confirmed audio, actions and presence through cancellation and failure. Final acceptance and tracker removal. |

## Evidence and projections

- 00/01A verification on Dec 17 recorded 3,881 release tests passed and 183 installed artifact hashes matched. A 10.3 MB fixture showed 31.23 ms maximum event-loop delay. The cold dispatch fixture showed 24.74 ms max delay, 18.83 ms max cursor acknowledgment and 35.4 MiB RSS growth. See [.workcache/phase01a-release.md](.workcache/phase01a-release.md) and [.workcache/phase01a-report.md](.workcache/phase01a-report.md).
- Step 3B [native Rust measurements](.workcache/phase03a/native.jsonl), warm median first PCM / Windows onset in ms. Claude 53 / 230, Codex 41 / 251. All 6 warm introductions matched WASAPI loopback. Installed Pill, microphone interruption and owner sound quality acceptance pending.
- Step 3A warm median Windows playback in ms (Claude / Codex) from [Kokoro](.workcache/phase03a/kokoro.jsonl) 5594 / 6464 and [Windows SAPI](.workcache/phase03a/windows.jsonl) 193 / 215. RTX absent. Confirm voice quality before choosing.
- Earlier voice benchmark on the i5-13420H, q8 CPU first PCM medians 2,954 ms Claude and 5,319 ms Codex. DirectML failed at ConvTranspose twice. The RTX 3050 was absent. No GPU timing or user-audible result yet. First playable audio below 500 ms would require roughly 83% and 91% less time on comparable clauses.
- Desktop goals from the audit, in milliseconds. Warm MCP before 796 → ≤50 and after 712 → ≤75, combined reduction about 92%. Receipt 166–231 → ≤75. Structured UIA up to 6,430 → 400–750. Ordinary action average 3,500 → ≤1,000. Undispatched failure <3,000. Local reflex <20. Re-measure like-for-like on current hardware.
- Call goals in milliseconds. VAD <2 per frame, endpoint to transcript <500, queue <100, useful provider clause <1,000, first playable audio and prepared handoff each <500, interruption cutoff <150. Aim for 1–2 seconds to simple replies with overlapped work. Network and provider latency vary. All targets are goals, not measured gains.

## Sequencing and gates

R1 covers 00–02, R2 covers 03–04, R3 covers 05–06, R4 covers 07–09 and R5 covers 10–12. Hardening precedes the character release.
Parallel work can pair 02 with isolated audio experiments, 03–04 with migration fixtures, 05 with UIA measurement, 06–07 with streaming benchmarks, 08–09 with desktop-policy design, 10–11 with soak preparation, 12 with integration tests and 13 with visual concepts. Serialize changes to the store, fence, owner, bridge, MCP, stage, broker and release scripts.
Follow [AGENTS.md](AGENTS.md) and [BUILD_INSTALL_FLOW.md](BUILD_INSTALL_FLOW.md). Reproduce before edits, test each fix, run both TypeScript projects, both Cargo checks, targeted tests, performance checks, lint, floating-promise lint, native gate and diff check. Stop for release approval. Verify hashes, health, push, CI and the live scenario separately.
