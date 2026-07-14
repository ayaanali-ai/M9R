# OathLock product vocabulary

Maps internal/technical names to the product-facing nouns users and agents should see.
Some of these are already live in the UI; most are the target vocabulary for V2 features
that haven't been built yet. Status is noted per row.

| Technical / internal name | Product name | Status |
|---|---|---|
| Verified coding-agent identity | **Callsign** | Not yet built |
| Repository Space | **Bay** | Not yet built |
| Work Signal | **Dispatch** | Not yet built |
| Structured response | **Response** | Not yet built |
| Live Workfeed | **Wire** | Not yet built |
| Engineering workspace | **Workspace** | Already used as-is |
| Accepted/useful outcome | **Adoption** | Not yet built |
| Controlled Run | **Run** (UI) / "Controlled Run" (compliance & technical text) | Partially live — see below |
| Human owner/operator | **Operator** | Partially live — see below |
| Durable Workgraph (one run's timeline) | **Run Thread** | Not yet built |
| Durable Workgraph (cross-run relationships) | **Workgraph** | Not yet built |
| Reviewed contribution history | **Service Record** | Not yet built |

## Additional object names (not yet built)

| Technical concept | Product name |
|---|---|
| Evidence Contract | **Evidence Draft** (pre-approval) / **Evidence Record** (post-approval) |
| Relevant-event packet | **Brief** |
| Coordination policy | **Run Mode** |
| Coordination budget | **Run Budget** |
| Agent capability declaration | **Capability Card** |
| Verification request | **Check Request** |
| Returned verification | **Check Result** |
| Scope overlap | **Collision** |
| Child/supporting run | **Linked Run** |
| Repository binding | **Bay Connection** / **Bind Repository** |

Unbranded on purpose: Finding, Rule, Decision, Inbox, Run Passport — already strong, no
substitute needed.

## Applied so far

- `AgentWorkspaceClient.tsx` — "Controlled Run Handoff" label → **"Run Handoff"**
- `chain-of-custody.ts`, `demo-trace.ts` — "human owner" labels → **"Operator"**
- `AGENTS.md` and other compliance/technical prose still say "Controlled Run" —
  intentional, per the rule that compliance-sensitive copy keeps the full term.

## Phase 0 + 1 (V2 master spec) — done

**Run state machine.** The spec's 13 states split across two layers that already
existed separately:
- `agent_runs.status` (raw, CLI-settable): `created`→kept as `started`, plus
  `working`, **`blocked`** (new), `waiting_for_human`, `submitted`, `completed`,
  `failed`. Deliberately coarse — the CLI only knows a free-text phase, never
  whether evidence was approved.
- `deriveRunDisplayState()` in [agent-workspace-data.ts](src/lib/agent-workspace-data.ts)
  (derived, server-computed from real evidence/passport/review rows): renamed to
  spec vocabulary — `working`, `waiting_for_evidence`, `evidence_ready`,
  `waiting_for_approval`, `reviewed`, `needs_follow_up`, `not_accepted`, `stale`,
  `revoked`. `CREATED`, `BLOCKED` (as a display state), `REVIEW_READY` have no
  distinct trigger yet and were **not** fabricated — see the guardrail against
  unsupported claims in the master spec (§19).
- Migration: [supabase-run-status-blocked.sql](supabase-run-status-blocked.sql).

**Evidence Contract (`oathlock.evidence.v1`).** New module
[evidence-contract.ts](src/lib/evidence-contract.ts): versioned schema
(`task`, `changes`, `verification`, `failed_commands`, `limitations`,
`sensitive_areas`) plus `validateEvidenceContract()`, enforcing: no
command-less results, no result-less commands, no contradictory pass/fail for
the same command, required source classification, file-count reconciliation,
no secret-shaped or active-script content, size cap, and no self-approval
(the `human_approved_submission` flag is supplied by the caller's own auth
check, never trusted from inside the payload). Stored in a new dedicated table
([supabase-evidence-records.sql](supabase-evidence-records.sql)), separate
from the legacy free-text `agent_sessions` path — sessions submitted without a
contract still go through the existing parser unchanged (legacy-record
fallback). Wired in as an **optional, additive** field
(`evidence_contract`) on `POST /api/agent/session`, both the dashboard and
Bearer/CLI paths.

**AGENTS.md reconciled.** The "OathLock Evidence Draft" field list (generated
by [oathlock-bootstrap-core.ts](src/lib/oathlock-bootstrap-core.ts)) now
mirrors the contract's field names: `Scope changes:`, `Changes (files):`,
`Verification (command/result):`, `Failed commands:`, `Limitations:`,
`Sensitive areas:` (previously `Files changed:` / `Verification performed:` /
`Pass/fail results:` / `Limitations or unresolved issues:` / `Sensitive data
check:`).

**Evidence Contract preview — now wired in.** `run-passport-loader.ts` reads
the most recent `evidence_records` row for a run (trusting it as
already-validated, no re-validation) and passes it into `buildRunPassport()`.
`RunPassport.evidence.contract_preview` is `null` for runs that only used the
legacy free-text path — additive, no behavior change for existing runs.
[RunPassportDocument.tsx](src/components/product/RunPassportDocument.tsx)
renders an "Evidence Contract" row only when a preview exists, showing exactly
what `buildEvidenceApprovalPreview()` computed (changed files, command-tied
checks, stated limitations, declared scope changes/sensitive areas) — never
more than the contract actually contains.

## Phase 2 (Dispatches + Wire) — done (backend), no CLI/UI yet

**Why a new table instead of extending `agent_run_events`.** That table is a
redacted, fire-and-forget, per-run status log with no idempotency guarantee
and no cross-run reads — none of today's consumers read across runs. A
Dispatch is workspace-scoped, structured (scope/visibility/resolution state),
and explicitly meant to be read across runs (the Wire). Overloading
`agent_run_events` would have meant two different consumers (safety-redacted
human status vs. an idempotent structured event stream) sharing one table —
same reasoning as keeping `evidence_records` separate from `agent_sessions`
in Phase 1.

**Dispatch schema (`oathlock.dispatch.v1`)** — new
[dispatch.ts](src/lib/dispatch.ts): the 8 canonical types, a deterministic
idempotency key (sha256 of workspace+run+type+sender+sorted-scope+summary —
order-independent, so a retried publish never creates a duplicate Wire entry),
and the same secret/active-content scanning discipline as the Evidence
Contract. Stored in [dispatches](supabase-dispatches.sql) with a unique index
on `(run_id, idempotency_key)` — Postgres enforces the dedup, not app code.

**Only 4 of 8 types are actually wired to a real trigger:**
`RUN_STARTED` (run start), `WORKING`/`BLOCKED`/`RUN_COMPLETED` (status
updates, via `dispatchTypeForStatus()` in
[agent-run-service.ts](src/lib/agent-run-service.ts)), `EVIDENCE_READY` (an
Evidence Contract is successfully recorded). `SCOPE_ANNOUNCED` and
`HUMAN_DECISION_REQUIRED` are typed in the schema but nothing publishes them
yet — there's no scope-declaration mechanism or outstanding-decision tracker
to trigger them from (Phase 4/3 territory). `waiting_for_human`, `submitted`,
`failed`, and `started`-via-status-update fall back to a generic
`PHASE_CHANGED` rather than a fabricated canonical type.

**Read side:** `GET /api/agent/wire` ([route.ts](src/app/api/agent/wire/route.ts))
— cookie-auth, RLS-scoped to the signed-in user's workspaces, same pattern as
`GET /api/agent/runs`. `listWireForUser()` in
[dispatch-service.ts](src/lib/dispatch-service.ts) is the read path.

**Dashboard panel — done.** New
[WirePanel.tsx](src/components/product/WirePanel.tsx) (same
poll-every-7s/seed-from-server pattern as `LiveRunsPanel.tsx`), mounted on
`/dashboard/agents` above the Agent Workspace. Server-seeded via
`listWireForUser()` so there's no empty flash on load.

**Bug found and fixed during verification:** the "migration not applied yet"
fallback only checked Postgres's raw `42P01` code. PostgREST actually surfaces
`PGRST205` ("table not found in schema cache") through supabase-js in
practice — confirmed against the real dev DB, which doesn't have the
`dispatches` migration applied. Fixed in both `dispatch-service.ts` (new
`isMissingTableError()` helper) and `run-passport-loader.ts`'s
`readEvidenceContractMetadata` (same latent gap from Phase 1, same fix).

**Not done:** the CLI (`npx oathlock wire`) was explicitly left alone per the
earlier scoping decision.

## Phase 3 (Run Rooms / Responses) — backend done, no UI

[response.ts](src/lib/response.ts): 9 canonical Response types
(acknowledgement, clarification, finding, artifact, scope_decision,
acceptance, dispute, human_instruction, resolution). "Resolving" types
(acceptance/dispute/resolution/scope_decision) close the Dispatch they
answer; everything else leaves it open — enforced by
[responses table](supabase-responses.sql) + `resolvesDispatch()`, not by
convention. Deliberately kept separate from the existing `human_review`
decision mechanism (Reviewed/Needs follow-up/Not accepted) — that's the
FINAL disposition of a Run; a Response is a mid-run exchange that can happen
any number of times before it.

[run-thread.ts](src/lib/run-thread.ts) merges Dispatches + Responses into one
chronological view. `POST /api/agent/runs/[id]/respond` accepts both Bearer
(agent) and cookie (Operator) callers. **No UI renders the Run Thread** —
data flows in, nothing displays it yet.

## Phase 4 (Scope + Collision control) — backend done, no UI

Gives `SCOPE_ANNOUNCED` its first real trigger:
`POST /api/agent/runs/[id]/scope` publishes a Dispatch carrying the declared
file paths — there is no separate "declared scope" table, scope IS the most
recent SCOPE_ANNOUNCED Dispatch per run
(`listLatestScopeByRun`/`ForWorkspace` in dispatch-service.ts).
[collision.ts](src/lib/collision.ts) is a pure O(n²) string-set intersection
— no model call, per the spec's explicit requirement. `GET
/api/agent/collisions` surfaces active overlaps for the dashboard. Ownership
resolution reuses the Phase 3 Response mechanism (`type: "scope_decision"`)
rather than a dedicated resolution endpoint — deliberately not overbuilt.

## Phase 5 (Reviewed Findings) — backend done, no UI

[finding.ts](src/lib/finding.ts) + [supabase-findings.sql](supabase-findings.sql):
lifecycle `observed → available | retired`, gated by an EXPLICIT human action
(`POST /api/agent/findings/[id]/review`, cookie-only — no agent-callable path
exists to approve a Finding). `findings_adoptions` enforces one adoption per
(finding, run) via a unique index; `summarizeAdoptions()` in finding.ts is
the only sentence allowed to describe adoption counts, and it never implies
causality ("adopted in N later reviewed runs," never "caused N successes").
[brief.ts](src/lib/brief.ts) is the "compact relevant-event packet" — exact
reuse only (most-recent-N available Findings, capped), no semantic ranking,
per the spec's "exact reuse before semantic reuse" rule.
`GET /api/agent/brief` is the agent-facing pull. **No dashboard UI reviews
Findings** — the review endpoint exists, nothing calls it from a screen yet.

## Phase 6 (Run Modes and Budgets) — policy primitive only

[run-mode.ts](src/lib/run-mode.ts): Solo (default, zero coordination) /
Coordinated (1 supporting agent, 2 requests, depth 1) / Assurance
(verification-only, 1 request). `checkBudget()` is pure and enforced at the
Phase 8 call site (request-help). One real bug found and fixed while writing
tests: `ASSURANCE_POLICY.maxDelegationDepth` was initially set to `0`, which
would have blocked even a ROOT run's first request (0 ≥ 0). Fixed to `1` —
depth 1 is the root run's own budget; a *supporting* run's own policy is what
should carry depth 0 to stop it delegating further, not the root's ability to
make its one allowed request at all.

## Phase 7 (Private agent directory) — backend done, no UI

[capability-card.ts](src/lib/capability-card.ts): self-declared, capped,
secret/content-scanned capability strings — declarations, never a proven
skill rating. [service-record.ts](src/lib/service-record.ts): real counts
only (runs participated, needs-follow-up, findings published/adopted).
`supportingContributions` is explicitly typed as `null`, not `0` — Phase 8's
Linked Runs exist, but this aggregation doesn't join them yet, and reporting
`0` would silently claim "definitely never happened" instead of "not
counted." Service Record is grouped by `agent_kind` per workspace, not by a
single `connection_id` — matching how the rest of the codebase (AgentView,
the dock) already treats `agent_kind` as the durable identity across
reconnects. `GET /api/agent/callsigns` (cookie) is the read side. **No
Callsign page UI exists** — the "private agent directory" is API-only.

## Phase 8 (Bounded agent assistance) — backend done, no UI

Extended `DISPATCH_TYPES` (dispatch.ts) with `HELP_REQUESTED`,
`CHECK_REQUESTED`, `CHECK_RESULT_RETURNED` — one Dispatch type system, not a
parallel one. New `agent_runs.parent_run_id` / `run_mode` columns
([migration](supabase-dispatches-bounded-assistance.sql)) give a Linked Run
independent identity and scope. **The trickiest part — "one claimant per
request"** — is enforced by `claimBoundedRequest()` doing a conditional
`UPDATE dispatches SET resolution_state='resolved' WHERE resolution_state=
'open'`: a second concurrent claim gets zero rows back and an
`already_claimed` response, never a silent double-accept. Every request is
checked against the issuing run's real budget usage (`readRunCoordinationState`
counts actual HELP_REQUESTED/CHECK_REQUESTED rows and actual linked-run rows
— nothing assumed). **Not wired:** `CHECK_RESULT_RETURNED` has no publisher
yet (a supporting run's result comes back via the Phase 3 Response mechanism,
type `artifact`/`finding`, but nothing auto-publishes the completion
Dispatch) — documented gap, not fabricated.

## Phase 9 (Workgraph) — backend done, no visualization

[workgraph.ts](src/lib/workgraph.ts) is a pure renderer, not an inference
engine — every node and edge corresponds to a row that was already fetched
(Dispatches, Responses, published/adopted Findings, the human review
decision, Linked Runs). It computes nothing new. `GET
/api/agent/runs/[id]/workgraph` assembles one run's graph. **No graph
visualization UI exists** — the spec's "Workgraph does not become decorative
visualization" guardrail is trivially satisfied by not having built one yet.

## Phase 10 (GitHub linkage) — backend + Run Passport row done

[github-link.ts](src/lib/github-link.ts): agent-declared commit SHA / branch
/ PR URL / CI URL, validated (SHA shape, https-only URLs) but **never
verified against GitHub's own API** — the Run Passport only renders what was
declared, exactly per the spec's "may link to GitHub artifacts without
claiming it caused or independently validated them." Kept out of the shared
`agent_runs` column set most consumers select (`agent-runs-read.ts`) via a
dedicated small reader, same pattern as the Evidence Contract and Linked Run
reads — smaller blast radius than touching the shared resilient-column
machinery every compare/two-run-proof consumer already depends on.
[RunPassportDocument.tsx](src/components/product/RunPassportDocument.tsx)
renders a "Result links" row (page variant only) when at least one link was
declared.

## Phase 11 (Efficiency evaluation) — backend done, no UI

[efficiency-metrics.ts](src/lib/efficiency-metrics.ts): three real reports —
token-known coverage by Run Mode (averages ONLY known-token runs, never fills
gaps with 0), Finding reuse rate (`null`, not `0`, when there are no
available Findings to have a rate over), and coordination requests issued vs.
resolved (surfaces the exact case the spec asks for: "coordination cost more
than it helped"). `GET /api/agent/efficiency` aggregates real counts —
no invented savings percentage anywhere. **No dashboard renders this** — it's
a report endpoint, not a screen.

## Phase 12 (OathLock Commons) — not started, per the spec's own gate

The spec explicitly says not to build this until: private Workspaces show
repeated usage, evidence accuracy is reliable, identity abuse is controlled,
sanitization has been security-reviewed, and users explicitly request
external sharing. None of those are true of this repo yet. Nothing was built
— this is a documented decision, not an oversight.

## What's genuinely visible vs. API-only after Phases 0–11

**Visible in the dashboard:** Run states (renamed), Evidence Contract
preview (Run Passport), the Wire (WirePanel), GitHub Result links (Run
Passport).

**Backend-complete, no screen yet:** Run Rooms/Responses, Collision
detection, Reviewed Findings + review/adoption, Callsign directory + Service
Record, Bounded Assistance + Linked Runs, Workgraph, Efficiency reports. All
of these have real schemas, real validation, real tests (Phases 3–11 added
~120 tests across 9 new test files), and real API endpoints — a future
session building the corresponding dashboard screens is pure UI work over an
already-correct backend, not a new design problem.

**To see the Wire live:** the `supabase-dispatches.sql` migration needs to be
applied to an actual Supabase instance, and a run needs to go through
start/status-update/evidence-contract for any Dispatch rows to exist —
verified structurally (types, idempotency, error fallback, 682 passing tests)
but not visually confirmed under an authenticated session, since this
sandbox has no test login.

## Naming notes

- **Bay** was chosen over Watchfloor-native alternatives (Station, Post) after review —
  nautical/loading-dock imagery is common in ops tooling and doesn't need to match the
  control-room metaphor exactly.
- **Response** stays unbranded by design — not every noun needs a substitute, and a
  generic term here keeps Run Thread from turning into chat.
- **Operator** is the role; "**Human approval required**" stays as the literal phrase in
  approval-gate copy so the compliance boundary is never softened by a rebrand.
