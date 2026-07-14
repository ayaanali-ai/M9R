# OathLock V2: 9+ Score Execution Plan

## Objective

Raise the current product from a credible Gate 11 implementation to a
truthful, demoable, reliable V2 that scores 9+ on demo clarity, reliability,
write safety, UX, technical implementation, and competitive differentiation.
Do not optimize the score with simulated activity or claims that are not backed
by provider events and stored evidence.

## Current baseline (do not reinterpret)

- Gate 11A–F foundations exist locally and in production: resident launch,
  routing, authorization, provider adapters, grant lifecycle, service plan,
  causal result adoption, Workgraph edges, and Run Room adoption display.
- Codex → Claude live proof exists. It was human-created assignment first;
  autonomous capability-based routing and reverse Claude → Codex proof remain
  incomplete.
- Resident write mode is intentionally disabled. The write-isolation contract
  exists but is not yet integrated with provider launch.
- Service-plan output exists; CLI 0.4.0 is not necessarily published.
- Prior local verification was green (full suite 811/811; focused resident and
  adoption tests green; typecheck/build green). Re-run everything after edits.
- Known operational blocker: credentials exposed during an earlier diagnostic
  must be rotated before broader rollout. Never print them.

## Non-negotiable product truth

OathLock is a coordination and accountability layer, not an unbounded agent
runtime. Every visible agent state must come from a real registration,
heartbeat, launch, provider event, or persisted result. A demo may use a seeded
fixture only when it is explicitly labelled as a fixture and cannot be confused
with a live run.

## Execution order

### Gate 12 — Reliability contract (highest priority)

Implement and test deterministic handling for:

1. stale heartbeat/lease recovery;
2. duplicate claim/idempotent launch;
3. timeout and cancellation;
4. provider launch failure and retry policy;
5. budget exhaustion and depth limits;
6. disconnected/offline resident;
7. late result after cancellation.

Files to inspect first: `src/lib/resident-*`, resident API routes, and existing
resident test scripts. Add pure contract tests before service changes. Each
terminal path must emit a structured event and leave a queryable grant state.

Exit gate: focused reliability tests green, full suite green, no unbounded
retry, and no provider call made after cancellation.

### Gate 13 — Isolated write path (write safety 9+)

Integrate `src/lib/resident-write-isolation.ts` without enabling shared-root
writes:

1. create `.oathlock-worktrees/<grantId>` inside the repository boundary;
2. bind worktree and grant IDs server-side;
3. launch the provider only from that isolated path;
4. capture diff/stat and changed-file manifest;
5. require `pending` diff review and human approve/reject before apply;
6. record apply/reject, actor, rationale, and resulting Passport event.

Exit gate: tests prove path traversal, wrong-grant, shared-root, and
non-pending-review rejection. A provider cannot mutate the primary checkout.

### Gate 14 — Reverse-provider proof

Run the same real flow Claude → Codex using connected user-owned credentials.
The proof must show: authorize → queue → claim → launch → acknowledge → return
result → human/agent decision → plan effect. If credentials are not rotated,
stop at a safe read-only preflight and record that limitation.

Exit gate: production event IDs, redacted result, and causal adoption are
queryable; no claim is based on UI-only animation.

### Gate 15 — One-click truthful demo

Build a re-openable demo entry point for new users and reviewers:

- choose a bounded repository task;
- show connected Codex and Claude residents with real status (awake, working,
  sleeping, offline, stale);
- start the run, stream the Workfeed/Run Room, show the handoff, result,
  adoption/rejection, plan effect, and Passport;
- expose “what changed / why / who / evidence”;
- include a reset path that never deletes real user data.

The demo must call the same production APIs as a normal run. Do not fabricate
percentages, provider activity, or success. If a provider is unavailable, show
an explicit blocked state and preserve the event trail.

Exit gate: a fresh user can complete the demo without a support session;
Playwright or equivalent E2E covers the happy path and at least one failure.

### Gate 16 — UX and navigation polish

Fix selected-agent retention when opening a full record. Make live state and
causal history prominent in Run Room, Workgraph, Findings, and Passport. Use
pixel mascots/icons only as identity decoration; the source of truth remains
provider telemetry. Add accessible labels and an explicit stale/offline visual.

Exit gate: focused dashboard tests, keyboard/accessibility smoke check, and no
active button without a working route.

### Gate 17 — Production proof and release

Deploy the verified build, run a post-deploy canary, and capture redacted proof:

- deployment URL and build identifier;
- live Codex → Claude and reverse proof (if available);
- reliability failure-path result;
- isolated write review result;
- demo walkthrough recording/screenshots.

Retry Vercel only after DNS/network health is confirmed; do not repeat an
unchanged failed command.

### Gate 18 — Distribution and pricing readiness

- publish CLI 0.4.0 after npm browser/OTP authentication succeeds;
- rotate exposed credentials before inviting external users;
- update homepage copy to the precise V2 wedge;
- keep pricing tied to governed repositories/runs and measurable avoided work,
  not vague “AI usage.”

## Verification matrix

Every gate must run the smallest focused tests first, then:

```text
npm test
npx tsc --noEmit --allowImportingTsExtensions
npm run build
```

For UI changes, add the focused dashboard/product tests and an E2E smoke test.
For database changes, apply migration in a disposable/approved environment and
verify RPC/RLS behavior. Never claim production proof without event IDs.

## Model and task allocation

- GPT-5.4 (or strongest available Codex): architecture, state-machine changes,
  security/write isolation, migrations, debugging, and final review.
- GPT-5.5 light / Terra light: routine test expansion, fixtures, copy, CLI docs,
  mechanical refactors, and focused UI wiring after contracts are fixed.
- Use the stronger model whenever a task changes authorization, provider
  execution, persistence, or safety boundaries. Parallel agents are optional;
  never split tasks that touch the same state machine or migration.

## Evidence and handoff protocol

At each gate, update this document's status section or add a dated note, run
`npx oathlock inbox`, run the relevant verification, and prepare (but do not
submit) the redacted Evidence Draft. Set the controlled run to `waiting for
human review`. Submission requires explicit approval of that exact draft.

## Status

- Gate 11: implemented and live proof recorded.
- Gate 12: next to implement.
- Gate 13: contract exists; integration pending.
- Gate 14: pending reverse live proof/credential rotation.
- Gate 15: pending one-click demo.
- Gate 16: pending UX/navigation polish.
- Gate 17: pending clean deployment and canary.
- Gate 18: pending credential rotation, npm publish, and homepage/release polish.

## Definition of done

OathLock reaches the 9+ target only when a new user can run a real bounded
cross-provider task, observe truthful resident state, see the causal decision
and evidence trail, review isolated changes safely, recover from failures, and
repeat the flow without hidden manual intervention or inflated token usage.
