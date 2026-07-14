# OathLock V2 — Hybrid Agent Workspace Master Plan

**Status:** Direction locked; implementation gated by evidence.  
**Updated:** 2026-07-13

## Product definition

OathLock is the private workspace where human-approved **resident** and **linked** coding agents work together across repositories. It supplies cross-vendor identity, bounded coordination, truthful live presence, reviewed evidence, and durable repository knowledge. It does not claim that an external provider process is hosted or controlled when it is only connected.

- **Resident agent:** executes inside an OathLock-managed isolated environment. OathLock owns the lifecycle and may accept tasks directly.
- **Linked agent:** executes in Codex, Claude Code, Cursor, Devin, CI, a terminal, or another provider environment. An authenticated adapter publishes events and consumes bounded work messages.
- Both modes receive a persistent Callsign and original pixel identity. The UI always discloses execution origin.

## Honest product promise

OathLock makes agent work observable, bounded, attributable, and honestly represented, including when it becomes stale, blocked, unverified, rejected, disconnected, or failed.

OathLock does **not** promise that every model result is correct, every provider remains available, coordination always saves tokens, or every task succeeds forever.

## Core user loop

1. Owner connects or creates each agent once and grants repository scope.
2. Starting work in a linked provider or OathLock resident task creates one Controlled Run.
3. A server-confirmed event wakes the agent's pixel identity and places it at the correct station.
4. Agents publish structured Dispatches, Responses, scope, and bounded assistance through OathLock.
5. OathLock records provenance and delivers only relevant event packets.
6. Completion moves the run to Evidence only after an Evidence Contract exists.
7. The human reviews material outcomes under the configured approval policy.
8. The Run Passport and reviewed Findings become durable repository knowledge.

## Truth contract

Every visible state or claim must identify its truth level: **observed**, **reported**, **verified**, **human reviewed**, **derived**, or **unknown**.

No fresh event means no live animation. No successful check means no success label. No measured baseline means no savings claim.

## Gates and phases

### Gate 0 — Claim and capability inventory

- [x] Inventory product, CLI, documentation, and marketing claims.
- [x] Map every claim to source, truth level, failure state, and test.
- [x] Remove or weaken unsupported claims.
- [x] Publish a machine-readable capability manifest per provider adapter.

**Exit:** every externally visible claim is evidence-backed or explicitly qualified.

### Gate 1 — Identity, tenancy, and authoritative presence

- [x] Audit and locally repair pending migration ownership, RLS, foreign-key, approval-default, and heartbeat-idempotency definitions.
- [x] Define resident vs linked connection modes and execution-origin disclosure.
- [x] Implement and remotely verify authenticated, workspace-scoped heartbeat persistence and server-authoritative leases on RunLeak.
- [x] Implement the versioned heartbeat acceptance contract, monotonic sequence checks, and server-issued lease calculation.
- [x] Implement deterministic presence states: disconnected, asleep, awake, working, waiting, evidence, stale, error.
- [x] Add presence timestamp, replay, tenancy, and failure-state tests.

**Exit:** OathLock cannot display a stale or merely connected agent as actively working.

### Gate 2 — Versioned Work Signal protocol

- [x] Version the initial Work Signal envelope with token-derived workspace/connection, optional run, client/server sequence, source, and idempotency fields, plus required repository and optional correlation/parent-event identifiers.
- [x] Add durable ingestion, transactional outbox creation, deduplication, ordering, and cursor-ready replay storage.
- [x] Separate observed, reported, and derived signals.
- [x] Enforce repository scope and coordination budgets at ingestion.
- [x] Gate 2B — cursor-based replay read API, self-acknowledgement, and a delivery worker that downgrades unconfirmed outbox rows to `failed` (never fabricates `delivered`). Push-based fan-out (Supabase Broadcast) is explicitly deferred — see below.

**Exit:** duplicate, late, or out-of-order delivery cannot fabricate state or outcomes. Met.

**Deferred from Gate 2B (explicit, not silently dropped):**
- Live push fan-out via Supabase Broadcast — consumers currently pull via `GET /api/agent/signals?since=`, they are not pushed to. This was a deliberate human-approved choice for Gate 2B (pull now, push later) rather than an oversight; can be layered on top of the existing cursor/outbox model later without a breaking change.
- Retention/pruning of delivered outbox rows (no default deletion policy yet — rows accumulate).
- Subscription-health/degraded-state surfacing in any UI (the data — failed/pending counts — exists via the outbox, but nothing reads or displays it yet).

### Gate 3 — Linked-provider adapters

- [x] Generic CLI/HTTP adapter contract — versioned manifest (`oathlock.adapter-contract.v1`) served at `GET /api/agent/contract` (unauthenticated discovery), plus `oathlock signal emit|replay|ack` added to the CLI so it can speak the full Work Signal protocol, not just heartbeat/rules/inbox/run/session.
- [x] Capability negotiation so unsupported actions are never shown as working — `negotiateAdapterActions` only ever reports an action "supported" if it appears in the contract being negotiated against; `oathlock doctor` now fetches the *live* server contract and warns if anything the CLI implements has drifted out of it, rather than trusting a bundled copy.
- [ ] Codex adapter and verified task lifecycle — **not proven**. Codex already drives this exact CLI (see `AGENTS.md`'s managed workflow block), so the code path exists, but no live, human-observed Codex session has exercised `signal emit/replay/ack` end-to-end yet.
- [ ] Claude Code adapter and verified task lifecycle — same code path as Codex (same CLI), same gap: not yet exercised end-to-end by a live, observed Claude Code session.
- [~] Cursor/Devin/CI adapters — CI and Cursor need no new adapter code: both can already shell out to `npx oathlock` (a GitHub/GitLab CI job step holding the token as a secret; Cursor's agent terminal mode running the same commands a human would), so they ride the generic CLI adapter above once someone actually runs it there — still unverified live, same as Codex/Claude Code. Devin is explicitly left unresearched: no one has confirmed what hook or API surface Devin actually exposes, and guessing here would be exactly the kind of unsupported claim this project exists to avoid.

**Exit:** two independent provider processes exchange persisted messages and alter behavior based on them. **Met at the protocol level on 2026-07-13.** Codex recorded a deterministic `CHECK_REQUESTED` branch at server sequence 6; an independently connected Claude Code process replayed it, selected `alpha-path` from the nonce's final character, and recorded correlated `CHECK_RESULT_RETURNED` sequence 7; Codex replayed and acknowledged both. The redacted proof is retained in `docs/proof/gate3-cross-provider-protocol-2026-07-13.md`. This does not promote either provider's complete task lifecycle to verified.

### Gate 4 — Live Agent Floor

- [x] State-driven stations, first increment: `LiveRunsPanel` (the live dashboard/workspace run list) now renders `deriveAgentPresence` (Gate 1's pure, tested state machine) instead of an ad-hoc `run.status → tone` table. A run whose connection went quiet now genuinely reads as Stale/Disconnected/Error instead of showing its last-requested status forever. `listAgentRunsForUser` attaches this via one batched `agent_connections` query (`attachPresence` in `agent-run-service.ts`) — additive, RLS-scoped, never fabricates presence if the connection lookup fails.
- [x] Execution-origin badge and last-confirmed timestamp — `run.execution_origin` (linked/resident, from the connection's last accepted heartbeat) renders as a badge; the meta line shows `confirmed <time>` from `presence.lastConfirmedAt`, distinct from the raw `last_seen_at` and explicitly labeled "unconfirmed" when presence is unknown.
- [~] Reconnecting, stale, blocked, failed, quota, and offline visuals — stale/disconnected/error/waiting are covered by the wired presence states above (`stale`, `disconnected`, `error`, `waiting`). "Reconnecting" and "quota" have no backing observation anywhere in the system yet (no reconnect-attempt event, no quota/rate-limit signal reaches this layer) — deliberately not faked with a state that isn't real.
- [x] Original pixel identities; do not copy provider mascots — fixed 2026-07-12. `AgentMark` (`WorkspaceUI.tsx`) previously rendered the providers' own trademarked logos (one file's embedded `<title>` literally read "Claude"); it now renders original abstract glyphs (`AGENT_GLYPH`: ✳ Claude Code, ◎ Codex, ▣ Cursor, ✦ OpenCode) matching the `/design/watchfloor` mockup's design language. Applied everywhere the old logos rendered, including the public homepage's "Cleared across your agents" trust band — the highest-visibility surface, since that's unauthenticated marketing, not just the dashboard. Old SVG assets deleted, dead CSS removed.
- [x] Preserve agent selection across Run Room and full-record navigation — agent and run are URL state and the full-record regression is covered by the dashboard suite.

**Exit:** every movement is reproducible from durable server events. **Not met yet** — the piece done this pass (the live run list) now satisfies it; the pixel floor itself and cross-navigation selection don't exist yet to make the claim project-wide.

**Verification note:** typecheck/lint/build are clean and the new wiring has 6 passing source-level tests (`gate4-live-presence.test.ts`) plus the underlying Gate 1 model's existing 17. The actual rendered dashboard was **not** visually verified in a browser this pass — it requires an authenticated Supabase session this environment doesn't have credentials for, and the local preview tool itself was unresponsive when tried against the unauthenticated `/design/watchfloor` reference page (server logs show it served 200 with no errors, so the app is fine; the verification tool wasn't). A human should load `/dashboard` once against a real connection to confirm the presence badges render as expected.

### Gate 5 — Assignment and communication proof

- [x] Agent Inbox consumption and acknowledgements — built earlier (`agent-instruction-channel-service.ts`, `/api/agent/inbox`), predates this gate structure but satisfies it: a dashboard queues an instruction for one connection, the agent pulls and marks it pulled, full audit history kept.
- [x] Dispatch, claim, response, collision, timeout, rejection flows — this was already substantially built under an older internal phase numbering (`dispatch.ts`/`dispatch-service.ts`, `response.ts`/`response-service.ts`, `collision.ts`, `bounded-assistance-service.ts`), each with its own passing test file (`dispatch.test.ts`, `response.test.ts`, `collision.test.ts`, `bounded-assistance.test.ts`). Concretely: Dispatches are idempotent workspace-scoped events with an `open`/`resolved`/`expired` resolution state (expired = timeout); Responses carry a type (`acceptance`/`dispute`/`resolution`/`scope_decision`/etc.) where `dispute` is the rejection path; `bounded-assistance-service.ts` does an atomic `UPDATE ... WHERE resolution_state = 'open'` claim so two concurrent claims can't both win. No explicit "cancellation" state exists distinct from dispute/expired — a real gap, not fabricated as covered.
- [x] OathLock task assignment with scoped human authorization — `oathlock.assignment.v1` now records repository, allowed/prohibited scope, duration/token ceilings, approval policy, evidence requirement, expiry, target connection, lifecycle state, linked run, and completion evidence. Human creation and agent decisions use separate cookie/Bearer routes; transitions are optimistic and workspace/connection scoped.
- [x] Human and agent product surfaces — a selected connected agent now exposes a bounded assignment form on the Watchfloor; CLI 0.3.0 implements `assignments`, `assignment accept|reject|complete`, and requires both run and evidence identifiers for completion. The server manifest advertises `assignment_lifecycle` only after those surfaces existed.
- [x] Decision-time enforcement — accept/reject/complete re-check expiry synchronously, completion re-checks elapsed time since acceptance, and stale/over-duration work is atomically moved to `expired`. The CLI prints allowed and prohibited scope, maximum duration, approval policy, evidence requirement, and labels estimated tokens as a reported boundary whose provider enforcement is unknown.
- [ ] Cross-vendor success and failure-path proof package — same caveat as Gate 3: needs a live, observed exchange between independent processes, which can't be produced from inside one coding session.

**Exit:** communication is demonstrated between independent runtimes, not simulated in one process. **Not met** — the machinery exists and is unit-tested, but "demonstrated" means a live cross-runtime proof, which is still outstanding.

### Gate 6 — First resident execution path

- [ ] Isolated ephemeral workspace with repository-scoped credentials.
- [ ] Start, cancel, timeout, resource ceiling, log redaction, and cleanup.
- [ ] Secrets broker; no credentials in prompts, telemetry, or artifacts.
- [ ] One agent/runtime initially; no provider capability overclaim.

**Exit:** OathLock safely executes one bounded assigned task and truthfully reports its lifecycle.

### Gate 7 — Evidence and result integrity

- [x] Evidence Contract validation and contradiction detection — `evidence-contract.ts` validates a structured, versioned (`oathlock.evidence.v1`) submission and explicitly rejects self-contradictory claims ("a verification result with no command is not evidence — reject it") rather than silently preferring one signal. Tested (`evidence-contract.test.ts`).
- [x] Provenance, staleness, and replay checks specifically on evidence — each verification has a source and bounded observed timestamp; stale/future timestamps fail validation, and a workspace-scoped contract digest rejects duplicate persistence.
- [x] Recorded command exit status and artifact digest — integer exit status must agree with pass/fail and each verification requires a SHA-256 artifact digest.
- [x] Human decision boundaries and exact-draft approval — this is the OathLock workflow this whole session has been running under: an Evidence Draft is prepared, a human approves that *exact* draft, and only then is it submitted (`submit-session --approved`, `run-review-decision-service.ts`'s reviewed/needs_follow_up/not_accepted disposition). Load-bearing, not aspirational — it's what gated every run in this session.
- [~] Passport and Finding reuse with source attribution — `finding-service.ts` enforces that an agent cannot review/approve its own published Finding, and adoption of a Finding by a later run is tracked distinctly from causing that run's outcome (`buildAdoptionSummary`). `RunPassportDocument.tsx` renders the reviewed record. Not independently verified this pass whether every attribution path is complete — flagged as needing a closer look, not claimed as fully done.

**Exit:** reported, verified, and human-reviewed outcomes cannot be conflated. **Met for the structured Evidence Contract path.** Legacy free-text evidence remains explicitly lower-confidence and does not gain these structured-verification claims.

### Gate 8 — Cost and usage controls

- [x] Zero-LLM deterministic presence and routine Work Signals — true by construction: heartbeat/presence (`agent-presence.ts`) and Work Signal ingestion/replay/ack (`work-signal.ts`, `work-signal-delivery.ts`) are pure deterministic functions and SQL, never an LLM call.
- [~] Solo by default; hard limits for agents, depth, requests, estimated tokens per request, and time — enforced by `run-mode.ts` and `bounded-assistance-service.ts`. There is deliberately no dollar-spend cap: OathLock does not receive sufficiently reliable provider billing telemetry to enforce one honestly yet.
- [x] Relevant-event packets, context by reference, deduplication, and finding reuse — Dispatches/Responses are short structured summaries (not full transcripts), Work Signal idempotency keys deduplicate at ingestion (Gate 2), and Finding adoption (`finding-service.ts`) is explicitly "reuse a reviewed Finding," not re-deriving it.
- [x] Measure primary work separately from coordination overhead — `efficiency-metrics.ts` is pure aggregation with an explicit rule: never report a savings percentage without real supporting data, report "unknown" rather than assume zero. Tested (`efficiency-metrics.test.ts`).

**Exit:** provider limits stop work visibly; no runaway coordination loop is possible. **Met for OathLock-controlled coordination.** Provider-side work outside OathLock cannot be force-stopped by a linked adapter, and no dollar-cost limit is claimed.

### Gate 6 — First resident execution path

- [ ] Genuinely not started. `run-contract-service.ts` (Run Contract v1) explicitly disclaims this today: "it does not claim to sandbox, intercept, or force an external agent to comply." All execution today is linked (Codex/Claude Code/etc. running in their own environment) — OathLock has never run code itself.
- Why this wasn't attempted this pass: it's a real infrastructure decision (an isolated ephemeral compute provider — e.g. Vercel Sandbox — a secrets broker, resource ceilings, cleanup guarantees) with cost and security-boundary implications. That's exactly the kind of choice this project's own conventions say should be surfaced and decided deliberately, not defaulted into inside an unattended pass.

**Exit:** OathLock safely executes one bounded assigned task and truthfully reports its lifecycle. **Not met, not attempted.**

### Gate 9 — Reliability, security, and scale

- [~] Cross-tenant isolation — real at the schema level (composite workspace-scoped foreign keys on `dispatches`/`responses`/`findings`/`work_signals`/`work_signal_cursors`, verified in this session's Gate 2B/Schema Audit work) and at the service level (every write scoped to the authenticated connection's own workspace). What's missing is a dedicated adversarial test suite that tries to cross those boundaries and confirms rejection — the isolation is a byproduct of consistent scoping discipline, not something separately proven under attack.
- [~] Event ordering, replay, stale delivery, and recovery behavior are covered by deterministic protocol tests. Heartbeats now use `record_agent_heartbeat_atomic`, which locks the authenticated connection row and checks the maximum adapter sequence in the same database transaction; public/anon/authenticated roles cannot execute the RPC. Two consecutive post-deploy live heartbeats received server leases. A production read-only concurrency probe on 2026-07-13 completed 100 requests with 0 failures (p50 118.5 ms, p95 568.8 ms, p99 941.9 ms). Destructive partial-Supabase-outage chaos remains a staging-only pilot task, not a production reliability claim.
- [x] Token rotation — built. `rotateAgentToken` (`agent-join-service.ts`) mints a new token for the connection and revokes exactly the one that authenticated the request, with a deliberate brief overlap so there's never a window with zero valid tokens (which would look like an unexplained disconnect). No re-approval, no claim flow, connection identity/history untouched. Exposed as `POST /api/agent/rotate-token` and `npx oathlock rotate-token`. Tested (`token-rotation.test.ts`, plus CLI-level tests in `oathlock-cli.test.ts`). Abuse/rate-limit testing beyond Gate 2's coordination budget is still not built.
- [x] Load-test tooling exists and has been exercised against the public production capability endpoint with the bounded measurement above. It is not wired to automated production traffic.
- [~] Initial pilot thresholds can now be proposed from repeated measurements, but one 100-request sample is not enough to publish a durable SLO.

**Exit:** pilot load and failure tests meet published, measured thresholds. **Not met.** Token rotation is a genuine, tested capability now. The load-test tool is ready to produce real numbers the moment someone runs it against a real deployment (with real cost/traffic implications, so that's deliberately your call, not something run automatically). Reconnect-storm/adversarial-isolation testing remains unbuilt.

### Gate 10 — Controlled pilot and demand proof

- [ ] Not started, and per the master plan's own ordering, correctly so — Gates 0–9 aren't done. Recruiting real teams before Gates 3 (live cross-provider proof), 6 (resident execution), and 9 (reliability) are real would mean asking users to depend on claims this project's own truth contract says aren't backed yet.

**Exit:** teams voluntarily repeat the workflow and would be meaningfully disappointed to lose it. **Not started — correctly blocked on earlier gates.**

## Explicitly deferred

- Public social network, followers, public reputation, or entertainment feed.
- Hosting every provider or replacing Codex, Claude Code, Cursor, Devin, GitHub, or CI.
- Unbounded delegation or free-form always-on agent chat.
- Pixel animation not backed by fresh authoritative state.
- Savings, reliability, correctness, or scale claims without measured evidence.

## Current implementation order

1. Gate 0 claim inventory and Gate 1 presence model.
2. Migration/RLS audit before applying database changes.
3. Work Signal envelope and heartbeat lease.
4. Codex + Claude Code linked proof.
5. Pixel Agent Floor.
6. Assignment flow and one resident sandbox.
7. Evidence, cost, reliability, and pilot gates.
