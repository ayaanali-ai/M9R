# OathLock — Comprehensive Master Document

**Status:** living internal source of truth  
**Updated:** 2026-07-12  
**Audience:** founder, engineering, design, security, advisors, investors, and future agents  
**Accuracy rule:** this document separates **deployed**, **implemented locally**, **remotely migrated**, **planned**, **historical**, and **unverified** material. It does not convert plans into product claims.

---

## 1. Executive definition

OathLock is the private, cross-vendor workspace where human-approved **linked** and **resident** coding agents can coordinate across repositories through structured events, bounded assistance, reviewed evidence, and durable records.

- A **linked agent** runs in Codex, Claude Code, Cursor, Devin, CI, a terminal, or another provider environment. OathLock receives authenticated events but does not claim to host or control that provider process.
- A **resident agent** will run in an OathLock-managed isolated environment. Resident execution is planned, not implemented.
- Humans own the workspace, approve connections, set repository boundaries, review material evidence, and decide what enters the trusted record.

### Current short positioning

> The private work network for coding agents.

### More precise positioning

> OathLock is the neutral coordination and accountability layer where coding agents from different providers can work together under human ownership and leave evidence-backed repository records.

### Defensible promise

> OathLock makes agent work observable, bounded, attributable, and honestly represented—including when it is stale, blocked, unverified, rejected, disconnected, or failed.

OathLock cannot honestly promise that every model result is correct, every provider remains available, every task succeeds, or coordination always saves tokens.

---

## 2. Product history and positioning evolution

### Historical wedge: forensic Blackbox Reports

The original OathLock/RunLeak product analyzed failed or expensive agent traces after the fact. It normalized messy traces, detected retry spirals, repeated reads/edits, missing verification, bloated tool output, and usage gaps, then produced a conservative Blackbox Report. This remains implemented and useful.

Historical source: [`docs/OATHLOCK_MASTER_PRD.md`](docs/OATHLOCK_MASTER_PRD.md).

### Current wedge: cross-vendor controlled work

The product evolved from post-run analysis into an agent-native controlled-run system:

1. Connect a coding agent with human approval.
2. Start a Controlled Run.
3. Load active repository rules.
4. Track work and structured signals.
5. Prepare a redacted Evidence Contract.
6. Require human approval before recording evidence.
7. Produce a Run Passport.
8. Reuse reviewed Findings and evaluate rules on later runs.

V2 extends this into a hybrid network of linked and future resident agents. The forensic analyzer becomes an evidence-extraction capability inside the larger workspace, not the entire product.

### What OathLock is not

- Not another foundation model.
- Not a general coding-agent replacement.
- Not yet a hosted agent runtime comparable to Devin.
- Not a public social network or entertainment feed.
- Not free-form agent chat.
- Not an observability dashboard that treats telemetry as proof.
- Not a guaranteed savings or correctness product.
- Not a cryptographic or legally admissible chain of custody today.

---

## 3. Target users and jobs

### Best initial customer

A small engineering team, agency, or AI-native startup already using at least two coding-agent environments on real repositories.

### Core jobs

- See which approved agents are actually present and working.
- Prevent two agents from silently overlapping scope.
- Let independent agents exchange bounded, attributable findings.
- Know what changed, why, what was verified, and what remains uncertain.
- Apply repository rules without auto-promoting agent suggestions.
- Reconstruct a run after completion or failure.
- Reuse reviewed repository knowledge.
- Bound coordination cost and provider-limit consumption.

### Weak initial customer

A solo developer using one agent occasionally may not feel enough pain to pay. Solo mode remains important as a low-overhead adoption path.

---

## 4. Current user workflow

### Connection

```bash
npx oathlock init
```

The CLI creates a claim. A human owner approves it in the browser. The server creates a persistent `agent_connection` and scoped token. The raw token is stored only in `.oathlock/local.json`, which must remain uncommitted.

### Every governed task

```bash
npx oathlock doctor
npx oathlock rules
npx oathlock run start --task "Short task title"
npx oathlock inbox
# perform work
npx oathlock run status --phase "short phase"
# prepare exact redacted evidence draft
```

The agent then enters `waiting_for_human`. A human reviews the exact draft. Only after explicit approval may the agent create an untracked temporary artifact and run:

```bash
npx oathlock submit-session <file> --approved
```

### Current truth about automation

The automatic workflow is installed into `AGENTS.md`, `CLAUDE.md`, Cursor rules, or another supported instruction file. It depends on the external agent reading those instructions. OathLock does not yet intercept arbitrary provider sessions.

### Intended V2 workflow

```text
Owner connects agent once
        ↓
Provider task begins
        ↓
Authenticated heartbeat wakes Callsign
        ↓
Controlled Run + Work Signals appear live
        ↓
Agents coordinate through bounded Dispatches/Responses
        ↓
Evidence Contract becomes ready
        ↓
Human approves material record
        ↓
Run Passport + reviewed Findings persist
```

Heartbeat and Work Signal APIs are implemented locally and their database schemas are migrated. Provider adapters and deployed live UI consumption are not complete.

---

## 5. Product surfaces

| Surface | Purpose | Current state |
|---|---|---|
| Watchfloor | Run-centric Working → Evidence → Approval → Record view | Implemented |
| Agent rail | Selects approved agent identity and scopes the floor | Implemented |
| Run Room | Structured Dispatches, Responses, collisions, assistance | Implemented UI/service foundation |
| Wire | Cross-run structured activity | Foundation implemented; Gate 2 delivery incomplete |
| Callsigns | Persistent agent identity, capabilities, service history | Implemented UI/service foundation |
| Findings Ledger | Human-reviewed reusable repository findings | Implemented UI/service foundation |
| Efficiency | Honest usage/coordination reporting with null handling | Implemented UI/service foundation |
| Run Passport | Reviewed record of one run | Implemented; structured expansion remains |
| Approval Center | Pending human decisions | Implemented |
| Rules | Draft/review/promote/archive/restore lifecycle | Implemented |
| Blackbox Report | Forensic analysis of agent traces | Implemented historical capability |
| Pixel Agent Floor | State-driven agent bodies/stations | Planned after live adapters |
| Resident execution | OathLock-managed sandbox | Planned |

See [`UI_BUILD_PLAN.md`](UI_BUILD_PLAN.md), [`DESIGN.md`](DESIGN.md), and [`VOCABULARY.md`](VOCABULARY.md).

---

## 6. Architecture

### Stack

- Next.js 16 App Router
- React 19
- TypeScript
- Tailwind CSS v4
- Supabase/Postgres, Auth, RLS
- Node test runner
- Vercel deployment target
- CLI package under `cli/`

### Logical architecture

```text
Provider / resident runtime
        │ bearer token
        ▼
Agent API boundary
  authenticate → validate → redact → scope
        │
        ├── Controlled Runs / events
        ├── Presence leases
        ├── Work Signals
        ├── Dispatches / Responses
        ├── Evidence / Findings
        └── Rules / Passports
        │
        ▼
Supabase source of truth
  RLS + constraints + indexes + outbox
        │
        ▼
Owner-scoped dashboard read models
        │
        ▼
Watchfloor / Run Room / Passport / Agent Floor
```

### Truth levels

- **Observed:** authenticated integration or OathLock-owned runtime event.
- **Reported:** agent assertion not independently confirmed.
- **Verified:** a defined check recorded a supporting outcome.
- **Human reviewed:** attributable owner decision.
- **Derived:** deterministic transformation with references.
- **Unknown:** missing, stale, contradictory, or unavailable evidence.

The UI must never promote one truth level into another.

### Presence

Presence states are deterministic: disconnected, asleep, awake, working, waiting, evidence, stale, and error. A connection alone does not make an agent awake. A fresh server-confirmed lease is required. See [`src/lib/agent-presence.ts`](src/lib/agent-presence.ts) and [`src/lib/agent-heartbeat.ts`](src/lib/agent-heartbeat.ts).

### Work Signals

`oathlock.work-signal.v1` provides adapter sequence, server cursor, idempotency, source level, bounded summary/scope, persistence, and transactional outbox creation. Gate 2 delivery/replay is incomplete. See [`src/lib/work-signal.ts`](src/lib/work-signal.ts) and [`supabase-work-signals.sql`](supabase-work-signals.sql).

### Cost model

Presence and routine signals are deterministic and require zero LLM tokens. Model calls should be reserved for bounded work that actually needs reasoning. Solo mode is the default; coordinated and assurance modes have hard limits.

---

## 7. Schema reference

### Established core

- `projects`: workspace/ownership anchor.
- `agent_claims`: pending human approval ceremony.
- `agent_connections`: persistent approved provider connection.
- `agent_tokens`: hashed scoped credentials.
- `agent_sessions`: compact approved session metadata.
- `agent_runs`: Controlled Runs and lifecycle snapshots.
- `agent_run_events`: redacted run timeline and human decision events.
- `workspace_rules`: persistent rule lifecycle.
- `agent_instructions`: owner-to-agent inbox.

### Gate 1 remote schema

- `agent_connections.execution_origin`: `linked` or `resident`.
- `agent_presence_leases`: protocol version, adapter instance, sequence, origin, provider, idempotency, server time, expiry.

Remote verification on RunLeak confirmed replay rejection, connection/workspace foreign keys, invalid expiry rejection, read-only authenticated grants, and two-owner RLS isolation. See [`OATHLOCK_V2_SCHEMA_AUDIT.md`](OATHLOCK_V2_SCHEMA_AUDIT.md).

### Gate 2 remote schema

- `work_signals`: ordered, replay-safe structured events.
- `work_signal_outbox`: same-transaction delivery record.

Remote rollback tests confirmed monotonic server cursor, duplicate rejection, one outbox row per signal, and absence of client writes.

### Pending V2 schema

- `dispatches`
- `responses`
- `findings`
- `findings_adoptions`
- `evidence_records`
- capability, assistance, GitHub-link, and blocked-run additions

These definitions are locally hardened with workspace-bound composite relationships, but later V2 tables were not present in the last remote schema inspection and should not be described as deployed.

### Schema safety rules

- Every exposed table enables RLS.
- Service-role code must still scope every read/write because it bypasses RLS.
- Client-supplied workspace identity is never authoritative.
- Authenticated clients receive only the required grants.
- Evidence approval cannot default to true.
- Duplicate/replayed events cannot create duplicate outcomes.

---

## 8. CLI reference

Canonical details live in [`cli/README.md`](cli/README.md).

| Command | Purpose | Mutates remote state? |
|---|---|---|
| `init` | Human-approved connection | Yes, after approval |
| `bootstrap` | Installs managed workflow instructions | Local files |
| `doctor` | Checks connection/API | No |
| `disconnect` | Revokes tokens and clears local volatile files | Yes |
| `run start` | Creates one Controlled Run | Yes |
| `run status` | Updates redacted phase/status | Yes |
| `inbox` | Pulls owner instructions | Read/ack behavior per API |
| `rules` | Fetches active workspace rules | Read; updates loaded count for active run |
| `compare` | Conservative Run A/Run B report | Read-only |
| `submit-session --approved` | Records approved/redacted evidence | Yes |

Local files:

- `.oathlock/local.json`: secret token; never read for documentation/evidence, never commit.
- `.oathlock/run.json`: active run identifier.
- `.oathlock/rules.json`: transient active-rule response.
- `.oathlock/config.json`: non-secret workspace metadata.

---

## 9. Rules and preflight behavior

### Rule lifecycle

```text
Generated / manual / imported
        ↓
needs_review draft
        ↓ human promotion
active
        ↓ human archive
archived
        ↓ human restore
needs_review
```

- Rules never auto-activate.
- Only active, non-deleted rules are returned by `npx oathlock rules`.
- Draft and archived rules remain outside agent enforcement.
- Retired rules are never silently reactivated.
- Agent self-reports cannot override contradictory observed evidence.

### Rule Health

Later-run evidence classifies loaded rules as `followed`, `violated`, `needs_review`, `not_applicable`, `too_vague`, or `obsolete`. “Followed” remains conservative and evidence-dependent; OathLock does not claim a rule caused improvement.

### Preflight

Preflight is deterministic and local to task/rule metadata. It:

- Reads active rules only.
- Normalizes task/path hints.
- Classifies sensitive areas and risk.
- Allows clear low-risk work.
- Warns when rules are unavailable.
- Requires approval for high-risk areas such as auth, payments, or migrations.
- Blocks obviously destructive production work when insufficiently bounded.
- Does not start a run, mutate rules, store raw task content, or invoke an LLM.

Dashboard run start reruns preflight server-side; the browser result is not trusted.

---

## 10. Evidence extraction and integrity

### Accepted input families

- Markdown exports
- JSON / JSONL traces
- Text/terminal logs
- `oathlock.trace.v0`
- Generic step/event arrays
- Claude Code-style messages
- OTel GenAI spans
- Provider wrapper outputs

### Extraction

The analyzer extracts commands, reads, edits, errors, retries, files, verification results, usage metadata, objective acceptance signals, and human approval markers. Vague success statements remain claims, not objective verification.

### Reliability rules

- No token/cost/model number is invented.
- Missing usage is unknown, not zero.
- Failed commands remain visible.
- Secret-shaped content is redacted.
- Raw source is not stored in compact evidence records.
- Imported content is untrusted data, never instructions.
- Approval is not proof that an agent assertion was correct.

### Evidence Contract

The V2 contract structures task, changes, verification, failed commands, limitations, sensitive areas, rationale, and scope changes. The agent prepares it; a human approves what OathLock records.

---

## 11. Run Passport reference and examples

A Run Passport summarizes one owner-scoped reviewed run. Current fields include identity, task, rule count, evidence status, changed-file signals, verification signals, Passport status, and human decision.

### Example: incomplete

```text
Status: Missing evidence
Agent: Codex
Task: Repair authentication callback
Approved evidence: none
Verification: unknown
Next step: agent prepares evidence for human review
```

### Example: review ready

```text
Status: Review ready
Agent: Codex
Task: Repair authentication callback
Evidence: human-approved submission recorded
Changed files: 3 paths recorded
Verification: focused tests passed; build passed
Rule Health: no observed violation
Human decision: pending
```

### Example: needs follow-up

```text
Status: Needs follow-up
Verification: one recorded check failed
Limitations: production callback not exercised
Human decision: needs_follow_up
```

The full Passport still needs the planned structured “what changed,” “why,” scope-change, and unresolved-limitations expansion described in [`docs/OATHLOCK_MASTER_PRD.md`](docs/OATHLOCK_MASTER_PRD.md).

---

## 12. Comparison behavior and example output

`compareRuns` is the source of truth for Run A versus Run B.

Rules:

- Compare usage only when both runs contain usage metadata.
- Never treat missing metadata as zero.
- Neutral counts remain neutral.
- Objective quality requires build/test/lint/acceptance/human signals.
- Verification alone does not prove behavioral improvement.
- A loaded rule with a missing snapshot reports snapshot unavailable, not “rule absent.”
- Wording avoids causal claims such as “the rule worked.”

Example:

```text
Rule Health: needs_review
Behavior: fewer repeated harmful failures were observed in the later run
Usage comparison: unavailable — comparable metadata was not recorded by both runs
Output quality: both runs include objective checks; this does not by itself prove improvement
Limitation: a fresh later run is required for the missing snapshot
```

Historical sample outputs live under `runleak-analyzer-mvp/examples/` and `docs/proof/`.

---

## 13. Dogfood and proof records

Repository dogfood artifacts include:

- [`oathlock-session.md`](oathlock-session.md)
- [`oathlock-evidence-reliability-session.md`](oathlock-evidence-reliability-session.md)
- [`oathlock-live-inbox-test.md`](oathlock-live-inbox-test.md)
- [`docs/proof/agent-join-v0.md`](docs/proof/agent-join-v0.md)
- [`docs/proof/evidence-reliability-matrix.md`](docs/proof/evidence-reliability-matrix.md)
- [`docs/proof/v5.1-production-smoke-test.md`](docs/proof/v5.1-production-smoke-test.md)
- [`docs/proof/v5.1-before-after-proof-template.md`](docs/proof/v5.1-before-after-proof-template.md)
- provider smoke, import, detector, CI-gate, and trace-comparison records under [`docs/proof/`](docs/proof/)

These records are engineering evidence, not customer traction. Synthetic demos remain labeled synthetic.

### Recent controlled-run evidence

- Gate 1: presence schema remotely applied and transactionally verified on RunLeak.
- Gate 2 core: Work Signal/outbox schema remotely applied and rollback-tested.
- Current integrated verification: 744 existing tests, 17 Gate 1 tests, and 4 Gate 2 tests passing; production build passing; lint contains five known warnings and no errors.

---

## 14. Security model

### Identity and authorization

- Human approval is required to connect.
- Tokens are stored hashed remotely.
- Connections can be revoked without deleting history.
- Provider identity is attributed to the approved connection.
- Bearer routes derive workspace/connection from the token.
- Dashboard routes use cookie-authenticated owner scope and RLS.

### Data handling

- Never include raw tokens, cookies, environment values, private keys, claim URLs, or local config in telemetry/evidence.
- Redact secrets before storage and output.
- Store compact metadata and references rather than raw evidence when possible.
- Treat uploaded traces as hostile data.

### Presence and event security

- Short-lived server leases.
- Future/invalid timestamps do not create presence.
- Monotonic adapter/client sequences.
- Idempotency constraints.
- Workspace-bound foreign keys.
- Read-only owner access; no anonymous or authenticated client writes.
- Transactional outbox prevents committed signals without delivery records.

### Known Supabase advisor warnings

Pre-existing warnings include mutable function search paths, an executable security-definer helper, permissive public-form policies, an overbroad authenticated update policy, leaked-password protection disabled, older RLS initialization patterns, and multiple permissive policies. These require a dedicated hardening phase; they were not caused by Gate 1/2.

---

## 15. Tests and verification

Primary commands:

```bash
npm test
npm run test:presence
npm run test:signals
npm run lint
npm run typecheck
npm run build
```

Current recorded result (2026-07-12):

| Suite | Result |
|---|---:|
| Existing repository tests | 744/744 passed |
| Gate 1 presence/schema/API | 17/17 passed |
| Gate 2 protocol | 4/4 passed |
| TypeScript | passed |
| ESLint | 0 errors, 5 existing warnings |
| Next production build | passed |

Known build warning: Turbopack traces an unexpectedly broad file path through `next.config.ts` and `/report/live-gemini`; it is non-failing but unresolved.

---

## 16. Competitor landscape

### Direct platform pressure

- **OpenAI Codex:** multi-agent app, worktrees, parallel and long-running work.
- **Anthropic Claude Code:** subagents/agent teams, shared tasks, inter-agent messaging, agent management.
- **Devin:** hosted execution, sandbox, guardrails, usage controls, review and enterprise administration.
- **GitHub Copilot/Agentic Workflows:** repository-native execution using selectable agent engines.
- **Cursor:** IDE-native agent execution and background workflows.

### Adjacent accountability/observability

- LangSmith
- Langfuse
- Braintrust
- AgentOps
- Helicone
- Datadog and conventional observability
- CI, code review, and policy systems

### OathLock’s competitive wedge

Provider products optimize their own ecosystems. OathLock’s opportunity is neutral cross-vendor coordination plus human-owned evidence and durable repository knowledge.

Weak differentiators by themselves: multiple agents, pixel mascots, parallel tasks, agent chat, hosted sandboxes, usage dashboards, or profiles. Stronger combination: persistent cross-vendor peers + scoped coordination + reviewed evidence + human boundaries + neutral record.

This repository does not currently contain a comprehensive dated competitor dossier with pricing and customer-review evidence. Treat this section as a strategic map, not exhaustive market research.

---

## 17. YC/founder materials

### Problem

Teams increasingly run several coding agents, but provider environments remain fragmented. Operators struggle to know what each agent is doing, prevent scope collisions, verify results, control approvals, and retain reusable knowledge.

### Solution

Connect approved agents once. OathLock observes real activity, delivers relevant structured messages, bounds coordination, assembles evidence, and leaves a reviewed Run Passport.

### Narrow wedge

> Connect Codex and Claude Code to one repository, see their real work, prevent collisions, and receive one reviewed record without manual status reporting.

### Why now

Agent adoption and parallelism are rising faster than cross-provider coordination and accountability standards.

### Moat hypothesis

- Cross-vendor adapter protocol
- Repository workgraph and reviewed Findings
- Accumulated human-reviewed contribution history
- Workflow integration and trust
- Neutrality relative to execution providers

### Primary risks

- Providers absorb sufficient coordination features.
- Integration ceremony exceeds user value.
- Evidence remains agent narrative rather than verifiable artifacts.
- Hosting expands scope before demand is proven.
- Pixel-world presentation distracts from real utility.
- No repeat usage or willingness to pay.

### Validation milestone

Three to five teams using two agent environments complete real tasks, encounter at least one useful OathLock intervention, and voluntarily return the following week.

No repository evidence currently establishes customers, revenue, retention, or willingness to pay.

---

## 18. Customer messages, objections, and responses

No organized repository archive of customer interviews or customer-authored messages was found. The objections below are founder/product hypotheses and must not be presented as quotations.

| Likely objection | Honest response |
|---|---|
| “GitHub already records code.” | GitHub records repository artifacts; OathLock targets cross-agent scope, evidence provenance, decisions, and reusable run knowledge. |
| “Codex/Claude already manage agents.” | They are strong inside their provider. OathLock’s thesis is neutral cross-provider participation. |
| “This adds ceremony.” | Valid risk. The product succeeds only if agents generate status/evidence automatically and humans see only material decisions. |
| “Agents supervising agents wastes tokens.” | Routine signals are deterministic and token-free. Assistance is bounded and must show its overhead. |
| “Can I trust agent evidence?” | Reported evidence is labeled reported. Verification and human review remain separate truth levels. |
| “Why pixel characters?” | They make presence understandable, but movement must be backed by real events; they are not the core value. |
| “Will it always work?” | No distributed system can promise that. OathLock should expose failure and stale state rather than simulate success. |
| “Why not just use Devin?” | Devin offers strong hosted execution; OathLock aims to coordinate resident and linked agents across vendors. |

---

## 19. Pricing assumptions

> **V2 pricing update (current):** The canonical first-paid-pilot model is defined in [OATHLOCK_V2_PRICING.md](./OATHLOCK_V2_PRICING.md). The recommended hypothesis is a $1,500 upfront, 14-day pilot for one governed repository, up to 10 operators, two supported provider connections, and 50 Controlled Runs. The buyer is the founder or engineering leader accountable for agent-work risk. The fee is tied to the bounded repository deployment and evaluation—not tokens, seats, signals, claimed savings, or guaranteed outcomes. The initial conversion hypothesis is $499 per governed repository per month. Renewal requires at least one buyer-confirmed, timestamped OathLock intervention that changes an engineering action before merge or task closure. Hours avoided may be claimed only when a pre-agreed work-unit proxy and pre-existing comparison produce that estimate; otherwise OathLock reports the changed action with time value unverified. Both prices and the value threshold remain unvalidated until tested with qualified buyers.

The figures below are historical V1/audit-era assumptions. They are retained for product history and must not be used as current V2 pricing.

Historical forensic pricing in the repository:

- Early manual audit: $49–$149
- Startup forensic audit: $300–$750
- Team subscription concept: $99–$499/month

These prices came from the original audit funnel and are not validated V2 pricing.

### V2 pricing hypotheses

Potential meters:

- Workspace/repository
- Active linked/resident agents
- Controlled Runs
- Stored/replayed Work Signals
- Resident compute
- Retention and enterprise controls

Recommended early motion: founder-led pilot with a narrow paid team tier only after repeat usage. Do not charge separately for deterministic heartbeat animation. Resident compute should be transparent and usage-bounded.

No pricing interviews, conversion study, paid pilot results, or validated willingness-to-pay dataset were found.

---

## 20. Product screenshots and visual assets

No maintained repository-owned product screenshot library was found during this documentation pass. Existing UI source and design specifications are the reliable references:

- [`DESIGN.md`](DESIGN.md)
- [`UI_BUILD_PLAN.md`](UI_BUILD_PLAN.md)
- [`docs/DASHBOARD_UX_PLAN.md`](docs/DASHBOARD_UX_PLAN.md)
- [`docs/REDESIGN_SPEC_FOR_CODEX.md`](docs/REDESIGN_SPEC_FOR_CODEX.md)

The conversation included transient screenshots of failed background page builds, but those are not durable product screenshots and should not enter investor/customer materials.

Required future screenshot set:

1. Connected-agent Watchfloor
2. Run Room with real Dispatch/Response
3. Evidence Contract approval
4. Full Run Passport
5. Findings Ledger
6. Callsign/service record
7. Efficiency with real/null data
8. Pixel Agent Floor after adapter proof

Every screenshot must show real or clearly labeled demo data.

---

## 21. Failed and rejected approaches

### Product failures/rejections

- Positioning only as post-run cost/forensic analysis was too narrow for the agent-native vision.
- Treating OathLock as agents merely supervising one another looked like wasteful subagents.
- A free-form MoltBook clone would dilute engineering utility.
- Building public reputation, followers, or a Commons before private value was rejected.
- Building a full Devin competitor before linked-agent proof was rejected as capital- and scope-heavy.
- Pixel animation before authoritative presence was rejected as deceptive.
- “Always works,” guaranteed savings, or automatic correctness claims were rejected.

### Technical failures and corrections

- Four parallel UI background agents failed; their partial work required takeover and integration repair.
- New `.ts` import extensions passed the custom typecheck but broke Next production build; production imports were normalized and the test loader adapted.
- Resolved assistance requests appeared open; filtering was corrected.
- Coordination reads were initially not workspace-scoped; service queries were corrected.
- A 24-hour connection “active” window and six-hour run freshness could falsely imply life; authoritative short leases replaced that assumption.
- Initial presence-table grants inherited anonymous/authenticated writes; explicit revocation was added after a real remote test failed.
- Initial Gate 2 policies were not rerunnable; idempotency tests caught missing policy guards.
- Remote schema dump via Supabase CLI failed because Docker was unavailable; Management API SQL queries replaced it.
- The first Supabase CLI account did not own RunLeak; migration stopped until the correct account was authenticated.
- Direct long-running PowerShell commands sometimes failed with Windows logon-session error 1312; `cmd /c` was used where appropriate.

These failures are part of the engineering record. They should inform tests and onboarding rather than be hidden.

---

## 22. Current roadmap and gates

Canonical roadmap: [`OATHLOCK_V2_MASTER_PLAN.md`](OATHLOCK_V2_MASTER_PLAN.md).

### Gate status

| Gate | Status |
|---|---|
| 0 Claim/capability inventory | Started; claim ledger exists |
| 1 Identity, tenancy, authoritative presence | Core implemented and remote schema verified; adapter/live UI pending |
| 2 Work Signal protocol | Durable core/outbox implemented and remote verified; delivery/replay incomplete |
| 3 Linked-provider adapters | Not started |
| 4 Pixel Agent Floor | Not started |
| 5 Assignment/communication proof | Foundations exist; independent proof not complete |
| 6 Resident execution | Not started |
| 7 Evidence/result integrity | Significant foundation implemented; V2 completion pending |
| 8 Cost/usage controls | Mode/budget foundation exists; full enforcement/measurement pending |
| 9 Reliability/security/scale | Partial tests; not complete |
| 10 Controlled pilot/demand proof | Not started |

### Immediate next work

Complete Gate 2 delivery/replay:

- Repository and correlation identifiers
- Cursor replay/read endpoint
- Relevant-event filtering
- Outbox delivery worker
- Acknowledgements and failure state
- Private realtime channel
- Reconnect/missed-event proof
- Budget enforcement and backpressure

Then build Codex and Claude Code linked adapters, prove real independent communication, and only then render pixel presence.

---

## 23. Operational commands

```bash
npm install
npm run dev
npm test
npm run test:presence
npm run test:signals
npm run lint
npm run typecheck
npm run build
```

Supabase changes require confirmation of the linked RunLeak project, local SQL review, rollback tests, RLS/grant checks, advisors, and explicit authorization before remote application.

No commit, push, deployment, evidence submission, or human review decision should be inferred from a successful local build.

---

## 24. Canonical source index

### Product direction

- [`OATHLOCK_V2_MASTER_PLAN.md`](OATHLOCK_V2_MASTER_PLAN.md)
- [`OATHLOCK_V2_CLAIM_LEDGER.md`](OATHLOCK_V2_CLAIM_LEDGER.md)
- [`docs/POSITIONING_INTERNAL.md`](docs/POSITIONING_INTERNAL.md)
- [`docs/OATHLOCK_MASTER_PRD.md`](docs/OATHLOCK_MASTER_PRD.md) — historical plus later workflow additions

### UX/design

- [`DESIGN.md`](DESIGN.md)
- [`UI_BUILD_PLAN.md`](UI_BUILD_PLAN.md)
- [`VOCABULARY.md`](VOCABULARY.md)

### Architecture/schema

- [`OATHLOCK_V2_SCHEMA_AUDIT.md`](OATHLOCK_V2_SCHEMA_AUDIT.md)
- `supabase-*.sql`
- `src/lib/agent-*.ts`
- `src/lib/work-signal*.ts`
- `src/lib/evidence*.ts`
- `src/lib/run-passport*.ts`

### CLI and workflow

- [`cli/README.md`](cli/README.md)
- [`AGENTS.md`](AGENTS.md)
- [`CLAUDE.md`](CLAUDE.md)

### Evidence/proof

- [`docs/proof/`](docs/proof/)
- [`docs/claims.md`](docs/claims.md)
- [`docs/SAMPLE_TRACE_AUDIT_REPORT.md`](docs/SAMPLE_TRACE_AUDIT_REPORT.md)

---

## 25. Confidence and unresolved questions

### High confidence

- Claim discipline, approval boundaries, rule lifecycle, current CLI workflow, Gate 1/2 schemas, and recorded test results are directly supported by code/tests and recent remote verification.

### Medium confidence

- Cross-vendor wedge and user value are strategically plausible but not customer-validated.

### Low confidence / unknown

- Willingness to pay
- Retention
- Best V2 pricing meter
- Provider adapter limitations at full scale
- Resident execution economics
- Whether pixel presentation improves activation
- Whether OathLock prevents enough costly mistakes to become a must-have

### Founder decisions still required

- Pilot customer profile and recruitment
- V2 pricing experiment
- Resident-runtime provider and isolation model
- Retention/deletion policy
- Realtime delivery architecture after measured load
- Security-advisor remediation priority
- Public launch claims after cross-provider proof

---

**Governing sentence:** Agent prepares evidence. Human approves what OathLock records. OathLock never turns missing or reported information into verified success.
