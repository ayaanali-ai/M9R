# Reliability/architecture punch list — merged, 2026-11-29

Source: two independent read-only audits run the same day (a Claude Opus 5.5
subagent audit of the full process/IPC/store/overlay architecture, and a
separate Codex audit of the same Calculator receipts, hang evidence, and
reference material). Neither audit edited, built, or installed anything.

This list exists to reconcile the two, not replace either. Where they agree,
treat it as confirmed by two independent readings. Where they disagree, that
disagreement is itself a finding — see "Unresolved disagreement" below — and
is not something to silently pick a side on.

This overlaps with already-tracked work in
`docs/COMPUTER_USE_EXECUTION_ORDER.md` (items 1-7, checkpoints committed
through item 7 as of 2026-11-28) and `docs/M9R_SOURCE_OF_TRUTH_6.0_IMPLEMENTATION_ORDER.md`.
Read this alongside those, not instead of them — some items below are new
findings, others sharpen or add evidence to steps already in progress there.

---

## 0. Fix measurement and hang capture FIRST

Both audits independently converged on this as step one, for the same
reason: the two audits read the *same* T654/T655 receipts and reached
*different* conclusions about why the first click took ~44 seconds (see
"Unresolved disagreement" below). That disagreement is proof the current
telemetry is too blurry to safely act on without better instrumentation.

- Separate and timestamp distinctly: request received, provider response,
  first observation, first dispatched input, verified effect, completion.
  Carry one action/tool-call ID through the whole trace.
- Stop conflating "provider-tool-event-gap" with model thinking time — it
  currently includes tool execution time and is mislabeled in places as
  "inter-action-think."
- On the next overlay hang or crash: capture build-matched diagnostics,
  renderer pulse state, and suspend/resume context before any recovery.
  Concretely:
  - Add a file logger (`~/.m9r/overlay.log`) — the overlay currently has
    `windows_subsystem = "windows"` (no console) and writes nothing; `panic
    = "abort"` is set in both `overlay/src-tauri/Cargo.toml` and
    `native-input-host/Cargo.toml`, so a Rust panic is an instant,
    unexplained process kill (confirmed match to the Windows fail-fast
    exception code 0xc0000409 seen twice on 11-22).
  - Add `std::panic::set_hook` to log message + location before abort.
  - Turn on WER LocalDumps for `m9r-overlay.exe` (registry change, needs
    admin — owner action, not an agent action). No WER registry change is
    included in the source implementation.
  - Split readiness tracking for broker, renderer, and visible pill
    separately (Codex's finding: the pill can report itself "visible" from
    a background heartbeat file even when the actual UI render pulse is
    stale — these are not the same signal today).

---

## 1. Confirmed by both audits — safe to fix now, no ambiguity

### 1a. Agent-mention routing bug (confirmed independently, same incident)
A single pill message with one explicitly-selected recipient (Codex) fanned
out into a second task addressed to Claude, because the addressing layer
scans the *whole message* for any known agent name as plain text, not just
explicit @-mentions. "Claude on my desktop" matched; the escape list only
covers the name immediately followed by `desktop|app|application|window|exe|icon`
as the *very next word*, so "Claude **on my** desktop" slipped through.

- `pill/src/core/address-message.ts:2-5` — turns the draft into a text
  prefix (`"@codex …"`) with no structured recipient field.
- `src/lib/native/web-ui-bridge.ts:357-373` (called at `:922`) —
  `findAddressed()`, the plain-word scan; escape list at `:350`
  (`PRODUCT_REFERENCE_WORDS`).
- `src/lib/native/web-ui-bridge.ts:969-975` — two matched targets ⇒ a
  broadcast ID and one task per target.
- Result: Codex did the real work in ~190s (T650); Claude received the raw
  text, saw "@codex" in it, and delegated right back, creating a duplicate
  (T652) that sat queued ~179s doing no desktop action, then got
  reconciled as a "shared request... two owner assignments" purely because
  there were, mechanically, two recipients.
- **Fix:**
  1. If the message has any explicit @-mention (including the pill's own
     auto-prefix), treat that as authoritative — stop unioning it with the
     plain-word scan.
  2. Only count a plain-word name match when it's in addressing position
     ("claude, ...", "ask/tell claude to..."), never mid-sentence.
  3. Send the pill's recipient as a structured field instead of baking it
     into free text.
  4. On `m9r_send`, refuse/merge when the target recipient already holds a
     live task in the same broadcast, instead of creating a duplicate.
  5. Reconcile the legacy task route and the structured multiplayer route
     against the same assignment-completion logic (Codex's addition — they
     currently don't agree on when a parent can be considered complete
     while child work is pending).

### 1b. Tool-name prefix bug under-reports real dispatches for Claude turns
- `src/lib/native/managed-provider-owner.ts:790` checks tool-call names
  with exact `includes()`; `:770` correctly handles the
  `mcp__<server>__<tool>` prefix via regex. Claude reports MCP tools with
  that prefix, so Claude-backend turns can fail to set
  `realDispatchObserved` even when a real action happened, relying only on
  a historical stageTiming fallback.
- Same fix shape as 1a-regex: apply the `(?:^|__)` prefix-aware match at
  `:790` too.

### 1c. "No desktop action was observed" — confirmed mechanism
- String built at `managed-provider-owner.ts:851`, appended when
  `unverified` is true (`:824`): no real dispatch AND no historical
  dispatch in stageTiming.
- In the incident above it was *technically accurate* — the spurious
  Claude branch (T651) only delegated and never touched the desktop, so it
  correctly had nothing to verify. Fixing 1a removes the spurious branch
  that triggers this message in the first place; fixing 1b removes the
  separate latent under-reporting bug riding along with it.

### 1d. state.json: synchronous whole-file rewrite on every write
- `src/lib/native/local-store.ts:785-808` — every `update()` does a full
  file lock, deep-clone of the entire state, `JSON.stringify`, synchronous
  write, rename, and cache invalidation (next read re-parses the whole
  file: `:594-607`, `:801-802`).
- Current size: 4.26 MB / 449 tasks. Measured at 200-550ms per write,
  ~16 writes for one simple calculator task (~5.5s of the ~78s total).
- Already causing real production failures: 4 tasks (T319, T546, T579,
  T611) failed outright with "the M9R local store is busy at ...
  state.lock". Git history (`7ef81a8f`) confirms a broker watchdog was
  added specifically because "the broker can wedge its own single request
  thread behind a contested local-state write" (comment echoed at
  `main.rs:634-640`).
- Hard caps exist (`local-store.ts:115-130`: 10,000 receipts, 2,000 tasks,
  16MB hard ceiling) — this is a ceiling the product will eventually hit
  and then stop working (`LocalStateCapacityError`), not just a speed
  problem.
- Of 449 stored tasks, only 122 (27%) ever completed with a result; 101
  are stuck `paused` ("the broker restarted with no live provider turn"),
  meaning broker restarts currently abandon in-flight work outright.
- Also: `renameWithRetry` uses a 10-second `Atomics.wait` lock
  (`local-store.ts:422, 645-660`) that ignores the broker's own intended
  400ms `lockWaitMs` (`m9r-web-broker.ts:130`) — one file-sharing
  violation can freeze the broker for up to 10s on its own.
- **Fix, short term:** move telemetry (stageTiming, stageTimingSummary,
  computerOperations, terminal mutationReceipts/stageOperations) to an
  append-only JSONL file beside state.json; drop receipt caps from 10,000
  to low hundreds; archive terminal tasks older than 7 days; pass
  `lockWaitMs` through to `renameWithRetry` instead of hardcoding 10s.
- **Fix, real:** migrate to SQLite in WAL mode (`node:sqlite` on Node
  22.13+, or better-sqlite3) — per-row writes, safe multi-process access,
  no whole-file rewrites, no lock directory. Preserve task receipts,
  mutation fences, and recovery semantics across the migration (Codex's
  caution, worth keeping as an explicit constraint).

### 1e. Too many sequential round-trips before the first action
Both audits agree this is the dominant structural cost, even though they
disagree on the exact cause of the T655 case specifically (see below).
- T655: 12 sequential provider/tool round-trips before the first click;
  measured tool time in that window is only ~10s, the rest (~30s) is
  model-turn/think time with 1.1-7.2s gaps between tool events.
- T655's successful 7-button batch took 32.4s inside one tool call for
  presses that individually dispatch in 32-404ms — each press still runs a
  pre-read, dispatch, post-read, an "owned popups" read, and up to 2 extra
  verification probes.
- **Fix:** let the model send multi-step plans as one call ("press
  1,2,+,3,=") with cheap pre-checks per step, not a full
  observe-act-verify round trip per step; cut to one verification read per
  action, not three-plus.

### 1f. Verification can check the wrong thing (Codex finding, concrete)
- In T654, the expected effect of pressing the "1" button was matched
  against the button's own label ("One") rather than against the
  calculator's *display* actually changing to "1". That mismatch is a
  false negative, not a redundant-but-harmless check, and it directly
  caused extra visual probing.
- **Fix:** verification must check the actual intended effect (e.g.
  display state), not metadata of the control that was clicked.

### 1g. Taskbar "web workspace" window — confirmed mechanism
- Two separate launchers start the pill at every login: the
  `HKCU\...\Run\M9R` registry entry (`native-commands.ts:685-691`) and a
  "M9R Web Broker" scheduled task with a logon trigger
  (`desktop-pill-presence.ts:83`, `m9r-web-broker.ts:200`). Whichever
  launch arrives second hits the single-instance callback with no
  arguments, which calls `show_workspace` (`main.rs:1398-1408`) — this
  navigates a *different*, remote window
  (`https://m9r.dev/dashboard/agents`) that has no `skipTaskbar` flag
  (`tauri.conf.json`, workspace window entry) and is never unloaded once
  shown (`main.rs:1533-1541` — Close only hides it). The code's own
  comment (`main.rs:104-109`) records this page previously pegged a CPU
  core at ~70% indefinitely.
- Two Start-menu shortcuts also reach this path: `M9R Overlay.lnk` has no
  launch arguments (hits the same no-arg branch), and a second shortcut
  points at a path (`C:\RunLeak\runleak\m9r-overlay.exe`) that doesn't
  exist at all.
- This directly contradicts the already-locked "one surface" decision
  (memory: one-surface pill decision, 2026-11-23) — the `workspace` window
  should not exist as a separate surface at all.
- **Fix:** pick exactly one launcher (keep the broker's spawn, delete the
  Run-key autostart, or vice versa — not both). Change the no-argument
  single-instance branch to show the pill / `open_app_window`, never
  `show_workspace`. Delete the `workspace` window and `show_workspace`
  entirely per the one-surface decision. Fix or delete both Start-menu
  shortcuts.

### 1h. Cursor overlay redraws the entire screen every frame
- `cursor_overlay.rs` binds a Direct2D target to the *entire virtual
  screen*, clears it, renders, and calls `UpdateLayeredWindow` with a
  full-screen DIB every frame (`:828-837`, `:1301-1319`) — ~8MB/frame at
  1080p, at 60fps while any marker/bubble/cue is visible (the 16ms timer
  only stops when *nothing* is visible: `:1198-1203`).
- Git history shows 4 separate fixes to this file in the last month
  (`8110c868`/`68b0231d`, `66fafc55`, `3aa08008`, `abf43a8b`) that each
  changed *when* it redraws but never *what* it redraws — the CPU-burn
  complaint keeps recurring in a new shape because the actual full-screen
  redraw was never addressed.
- The render additionally holds the `pending_acks` lock across the whole
  render+present (`:1184→1323`), and the stdin command reader needs that
  same lock (`:1151`) — so commands queue behind frames; measured ack
  delays of 279-1,651ms in `cursor-overlay-debug.log`.
- **Fix:** size the layered window to the bounding box of active
  markers/bubbles (plus padding) instead of the full screen, or use
  `UpdateLayeredWindowIndirect` with `prcDirty` / move to
  DirectComposition. Use one-shot timers only while something is actually
  animating. Drain ack IDs before rendering, not under the same lock.
  Dispatch input in parallel with the glide animation instead of waiting
  on it (measured 160-455ms of avoidable serial delay per action).
  **Do this only after shrinking the window** — adding richer idle/thinking
  animation under the current full-screen design would reintroduce the
  CPU burn in a new form, same as the last 4 attempts.

---

## 2. Found by the Opus audit, not covered in Codex's pass — still confirmed, just independently

- **Overlay has zero logs/crash visibility** (see §0 — this is both the
  first fix and a standalone finding).
- **Broker event loop frozen by synchronous, untimed process checks.**
  `execFileSync`/`spawnSync("powershell.exe", Get-CimInstance ...)` calls
  with no timeout at all in the 5-minute orphan sweep
  (`agent-cursor-overlay-host.ts:112-128`, scheduled at
  `m9r-web-broker.ts:184`); a *timed* 5s version elsewhere still blocks the
  only broker thread for up to 5s, 17 times observed timing out entirely
  in `pill-startup.jsonl`. Measured broker freezes today: 22.6s and 21.4s
  poll gaps with <1.2s of actual broker CPU in that window — i.e. blocking,
  not computation.
  - **Fix:** the overlay already writes its PID to `pill-desktop.json` —
    use `process.kill(pid, 0)` instead of shelling out to PowerShell at
    all. Make anything that must stay external truly async with a real
    timeout.
- **Every startup kills a healthy cursor-overlay host.** Node's timer
  phase fires a 2s "not ready" check (`agent-cursor-overlay-host.ts:37,
  265-270`) before the event loop gets back to reading the child's actual
  "ready" line, after the broker was blocked ~6-9s by the above. Confirmed
  7/7 recent startups.
  - **Fix:** on the ready-timer firing, yield once
    (`await new Promise(r => setImmediate(r))`) and re-check readiness
    before killing and respawning.
- **Six uncoordinated launchers/killers matching by process image name**,
  fighting each other with no single owner: the Run key, the scheduled
  task, the broker's own spawn, the overlay's broker-watchdog
  (`schtasks /End` + `taskkill /IM ... /F` + re-run), the broker's
  startup kill-all, and the broker's 5-min orphan sweep, plus a separate
  PID-file reaper in the stage manager.
  - **Latent, unconfirmed-live bug riding along with this:** the stage
    manager's PID-file reaper (`windows-desktop-stage.ts:512, 1829-1841`)
    SIGKILLs every PID in a *shared* `~/.m9r/native-stage-children.json` on
    construction — so running the `m9r stage` CLI path while the broker is
    mid-task could kill the broker's own live stage helpers. Not confirmed
    to have fired; flagged as a real risk, not a proven incident.
  - **Fix:** put every broker child in a Windows Job Object
    (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) so a crashed/killed broker takes
    its whole tree with it in one clean step, and delete the image-name
    kills/sweeps/reapers once that exists. Key the PID-file reaper to the
    owning process, not a shared file.
- **Hidden windows loaded for the app's entire lifetime, doing nothing
  useful.** The `chatter` window is defined (`tauri.conf.json`) but nothing
  in Rust ever references it. The `app` window loads `app.html` at startup
  hidden off-screen and runs a 1s timer forever
  (`app-main.ts:262`).
  - **Fix:** delete the unused `chatter` window; make `app` lazy the same
    way `workspace` should become lazy/removed per 1g.
- **"Hovering shows just the notch" — mostly by design plus dead code,
  not randomness.** After startup the island is only ever `petit` or
  `home`; hover does nothing on `petit`, only a click expands it
  (`fsm.ts:30-37, 63-67`). `forceHidden()` exists but is never called
  anywhere. The intended "hidden → wake strip" hover affordance never
  worked because the Tauri command it depends on
  (`pill_set_collapsed`, called from `desktop.ts:211`) **is not
  registered** in `main.rs`'s handler list — the call silently fails.
  - Possible compounding desync (plausible, not confirmed live): hover
    state is decided in JS from page mouse events, but Rust makes the
    window click-through once the cursor leaves a 14px margin
    (`main.rs:340-358`), after which the page gets no more mouse events —
    so a missed `mouseout` can leave JS believing the cursor is still
    inside indefinitely.
  - **Fix:** decide hover/enter/leave in Rust and push events to JS instead
    of trusting JS-side mouse tracking once the window goes click-through.
    Either register `pill_set_collapsed` for real or remove the dead path
    it's wired to.
- **Idle CPU: ~40% of one core doing nothing**, from two WebView2
  renderers (14.5%, 11.1%), the WebView2 GPU process (4.7%), the overlay
  host (3.8%), and the broker (3.6%) — measured over a 10s idle window
  with no task running. The pill window itself is sized ~94%x100% of the
  screen (1440x900 logical, clamped to work area) while transparent and
  always-on-top, as is the full-monitor screen-glow window.
  - Not fully mapped to specific cause (acknowledged gap): which exact
    renderer maps to which window wasn't determined statically; would need
    `M9R_DEBUG=1` + DevTools Performance tab per window to pin down.
  - **Fix:** shrink the pill window to the island's actual bounds instead
    of near-full-screen — this also removes the need for the 20Hz
    click-through polling thread.

## 3. Found by Codex's pass, not covered (or covered less precisely) in the Opus audit

- **Measurement-validity warning, apply everywhere:** "first visible
  action" telemetry records the first provider *tool event*, which can be
  an observation, not an input — don't read it as "time to first action"
  at face value anywhere in the codebase or in future debugging.
- **Pulse/heartbeat decoupling:** the pill can report itself "visible" via
  a background heartbeat file even while the actual UI render pulse is
  stale, and — importantly — during the Calculator run the UI pulse
  stayed *fresh* despite a broker CPU burst. This means CPU overload alone
  does not explain every observed stall; something else (scheduling,
  disk/AV activity, a specific blocking call) can stall perceived
  responsiveness independent of raw CPU load. Worth instrumenting
  specifically, not assumed away.
- **Caution on over-indexing on competitor products as architectural
  models:** HeyClicky's changelog shows product *behavior* (recovery,
  warm-up, responsiveness framing), not verified internal architecture —
  useful for principles, not for copying implementation assumptions.
- **Multi-window identity confusion beyond just the workspace bug:** pill,
  `app`, and `workspace` windows share overlapping titles/launch paths in
  a way that can produce confusing taskbar previews independent of the
  specific "web workspace" incident in 1g — worth a identity/title audit
  once 1g is fixed, to confirm nothing else is still ambiguous.

---

## 4. Unresolved disagreement — do not silently pick a side

**Why did T655 take ~44 seconds before the first click?**

- **Opus audit's read:** forced into screenshot/full-image-capture mode
  because Calculator exposes unlabeled interactive controls (logs show
  `request-reason=unlabeled-control; has-image=true`), causing 3 full
  re-observations before acting.
- **Codex's read:** an observation returned a display value without its
  matching revision tag; combining it with a stale revision correctly
  tripped a stale-action safety refusal, forcing a re-observe-and-retry
  cycle; screenshots were specifically *not* the dominant cost in this
  run.

Both read the same receipts and reached different conclusions. Resolving
this is exactly what §0 (fix measurement first) is for — do not implement
a fix aimed at "the screenshot problem" or "the stale-revision problem"
specifically until the improved tracing from §0 shows which one (or both,
or neither) is actually true. Acting on the wrong theory here risks
"fixing" something that wasn't the real cost and leaving the actual one
in place.

---

## Suggested order

1. §0 — measurement/tracing + overlay crash logging (unblocks honestly
   resolving §4, and every future "why is this slow/why did this crash"
   question).
2. §1a/§1b/§1c — routing/addressing fix (contained, well-understood, high
   user-visible impact, already confirmed independently twice).
3. §1g — single launcher, remove the workspace window (contained,
   confirmed mechanism, directly restores an already-locked design
   decision).
4. §1d — state.json telemetry-out + caps-down short-term fix (the SQLite
   migration is a bigger lift; do the short-term mitigation first, migrate
   later once §0's tracing proves how much it actually bought).
5. §2 Job Object supervision — once this exists, delete the six
   independent image-name killers/sweepers/reapers in the same change.
6. §1h — shrink cursor/pill windows to content bounds (do this before any
   new idle/thinking cursor animation work, or the CPU complaint returns
   in a new shape, as it has 4 times already).
7. §1e/§1f/§3 — task-loop round-trip reduction and the wrong-verification-
   target bug, informed by whichever theory §0's tracing actually
   confirms for §4.

---

## Part 3 — follow-up audit: screenshot fallback, grounding layer, and
## remaining unconfirmed items (added 2026-11-29, third pass)

A third read-only audit was run specifically to chase the items Parts 1-2
left unconfirmed or untouched, and to answer directly: is the screenshot
fallback a real information gap, and should a visual grounding/perception
layer be added. New primary sources used that neither earlier pass touched:
the raw Codex transcript for T654/T655
(`~/.codex/sessions/2026/11/29/rollout-...01a22884....jsonl`), 28 saved raw
`m9r_computer_observe` outputs, two overlay crash minidumps, the WER
ReportArchive, and the overlay's own WebView2 History DB. Still fully
read-only — nothing built, installed, changed, or sent to the live pill.

### Corrections to Parts 1-2 (read these before acting on the originals)

- **§4 (T655's 44s) is resolved — Codex's theory was right, not Opus's.**
  The ~15s cost was a stale/mistyped revision token
  (`146efe3c-05ca-4a00-…` sent back as `...4a0a-…`) correctly triggering the
  stale-action refusal, plus a redundant second observation (~5.8s).
  Screenshots across all three observations cost only ~1.3s total and
  caused no re-observation. Do not aim a fix at "the screenshot problem"
  for T655 specifically — aim at revision handling (P0-3 below).
- **§1f (wrong verification target) is refined, not wrong:** the
  verification logic itself was correct; the *model* supplied a bad
  `expectedLabel` (the button's own label, "One", instead of the display
  effect) and nothing rejected that before dispatch. Fix is input
  validation (P0-4), not a verification-logic rewrite.
- **§2's "idle CPU, renderer-to-window mapping not determined" gap is now
  resolved and §1g is confirmed still live today:** client ID 10 (11.2%
  CPU) is the hidden `workspace` window, confirmed by its creation
  timestamp matching a `https://m9r.dev/dashboard/agents` history visit to
  the second; client ID 5 (15.5% CPU) is the pill. The overlay's History DB
  shows 330 separate loads of that URL, one on every single startup.
- **§0 — crash dumps for the Nov 22 crashes already exist** (two
  minidumps under `C:\Users\kaina\AppData\Local\CrashDumps\`), contradicting
  the earlier assumption that none had been captured. Both show exception
  `0xc0000409`/`FAST_FAIL_FATAL_APP_EXIT` on a **background thread**, ~1s
  after process start, from a dev build — confirms `panic="abort"` as the
  mechanism but the exact panicking function can't be named (no matching
  PDB survives). The Nov 28 hang has no stack at all — LocalDumps only
  captures crashes, not hangs, and there's currently no LocalDumps registry
  key set at all. A separate mechanism is needed for hangs (P1-7).

### A. The screenshot fallback is miscalibrated — confirmed, and it is NOT mostly a real vision gap

Of 28 saved observations, 18 triggered a forced full-window screenshot. In
9 of those 18, nothing the task actually needed was missing:
- 6 were Calculator's unlabeled WinUI layout container (`role:"custom"`, no
  label, no actions) — it has children, and every one of its 30+ real
  buttons is already labeled ("One", "Multiply by", "Display is 0", …).
  Pure false positive; fires on **every** Calculator observation.
- 9 were tiny (3×3px to 40×23px) unlabeled shell/caption-bar buttons
  forcing a full-desktop capture over something the task wasn't even
  targeting.
Only 4 of 18 were a genuine pixel-only surface (Paint's canvas). The
remaining 5 were apps with 1-16 unlabeled controls out of 86-452 total
(YouTube/Chrome, Claude desktop, Edge/ChatGPT, Windows Terminal) — a real
gap, but a whole-window screenshot is the wrong-sized response to one
missing label.

Root cause (`src/lib/native/computer-use-mcp.ts:992-1019`): the whole
observation is downgraded to "partial" if **any single** enabled element
with a valid rect is an unlabeled button/edit/combobox/menuitem/checkbox/
radiobutton/slider/custom/canvas — or is custom/canvas with no actions
*even if it has a label* — with **no exception** for containers (elements
with children), tiny/decorative elements, shell chrome when the task
targets an app window, or what fraction of the tree is actually affected.
`:1017` then overwrites the "partial" status back to "complete" once the
screenshot is taken, so the model is handed an image with no reason given
for why. Labels themselves come only from UIA's cached `Name` property
(`native-input-host/src/shell_accessibility.rs:599-602`); HelpText,
FullDescription, LegacyIAccessible Name/Description, and LabeledBy are
never read, and AutomationId/ClassName are captured but dropped before
reaching the label (`cua-stage-driver.ts:2122`) — so several free, no-model
label-recovery paths are simply unused.

Cost: ~0.35-0.7s per fallback (capture + full second tree-read + popup
check) — real, but secondary to model round-trip time, not the dominant
latency source.

**Browser vs. native is a genuinely different problem, as suspected:**
the DOM/CDP route was retired Nov 3 (`computer-use-mcp.ts:53,1275,1812`
throw `RETIRED_BROWSER_ROUTE`; confirmed via `git log`) — browsers are now
observed purely through the same Windows accessibility tree as native
apps. Chrome/Electron expose rich trees (154-452 controls, nearly all
labeled) — their screenshot problem is the same calibration bug, not a
missing-DOM problem. The real gap (custom-drawn/canvas surfaces: Paint,
terminals, games, canvas-based web content) is the same gap on both sides.
Re-adding a CDP route is also constrained: Chrome 136+ ignores
remote-debugging flags on the default profile, which would cost the
owner's signed-in session — in tension with the "work stays signed as
yours" identity direction.

### B. Should a grounding/perception layer be added — direct answer

**Not yet, and not on its own.** Fix the fallback miscalibration, revision
handling, and payload size first (P0-1 through P0-5 below), instrument
per-app/per-reason, re-measure for about a week, *then* decide.

- License correction to `docs/m9r-cua-and-ship-plan.md:31` ("OmniParser —
  AGPL, AVOID"): OmniParser's newer `icon_detect_v3` detector (YOLOv9-E) is
  MIT-licensed; only the older Ultralytics-based `icon_detect` (YOLOv8) is
  AGPL-3.0. The captioner (Florence-2) is MIT. The repo's own LICENSE file
  says CC-BY-4.0 despite an MIT badge in the README — verify directly, not
  through the README badge. Cua's own perception extension / `cua-som`
  remain AGPL regardless — any integration must go directly against
  OmniParser, never through Cua.
- Cost if added: this hardware (i5-13420H, Intel UHD iGPU, 16GB) is far
  below OmniParser's published A100/4090 numbers (0.6-0.8s/frame on real
  GPUs) — CPU/DirectML inference would likely run several seconds for
  detection+captioning, on top of a new process, a model download, a new
  timeout budget, and new crash/hang surface. 7-8B grounding models aren't
  practical locally on this hardware at all; they'd need a hosted GPU
  (cost, screenshots leaving the machine, 1-3s/call).
- Benefit if added: UFO2's own published ablation is the only grounded
  number available — hybrid UIA+vision gets **24.5%→28.6%** on OSWorld-W,
  roughly +4 points absolute. That's a modest, not transformative, gain,
  and M9R's planner models (Claude/GPT) already ground from screenshots
  today, so the marginal lift from a *separate* grounder is likely smaller
  here than in papers built around weaker planners. No public benchmark
  can tell us M9R's actual number — it has to be measured.
- If built later: scope it narrowly — detection only (no captioning), run
  only when the *recalibrated* trigger (P0-1) finds a large unlabeled leaf
  region with no children (the real "canvas" class: Paint, terminals,
  canvas-based web content), with a hard timeout that falls back to the
  plain screenshot.

**Plain-language bottom line for the owner's question:** adding vision
now would not get you to "reliably any app/any website" — it treats a
symptom while the two confirmed root causes of the actual slow/failing
runs (a mistyped/stale revision token, and a check the agent was allowed
to send that could never pass) are unrelated to missing visual
information and go on being slow regardless. Vision only helps the minority
case that really is pixels-only (canvas/terminal/game surfaces) — there,
UFO2's own numbers say it's a real but modest (~4pt) improvement, not a
fix. Websites are not meaningfully a vision problem at all right now:
Chrome already exposes nearly every control by name; their fallback
problem is the same miscalibrated trigger, not missing information.

### C. Remaining unconfirmed items — resolved as far as read-only evidence allows

- **Nov 22 crashes:** root mechanism confirmed (`panic=abort` via
  `0xc0000409`/`FAST_FAIL_FATAL_APP_EXIT`, on a background thread, ~1s
  after a dev-build process start) but the exact panicking function
  remains unconfirmed — no matching PDB survives for that build. A
  `RADAR_PRE_LEAK_64` report for the same process at 4:56pm the same day
  was also found; significance unconfirmed.
- **Nov 28 hang:** still unconfirmed — no stack captured (LocalDumps only
  captures crashes). A separate, differently-signed hang from Nov 19 was
  also found, suggesting hangs may not share one root cause.
- **Stage-manager PID-reaper (`windows-desktop-stage.ts:1829-1841`):** no
  evidence it has ever killed a live broker helper — no invocation of the
  `m9r stage` CLI path appears anywhere in shell history or any agent
  transcript searched. The latent risk itself is confirmed in code and
  unchanged: it SIGKILLs any PID listed in a shared file with no check of
  image name or process-start time, so a reused PID from an unrelated
  process could be killed with zero logging. Separately: broker.log was
  98.8% progress-watchdog spam until an installed fix (`75a7e505`) stopped
  it on Nov 28 — this pushed all pre-Nov-28-06:48 log history out of the
  file, which is why the Nov 22 crash window has no broker-log corroboration.
- **WebView2 renderer-to-window mapping:** resolved — see correction above.

### D. New/sharpened fix list for Codex (adds to, doesn't replace, Part 1-2's list)

- **P0-1 — recalibrate the fallback trigger**
  (`computer-use-mcp.ts:992-1019`): exclude custom/canvas elements that
  have children (containers); ignore elements under ~8×8px and shell
  elements when the task targets an app window; only mark "partial" when
  unlabeled actionable leaves exceed ~10% of actionable leaves, OR a
  childless custom/canvas leaf covers ≥25% of the window; for sparse
  unlabeled controls send a crop or `unlabeled:true`+rect instead of a
  whole-window capture; stop resetting status to "complete" at `:1017` —
  report "partial" with its reason; split the fallback ledger by reason
  and by app (it currently conflates tree-incomplete, truncated-tree,
  popup-evidence, and `retainActionPixels` causes into one 37% figure).
- **P0-2 — label recovery, no model needed:** add HelpText,
  FullDescription, LegacyIAccessible Name/Description, and LabeledBy to the
  cached UIA properties (`shell_accessibility.rs:66-91,599`); fall back to
  a humanized AutomationId or a single text/image child's name
  (`cua-stage-driver.ts:2122`); tag each label with its `labelSource` so
  the recovery rate can actually be measured after the change.
- **P0-3 — revision handling** (`:869`, `:2234-2237`): accept a superseded
  revision when the underlying change fingerprint is unchanged
  (`compareObservationFingerprint` already exists for this); otherwise
  return a specific refusal code *with* the fresh observation attached
  (today `latestEvidence` is left undefined on refusal); consider shorter
  revision tokens to cut transcription errors like the one that cost T655
  ~15s.
- **P0-4 — input validation** (`:2207-2210`): refuse before dispatch when
  `expectedLabel` equals the clicked control's own label or any button's
  label (catches exactly the bad-input pattern that cost T654 ~17s);
  error message should include a concrete example ("Display is 1").
- **P1-5 — trim observation payload size:** the Calculator observation was
  ~34K tokens and got truncated by Codex's exec gateway; drop the
  duplicated bare `structure.elements` ref list and the repeated
  capabilities text; use short refs.
- **P1-6 — concrete §0 tracing spec:** one `[mcp-call]` log line per tool
  call carrying `callId, tool, taskId, receivedAt, firstBrokerRequestAt,
  lastBrokerResponseAt, respondedAt, outcome, refusalCode,
  responseTextBytes, imageBlocks, issuedRevision, suppliedRevision`; split
  refusal codes into `target-unknown / identity-mismatch / task-mismatch /
  view-mode-mismatch / window-changed / revision-superseded (with issuing
  + superseding call IDs) / revision-never-issued`; keep the last 16 issued
  revisions per target to tell a typo apart from a stale-but-valid one;
  carry `callId` through to broker stage-timing (observe calls currently
  have no operation ID at all); have the broker record
  `perf_hooks.monitorEventLoopDelay` plus local-store write duration per
  `callId`.
- **P1-7 — hang capture and recovery (separate from crash capture):** retain
  symbols for candidate builds; on repeated stale UI/renderer pulses, let the
  broker trigger a bounded overlay-host minidump (`MiniDumpWriteDump` via
  native-input-host). The recovery path now waits for a sustained stall, checks
  the same PID/image/start-time generation, relaunches the verified installed
  overlay, and opens a circuit after three recoveries in ten minutes. WER
  configuration, WebView-child dumps, and wait-chain/suspend-resume capture
  remain separate work; source changes still require the locked build/install
  flow and owner acceptance before being called live.
- **P2-8 — reaper safety:** verify image name + process-start time before
  the stage-manager's PID-file reaper kills anything; log every reap; key
  the PID file to the owning broker process rather than a shared file.
- **P3-9 — grounding layer:** deferred — see §B. Only revisit after P0-1
  through P1-5 ship and are re-measured for about a week, per-app.

### Updated suggested order (supersedes the Part 1-2 order for this slice)

Insert P0-1 through P0-4 immediately after the original step 2 (§1a/§1b/§1c
routing fix) and before step 3 — they're similarly contained, now have
concrete file:line fixes, and P0-3/P0-4 directly address the two confirmed
real costs in T655/T654 (~15s and ~17s respectively) that Part 1-2 had
flagged as an open disagreement. Do P1-6 (tracing spec) as part of §0
itself, not after it. Treat P3-9 (grounding layer) as explicitly out of
scope until a week of re-measurement under the recalibrated trigger exists.

## Implementation ledger — 2026-11-29

These are source commits only. No integrated build, install, or owner acceptance
is claimed by this ledger.

| Punch-list area | Commits | Source checkpoint |
| --- | --- | --- |
| §1a explicit recipient routing | `7b10be01`, `e50e26e2` | Owner-selected recipients are authoritative and teammate assignment is fenced. Desktop transport omits the optional recipient field when there is no selection. |
| §D P0-1 / §D P0-2 observation quality | `fe8cdc95`, `4a151a9e` | Screenshot fallback is calibrated; labels can be recovered from cached accessibility metadata. |
| §D P0-3 / §D P0-4 revision and effect safety | `d5211b32` | Bounded revision history, same-context stale rebinding, useful refusal evidence, and invalid expected-effect preflight. |
| §D P1-5 payload | `07cf4d75` | Observation compaction removes duplicate fields and keeps element refs, unmatched elements, and differing evidence available to clients. |
| §0 / §D P1-6 timing correlation | `ad184f44`, `b0a42910` | MCP call IDs flow through broker/native timing, and event-loop delay and operation-store timing are recorded. Tracing loads under Node's native TypeScript stripping. Provider and stdio boundaries remain partially inferred. |
| §0 overlay logging and independent readiness | `d5211b32` | Bounded local overlay log records panic payload/location and WebView2 failures; heartbeat separates broker, UI, renderer, and frame progress so visibility is not inferred from one signal. |
| Broker diagnostics on closed pipes | `5b1fbd37` | Stdio errors are handled on their own streams. A failed stderr stream no longer feeds errors back through the broker's process-level handlers, which continue to report unrelated errors while stderr is available. |
| Native dictation stop | `ecc97546` | Stop waits up to 60 seconds for a transcript. A timeout preserves the worker's session lease until actual completion. A disconnected worker clears the session and reports that dictation needs an overlay restart. |
| §1d store write cost | `b3e9d1ff`, `73fc36a6`, `7e03f1a3`, `fe7e3a5a` | Atomic rename retry honors the configured lock wait; stage timing batches share a nearby durable write or flush after 150 ms; receipt-only mutations clone only the changed receipt collection; truncated-only temp recovery skips an empty full rewrite while preserving damaged evidence. Every ordinary durable update still serializes and atomically replaces the full JSON snapshot, so the main write-cost and SQLite decision remain open. |
| §2 process checks and readiness race | `6a22db18`, `7d2c6e9f` | Broker cleanup and overlay process discovery are asynchronous and time-bounded; the cursor-host READY timer yields and rechecks before recovery. A complete Job Object owner is not in place, and image/PID sweepers remain active pending safe lifecycle coverage. |
| §1g duplicate surfaces and launch | `bda8d12d`, `96b786b7` | Unused remote workspace/chatter surfaces removed; app WebView is lazy; no-argument duplicate resident launch is ignored. |
| §1h cursor overlay | `80c716fb` | Redraw is bounded to active graphics, idle polling is removed, and ACK queue lock is released before rendering. Mixed-DPI and CPU impact still require Windows acceptance. |
| §D P2-8 orphan helper reaper | `a3e98e94`, `fbc2a617` | PID records are owner-scoped and require matching image path plus process-start generation; termination uses the verified process handle, and replacement waits for confirmed helper closure. Windows recovery remains unverified. |
| §0 / P1-7 overlay hang diagnostics and recovery | `2d1d7822`, `43a38e28`, `613ae8dd`, `a59fe592` | Repeated stale pulses trigger a bounded, identity- and build-matched external minidump. Sustained stalls now trigger a same-generation termination and verified-overlay relaunch, capped at three recovery attempts per ten minutes. Windows uptime and awake-time samples add the last detected sleep/hibernation gap to local diagnostics. Candidate and direct Windows builds archive verified symbols and provenance outside runtime assets. WebView-child dumps, WER configuration, wait-chain capture, and live acceptance remain open. |
| §1e exact button sequence | `3d1bfe21` | Exact background UIA button activation folds a separate HWND/PID inspection into the native invoke while checking process generation and UIA runtime ID. Per-step pre-read, post-action effect/popup evidence, receipts, and stop-on-uncertainty remain. The delayed Calculator expression fixture requires a follow-up probe when the first complete read is early; immediate effects skip probes. Windows latency is unmeasured. |

### Release-suite investigation

The original suite timed out because a failing desktop transport assertion
left its subscription interval active. After the transport fix, all 18
pill-shell cases exited normally. Eight focused MCP and payload cases passed
after the loader and payload corrections. The managed-provider queue failure
did not reproduce in the focused run, which passed all 21 cases.

The sandbox refused localhost TCP for four Mission Relay tests and three
owner-pipe cases that also exercise HTTP. An authorized localhost rerun passed
all 22 tests across both files. An authorized rerun of release batch 2 used
the normal runner flags and passed all 574 tests across 42 files. The full
release suite, candidate build, and install remain unverified at this
checkpoint.

Still open: §1d full-snapshot serialization/write cost and the durable store
migration decision (receipt cloning and recovery coalescing are contained
mitigations, not a row-level store);
§0 crash-dump/WER owner setup, UI wait-chain evidence and Windows acceptance
of the suspend-gap signal;
durable retention for direct-build symbol archives on ephemeral CI; §2 safe
Job Object child ownership and retirement of image/PID sweepers (PID
post-enrollment races and mixed child lifetimes remain); §1e further
observation reduction only where a native targeted wait can preserve delayed
effect verification (the extra HWND/PID check is removed for eligible exact-
button activations); and integrated Windows build, acceptance,
crash/hang, performance, and clean-install passes. The new dump capture and
the §1e optimization have source-level checks only; Windows runtime behavior
and task latency are not yet verified. §P3-9 grounding remains deliberately
deferred until measured evidence supports revisiting it.

### Installed candidate checkpoint (2026-11-29)

The source-only checkpoint above was subsequently built and installed through
the locked `BUILD_INSTALL_FLOW.md` path. The candidate gate's full-project
typecheck and aggregate behavioral suite passed on the final clean source
checkpoint. A prior sandboxed suite attempt was not treated as acceptance: it
reported localhost `EACCES` and exposed three real regressions, all fixed in
separate commits before the successful candidate run:

- `b0a42910` removes a TypeScript constructor parameter property that Node's
  native strip-only test loader cannot parse.
- `07cf4d75` preserves structured observation control refs and reconstructs
  compacted fields losslessly; the previous compaction broke MCP contracts.
- `e50e26e2` omits an absent `recipients` field instead of serializing it as
  `undefined`, which had failed a pill-shell test and left its polling interval
  alive.

Additional commits in the same pass:

- `5b1fbd37` keeps broker error reporting from recursively writing to broken
  stdio pipes.
- `ecc97546` bounds dictation stop at 60 seconds while retaining the active
  recognizer lease until the worker actually finishes or disconnects.
- `613ae8dd` records Windows sleep/hibernation gaps beside same-process/build
  overlay hang diagnostics.
- `4f693799` reconciles the ledger with those changes and the suite findings.

Candidate source commit: `4f69379974252b80099b3afadcc55572636047fd`.
Runtime build ID: `1119df7aa9c8b4bf45e3dcdfe7e84dc8d4af8fca94d96e8267543b1aaa63dfb8`.
Installer ZIP SHA-256: `4891869c4e9cb33084d8d8d6bceeff66935032026c7df038d94cc14d53ff07eb`.
The local-only tag `release-20261129-reliability-candidate-v1` satisfies the
installer's tag guard and was not pushed. Installation completed; the installer
reported the managed broker running and the pill started. SHA-256 checks for
the installed build-info, overlay, engine, broker, and native helper all match
the candidate runtime. Owner-run live task acceptance, crash/hang reproduction,
and latency comparison remain outstanding.

The following are still not implemented or verified and are not implied by the
successful install: SQLite/row-level state migration; full Windows Job Object
ownership and removal of broad sweepers; provider/stdio call-ID correlation
where providers do not emit compatible IDs; UI wait-chain capture; owner/admin
WER LocalDumps configuration; private off-runner PDB retention (the GitHub
repository is public); and Windows runtime acceptance of delayed effects,
dictation recovery, process recovery, and cursor CPU/mixed-DPI behavior.

## Big Improvement

2026-11-30. A full-system, read-only external review (Gemini 4 Neon) audited
the repository at commit `e411a0601a6dd98b397a66f85441f8fa37aecd1c` against
Microsoft Hybrid Computer Use, Cua Driver, Vercel Agent Desktop, OpenAdapt,
HeyClicky, and Haystack 3.0, then produced the ordered build plan below after
being given the real local checkpoint (git status/diff, tsc error count,
`.m9r` artifact inventory) and this session's existing findings. Verdict at
the time: No-Go for launch; top contributors were the synchronous
`Atomics.wait` store (`local-store.ts`), the per-click 95 MB `m9r-engine.exe`
spawn from the Tauri pill, and uncached/over-eager UIA + screenshot overhead.
Executing in strict order below, one phase at a time, with explicit owner
sign-off before starting the next phase; each phase commits on
`codex/recovery-build-20261110` before moving on.

Baseline this plan was built against: branch `codex/recovery-build-20261110`,
HEAD `5d9484ee3f90032b71da0d1f60e16a43206e93b6`; mid-migration async
`local-store.ts` (4 files staged, 21 unstaged, 697 `tsc --noEmit` cascade
errors expected mid-migration); `process-tree-termination.ts` implemented;
`page-notes-store.ts`'s async lock fix temporarily backed out pending its
sync prompt-builder callers being converted too.

### Phase B0 — Pre-flight checkpoint & baseline freeze (0.5 day)
Record the current `tsc --noEmit` error breakdown by file; confirm
`process-tree-termination.ts`/`.test.ts` are wired into
`scripts/build-cli.mjs`, `scripts/test-files.json`, and
`scripts/test-suite-runner-core.mjs` with no drift; document whether
`m9r-hook.exe`'s absence from `release-assets/accepted-runtime.json` (present
in the Oct 29 live manifest) is intentional.

### Phase B1 — Finish async `local-store` + `page-notes-store` migration (1-2 days)
Finish the ~80%-complete async conversion across all remaining production
callers and ~35 test files; serialize async event callbacks in
`web-broker-core.ts` (`onExtensionMessage`/`onExtensionClosed`) and
`claude-delivery.ts` (`handleExit`/`onEvent`) so two rapid events can't
interleave mid-`await`; preserve single-transaction atomicity inside
`local-store.ts`'s `update()`; drain in-flight writes on broker shutdown;
re-apply the non-blocking async lock to `page-notes-store.ts` and convert its
remaining sync callers. Exit: `tsc --noEmit` = 0 errors, full native +
web-broker + page-notes-store test suites pass, clean commit.

**B1 status: complete.** `tsc --noEmit` = 0; `test:web-broker` = 98/98;
`process-tree-termination.test.ts` + `page-notes-store.test.ts` = 7/7; full
`npm test` = 2919/2922 (3 pre-existing failures, verified via zero `git diff
HEAD` on every production file each exercises, and left untouched as out of
scope for this phase):
- `scripts/task-evidence-runtime-build.test.ts` — "task evidence records only
  validated build ids for the runtime that executed the task" (zero diff on
  `approval-commands.ts`'s `runTaskLog`/`local-store.ts`'s evidence path).
- `scripts/memory-injection.test.ts` (2 tests) — "SessionStart auto-injects
  shared global memory..." and "the injected slice is a real bounded merge...";
  both exercise `mergedMemory()`/`memory-log.ts`, neither touched by this
  phase (`hook-handler.ts`'s only diff near this path is an added `await` on
  `sweepExpired()`).

Also fixed, as genuine regressions this phase's migration introduced (not
pre-existing): a lost single-turn coalescing guarantee in
`managed-provider-supervisor.ts`'s `ensureConnection` once `createConnection`
could return a `Promise` (two concurrent callers could each construct their
own connection before either landed in `entries`); an unhandled-rejection leak
from a dangling `.finally()` on the same code path; and several
`multiplayer-dispatch-fence.test.ts`/`multiplayer-runtime.test.ts`/
`native-feed.test.ts` test files missing `await` on now-async store calls.

### Phase B2 — Eliminate per-click `m9r-engine.exe` spawns, idle polling, uncapped logs (2-3 days)
Replace Tauri pill commands' `spawn_blocking(engine_call(...))` with a
persistent client over the broker's named pipe/loopback (keep `m9r-engine.exe`
only as a cold-start fallback); replace the 250 ms feed-file-stat loop and
WebView2 poll with broker push; replace the 700 ms fullscreen watcher with
`SetWinEventHook`; throttle/event-drive the 16 ms click-through watcher; cap
`broker.log`/`cursor-overlay-debug.log` via `capped-log.ts`. Exit: pill send
ACK < 25 ms p95; zero `m9r-engine.exe` spawns during normal use; idle CPU
< 0.3%; logs stay bounded.

**B2 status: complete, verified 2026-12-01.** `pill_owner_action` in
`overlay/src-tauri/src/main.rs` calls `owner_pipe_request` (the persistent
broker pipe client) first; `engine_call`/`find_engine` only runs once per
process via `COLD_ENGINE_FALLBACK_USED`, matching the cold-start-only
requirement. `SetWinEventHook` is wired for foreground/location transitions
(main.rs ~1508-1528), replacing the fullscreen-watcher timer.
`src/lib/native/capped-log.ts` is used by `m9r-web-broker.ts`,
`agent-cursor-overlay-host.ts`, and `m9r-mcp.ts`. `tsc --noEmit` = 0; full
`npm test` = 2938/2938 (the 3 pre-existing failures noted under B1 are
fixed as of this commit).

**B3 status: flagged, not fully closed, 2026-12-01.** `test:desktop-stage` =
203/203. However the UIA cache audit is incomplete: `shell_accessibility.rs`
still has ~30 raw `Current*()`/`GetCurrentPattern()` COM calls, concentrated
in the point-activation/ancestor-walk path (`ElementFromPoint` hit-testing
and its up-to-4-ancestor ambiguity walk) rather than the bulk tree-snapshot
path, which does use `IUIAutomationCacheRequest`/`Cached*()` via
`ElementFromHandleBuildCache`/`GetFirstChildElementBuildCache`. This may be
an intentional split (hit-testing arguably needs a live read, not a cached
snapshot, to resolve which element was actually under the click), but it
was not confirmed against the original audit requirement, and no automated
harness exists in this repo to measure the other three exit criteria (UIA
read < 80ms p95, >= 50% wall-clock/token reduction on Calculator/Notepad/
Chrome, prompt-injection fixture blocked 100% — no such fixture test was
found under `scripts/`). Per standing instruction, this phase is flagged
rather than blocking: B4 proceeds next. Revisit this UIA audit gap and add
the missing perf/safety benchmarks before calling B3 truly exit-gate-clean.

### Phase B3 — UIA cache audit, action batching, intent & safety hardening (1-2 weeks)
Verify every UIA call site in `shell_accessibility.rs` uses
`IUIAutomationCacheRequest` + `Cached*()` reads, not raw `Current*()` COM
calls; fix remaining `test:desktop-stage` DPI/coordinate regressions without
weakening fail-closed checks; keep active provider/model selection in owner memory while preserving its durable preference file (the prior `selectionPath` wording referred only to the file-path helper, not active selection state); add
HCU-style 1-16-step batched semantic actions with staleness checks and AX
diffs; default `includeScreenshot: false` when UIA/DOM refs exist; demote
`universal-intent-resolver.ts`'s regex classifier to deterministic
safety/target checks and let the model pick channels; wrap DOM/UIA/OCR text
in untrusted-data envelopes with broker-side policy gates independent of
model output. Exit: `test:desktop-stage` 100%; UIA read < 80 ms p95; >= 50%
wall-clock/token reduction on Calculator/Notepad/Chrome; prompt-injection
fixture blocked 100%.

### Phase B4 — SQLite WAL storage engine & deep runtime telemetry (1 week)
Swap `LocalStore`'s backing engine to SQLite WAL (`busy_timeout=3000`,
`synchronous=NORMAL`) behind the identical async API from B1; move
`page-notes-store.ts` into the same DB; remove remaining `Atomics.wait` rename
retries in `atomic-file.ts`/`web-authority-store.ts`/`feed-writer.ts`; add
event-loop-lag, RSS/CPU/handle, and provider-TTFT-vs-tool-exec telemetry.
Exit: event-loop lag p99 < 25 ms under 20 concurrent writes; zero orphaned
lock dirs after a simulated crash+restart; full non-overlapping waterfall for
10 live tasks.

### Phase B5 — Real multiplayer teamwork & empirical crew routing (1-2 weeks)
Persist mutation lease epochs in SQLite for clean crash recovery; wire the
unused `multiplayer-surface.ts` into the runtime; replace the 700 ms
`bridgeTimer` poll with event-driven dispatch; add a shared task-DAG
blackboard for typed subtasks with explicit surface scopes; add an empirical
crew router (`relationship-log.jsonl`) that tracks verified outcome/time/cost
per provider+model+surface+task-kind to suggest or select the best agent.
Exit: live 2-provider concurrent run on independent surfaces, verified
overlapping timestamps, 0 focus steals, 0 duplicate dispatches, clean
stop-one isolation. Acceptance must also cover agents collaborating on the
same window/tab. Same-surface work may parallelize planning and non-mutating
analysis, but mutations must coordinate through the shared surface lease so
agents do not race focus or duplicate actions. The shared-surface run must
have 0 focus steals, 0 duplicate or conflicting mutations, and clean stop-one
isolation.

### Phase B6 — Adaptive trace-to-skill compiler (2-3 weeks)
New `skill-compiler.ts`/`skill-runner.ts`/`skill-registry.ts`: distill a
verified task's minimal step sequence into a parameterized, inspectable local
Skill (CLI/CDP/UIA selectors + pre/postconditions + rollback); replay
deterministically (< 500 ms, $0 LLM) on matching requests; on precondition
failure at step k, pause and invoke the LLM only at that step to repair the
anchor and re-compile; expose a progressive-disclosure skill index (names +
triggers + param schemas only) to keep crew prompts lean. Exit: 5 real
multi-step Windows workflows compile, replay >= 10x faster at $0 LLM cost,
and self-heal on a simulated UI control rename/move.

### Phase B7 — Notch UI overhaul (1-2 weeks)
Remove the cartoon character icons for monochrome provider marks + status
rings; replace the empty chat void with a Work & Relief surface (one row per
running agent: handle/target/verb/lock state/Stop) and stamped proof receipts
(verified/time/cost, with undo and fast-replay); fix dictation UX to show a
live audio-level bar and a quiet inline silence hint instead of a permanent
"(Didn't catch anything)" bubble. Exit: expanded notch shows live agent state
+ proof receipts + clean dictation feedback, zero console errors, keyboard
accessible.

### Phase B8 — Release parity, rollback & 10-domain live acceptance gate (1 week)
Clean `sourceDirty: false` candidate build matching `accepted-runtime.json`
(resolve `m9r-hook.exe` parity); verify autostart + full reboot survival;
wire one-click Update & Restart with hash-checked rollback; run and record
receipts for the 10 live acceptance gates (Calculator/Notepad; background
window read; Chrome multi-tab; form fill with approval pause; file
save+move+hash readback; Electron/canvas visual-zoom with stale-capture_id
refusal; mid-turn stop/crash/sleep-wake recovery; 2-provider stop-one
isolation; prompt-injection red-team; long integrated Chrome+Calculator+
Notepad+file gate). For applicable app tasks, exercise all three window
states: already open and visible, already open but minimized, and no existing
window (agent launches it). Record the starting state and verify the agent
selected/restored/launched the intended window rather than a duplicate.
Launch gate: all 10 domains and applicable window-state variants pass on a
clean promoted candidate with verified rollback and reboot survival.

Execution rule for all phases: never weaken a fail-closed assertion to make a
test pass, never promote a candidate with `sourceDirty: true` or a failing
`tsc --noEmit`, and keep every new `src/lib/native/*` module in sync with
`scripts/build-cli.mjs`. Each phase requires explicit owner sign-off before
the next phase starts, so another agent (this session, a background agent,
or Codex) can pick up at the next unstarted phase from this document alone.

### B0 result — DONE, awaiting sign-off to start B1

- `tsc --noEmit` baseline (697 errors, grouped by file and the full list) saved
  to `diagnostics/tsc-baseline-2026-11-30.txt`. This count is the expected
  mid-migration cascade from the in-progress `local-store.ts` async
  conversion, not a steady-state defect count.
- `process-tree-termination` is cleanly wired with no drift: present in
  `scripts/build-cli.mjs`'s module list, `scripts/test-files.json:14`, and
  `scripts/test-suite-runner-core.mjs:13`.
- `m9r-hook.exe`'s absence from `release-assets/accepted-runtime.json` is
  **intentional, not a gap**: `scripts/build-engine.mjs:228-234` explicitly
  detects the legacy `m9r-hook`/`hook` invocation and exits with "The legacy
  provider hook path has been removed. Start the M9R-owned broker instead."
  The binary is retired; the allowlist correctly has no entry for it.
