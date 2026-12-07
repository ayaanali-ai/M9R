# Task History Bug Report — 2026-11-30

Source: `~/.m9r/state.json` as of 2026-11-30 (455 tasks total, T1–T659, Oct 27 – Nov 30).
Method: every task's `receipt`/`delivery`/`lifecycle` history, `completion.remainingWork`,
and `logicalContext.remainingWork` was extracted and normalized (paths/UUIDs/numbers
stripped) to group recurring error signatures. Cross-checked against
`docs/RELIABILITY_AUDIT_PUNCHLIST_2026-11-29.md` (the living fix/commit ledger).

Lifecycle breakdown: 112 tasks ended `failed`/`error`, 125 ended `completed`/`applied`,
218 ended in another terminal state (`canceled`, `paused`, `uncertain`, etc.).

## 1. Recurring issues (3+ occurrences)

### 1.1 "The broker restarted with no live provider turn for this work" — **93 occurrences**
- First seen: T23 (2026-10-28T00:27:39Z). Last seen: **T659 (2026-11-30T04:44:04Z — today, most recent task in the file)**.
- Sample task IDs: T23, T11, T12, T48, T84, T116, T250, T292, and 85 more.
- **Status: confirmed still open.** The punchlist (`RELIABILITY_AUDIT_PUNCHLIST_2026-11-29.md:121-131`) already documents this verbatim: broker restarts abandon in-flight work rather than resuming it, and names a prior watchdog fix (`7ef81a8f`) as insufficient. No commit in the ledger closes this — it is explicitly left open in the punchlist's own text ("broker restarts currently abandon in-flight work outright"). The data confirms the punchlist's own admission: this is the single largest source of task failure in the whole history, and it was still firing on the task immediately preceding this report.
- **Suggested next step:** this isn't a diagnosis gap, it's an unimplemented resume path. The broker needs to, on restart, replay/reattach to any task whose `receipt.state` was `dispatched`/`provider_received` at shutdown instead of marking it `canceled`. Look at the broker's startup/recovery path in `scripts/m9r-web-broker.ts` (wherever it loads `activeProviderTurns`/`ownerConversationTurns` on boot) and `recoverPendingSnapshots` in `src/lib/native/local-store.ts` — the recovery contract already exists for store writes, it needs an equivalent for provider turns.

### 1.2 "This task aged out of live delivery before any result was ever recorded for it" — **38 occurrences**
- First seen: T321-ish cluster (2026-11-14T01:52:20Z). Last seen: 2026-11-29T02:51:43Z.
- Sample task IDs: T321, T339, T340, T345, T346, T348.
- **Status: open, not addressed in the punchlist at all.** This is a distinct failure mode from 1.1 — not a broker restart, but a task that simply times out waiting for a provider to pick it up. Worth separating from 1.1 in any future audit; they look similar ("nothing ran") but have different root causes.
- **Suggested next step:** find the aging-out timeout constant (grep for "aged out" in the delivery/dispatch code, likely near wherever `deliveryHistory`/`lifecycle` transitions to this terminal state) and check whether it's firing because of dispatch-side slowness (provider session startup) rather than true inactivity — the fact that 38 of these cluster in a 2-week window suggests a specific condition, not random timeout noise.

### 1.3 "Owner needs to restart the M9R broker to clear the stuck state.lock" family — **4 direct occurrences, but part of a larger pattern**
- Occurrences: T318 (2026-11-14), T259 (2026-11-10), T570/T572 (2026-11-18).
- Also appears as a distinct provider-session error: "The M9R local store is busy at `C:\Users\kaina\.m9r\state.lock`. Its lock was preserved; check the recorded owner before recovering a cra[shed holder]." — 4 occurrences, 2026-11-14 to 2026-11-20.
- **Status: partially mitigated, not resolved.** The punchlist (line 628) lists several store-write-cost mitigations (`b3e9d1ff`, `73fc36a6`, `7e03f1a3`, `fe7e3a5a`) but explicitly says "every ordinary durable update still serializes and atomically replaces the full JSON snapshot, so the main write-cost and SQLite decision remain open." The data confirms this spans Nov 10 → Nov 20 even after some of those commits — worth checking exact commit dates against Nov 20 occurrence to see if `fe7e3a5a` etc. postdate or predate the last recurrence. This matches the earlier investigation's conclusion that a full store rewrite-on-every-write design is still the live risk.
- **Suggested next step:** the punchlist already names the real fix (SQLite/WAL migration) as deliberately deferred because it's risky to do blind. This report doesn't change that call — but it does confirm the lock-contention symptom reached the user 4+ times as a hard manual-restart requirement, which is a product-visible failure, not just a theoretical risk. Worth prioritizing a narrower fix: reduce how long `state.lock` is held per write (profile `local-store.ts`'s `update()` path) rather than attempting the full migration.

### 1.4 Window/app-identity verification failures ("M9R reports no existing calculator window" and siblings) — recurring, exact count folded into other buckets since each task's wording differs slightly, but confirmed present in **T659 itself, created 2026-11-30T04:44:04Z**, i.e. today, after the diagnostic-logging patch to `task-desktop-stage.ts` (the `[window-match]` console.error addition) was already in place.
- **Status: confirmed still open and user-facing today.** The diagnostic logging added earlier only records *that* it fails, it does not fix the underlying strict-match requirement in `stageWindowMatchesApp()` (`src/lib/native/task-stage-apps.ts:74-114`). This is the exact bug class from the original T659 audit (note: task IDs are reused/retired over time in this store, so "T659" refers to different literal tasks at different points — the bug class is what persists, not the ID).
- **Suggested next step:** as previously diagnosed — `task-stage-apps.ts`'s `stageWindowMatchesApp()` needs a fallback match path (e.g. by window title + executable name) when the strict `AppUserModelId` match fails and exactly one visible window of that app exists, rather than refusing outright.

### 1.5 Multi-agent coordination stalls ("Waiting for Codex to confirm...", "Waiting on Codex to send...", teammate-channel handoffs not completing) — recurring across **T211, T233, T301, T310, T473/474, T635/639** (2026-11-07 → 2026-11-26).
- **Status: open, not tracked in the punchlist at all** (the punchlist is about single-agent reliability, not multiplayer). This is directly relevant to the "multiplayer" testing you want to do next — the task history already shows repeated cases of one agent's turn never arriving for the other to act on, going back three weeks.
- **Suggested next step:** before running new multiplayer tests, check `multiplayerTaskContexts`/`activeProviderTurns`/`connectionClaims` in `state.json` for whichever of these tasks is most recent (T635/T639, 2026-11-25/26) to see exactly where the handoff dropped — this is the most direct lead for the multiplayer work you asked about.

## 2. Still-open issues (post-fix recurrence or never addressed)

- **1.1 and 1.4 above are the two clearest cases of "still occurring after being documented as a known issue."** Both appear in the single most recent task in the entire history (T659, today).
- **1.3** reached a manual-restart-required state as late as 2026-11-20, which is after several of the listed mitigation commits — worth a direct date check against `b3e9d1ff`/`73fc36a6`/`7e03f1a3`/`fe7e3a5a` commit timestamps to see if any of them actually postdate the last occurrence (this report did not pull commit timestamps — recommend `git log --format=%cI <hash>` for each before concluding they didn't help).
- **1.5** has no corresponding punchlist entry at all — multiplayer/teammate-handoff reliability has not been audited the way single-agent reliability has.

## 3. One-off issues (rare, not systemic, worth noting)

- Provider usage-limit errors (OpenCode free-tier limit, Codex Pro usage limit, OAuth session expiry) — these are external account/billing conditions, not bugs in our code. 1-4 occurrences each, scattered Oct 28 – Nov 24.
- "@codex has multiple authenticated sessions in this folder; M9R will not guess" (T92, 2026-10-31) — a real ambiguity-handling case, correctly refusing rather than guessing. One-off, not recurring since.
- "Claude could not accept the resumed provider turn. Exit=unknown" / "did not confirm the requested session before the startup deadline" (both T89, 2026-10-31) — session-resume race, single occurrence, not seen again — possibly incidentally fixed by later readiness-race work (`6a22db18`/`7d2c6e9f`), but not confirmed since it never recurred to test against.
- "M9R could not bind this owner task to its managed provider conversation" (T37, T88) — 2 occurrences, both in the first few days (Oct 30-31), not seen since; likely an early-stage bug that's actually gone.

## 4. Summary for cross-referencing against competitor products

The two dominant, still-live issues (93 + 38 = 131 of 455 tasks, ~29% of all tasks ever created) are both **delivery/transport reliability** problems — tasks not reaching or resuming with the provider — not reasoning or capability problems. This is useful framing for the "why aren't we as fast/reliable as the others" question: the gap isn't model quality, it's session/process lifecycle plumbing. That's also the most comparable surface to check against how Codex/Claude Code/Cua handle provider reconnects and task resumption after a host-process restart.
