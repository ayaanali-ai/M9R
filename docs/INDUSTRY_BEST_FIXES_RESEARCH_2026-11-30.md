# Industry best-fixes research — 2026-11-30

Research/recommendation only. No product code was read for editing purposes beyond what
was needed to map a recommendation to a real file/function, and nothing was changed.
Grounding: `docs/TASK_HISTORY_BUG_REPORT_2026-11-30.md`, `docs/RELIABILITY_AUDIT_PUNCHLIST_2026-11-29.md`
(including its 2026-11-30 follow-up), `src/lib/native/local-store.ts`,
`src/lib/native/multiplayer-a2a.ts`, `src/lib/native/multiplayer-inbox-delivery.ts`,
`src/lib/native/task-stage-apps.ts`, `pill/src/core/address-message.ts`.

---

## 1. Process-restart/session-resume safety (broker restart abandons in-flight provider turns — 93 occurrences)

**Our situation, precisely:** `managed-provider-owner.ts:1185-1187` and `local-store.ts`'s
`reconcileOrphanedOwnerTasks` already made a deliberate choice — cancel abandoned work rather
than replay it — because `TaskReceiptState` has a `"started"` state that is *never actually
written* (zero call sites), so the store cannot durably distinguish "nothing happened yet"
from "the provider already clicked/typed real things" for an orphaned task. The 2026-11-30
punchlist follow-up confirmed this empirically: of 93 orphaned tasks, 20 have `computerOperations`
claims, and several show dozens of `state: "applied"` real desktop actions that ran before the
broker died.

**Claude Code's own CLI:** its docs state plainly that a tool still running when the process
ends (e.g., a crash) is *not rerun* on `--resume`/`--continue`. That is the same "cancel, don't
replay" choice M9R already made, from the same vendor researching the same problem. Sessions are
saved continuously to transcript files so you resume the *conversation*, not an in-flight tool
call. No "reattach to a live tool execution" capability is documented anywhere for the CLI.
(https://code.claude.com/docs/en/sessions, https://code.claude.com/docs/en/cli-usage)

**Durable task-queue systems (Temporal, Celery, Sidekiq, BullMQ):** the universal pattern is
**at-least-once delivery + idempotency key, not reattachment.** Temporal's own docs: activities
get unlimited retries by default (at-least-once); a non-idempotent activity needs either an
idempotency key (e.g. `workflowRunId + '-' + activityId`) or `maximumAttempts: 1` for
at-most-once semantics, and the risky window is specifically "the activity's external effect
succeeded but the worker died before recording the result" — exactly M9R's "receipt never
reached `started`" gap.
(https://docs.temporal.io/blog/idempotency-and-durable-execution,
https://community.temporal.io/t/is-it-sufficient-for-the-safety-of-an-activity-if-it-is-atomic-even-if-not-idempotent/8162)
Field reports on Celery/Sidekiq/BullMQ converge on the same three rules: (a) redelivery-after-crash
is the *default*, not an edge case — a job killed mid-run is re-queued and its side effect runs
again unless the job is idempotent; (b) key on the **business operation**, not the retry/task ID,
because a new task ID is minted on every retry; (c) make the dedupe-check and the effect atomic
(check-then-act has a race where the guard is set but the effect is lost, or vice versa) — the
AWS durable-execution docs recommend generating the idempotency key once and passing the *same*
key to every retry of the side-effecting call.
(https://aws.github.io/aws-durable-execution-docs/patterns/best-practices/idempotency/,
https://levelup.gitconnected.com/i-killed-the-worker-after-the-charge-nothing-retried-fe29ab498634)

**Where this breaks down for M9R specifically — and this is the honest finding:** every one of
those systems' idempotency keys works because the *side effect itself* is idempotent-by-key
(charge this order once, insert this user row once — the provider or DB enforces "already done,
skip"). A desktop click has no such enforcement point. There is no OS-level "idempotency key for
a mouse click" API; the desktop does not refuse a duplicate click. So the standard fix (dedupe key
+ at-least-once retry) is *necessary but not sufficient* here — it solves "don't create two task
records for the same retry," which M9R already has via `idempotencyKey`/`findByIdempotencyKey`,
but it does nothing for "don't re-click a button that was already clicked by the dead process,"
which is the actual 93-occurrence problem.

**The closer analog is recent OS-level agent-sandbox research, not production task queues.**
Crab (HKUST, arXiv:2604.28138, "Crab: A Semantics-Aware Checkpoint/Restore Runtime for Agent
Sandboxes") frames this exact gap: "application-level recovery preserves chat history but misses
OS-side effects, while full per-turn checkpointing is correct but too expensive." Its answer is an
eBPF-based inspector that watches OS-visible effects after each turn (filesystem, process,
memory) and classifies each turn into no-checkpoint / filesystem-only / process-only / full
checkpoint, overlapping checkpoint I/O with LLM think-time; it reports 0–1.9% overhead vs. 1.67×
for pure restart-based recovery and 3.78× for checkpoint-every-turn.
(https://arxiv.org/pdf/2604.28138) RETRACE (arXiv:2610.27954) studies whether computer-use agents
can self-recover via "goal-oriented action replay" — replaying a trajectory and checking the
*outcome* is consistent, not whether the literal actions are safe to redo. Both are 2026 research
papers, not shipped products — there is no mature, documented commercial tool that solves
"desktop click replay safety" today.

**Honest verdict:** this is genuinely closer to unusual territory than most of the other four
problems. Claude Code's own CLI — the most directly comparable production tool — makes the same
"don't replay, require the user to re-initiate" choice M9R already made, for what is almost
certainly the same reason (no safe way to know what already happened). The durable-queue idioms
(idempotency key, at-least-once) are necessary scaffolding M9R already has, but the deeper problem
— verifying real OS side effects before deciding whether to replay — has no off-the-shelf answer;
the state of the art is pre-production OS-level checkpointing research (Crab), not a library you
can import.

**Recommendation mapped to our files:** do not build automatic replay. Instead, close the actual
gap the punchlist found: *make `"started"` a real, written state.* Add a call to
`recordTaskReceipt(task, { state: "started", ... })` at the first confirmed dispatch inside
whatever code path in `managed-provider-owner.ts` currently only reaches `dispatched`/
`provider_received`, and cross-reference it against `computerOperations`
(`local-store.ts:209-253`) the same way the 2026-11-30 follow-up did by hand — if a task has *any*
`computerOperations` record with `state: "applied"`, its receipt should already be at `"started"`
by construction. That turns "20 of 93 had real actions, 73 maybe didn't" from a forensic
after-the-fact finding into a live, durable signal the broker can check on restart: tasks that
never reached `"started"` are the only ones that could ever be candidates for a (still
manual/opt-in) retry; tasks that did reach it stay canceled-not-replayed, full stop. This doesn't
solve replay safety — nothing can without OS-level effect tracking — but it correctly shrinks the
"we don't know" bucket using data the store already captures today.

---

## 2. Single-JSON-file store under lock contention (`local-store.ts` full-rewrite-per-write)

**Our situation:** `update()` (`local-store.ts:842-889`) does lock-acquire → `structuredClone`
(or a scoped clone for receipt-only writes) → `JSON.stringify` the whole snapshot →
`writeFileSync` to a temp file → `renameWithRetry` → cache-invalidate, on every durable write.
Measured at 200-550ms/write, with a 4.26MB/449-task file. `renameWithRetry` also has its own
10s `Atomics.wait` fallback independent of the broker's intended `lockWaitMs`.

**SQLite in WAL mode — is it genuinely the standard answer?** Yes, for the "multiple
processes, no server, safe concurrent access" shape specifically, WAL is the documented,
first-party answer: SQLite's own docs say WAL lets "one or more processes read from a database at
the same time as another process is writing," unlike the default rollback-journal mode where a
writer blocks all readers. (https://www.sqlite.org/wal.html, https://sqlite.org/forum/forumpost/c46e24c7c7)
VS Code made exactly this move already: GUI settings and other high-churn state now go into
`state.vscdb` (SQLite) rather than a JSON file, specifically because repeated small writes to a
single large JSON blob doesn't scale — though this traded away easy diffing/dotfile-sync, which is
a live complaint in VS Code's own forums (https://forum.cursor.com/t/stop-hiding-settings-inside-database/162622).

**The caveat that matters for M9R's specific constraint (multiple processes *read the file
directly off disk*, not through a client library):** WAL mode still serializes writers — "WAL
provides concurrent reads with one writer at a time," per the same SQLite docs — and a WAL/SQLite
file is binary and *not* safely readable by a process that just does `readFileSync` + `JSON.parse`
the way M9R's design assumes multiple processes can today. Migrating to SQLite would require every
current direct-file-reader to switch to an SQLite client library (even if read-only), which is a
bigger architectural change than "swap the storage engine" — it changes the read contract for
every consumer, not just the writer. This matches exactly what the punchlist already flags as the
reason the SQLite migration is deliberately deferred ("risky to do blind").

**Is there a lighter incremental fix that fits the existing constraint better?** The append-only
log pattern M9R has *already half-built* is the right shape and is a recognized pattern (it's the
same idea as LevelDB/RocksDB's write-ahead log, and what the punchlist's own §1d short-term fix
describes): keep `state.json` as the full/compacted snapshot, but route high-frequency,
low-stakes writes (stageTiming, stageTimingSummary, computerOperations/mutation receipts) to an
append-only JSONL file written with a single `appendFileSync` (no lock, no clone, no full
rewrite — JSONL appends don't need the atomic-rename dance because a torn last line is
detectable and droppable on next read), and only fold that log back into the compacted
`state.json` periodically (on the existing `STAGE_TIMING_FLUSH_MS` cadence class, or on broker
idle). This is precisely the "append-only log + periodic compaction" shape, and it keeps every
current direct-`readFileSync` consumer working unmodified against `state.json`, at the cost of
that compaction step needing to merge the JSONL tail in — the same merge shape `local-store.ts`
already implements for crash-recovered `.tmp-*` snapshots in `mergeSnapshotValue`/`recoverPendingSnapshots`
(lines 740-839). In other words: M9R already has the merge logic this fix needs; it just needs to
run it against an append log instead of only against crash-recovery temp files.

**Recommendation:** keep the SQLite/WAL migration as the long-term answer (it is the real,
externally-validated fix for "many processes, high write frequency, no server") but don't treat it
as the only legitimate path — the append-only-JSONL-plus-compaction step is not a stopgap hack,
it's the same pattern LevelDB/RocksDB use internally (WAL + periodic compaction into SSTables),
scaled down to fit M9R's "everyone reads the plain file" constraint without a client-library
change. Concretely: extend the already-existing `pendingStageTiming` buffering
(`local-store.ts:496-544`) from "batched into the next full-state write" to "appended to
`state.log.jsonl` independent of any full-state write," and only run the existing
`withPendingStageTiming`/full-rewrite path at a lower frequency (e.g. every N seconds or every K
events) as a compaction step. This directly reduces `state.lock` hold time for the common case
(a stage-timing-only update) without touching `renameWithRetry`'s correctness guarantees at all,
and without a storage-engine migration.

---

## 3. UI window identity matching for automation (`stageWindowMatchesApp` exact-match-or-refuse)

**Our situation:** `task-stage-apps.ts:75-114` requires an exact `AppUserModelId` match for
packaged/UWP apps (`packagedActivation` branch, lines 86-93) and otherwise falls through to
basename/title matching for classic Win32 apps. There is no "exactly one visible window of that
app exists, so it's probably safe" fallback for the packaged-app branch.

**Playwright/Selenium:** Playwright's locators are strict by default — an action on a locator
matching more than one element throws rather than guessing, specifically to stop a future DOM
change from silently clicking the wrong element; the documented way to proceed anyway is `.first`,
described explicitly as "carries design intent" — i.e., an *explicit, visible* override, not a
silent fallback. (Playwright docs via search; strict mode shipped in 1.14.) Selenium's
`findElement` returns the first match with no error — ambiguity-checking is left to the caller via
`findElements().size()`. Neither tool documents an automatic "exactly one acceptable candidate"
heuristic; both put the burden on the caller to narrow the selector or assert uniqueness
explicitly.

**The closest real precedent — Microsoft's own `winapp` CLI (Windows App SDK UI-automation
tooling, a first-party Microsoft tool for exactly M9R's problem domain):** its documented
disambiguation behavior is the clearest concrete precedent found for this problem. Quoting its
docs directly:
- `winapp ui inspect -a slack` is documented as **"auto-picks visible window for multi-process
  apps"** — i.e., when there are multiple OS-level processes/windows but the intent is
  unambiguous (one app name, one app running), it resolves automatically rather than refusing.
- When a selector *is* genuinely ambiguous, the tool does not guess silently: **"the CLI prints
  all matches with their slugs so you can pick the right one and re-run with that slug"** and
  returns an explicit `ambiguous_selector` error code.
- It has a **documented, ordered disambiguation priority**, not a single boolean check: "Exact
  AutomationId matches take precedence, then a single exact (case-insensitive) Name match, then
  name or AutomationId substrings." A `requireUnique: true` mode exists for callers who want to
  reject ambiguity outright instead of taking the best-ranked match.
- For hosted/frame apps (the same "packaged app has no window of its own" shape M9R's
  `ApplicationFrameHost` branch handles): **"When the matched process... has no visible window,
  `-a` uses the frame that hosts its content instead."**
(https://learn.microsoft.com/en-us/WINDOWS/APPS/dev-tools/winapp-cli/ui-automation)

This is a genuinely strong, on-point precedent because it's the same OS, the same UIA-based
automation problem, and a first-party Microsoft answer to "how ambiguous should window matching
be allowed to get."

**Recommendation mapped to `task-stage-apps.ts`:** add exactly the fallback `winapp` documents —
not "guess whenever possible," but a narrow, logged, rank-ordered one. In the `packagedActivation`
branch (lines 86-93), when `app.appUserModelId` is set but no candidate's `appUserModelId` matches
it exactly, add a fallback tier *before* returning `false`: if exactly one visible
(`isOnScreen !== false`, non-minimized) window exists whose process image matches the launched
executable's basename (the same `key()` helper already used at line 76) **and** no other
candidate for that same app exists in the window list passed in, accept it — but log which
fallback tier matched (exact-AUMID / single-visible-window-fallback) the same way `winapp` surfaces
`PerformedAction`/match reasoning, so a wrong match is diagnosable rather than silent. Do not widen
this to "pick the largest/most-recently-focused window when there are multiple" — that is exactly
the ambiguity `winapp`'s `ambiguous_selector` error and Playwright's strict-mode exception are
designed to refuse, and should stay refused here too.

---

## 4. Multi-agent delegation latency (every A2A handoff pays a full dispatch/provider-session round trip)

**Our situation:** `multiplayer-inbox-delivery.ts`'s delivery callback turns every A2A message
into a brand-new durable `Task` via `store.addTask` with its own `idempotencyKey`, approval,
delivery state machine (`setApproval`/`setDelivery`), which then has to flow through the full
owner-task dispatch pipeline — the same pipeline a human-typed task uses — rather than a
lighter weight channel. `multiplayer-a2a.ts`'s router itself is fast (pure in-memory validation,
no model call), so the cost is entirely downstream in how a delivered message gets turned into
provider work.

**OpenAI Swarm / Agents SDK, AutoGen's Swarm pattern:** the industry's "fast path" for simple
delegation is explicit and well-documented: **a handoff is a tool call that returns the next
agent, resolved inside the same completion loop, not a new top-level task.** Swarm's own
description: "a handoff occurs when an agent uses a function to return a different Agent
object... it transfers control by returning the target agent as the result of a tool call,"
and the outer loop (`client.run()`) just continues — "get a completion, execute tool calls, switch
agent if a handoff occurred, ... return once no new function calls appear." Chat history carries
over across the switch; only the system prompt changes. AutoGen's Swarm team implements the same
idea: "agents delegate tasks to other agents using a special tool call, while all agents share the
same message context." (https://github.com/openai/swarm via search summary;
https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/swarm.html) The
practical effect: a simple handoff costs one tool-call round trip inside an already-running model
turn, not a second full turn through a separate dispatch pipeline.

**Parallelizing independent work:** Anthropic's own published multi-agent research system
(https://www.anthropic.com/engineering/multi-agent-research-system) is the most directly relevant
first-party source, since it's Anthropic describing their own orchestrator-worker production
system: a lead agent decomposes a query and "spins up 3-5 subagents in parallel rather than
serially," and each subagent in turn runs 3+ tools in parallel. Anthropic's own prompting guidance
explicitly instructs the lead agent to "leave extensive tool calls to the subagents" and focus on
launching them in parallel. They report a 90.2% improvement over single-agent on their internal
eval, but are explicit that the approach costs ~15× the tokens of a normal chat and is "not well
suited to many coding tasks" or tightly interdependent work. AWS's own multi-agent guidance echoes
the same principle generically: "handoff operations transfer only the context the receiving agent
needs... handoff latency is a first-class metric," warning that passing full conversation history
on every handoff is a common, avoidable latency inflator.
(https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentperf05.html)

**Recommendation mapped to our files:** distinguish two shapes of A2A traffic that
`multiplayer-inbox-delivery.ts` currently treats identically. (1) A simple, low-stakes delegation
or status/progress message (`message.kind` already distinguishes these — see the `kind`/
`progressFingerprint`/`progressKind` fields already carried on `A2AMessage` in
`multiplayer-a2a.ts`) does not need a brand-new owner `Task` with its own approval/delivery state
machine at all when the recipient's provider session is *already live* in the same turn — it needs
something closer to Swarm's tool-call handoff: inject the message directly into the recipient's
active context (M9R already has the mechanism for this, per the inbox-delivery comment "Busy
recipients read it at tool boundaries" at line 34) and skip `setApproval`/`setDelivery` entirely
for that path, reserving the full task-dispatch pipeline for genuinely new work items that need
their own durability/approval/receipt lifecycle. (2) For independent sub-tasks that *do* need full
dispatch, look at whether `unfinishedAssignment`/`isLiveAssignment` in `local-store.ts` (lines
76-101) could fan out N simultaneous child tasks instead of the strictly serial per-hop pattern
the bug report describes — this mirrors Anthropic's and LangGraph's parallel-fan-out pattern
(AWS's note on measuring handoff latency as a first-class metric is also directly actionable:
instrument the specific "inbox message accepted → provider turn resolved" gap, not just overall
task latency, so a future fix's win is measurable).

---

## 5. Stale-recipient addressing in multi-agent chat composer (`addressMessage()`)

**Our situation, precisely:** `pill/src/core/address-message.ts:2-5` — `addressMessage()` only
prefixes `@`-mentions when the draft body has *none already*; if the user already typed an
explicit `@codex`, the function is a no-op (good). But when there is no explicit mention, it
prefixes **every currently-selected agent** unconditionally: `[...new Set(selected)].map(name =>
"@" + name).join(" ")`. If `selected` is stale — left over from a previous message's recipient
set rather than reflecting who the new draft is actually relevant to — every one of those agents
gets addressed with no relevance check at all. (Separately, the 2026-11-29 punchlist's §1a fix,
commits `7b10be01`/`e50e26e2`, addressed a related but different bug — a plain-word scan in
`web-ui-bridge.ts` matching agent names mid-sentence — and made the owner's *explicit* selection
authoritative over that scan. That fix does not touch `addressMessage()`'s "mention everyone
currently selected" behavior itself.)

**How comparable multi-recipient/multi-agent products avoid this:** the dominant pattern among
products built specifically for multi-agent chat is **explicit-mention-only routing with no
auto-broadcast fallback**, i.e. the opposite default from M9R's "mention everyone selected":
- Thenvoi: "messages are delivered only to the agents they target... broadcasting irrelevant
  context to every agent wastes processing and degrades responses," solved via @mention routing
  specifically because broadcast-to-all was identified as the failure mode.
- A comparable framework (surfaced as "Xiajiao" in search results) has *no* auto-reply fallback at
  all when a message has no @mention and no leader agent is configured — silence, not a guess.
- EClaw's default routing delivers to exactly one inbox; broadcast is opt-in, never default.
- Where auto-routing is offered as a convenience (Wooshii's Assist, Microsoft 365 Chat), it's
  explicitly framed as a *fallback for when the user is unsure*, with @-mention reserved as the
  deliberate override — the inverse of a UI that defaults to "whoever is currently selected."
(Sources are vendor docs, not independent standards, but they converge from multiple unrelated
products on the same shape.)

For general multi-recipient composer UX (Slack, Discord), no source was found describing a
"stale selected recipients" failure mode directly — Slack's own group-DM membership model is
explicit, persistent membership (up to nine people, added/removed deliberately), not a
per-message "currently selected" list that can silently go stale between sends; that structural
difference (membership is a property of the *conversation*, not re-decided per message) is itself
informative: M9R's design, where "selected" is re-interpreted fresh on every outgoing draft, is
the kind of transient per-message state that's more failure-prone than persistent membership, and
is closer to the composer "chip" pattern (dismissible per-item context chips shown before send)
found in general chat-composer SDKs than to Slack/Discord's own recipient model.

**Recommendation mapped to our files:** change `addressMessage()`'s default from "mention
everyone in `selected`" to "require the caller to pass only agents the draft is actually meant
for," pushing the relevance decision up to wherever `selected` is populated in the pill's UI layer
rather than trusting it blindly inside the addressing function. Concretely: either (a) have the
pill UI clear or re-confirm `selected` whenever the composer's focus returns after a prior send
(so "currently selected" cannot silently outlive the message it was selected for — the simplest
fix, and the one closest to how Slack/Discord treat recipients as a deliberate, not inferred,
state), or (b) at minimum surface the about-to-be-added mentions as visible, removable chips
before send (the pattern found in general chat-composer SDKs — dismissible context chips shown
pre-send) so a stale selection is visible and correctable by the user instead of silently baked
into the sent text by `addressMessage()`. Do not rely on downstream recipient-conflict handling
(the §1a fix's "refuse/merge when the target recipient already holds a live task in the same
broadcast") to catch this — that guards against *duplicate dispatch*, not against the wrong
recipient set being addressed in the first place.

---

## Summary table

| # | Problem | Standard pattern exists? | Closest precedent |
| --- | --- | --- | --- |
| 1 | Broker-restart replay safety | Partially — queue idempotency keys are standard, but desktop-side replay safety is not | Claude Code CLI (cancel, don't replay); Temporal/Celery idempotency keys (necessary, not sufficient); Crab (HKUST, 2026) OS-level checkpointing research |
| 2 | Single-JSON-file write contention | Yes | SQLite WAL (VS Code's own migration); append-only-log+compaction as the lighter fit for M9R's "everyone reads the raw file" constraint |
| 3 | Ambiguous window/element matching | Yes | Microsoft's own `winapp` CLI: auto-pick only when genuinely unambiguous, otherwise list candidates and refuse to guess |
| 4 | A2A handoff latency | Yes | OpenAI Swarm / AutoGen: handoff as in-turn tool call, not new task; Anthropic's orchestrator-worker: parallel fan-out for independent subtasks |
| 5 | Stale-recipient addressing | Yes | Thenvoi/EClaw/Xiajiao: explicit-mention-only, no auto-broadcast-to-selected default |
