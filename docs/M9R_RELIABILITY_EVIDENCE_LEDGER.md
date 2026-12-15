# M9R reliability evidence ledger

Use the family ID in fixes, regression records, and Windows acceptance notes. Each ID matches its family number in the December 8 audit and recovery plan. Those records retain repair counts, incident traces, and older test outcomes. [Historical audit](STALE_STATE_SYSTEMIC_AUDIT_2026-12-08.md) · [Recovery plan](M9R_RECOVERY_PLAN_2026-12-10.md)

The owner column assigns engineering responsibility by subsystem. The linked suite gives a regression entry point for the invariant. Record the exact case and run before claiming coverage. Installed acceptance is pending for any family without a matching installed receipt.

| ID | Family | Owner | Invariant | Regression entry point |
| --- | --- | --- | --- | --- |
| M9R-01 | Cursor ownership and teardown | Desktop/cursor | An ended task’s marker is hidden after disconnect. | [Suite](../scripts/agent-cursor-overlay-host.test.ts) |
| M9R-02 | Cursor rendering, positioning and chatter | Desktop/cursor | Frame evidence follows actual dispatch targets and activity. | [Suite](../scripts/agent-cursor-overlay-host.test.ts) |
| M9R-03 | Helper and MCP process cleanup | Broker/lifecycle | Shutdown drains or terminates owned processes. | [Suite](../scripts/web-broker-runtime.test.ts) |
| M9R-04 | Stale observation and action rebase | Desktop/tools | Stale observations cannot authorize new input. | [Suite](../scripts/computer-use-recovery.test.ts) |
| M9R-05 | Native observation quality and geometry | Desktop/observations | Partial structure and coordinate bounds remain explicit. | [Suite](../scripts/windows-desktop-stage.test.ts) |
| M9R-06 | App inventory and alias identity | Desktop/inventory | Aliases resolve to verified app identities. | [Suite](../scripts/windows-installed-apps.test.ts) |
| M9R-07 | Window binding, launch and reuse | Desktop/windows | Actions bind to the selected process and window generation. | [Suite](../scripts/windows-desktop-stage.test.ts) |
| M9R-08 | Background launch and existing-window intent | Desktop/launch | Existing-only selection cannot launch a new app. | [Suite](../scripts/task-desktop-stage.test.ts) |
| M9R-09 | Window claim retention and capacity | Multiplayer/claims | Ended holders release their exact claim. | [Suite](../scripts/multiplayer-target-identity.test.ts) |
| M9R-10 | Semantic action outcome and Calculator inputs | Desktop/native actions | Input dispatch and verified effect stay distinct. | [Suite](../scripts/task-desktop-stage.test.ts) |
| M9R-11 | Text delivery, focus and edit semantics | Desktop/text | Inserts and edits preserve intended text on the observed control. | [Suite](../scripts/windows-desktop-stage.test.ts) |
| M9R-12 | Input routing, foreground arbitration and pointer | Desktop/foreground | Input requires scoped authority and foreground restoration. | [Suite](../scripts/owner-work-mode.test.ts) |
| M9R-13 | Save dialogs and artifact verification | Desktop/save | Save success requires the final path and artifact to verify. | [Suite](../scripts/task-desktop-stage.test.ts) |
| M9R-14 | Program timeout and uncertain dispatch | Desktop/programs | Uncertain dispatch never replays automatically. | [Suite](../scripts/computer-use-program.test.ts) |
| M9R-15 | Action evidence, effect review and false completion | Desktop/effect review | Recoverable refusals do not exhaust the effect budget. | [Suite](../scripts/computer-use-recovery.test.ts) |
| M9R-16 | Owner action requests routed as conversation | Provider/owner routing | Affirmative work receives the correct task authority. | [Suite](../scripts/managed-provider-owner-queue.test.ts) |
| M9R-17 | Provider grounding, tool registration and stale instructions | Provider/tool registration | The authenticated turn controls tool scope. | [Suite](../scripts/mcp-inbox.test.ts) |
| M9R-18 | Session identity, resume and reconnect | Provider/reconnect | A stale provider generation cannot act for a new attempt. | [Suite](../scripts/managed-provider-supervisor.test.ts) |
| M9R-19 | Delivery, replay and wakeup | Provider/delivery | Submission, active work, and settlement use distinct receipts. | [Suite](../scripts/managed-provider-owner-queue.test.ts) |
| M9R-20 | Task scoping, continuation and aging | Broker/task state | Retry, expiry, and continuation use exact task attempts. | [Suite](../scripts/local-store-worker.test.ts) |
| M9R-21 | Pause, cancel and incomplete results | Provider/pause | Pausing or canceling exact work preserves unrelated approvals. | [Suite](../scripts/managed-provider-owner-queue.test.ts) |
| M9R-22 | A2A approval, routing and answer-back | Multiplayer/messages | Peer work retains lineage and acknowledged delivery across retries. | [Suite](../scripts/multiplayer-a2a.test.ts) |
| M9R-23 | Shared multiplayer ownership and fences | Multiplayer/dispatch | Overlapping writers serialize and uncertain effects remain fenced. | [Suite](../scripts/multiplayer-dispatch-fence.test.ts) |
| M9R-24 | Local store locks, latency and integrity | Broker/store | Concurrent writes preserve state and locks respect live owners. | [Suite](../scripts/local-store-sqlite.test.ts) |
| M9R-25 | Memory, notes and file rollback | Storage/notes | Writes and rollback preserve durable note integrity. | [Suite](../scripts/page-notes-store.test.ts) |
| M9R-26 | Broker latency, watchdog and shutdown | Broker/operations | Slow or canceled work cannot stall independent tasks. | [Suite](../scripts/web-broker-runtime.test.ts) |
| M9R-27 | Managed provider failures and startup | Provider/startup | Readiness distinguishes usable providers from unavailable ones. | [Suite](../scripts/resident-provider-adapters.test.ts) |
| M9R-28 | Installer, updater and release continuity | Release/installer | Install and update verify identity and recover after interruption. | [Suite](../scripts/install-m9r.test.mjs) |
| M9R-29 | Pill presentation and stream state | Pill/presentation | Pill restart and stream delivery preserve visible state. | [Suite](../scripts/pill-state.test.ts) |
| M9R-30 | Legacy browser routing and tab behavior | Desktop/browser | Browser input uses the supported exact native window. | [Suite](../scripts/task-desktop-stage.test.ts) |
| M9R-31 | Approval and action policy scope | Desktop/approvals | Grants and revocation affect the exact task, session, and target. | [Suite](../scripts/owner-work-mode-lifecycle.test.ts) |
| M9R-32 | Packaging, build and SDK entrypoints | Release/packaging | Published artifacts carry the intended runtime and provenance. | [Suite](../scripts/web-broker-package.test.mjs) |
| M9R-33 | Action tool schema and ref interoperability | Provider/schemas | Action envelopes preserve fields and observation references. | [Suite](../scripts/mcp-inbox.test.ts) |

## Evidence log

Append a row for each reproduction or acceptance run. Use `pending` or `unavailable` when evidence is missing. Link a maintainer-accessible log or receipt in the outcome column. A focused check covers its named case. An installed run counts toward acceptance when its runtime identity matches the recorded package.

| Family | UTC | Reproduction or acceptance case | Exact check / task | Source commit | Package SHA-256 | Installed build ID | Outcome / evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M9R-28, M9R-32 | 2026-12-12T01:31:45Z | Tagged local candidate install and installed-identity verification | release-20261211-recovery-p0p1; receipt/package verified; broker task Running/Enabled; pill launched | af61125c1d0899d3ff509c9b0a22bf8a472cc20b | 3a3796a0f836cfd9c6f025f20d745b560575176fceae4c5e531a3391f0ffa3b3 | e54eddec3a68d982d117c3a5e083e711d223ac75952a90acc17ee3809063f876 | Installed identity verified. P0/P1 live task acceptance remains pending. |

## Superseded status

- **M9R-16.** The December 8 report documents owner conversation routing at the time of the incident. The recovery branch now uses the work/steer entry point. Packaged acceptance across providers remains pending.
- **M9R-28 and M9R-32.** The tagged release workflow now signs the update manifest and verifies it against the committed public key before publishing. The earlier unsigned CI diagnosis refers to the older workflow. A tagged run and its installed identity still need receipts.
- **M9R-30.** Extension-backed browser control is retired. Keep the extension-route acceptance as history and record current native-window acceptance separately.

## Windows handoff

For each accepted candidate, record the source commit, candidate ZIP SHA-256, build ID, installed runtime identity, rollback target, and live scenario IDs. When release CI rebuilds a runtime, compare its identity against the accepted candidate and record the published ZIP hash separately. [Build and install flow](../BUILD_INSTALL_FLOW.md)

## Section 3 checkpoint candidate (2026-12-12)
- Source commit `13c1a79e6842c413776274050124325227da463c` (branch `codex/recovery-build-20261110`), tag `release-20261212-sec3-stable`. `sourceDirty: false`.
- Candidate `engine/candidates/2026-12-12T07-16-00-608Z-13c1a79e`; ZIP SHA-256 `4fe4055d6d856825003f7d26614bd0237f1605f2947d144cad6449d73aa17e3d`; runtime buildId `9464715eb0beb93a7fd0f262e2f0b44d4d124fbf30a1e2bd0a6aa0500b27cef0`.
- Guards 3A/3B/3C/4A all passed (build exit 0; fresh overlay compile). Earlier same-day builds at `eb6718da` were `sourceDirty: true` (ignored-only `docs/recovery/pill-*` dirs flagged by provenance) and were deleted, not installed.
- Installed through `install-m9r.ps1 -AllowLocalCandidate -Yes`. `install-manifest.json` carries the same buildId; broker `/health` reports `runtimeIdentity.status: verified` (broker SHA-256 `b8eb887e...5b0a`); broker and pill running.
- Live check: `POST /web/ui/work-mode` over HTTP with the broker key returned **403** (no key: 401); the owner work-mode file was unchanged. This verifies the 389325b2 fix. The restored pre-spawn launch approval (7765f0b6) is covered by `owner-work-mode.test.ts` only; no live launch-approval scenario has been run yet.
- Status: **installed-live-verified for the HTTP 403 and build identity; launch-approval fix is source/test verified only.**

## Section 4+5 candidate (2026-12-12)
- Source commit `7252303c138ecf6db7bdd6444f1222403438eaaf` (branch `codex/recovery-build-20261110`), tag `release-20261212-sec4-multiplayer`. `sourceDirty: false`. Includes Section 4-1/4-2/4-3 (`fa7b767b`, `5cc47cbf`, `3a00942d`), 5-1 (`e65494d0`: owner-only un-halt for stopAll, /health buildId) and 5-1b (`7252303c`: managed-record identity carries the verified manifest buildId; the first install of `e65494d0` showed live /health buildId null, which exposed that gap).
- Candidate `engine/candidates/2026-12-12T18-34-49-837Z-7252303c`; ZIP SHA-256 `107c815592d6e2d2440bb8c4add59f872e326fafcb32fef762fdfaffa6ae23cd`; runtime buildId `e25b26c765f6248e0ec4ce502324946a0435282280e23c403d8bbc70b41b2c7e`. Guards 3A/3B/3C/4A passed. A prior build attempt at `e65494d0` was refused at 3C by one wall-clock perf miss (local-store-perf cached-read p99 1.090 ms vs 1 ms budget); it passed twice in isolation and on the rebuild; not root-caused beyond load sensitivity (open item).
- Installed via `install-m9r.ps1 -AllowLocalCandidate -Yes` after stopping MCP bridges. Live broker `GET /health`: `buildId` = `e25b26c7...2c7e` (exact match with candidate.json and install-manifest.json), `runtimeIdentity.status: verified`. `POST /web/ui/work-mode` with the broker key: **403** (no key: 401). Broker and pill running from ~/.m9r/bin.
- Status: **installed-live-verified** for broker /health buildId and the 403. Live desktop scenarios (multiplayer A->B same-window, A->B->A, pause/resume, stopAll then owner resume): **pending-owner-live-test**.

## Section 5 live acceptance on build 7252303c (2026-12-12, owner-reported)
- Live acceptance of installed build `7252303c` (runtime buildId `e25b26c765f6248e0ec4ce502324946a0435282280e23c403d8bbc70b41b2c7e`), owner-reported, ZERO errors in `mcp-calls.log`: Test 1 working-mode launch approval + Calculator 125*4 PASS (~2:00); Test 2A Win11 Notepad + Save As PASS (3:53); Test 2B Notepad overwrite + nested Confirm Save As PASS (1:59); Test 3 two-agent ordered Calculator -> Notepad PASS (3:11, verified synthesis, zero "Unverified"); Test 4 shared Notepad A->B->A SEMI-PASS (Claude wrote to Codex's exact same Notepad window with zero target-identity-conflict; only 2 steps created because mentions were `@codex @claude`, and Codex step 1 ended unverified); Test 5A/5B pause interrupt + next turn PASS (the prompt text "no desktop actions needed" tripped the "Not verified in the desktop app" footer).

## Section 6 latency candidate build and live install receipt (2026-12-12)
- Candidate 2026-12-12T20-53-09-227Z-e116e033: sourceCommit `e116e033065b2bc935f1325f9b4fffdc85c9555c`, tag `release-20261212-sec6-latency-p1`, sourceDirty false, runtime buildId `9d6d6d8182759a421a6e659422e74f0b8e0e24835fe1c3f86b7fcbbcfbd35d2d`, ZIP SHA-256 `7e1f9a96c2fdeb84dfe86e81c7af2ad83bfcbad0015d1a12fbf4d30eddbdb679`, pill SHA-256 `db6d21bc...8554d`. Built from e116e033, not f2ffe0e4: the f2ffe0e4 build failed the CLI missing-relative-import check (observation-numbered-list / stage-image-delivery were not in scripts/build-cli.mjs's module list); e116e033 adds exactly that one-line list change. Source tests did not catch it; the build guard did.
- Installed via install-m9r.ps1 -AllowLocalCandidate after stopping the two m9r-engine mcp bridges (answered y). Live GET /health: buildId = 9d6d6d81...bcfbd35d2d (exact match), runtimeIdentity.status verified, sourceCommit e116e033..., sourceDirty false. POST /web/ui/work-mode without a key = 401. The agent-key 403 was NOT re-verified in this pass (reading the key file was declined by the permission classifier); it was verified on the previous install and the route is unchanged.
- Status: **installed-live-verified** for /health; live latency timing (Chrome/YouTube <60 s, [stage-launch-timing] line in broker.log) pending-owner-live-run.

## Section 6-4 candidate build and live install receipt (2026-12-12)
- Candidate `2026-12-13T04-05-41-781Z-9f884205`: sourceCommit `9f8842055457a3a7412fe133c73e0f9b3983714b`, tag `release-20261212-sec6-4-fast`, sourceDirty false, runtime buildId `f6816ad3627411580a67d3f0694c957b4decca4d40b3d61e6e50adadf82383d2`, ZIP SHA-256 `b441e9033b2152ba11c8c100b0187052b747f3b10be7570ccb00ee0f9b8c9cfc`, pill SHA-256 `c029ddc35e37e76006e92ae51400b7993d62b76fa3f36cbf3126b172f2d4ee81` (compiled fresh, guard 4A). Build exit 0 through guards 3A/3B/3C.
- Native host compiled fresh: its release output was removed with `cargo clean --release -p m9r-native-input-host` first, and the build log shows it compiling. SHA-256 `37e61997de90082f8b6b2e6119c9a7ad9855d2119f55d285b626e306eea2577e` is identical in cargo output, candidate runtime, ZIP and `~/.m9r/bin`; the previous binary was `434b3f60...7ae383`.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y) after stopping three `~/.m9r/bin` m9r-engine MCP bridges. Live `GET /health` on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceCommit `9f884205...`, sourceDirty false, broker SHA-256 expected = actual. `POST /web/ui/work-mode` without a key = 401; the agent-key 403 was not re-checked.
- During the build (2026-12-12 22:03 local) the previously installed broker (e116e033) restarted after its event loop stalled for about 75 s. Build load is the likely cause but is not proven.
- On open the WAL went from 70.0 MB to about 10.8 MB. Receipt counts are still 1833/794: pruning runs when the next task is added.
- Status: **installed-live-verified** for build identity and /health. Live latency: see the owner live runs below.
- **Correction (2026-12-12, from broker and native logs):** the scan did recover without a code change. Scan 1 (pid 18336) listed 51 packaged apps at 04:24:45Z and was never saved; its error was not recorded anywhere, so its cause stays unknown. Scan 2 (pid 11992) succeeded and was saved at `04:28:03.291Z` with 51 packaged apps, 69 app paths and 93 shortcuts. `app-resolve` for a named packaged app then fell from 7,707 ms to 7 ms, so the 6-4B launch fix is **live-verified**. Section 6-5 logs every failed scan as `[app-inventory]` with its reason and duration.
- Owner live runs on this build (UTC 2026-12-13): **T807 Calculator 53.0 s** (5 calls), **T808 Notepad 87.1 s** (11 calls), **T809 Chrome 133.0 s** (18 calls). Before it: T804 Calculator 226.6 s, T805 Notepad 359.0 s (canceled), T806 Chrome 255.0 s (completed). Calculator is under the 60 s goal; Notepad and Chrome are not.

## Section 6-5 candidate build and live install receipt (2026-12-13)
- Candidate `2026-12-13T06-04-26-449Z-fccf84b9`: sourceCommit `fccf84b978d67a656fcaf0d86e6bc27bff97bad1`, tag `release-20261213-sec6-complete`, sourceDirty false, runtime buildId `09757996a378c630ac5c35ce1097d9fc65f2e27dbd7ba0c6517d3406a884c819`, ZIP SHA-256 `c23cd90bb1cd76821f3a743b45b3559c2280e5248607d3d76d2c5eb1da974679`, pill SHA-256 `3fc0a488fe0ddd785a160c6d479fc2ba811d5ee71bfcc335af496373b3eacc8a` (compiled fresh, guard 4A). Build exit 0 through guards 3A/3B/3C.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after confirming no open task and stopping two `~/.m9r/bin` m9r-engine MCP bridges. All four installed executables match the candidate by SHA-256. The native host is byte-identical to the previous release (no Rust change).
- Live `GET /health` on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceCommit `fccf84b9...`, sourceDirty false, broker SHA-256 expected = actual. `POST /web/ui/work-mode` without a key = 401; the agent-key 403 was not re-checked live.
- The installed engine's `tools/list` contains `submit`, `destinationPath`, the Enter rule for `keys`, and the numbered-answer note for `m9r_stage_action`.
- Status: **installed-live-verified** for build identity, /health and tool schemas. Live task latency on this build, and the under-60 s goal for Notepad and Chrome, are **pending-owner-live-run**.

## Section 6-5B candidate build and live install receipt (2026-12-13)
- Candidate `2026-12-13T07-37-08-484Z-f2c08a92`: sourceCommit `f2c08a924f474fc2ff09522ed8cd5f62872fab42`, tag `release-20261213-sec6-5b`, sourceDirty false, runtime buildId `97b34803e57a122cdc32129b61d27c98189ef1677d997a5f17b33c88a63c4286`, ZIP SHA-256 `9ba45aef57434c777ddd222275057e9f403937a16441b6ded15ac6edb1f35723`, pill SHA-256 `8cec31e835de063d11192b288259ea328fabe322c940e26844f35aee97b0e30d`. Build exit 0, all receipt checks true.
- Native host recompiled after `cargo clean --release -p m9r-native-input-host` (the build log shows it compiling). SHA-256 `024bf8768645abccee1a5c90d69b1059890888dbfe74a284b371f7b30e65c0fd` is identical in cargo output, candidate runtime, ZIP and `~/.m9r/bin`; the previous binary was `37e61997de90082f8b6b2e6119c9a7ad9855d2119f55d285b626e306eea2577e`.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping two `~/.m9r/bin` m9r-engine MCP bridges. No task was running; T811 had made its last call at 06:36:21Z and remains recorded as `uncertain`.
- Live `GET /health` on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceCommit `f2c08a92...`, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate. `POST /web/ui/work-mode` without a key = 401; the agent-key 403 was not re-checked live.
- Status: **installed-live-verified** for build identity, /health and the new host binary. The three fixes on real windows (Save As dialog input, Calculator keys, stable numbers) are **pending-owner-live-run**.

## Pre-demo candidate build and live install receipt (2026-12-13)
- Candidate `2026-12-13T20-32-10-107Z-50550077`: sourceCommit `505500774979fa50c14378e118f5bb837131c934` (engine fixes `9fff11be` plus notch/cursor cleanup `50550077`), tag `release-20261213-pre-demo`, sourceDirty false, runtime buildId `656a869668d2602c4b34d2c1e0467cc5636416001e3b67ee20e69af47f2db444`, ZIP SHA-256 `ee6a548da59054770eaf5835e74f435a88ccfba554081a9a915fb483b4b86ff4`, pill SHA-256 `d2aebc529c3e5694d657157cb2384479a18d8147fd771158e8b408fd78815a8f`. Build exit 0, all four receipt checks true.
- An earlier build of the same commit (`2026-12-13T20-10-50-306Z-50550077`) was stamped dirty and was never tagged or installed. Cause: the website split left an untracked `launch-site/` tree of three empty folders, which the packaging check counts as untracked source while `git status` does not show it. The empty folders were removed with `rmdir`; the check was not changed.
- Both Rust binaries were recompiled after `cargo clean --release -p`. Native host SHA-256 `65fd59708ae14be4ebc899b58503ba2d76e53db5d8be8503a47661c1d30b7d2b`. Both match across cargo output, candidate runtime, ZIP and `~/.m9r/bin`.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping four `~/.m9r/bin` m9r-engine bridges. Newest task was T835 (18:05Z), last tool call 18:06Z.
- Live `GET /health` on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceCommit `50550077...`, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate. `POST /web/ui/work-mode` without a key = 401; the agent-key 403 was not re-checked live.
- Status: **installed-live-verified** for build identity and /health. The key, Submit and app-switch fixes and the notch/cursor changes in a real multi-agent run are **pending-owner-live-run**.

## Zero-steal candidate build and live install receipt (2026-12-13)
- Candidate `2026-12-14T03-05-59-025Z-52497727`: sourceCommit `524977276df588a92f4ce9cf660336522696b4b6`, tag `release-20261213-zero-steal`, sourceDirty false, runtime buildId `ee1560e3b72fb446a89eaae4ac5e556291e8d76a9299493efb6fdf542c3e9437`, ZIP SHA-256 `d46a13d5e11f8d82355ae70bd4dfb62c876cc4a9b8f10ef13112aefc25fec0f8`, pill SHA-256 `17f13c4eb95ab694dad22b2f76bb591b2f1f7f33b3a485ea8480f36d13711ece`, native host SHA-256 `974968f7ece6051a63ec9503dbd1b2df58e8ef181b9a7dc67bb9350bb7259f57`. Build exit 0, all four receipt checks true.
- Three earlier builds of the same commit were refused by guard 3C: 3, 1 and 1 of 3,770 tests failed, across four tests. Three hit time limits; the rollback snapshot test got a wrong value after 23 s. Each passed 3/3 alone. The laptop was on battery with the CPU at about 27% of rated speed and 50-90 runnable threads; a stray file search from this session also ran during the first. On AC power the fourth build passed with no code or guard change.
- Both Rust binaries were recompiled after `cargo clean --release -p` and match across cargo output, candidate runtime, ZIP and `~/.m9r/bin`.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping two `~/.m9r/bin` m9r-engine bridges. Last tool call before it: T837, 23:37Z.
- Live `GET /health` at 03:21:11Z on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceCommit `52497727...`, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate. `POST /web/ui/work-mode` without a key = 401; the agent-key 403 was not re-checked live.
- Processes while idle: 1 broker, 1 overlay, 2 native hosts (shared + cursor overlay), 4 m9r-engine (one `mcp` each for Codex, Claude and OpenCode, plus OpenCode's `dev-mcp-server`).
- Status: **installed-live-verified** for build identity, /health and the idle process list. The five fixes in a real multi-agent run are **pending-owner-live-run**.

## Demo-ready candidate build and live install receipt (2026-12-14 UTC)
- Candidate `2026-12-14T05-07-05-661Z-cc98bf42`: sourceCommit `cc98bf42813d777dc4ec4547578d6c29aa1e3edc`, tag `release-20261213-demo-ready`, sourceDirty false, runtime buildId `a17b1273d30a3a12cd4e827be531f8de59edbebd369511e1ffa2cbca32526dc6`, ZIP SHA-256 `e92850a7b760cde0cfa3d2b6d71400252a97ab000cabcf4a4db640fccc5f7659`, pill SHA-256 `a95e0b58edf50203024267264d82d1a37d96d18b2e069c42b8678a05b934be48`, native host SHA-256 `974968f7ece6051a63ec9503dbd1b2df58e8ef181b9a7dc67bb9350bb7259f57` (unchanged, no Rust change). Build exit 0, all four receipt checks true.
- The first build of this commit was refused by guard 3C: 4 of 3,773 tests hit 5 s child-process limits. Measured cause: new console processes froze at startup, 0 CPU, in a kernel wait while their `conhost.exe` initialized (longest 62 s), while console-free processes started at the same time took at most 1.6 s. Why conhost blocks is not known. The next build of the same commit passed; neither the guard nor the tests were changed.
- Correction to the zero-steal receipt above: battery throttling was measured then, but the same freeze also happens on AC power and probably contributed to those refusals.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping four `~/.m9r/bin` m9r-engine bridges. Last tool call before it: T841, 03:33Z.
- Live `GET /health` at 05:21:30Z on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceCommit `cc98bf42...`, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate.
- Priority: scheduled task 5, live broker and every m9r process `Normal` (before: `BelowNormal`).
- Status: **installed-live-verified** for build identity, /health and priority. Teammate-note delivery in a real multi-agent run is **pending-owner-live-run**.

## Demo-polish candidate build and live install receipt (2026-12-14)
- Candidate `2026-12-14T19-37-52-089Z-c17f8963`: sourceCommit `c17f8963f0d46f74d063a9b0eb07193ce333cf2f`, tag `release-20261213-demo-polish`, sourceDirty false, runtime buildId `b96a8ef888a6815df256e82386a45797ba3cb1f1359be1f935b080b2cfe1da05`, ZIP SHA-256 `c851b5453a3f84cbe36e7090b58fbb5a601ec3a5999b7812cb7f8a30ca1c352e`, pill SHA-256 `c02373d698813dbae49473e8c3e12f6839c9146f6da390f2574bb441442a5f6a`, native host SHA-256 `558f4becdac4e3dd58877f57c4ee8bfce5cca7d3650d80496cde02acfb135374`. First build attempt passed (exit 0, AC power).
- Both Rust binaries were recompiled after `cargo clean --release -p` and match across cargo output, candidate runtime and `~/.m9r/bin`.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping two `~/.m9r/bin` m9r-engine bridges. Newest task was T857, completed.
- Live `GET /health` at 19:54Z on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate. Broker priority Normal.
- OpenCode: `opencode acp` running under the broker, state "Ready", its log shows `mcp connected server=m9r tools=34` at 19:53:30Z, no start failure in broker.log. The first start succeeded, so the retry path was not exercised live.
- The pill heartbeat carries the notch width and scale the cursor spacing uses (360 px at 1.25).
- Status: **installed-live-verified** for build identity, /health and the OpenCode connection. Task close after a handoff, cursor spacing, the glow and the idle float in a real multi-agent run are **pending-owner-live-run**.

## Demo-final candidate build and live install receipt (2026-12-14)
- Candidate `2026-12-15T00-04-30-957Z-69ee5629`: sourceCommit `69ee56294a6f9fee20fa44aeac20efc1ed425219`, tag `release-20261214-multiplayer-clicks`, sourceDirty false, runtime buildId `3c7912e4c1fcec7722cf3c7fda246400d4322ca61a85ad65c9d72c587fd9078a`, ZIP SHA-256 `8de607d2704c83d04c879a31e1f322897dc4fb4551704cb6595dd1145220de7c`. First build attempt passed (exit 0, AC power).
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping two `~/.m9r/bin` m9r-engine `mcp` bridges.
- Live `GET /health` at 00:15:07Z on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate. Broker priority Normal.
- Status: **installed-live-verified** for build identity and /health. Shared-window clicking and `click_points` live: **pending-owner-live-run**.
- Candidate `2026-12-14T22-18-13-319Z-2bb1de73`: sourceCommit `2bb1de73b9a10be9220449debe246cf5e7417b7c`, tag `release-20261214-demo-final`, sourceDirty false, runtime buildId `9b73321b7f27842faa5717e918786370629fbeae22d834d62b528908f07aa2f4`, ZIP SHA-256 `23a39a7021c6b35be08bb29d4aed36853986b74291fef2ad917ce6a5c02efc33`, pill SHA-256 `915b769bdde32d794de16b020330bdcf48460faecc967235b7a8d7a885f4bcb5`, native host SHA-256 `09525ab795c68559e156578d7c4dbead21dc4ee1f558fc125b10ab3ace66d8df`. First build attempt passed (exit 0, AC power).
- Both Rust binaries were recompiled after `cargo clean --release -p` and match across cargo output, candidate runtime and `~/.m9r/bin`.
- Installed via `install-m9r.ps1 -AllowLocalCandidate` (prompt answered y, exit 0) after stopping one `~/.m9r/bin` m9r-engine bridge. Last tool call before it: T865, 21:27:54Z.
- Live `GET /health` at 22:28:31Z on port 47821: buildId exact match, `runtimeIdentity.status` verified, sourceDirty false, broker SHA-256 expected = actual. All four installed executables match the candidate. Broker priority Normal.
- T865 was closed by the restart as unfinished (`failed`, "no live provider turn"), not as completed; its stranded receipt is now `uncertain`.
- broker.log has one "pill startup failed" line at 22:27:53Z. The PowerShell process check failed, not the pill, which was running. Earlier installs logged the same line.
- Status: **installed-live-verified** for build identity and /health. A live result after a database lock is **pending-owner-live-run**; it is covered by the regression tests only.
