# M9R master reconciliation and cursor overlay audit — 2026-12-11

Read-only audit (Opus subagent), branch `codex/recovery-build-20261110`. No code changes, no
commits, no branch switches. Read local runtime evidence directly (`cursor-overlay-debug.log`,
`cursor-dispatch-diagnostic.log`, `state.db` opened read-only, broker logs, the installed
`m9r-web-broker.exe`) in addition to source and docs. This reconciles every prior audit in this
repo (the 33-family recovery plan, the stale-state audit, the task-history report, the punch list,
the evidence ledger, B3, and today's
[M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md](M9R_MULTIPLAYER_COORDINATION_AUDIT_2026-12-11.md))
plus `M9R_RECONCILED_AUDIT.md` and `CODEX_HANDOVER_STATUS.md` at the repo root, and adds a dedicated,
from-scratch audit of the cursor overlay — the one major subsystem that had never gotten one despite
33 combined repair attempts.

## Headline findings

1. **The installed broker kills its own cursor renderer every few minutes.** Commit `952d6700`
   (Dec 10, "Treat owner messages as normal agent turns") inverted the orphan-sweep logic in
   `src/lib/native/agent-cursor-overlay-host.ts:109-138`: it now terminates a helper only when that
   helper's parent (the live broker) still exists, and skips real orphans. Live proof: helper exit
   code 1 at 14:59.97, 30:02 and 65:02 after spawn on Dec 11 (code 1 = `Win32_Process.Terminate`),
   matching the 5-minute sweep interval at `scripts/m9r-web-broker.ts:251`. The installed
   `m9r-web-broker.exe` contains this code. This is the direct, confirmed cause of "the cursor just
   disappears mid-task."
2. **The fix-and-revert cycle is visible in the last 72 hours of commits**, not just a historical
   pattern: `952d6700` inverted the sweep; `ab222470` (today, 30 files) silently deleted an earlier
   fix (`45bfa6ac`, Dec 9) that moved the cursor before dispatch on replace/append actions, while its
   own regression test still passes because it only checks that *some* marker update happened;
   `c92cdbfe` (Dec 8) is the direct cause of multiplayer finding MP#10; today's own `e5a127f1` is the
   direct cause of multiplayer finding MP#5.
3. **The cursor renderer itself is not the root cause.** Every live cursor-overlay move since task
   T700 acknowledged with zero errors. The cursor "never moves" because: it's only asked to move on
   a minority of action routes; it's never moved during observation/model-thinking (most of a task's
   duration); and once the renderer is killed by finding #1, nothing re-shows it for the rest of the
   task.

## 1. Reconciliation of all 33 families

"MP#" = the 22 findings in the multiplayer audit. No family has whole-family *installed* acceptance.
The one installed receipt that exists (families 28/32) is an identity check only, not a behavior
check, and its timestamp (`2026-12-12T01:31:45Z`) is ~4 hours in the future relative to when it was
read — an evidence-integrity defect on its own.

| # | Family | Since Dec 10 | Real current status | Maps to multiplayer finding |
|---|---|---|---|---|
| 1 | Cursor ownership/teardown | `952d6700` sweep rewrite | **Regressed, live** — sweep kills live helpers | — |
| 2 | Cursor rendering/positioning/chatter | `ab222470` | **Open, partly regressed** — most actions never move the marker; today's Rust `pulse` has a snap-back bug | — |
| 3 | Helper/MCP cleanup | `952d6700`, `763ab209` | **Regressed** — inverted sweep means real orphans are never killed | — |
| 4 | Stale observation/rebase | `ab222470` (P0-E) | Source only, unverified | — |
| 5 | Observation quality/geometry | `ab222470` (500ms UIA budget) | Source only; B3 latency gate still missed (~450ms mean vs 80ms p95 target); 40% `m9r_computer_observe` error rate never re-measured | — |
| 6 | App inventory/alias | none | Source only | — |
| 7 | Window binding/launch | none | Open — T775 shows 2 launches, 1 error, 16.7s launch / 14.3s resolve | — |
| 8 | Background launch intent | none | Source only | — |
| 9 | Window claim retention | none | Source only | — |
| 10 | Semantic outcome/Calculator | none | Source only | — |
| 11 | Text delivery/edit | `ab222470` | **Open** — dropped-character bug still has no reproducer | — |
| 12 | Input routing/foreground | none | Source only | — |
| 13 | Save dialogs | none | Partial — most Gemini P1-09 defects unaddressed | — |
| 14 | Timeout/uncertain dispatch | `ab222470`, `af61125c` | Source only | — |
| 15 | Evidence/false completion | `ab222470` (P0-E) | Open at workflow level | **MP#3, MP#13** |
| 16 | Owner request routed as conversation | `952d6700` | Fixed for recorded phrasings; ordering/intent still brittle | **MP#16** |
| 17 | Grounding/stale instructions | `952d6700` | Open — prompts contradict themselves | **MP#17, MP#21** |
| 18 | Session identity/reconnect | `952d6700` | Source only | partly MP#7 |
| 19 | Delivery/replay/wakeup | `ab222470`, `af61125c` | **Open, live** — root of today's bug #4 | **MP#2, MP#4, MP#6, MP#7** |
| 20 | Task scoping/aging | `ab222470` (P0-A lineage) | **Open** — 30-min aging still kills long workflows | **MP#1, MP#8, MP#14, MP#22** |
| 21 | Pause/cancel/incomplete | `ab222470` (approval scoping) | **Open** — same class as Gemini P0-08, recurring in new code | **MP#9, MP#15, MP#20** |
| 22 | A2A approval/routing/answer-back | `f69ccf72`, `e5a127f1` | **Open; today's fix created MP#5** | **MP#1, MP#4, MP#5** |
| 23 | Shared multiplayer ownership/fences | `c92cdbfe` | **Regressed by its own fix** — Batch 5's task-ended→`complete()` causes MP#10 | **MP#10, MP#18, MP#19** |
| 24 | Store locks/latency/integrity | none | **Open, live** — "SQLite" store is one row rewriting a 3.45MB blob on every write; WAL is 68MB; stale `state.lock.pending-*` dirs from Dec 1-2 still on disk | — |
| 25 | Memory/notes/rollback | none | Durable undo unresolved | — |
| 26 | Broker latency/watchdog/shutdown | `763ab209` | **Open, live** — installed build shows `maxPollGapMs` 2,011-10,549ms today | — |
| 27 | Provider startup | none | Source only | — |
| 28 | Installer/updater | `952d6700`, `598ebbd8`/`76b43af0` | Identity-only receipt, bad timestamp; real update button never live-tested | — |
| 29 | Pill presentation/stream | — | Open | **MP#11** |
| 30 | Legacy browser | none | Retired | — |
| 31 | Approval/policy scope | `ab222470` | Source only | — |
| 32 | Packaging/build | `8fde225e` | Identity receipt only | — |
| 33 | Tool schema/refs | `952d6700` | Source only; first T756 envelope error never root-caused, logs rotated away | — |

**Multiplayer findings fitting no existing family:** MP#12 (synthesis can double-launch) is new —
the owner-workflow synthesis layer didn't exist before Dec 10. MP#2, #3, #6, #11 also live in that
brand-new, test-free layer.

**The same race keeps recurring under different names:** Gemini's P1-06 ("`bridgeOnce` starts a
turn without reserving `active`") and P0-08 ("pause undone by `bridgeOnce`") were both marked done
on Dec 7 — and reappeared Dec 10 in the new workflow pump as MP#7 and MP#9.

## 2. Cursor overlay audit

### What's supposed to move the cursor, and does it?

Path: an action function in `cua-stage-driver.ts` calls `updateM9rCursorOverlay` (`:1283`) →
`cursorOverlayHost.upsert` (`agent-cursor-overlay-host.ts:413`, writes JSON to the helper's stdin) →
Rust `upsert` (`cursor_overlay.rs:253`) sets a dirty flag, wakes the UI thread (`:1495`), renders via
the frame timer (`:1532-1556`, `UpdateLayeredWindow`), acks back.

The signal only originates on specific routes:

| Route | Cursor behavior |
|---|---|
| `clickElement` | Moves before dispatch (`:4155`) |
| `click` / `clickDesktop` | Moves before dispatch |
| `scrollElement` | Moves before dispatch |
| drag | Follows drag progress |
| replace / append | One edit cue, only after dispatch |
| keyboard | Pulses in place; moves only if a field point was remembered (`:1303`) |
| observation | Never moves |

When it fires, it does reach the renderer (154 input dispatches since T700, 90 marker moves, 62
position events, 0 errors on any cursor phase) — but in 7 of 37 tasks with input, the marker never
moved at all (e.g. T775: 7 inputs, 0 moves; T782: 7 inputs, 7 in-place pulses, 0 moves). Native
render-and-present takes 17-203ms; ack round trips take 0.4-3.9s, almost entirely broker event-loop
delay, not renderer cost.

**Verdict:** both "wrong root cause fixed repeatedly" AND "needs a different design." The Rust
renderer (`cursor_overlay.rs`) is mostly sound — keep it. The TypeScript presence layer needs a
redesign.

### Findings

1. **C1 — The orphan sweep is inverted and kills the live renderer.**
   `agent-cursor-overlay-host.ts:122-133`, scheduled at `m9r-web-broker.ts:251`. Confirmed by code,
   live exit codes/timing, and the installed binary. **Blocks demo.** Skips when the parent is
   missing and skips when the parent is newer than the child — so only a helper with a real, live
   parent reaches `Terminate`. The doc comment (`:104-108`) and broker comment (`:249`) both claim the
   opposite of what the code does. The existing test only regex-checks the script text, encoding the
   same inverted rule, so it can't catch this.
2. **C2 — Nothing recovers after the helper dies.** `agent-cursor-overlay-host.ts:325-337` clears
   presentation flags but the stage keeps `cursorPresentationTask`, so `ensureCursorPrimed`
   (`task-desktop-stage.ts:944`) returns early and never re-shows the marker; `pulse`/`say` then
   silently return false. For a keyboard-only or semantic task, the cursor stays gone for the rest of
   the task. Confirmed. **Blocks demo.**
3. **C3 — By design, the marker only moves on a minority of routes.** Field points (needed for a
   keyboard-route move) are recorded only after coordinate clicks; `clickElement` clears them before
   every call; the common semantic UIA-invoke path never records one. The marker first appears at
   the pill, so a keyboard task leaves it parked there the whole task — exactly "it turns on, it just
   never moves." Confirmed. **Blocks demo.**
4. **C4 — Nothing presents during observation or thinking**, which is most of a task's wall-clock
   time (T775: 134s in provider tool-event gaps alone). The P0-D rule "do not fabricate pointer
   movement, move only on verified action targets" guarantees a still cursor through the bulk of any
   task. This is a product-contract conflict, not a code bug — needs an owner decision. Matches the
   owner's own already-flagged "cursor idle feedback gap." **Blocks demo** (perception).
5. **C5 — First display depends on the pill, and the stored position gets wiped on every call.**
   `showAgentCursor` requires a fresh (≤6s), visible pill heartbeat, and every call re-creates the
   presentation record and drops `position` — which suppresses the pill chatter bubble. Likely
   explains the owner's separately-noted "chatter bubble never fired." If the pill is hidden on a
   keyboard-only task, no marker ever appears. **Flaky.**
6. **C6 — Rust `pulse` animates from a stale start point** (`cursor_overlay.rs:355-360` glides from
   the previous glide's stored start, not the marker's actual current position) — a visible snap
   backward then glide. Added today in `ab222470`, untested. **Misleading.**
7. **C7 — Broker stalls dominate presentation timing** (ack 432-3,896ms vs native render 17-203ms;
   `maxPollGapMs` hit 10.5s today) — the renderer is not the bottleneck. **Flaky.**
8. **C8 — Two chatter renderers fire for one event** (native `say` bubble + a full-monitor,
   always-on-top Tauri WebView that was deleted as unused Nov 29 and re-added Dec 9); inconsistent
   text-length limits (48 vs 160 chars) between them. **Misleading**, plus extra idle CPU.
9. **C9 — The cursor-movement contract keeps flipping between agents/days**, 5+ reversals since Dec
   3 (snap-to-target added, called "overriding the animation" and reverted, pre-replace move added
   Dec 9, removed again today) — this is the actual root process failure behind the repeat-repair
   pattern.
10. **C10 — The diagnostics can't see the live bug** — the diagnostic log only gets written on code
    paths live tasks never take; `[cursor-lifecycle]` goes to a stderr log that's been 0 bytes since
    Nov 14.
11. **C11 — Possible cross-wiring between two sessions of the same provider** via shared public-label
    fallback lookup. Suspected, not confirmed. Low severity.
12. **C12 — Continuous ~12.5Hz redraws while any marker is visible**, up to 30 minutes — matches the
    punch-list's idle-CPU warning. Low severity.
13. **C13 — No single owner for one marker's state** — it's spread across 6 maps in the stage, 6 in
    the driver, 4 in the host, plus the Rust map; a helper's death never propagates across them.
    Structural.
14. **C14 — Tests assert text/symptoms, not behavior** — would not have caught C1 or C9.

### Ranked fix order

1. C1 (before any demo) — fix the inverted parent-liveness check; replace the regex test with one
   that executes the real decision logic against fake process rows.
2. C2 — clear `cursorPresentationTask` on helper death and re-send known markers after respawn.
3. C4/C3 — owner decision on a truthful presence contract (e.g.: move to the observed
   window/element on observe; move before dispatch on any element action; use the UIA-focused
   element's bounds for keyboard; add a distinct idle indicator).
4. C5 — stop requiring the pill for first display; preserve `position` across re-ensure.
5. C6 — use the actual current position (not the stale glide start) in `pulse`; add a Rust test.
6. C9 — write the pre- vs post-dispatch movement contract in one place; make test names match their
   assertions.
7. C8 — pick one chatter renderer, delete the other.
8. C10 — keep diagnostic logs out of the real home directory during tests; persist broker stderr.
9. C11, C12, C13.

### Patches or rewrite?

C1 is a one-line inversion — fixing it removes the "vanishes mid-task" half of the symptom
immediately. **"Never moves" cannot be patched** — motion logic is spread across ~15 call sites in a
4,732-line driver, gated by a "never move unless verified" rule. It needs **one broker-owned
presence state machine per agent**, fed by task-lifecycle events and action receipts, driving the
existing (sound) Rust renderer. This is a rewrite of the TypeScript cursor presence layer only
(`agentSessions`/`cursorOverlayPresentations`/priming/reaper) — not of `cursor_overlay.rs`.

## 3. Overall picture

**Distinct open bugs/risks across every audit, de-duplicated: roughly 60-70.** About 25-30 of those
are confirmed demo-blocking or flaky. All of this sits on top of 33 families, none of which has
installed, behavioral acceptance.

| Source | Open items |
|---|---|
| Multiplayer audit (2026-12-11) | 22 |
| Cursor audit (this pass) | 14 |
| Gemini reconciled list, still open per Dec 7 handover (not independently re-verified) | ~16 |
| Phase 4 guardrails never done (`no-floating-promises` confirmed absent; 8 skip/todo markers) | 5 |
| Punch list / B3 / task-history items still open | ~10 |
| New cross-cutting finds today | ~4 (future-dated ledger timestamp, stale lock dirs, 68MB WAL, 47 worktrees) |

### Areas never audited by anything in this repo

Tauri overlay `main.rs` as a whole (2,330 lines; only launch/workspace examined); dictation
(`native_dictation.rs`, `ctrl_alt_hold.rs`); pill UI beyond message rendering; native input dispatch
(`windows_stage.rs` 2,730 lines, `win32.rs` 1,168 lines); the provider adapters as a unit; a real
security/authorization review (identity tokens, owner pipe, localhost broker HTTP, prompt
injection — B3 has fixtures only); the Next.js/Supabase cloud-notes path; the Cua driver runtime
dependency; the resource-overhead audit the owner already asked for; multi-monitor/DPI behavior; the
test suite's own quality (tests found so far assert symptoms/text, not behavior); onboarding (does
not exist yet).

### Honest assessment

**M9R is not demo-reliable.** Single-agent Calculator/Notepad tasks do work, but take 60-190s with
the first input often 50s+ in; the installed broker still freezes 2-10s at a time; the store rewrites
a 3.45MB blob on every write; multiplayer has at least six demo-blocking bugs; the cursor is visibly
broken, including a live self-kill bug.

The deeper problem is the process that produces this code: multiple agents (Codex, Claude) edit the
same files alternately with opposing intents, inside 30-file "recovery" commits; fixes are verified
by tests that check text/symptoms rather than behavior; at least 4 of the last week's fixes created
or reintroduced a bug. More patches in this same mode will keep producing exactly what's been
observed.

**Recommendation:**
- **Targeted rewrites of three core subsystems:** multiplayer coordination (one step graph, one
  dispatcher, one "done" check — per the multiplayer audit's conclusion); the cursor presence layer
  (above); storage and broker event-loop isolation (a real row-level store, finishing the
  long-outstanding Gemini P0-01).
- **Process rules going forward:** one writer per subsystem at a time; no mixed-subsystem
  mega-commits; every fix needs a behavioral test shown failing first; turn on
  `no-floating-promises` as a build error; no family closes without an *installed* run, not just
  source review.
- Everything else audited so far (installer, UIA/latency, app binding) is plausibly patchable as-is.

## Files that matter

`src/lib/native/agent-cursor-overlay-host.ts` (C1, C2) · `scripts/m9r-web-broker.ts:250-266` ·
`src/lib/native/cua-stage-driver.ts:1139-1479,4108-4343,4615-4646` ·
`src/lib/native/task-desktop-stage.ts:825-976,2197-2345` ·
`native-input-host/src/cursor_overlay.rs:238-376,1435-1598` ·
`overlay/src-tauri/src/main.rs:1460-1513` ·
`scripts/agent-cursor-overlay-host.test.ts:251-293` · `scripts/cua-stage-driver.test.ts:370-384` ·
`src/lib/native/multiplayer-runtime.ts:265-276` · `src/lib/native/local-store-sqlite.ts:211` ·
`M9R_RECONCILED_AUDIT.md` · `CODEX_HANDOVER_STATUS.md` · live evidence in
`~/.m9r/cursor-overlay-debug.log`, `~/.m9r/cursor-dispatch-diagnostic.log`, `~/.m9r/state.db`.
