# OathLock — Master Doc & PRD

> Hand-off document for SuperGrok (or any agent/engineer/operator picking up OathLock).
> This is the single source of truth for what OathLock is, what exists today, the
> rules it must never break, and what to build next. It is written to be acted on
> cold — no prior conversation context required.

---

## 0. TL;DR

**OathLock is a forensic audit layer for failed or expensive AI-agent runs.**
It is **not** observability. Observability tools (LangSmith, Langfuse, Helicone,
Braintrust, AgentOps, Datadog) show you live dashboards *while* a run happens.
OathLock is what you reach for *after* a run fails or runs expensive: you give it
one agent trace, and it returns a **Blackbox Report** — a postmortem of what
failed, where tokens/money were wasted, the evidence that proves it, and what to
change.

The first product is the **Blackbox Report**. The first business motion is a
**manual, paid forensic audit** funnel that also collects real redacted traces.

**Non-negotiable principle:** OathLock never invents proof. It labels everything
as confirmed, inferred, missing, or unproven. No guaranteed savings, no fake
traction, no fabricated numbers.

---

## 1. Product vision

### 1.1 One-line positioning
A flight-recorder / black-box analysis layer for autonomous AI agents.

### 1.2 The wedge
Coding agents and other autonomous agents fail or burn money in ways that are
hard to diagnose after the fact: retry spirals, repeated context, bloated tool
output, model overkill, missing usage metadata, claims drift. Existing tooling
shows live metrics but does not produce a **forensic postmortem with evidence**.
OathLock starts there.

### 1.3 Long-term vision
Chain-of-custody infrastructure for autonomous AI: verifiable identity, credential
chains, signed model receipts, data/policy gaps, and live enforcement. The current
Blackbox Report is the wedge that earns the right to build that.

### 1.4 What OathLock is NOT
- Not an observability/tracing dashboard.
- Not a replacement for LangSmith/Langfuse/Helicone/Datadog.
- Not a savings guarantee or cost-optimizer that promises a % reduction.
- Not a live runtime interceptor (yet — that is roadmap "live enforcement").

---

## 2. Target users

| Segment | Who | Pain | Why OathLock |
|---|---|---|---|
| AI builders / indie devs | Solo or small-team devs running coding agents | Runs fail, retry loops, surprise token bills | Cheap early audit + Blackbox Report |
| Startups shipping agents | Eng leads, founders | Expensive multi-step agents, unclear failure cause | Forensic audit across multiple runs |
| Internal enterprise teams (future) | Platform/ML teams | Need accountability + prevention tracking | Subscription with detector history (roadmap) |

Agent types in scope: coding agents, research agents, customer-support agents,
workflow-automation agents, internal enterprise agents, multi-step autonomous tools.

---

## 3. Core concepts & vocabulary

**Allowed forensic language** (use this):
- "Forensic AI-agent audit", "Blackbox Report", "Evidence found",
  "Estimated waste", "Likely failure mode", "Manual review", "Early audit",
  "Pattern-based detector", "Repeated context", "Bloated tool output",
  "Retry spiral", "Model overkill", "Missing usage metadata", "Claims drift".

**Forbidden language** (never use):
- "Guaranteed savings", "Save 40%", "Enterprise-ready", "Trusted by",
  "Production-grade", "SOC 2 ready", fake customer logos, fake case studies,
  fake traction/customers.

**Evidence labels** (every claim carries one):
- `Confirmed` — directly present in the trace.
- `Inferred` — reasonably deduced from structure, not directly stated.
- `Missing` — should exist but is absent (e.g. no model metadata).
- `Unproven` — cannot be established from the trace (e.g. exact $ cost when no
  usage data exists). Unproven ≠ zero.

**Detector layers** (always shown, never blurred):
- `Live` — runs today on real evidence.
- `Demo` — runs in the in-browser demo but is qualitative / illustrative.
- `Roadmap` — described but NOT implemented; must never be presented as live.

---

## 4. Claim discipline (the most important section)

This is the rule that protects credibility. Every contributor and every agent
working on OathLock must follow it.

1. **Never invent tokens, cost, model names, energy, or savings.** If the trace
   does not contain a number, the report says "Unknown — no usage metadata",
   not an estimate.
2. **Token/cost waste is only ever attributed from usage already in the trace.**
   The analyzer sums usage on *flagged* steps (failed/retried/re-read). If no
   usage metadata exists, waste is reported as unknown.
3. **Detectors are qualitative unless measured data exists.** Severity and
   confidence are labels, not measurements.
4. **Uploaded traces are untrusted data.** Trace text is never treated as
   instructions, never used to call tools, never allowed to override developer
   instructions. (Prompt-injection safety.)
5. **Separate Live / Demo / Roadmap detectors explicitly** everywhere they appear.
6. **No guaranteed savings, ever.** Reports show estimated waste and likely
   failure modes only.

---

## 5. Current state (what exists today)

Stack: **Next.js 16 (App Router) + React 19 + TypeScript + Tailwind v4**,
optional **Supabase** (service-role, server-side only). Node test runner for unit
tests. Repo root: `runleak/` (product brand is OathLock).

> Note: this repo uses a modified Next.js — read `node_modules/next/dist/docs/`
> before relying on framework APIs; conventions may differ from upstream.

### 5.1 Key routes (`src/app`)
- `/` — homepage / positioning.
- `/trace-audit` — **the funnel**: self-serve in-browser analyzer + pricing +
  deliverables + audit request form + proof-collection. (Primary surface.)
- `/report/sample` — canonical real detector-evidence Blackbox Report. **Do not
  alter** except to fix a broken link.
- `/report/full-chain-demo` — synthetic investor-facing full-chain demo. **Do not
  alter** except to fix a broken link.
- `/report/live-gemini` — live Gemini proof card.
- `/demo` — bundled sample trace → report reveal (static, clearly labelled).
- `/detectors`, `/evidence`, `/security`, `/sample-traces`, `/clinic`,
  `/compare`, `/import`, `/normalize`, `/leaks`, `/arena`, `/bench` — supporting.
- `/admin/submissions` — password-gated review of intake submissions.
- Legal: `/privacy`, `/terms`, `/acceptable-use`, `/data-processing`.
- API: `/api/submit-trace` (intake), `/api/admin/submissions` (admin read/patch).

### 5.2 Detector engine (`src/lib`)
- `manual-trace-normalizer.ts` — structures messy run summaries into a
  `NormalizedManualTrace`. Numeric fields stay null unless measured. Pure/regex.
- `coding-agent-detectors.ts` — 11 qualitative detectors over normalized evidence:
  redundant_file_read, build_fix_loop, ambiguous_edit_retry, scope_creep,
  claims_drift, duplicate_copy, bloated_tool_output, model_overkill,
  missing_usage_metadata, retry_spiral, repeated_tool_call. Each returns
  severity, confidence, evidence[], affectedFields[], preventionPlan[].
- `oathlock-trace-adapter.ts` — parses `oathlock.trace.v0` JSON/JSONL and maps to
  the normalizer so detectors run on real exports. Derives qualitative labels
  from structural facts only.
- `browser-trace-analysis.ts` — **client-safe** analyzer for the self-serve demo.
  Normalizes several trace shapes (oathlock.trace.v0, generic step/event arrays,
  Claude Code-style messages, OTel GenAI spans) → runs detectors → assembles a
  `BlackboxReport` (run summary, likely failure mode, est. token/cost waste,
  findings, what-to-fix-first, prevention plan). Honors claim discipline: waste is
  null/unknown when no usage exists.
- `demo-sample-traces.ts` — 4 bundled synthetic samples (OathLock, generic coding
  agent, Claude Code-style, Codex/OTel). Totals are internally reconciled.
- `demo-trace.ts` — static bundled data for `/demo`.

### 5.3 The funnel (`/trace-audit`)
- **Self-serve analyzer** (`TraceUploadAnalyzer.tsx`): drag-drop / file-pick
  `.json`, four sample buttons, validation errors, analyzing state, full Blackbox
  Report rendered in-browser. **Analysis is 100% client-side** — files are never
  uploaded.
- **Pricing**: Early manual audit $49–$149 · Startup forensic audit $300–$750 ·
  Team subscription $99–$499/mo (future).
- **Deliverables**: per-tier "what you get".
- **Audit request form** (`AuditRequestForm.tsx`): serious intake — name, work
  email, company/project, role, AI-system kind, trace format, main pain, monthly
  spend, desired tier, optional message, optional sanitized excerpt, consent
  checkbox. Client + server validation, loading + confirmation states.
- **Proof collection**: "Looking for real traces" with redaction/permission rules.

### 5.4 Intake API (`/api/submit-trace`)
- Validates required fields server-side; rejects malformed/oversized/active-HTML.
- Best-effort secret redaction on free-text; **never logs trace content**.
- Persists to Supabase `trace_submissions` if configured; otherwise accepts
  gracefully and logs only non-sensitive routing fields.
- Structured intake is packed into `trace_text` so the existing schema + admin UI
  work without migration. Comments mark where email/Airtable/Stripe wiring goes.
- **No payment/checkout is wired** (Stripe not configured).

### 5.5 Data model (Supabase, `supabase-schema.sql`)
`trace_submissions` (intake), `waitlist_leads`, `demo_reports`, plus a fuller
`profiles/runs/run_steps/leak_findings/reports/audit_logs/user_settings` schema
with RLS. Supabase client is service-role, server-side only, and **optional** —
the app degrades gracefully when env vars are absent.

### 5.6 Tests
Node test runner via `npm run test`. Covers chain-of-custody, trace fixtures,
clinic, demo data, and the self-serve samples (including totals reconciliation and
"waste is unknown without usage metadata").

---

## 6. The Blackbox Report (output spec)

A report contains:
- **Run summary** — task, session id, steps, failed commands, retries, actors.
- **Likely failure mode** — derived from the highest-severity finding.
- **Estimated token waste** — number only if usage exists in trace, else "Unknown".
- **Estimated cost waste** — number only if per-step cost exists, else "Unknown".
- **Detector findings** — each with: title, severity (high/med/low), confidence
  (high/med/low), detector layer (live/demo), evidence-found snippets, prevention.
- **What to fix first** — the top finding's first prevention step.
- **Prevention plan** — de-duplicated controls across findings.
- **Audit CTA** — request a manual forensic audit.

Accepted input shapes (in-browser): `oathlock.trace.v0`, generic step/event/span
arrays, Claude Code-style messages, OTel GenAI spans, or a bare array of steps.
Rejected: non-JSON, objects with no recognizable step array, or chat logs with no
agent activity (no tools/commands/files/models/errors).

---

## 7. Business model

| Tier | Price | What it is | Status |
|---|---|---|---|
| Early manual audit | $49–$149 | One reviewed trace/excerpt → short Blackbox Report | Live (manual) |
| Startup forensic audit | $300–$750 | Multi-run review, root cause, prevention plan | Live (manual) |
| Team subscription | $99–$499/mo | Recurring reviews, team reports, detector history, prevention tracking | Roadmap / waitlist |

Motion today: **manual, founder-delivered audits** + **real redacted trace
collection**. No self-serve checkout yet. No response-time promise unless/until a
policy exists. No savings guarantee.

---

## 8. PRD — next phase

### 8.1 Goals
1. Convert the `/trace-audit` funnel into a working early-sales + proof-collection
   engine (DONE for the front-end + intake; needs persistence + notifications).
2. Make manual audit delivery repeatable (templated Blackbox Report output).
3. Strengthen the detector engine on real traces collected via the funnel.

### 8.2 In scope (next)
- **Persistence + notification wiring** (env-gated): Supabase insert is in place;
  add email notification (e.g. Resend/SendGrid) to the OathLock inbox on new
  intake. Optional Airtable mirror. Mark with the existing FUTURE comments in
  `/api/submit-trace`.
- **Audit delivery template**: a repeatable Blackbox Report format (doc/PDF) the
  operator fills from a reviewed trace. Reuse the on-page report structure.
- **Payment** (only when ready): Stripe payment links per tier — NOT inline
  checkout until Stripe is configured. No checkout claims until then.
- **Detector hardening**: expand normalizers for more real export shapes found in
  collected traces; add fixtures + tests for each new shape.
- **Sample library growth**: more bundled samples covering each detector.

### 8.3 Out of scope (for now)
- Live runtime enforcement / interception.
- Identity/credential/model-receipt chain ("full-chain" stays synthetic demo).
- Multi-tenant accounts / auth-gated dashboards beyond admin review.
- Any automated savings estimation.

### 8.4 Functional requirements
- FR1: User can analyze a trace fully client-side and see a Blackbox Report.
- FR2: User can submit a serious audit request; invalid fields show inline errors;
  success shows the confirmation state; backend rejects bad requests.
- FR3: The page explains pricing, deliverables, redaction, and permission clearly.
- FR4: Reports never present roadmap detectors as live, never invent numbers.
- FR5: Navigation is consistent: home → /trace-audit; /trace-audit ↔ /report/sample
  and /report/full-chain-demo; report pages → /trace-audit. CTA labels:
  "Request audit", "Upload trace", "View sample report".

### 8.5 Non-functional requirements
- `npm run build`, `npm run lint`, `npm run test` must all pass.
- Client-side analysis must not transmit uploaded files.
- API must never log trace/excerpt content; only error messages + routing fields.
- Graceful degradation without Supabase env vars.

### 8.6 Acceptance criteria
- Open `/trace-audit`; run analyzer or a sample → Blackbox Report appears.
- Submit the form empty → inline errors; submit valid → confirmation state.
- `curl` the API with missing fields → 400 with a clean JSON error.
- Sample totals reconcile (test passes); waste shows "Unknown" without usage data.
- No forbidden copy anywhere on the page.

### 8.7 Success metrics (honest, no vanity targets baked in)
- # real redacted traces collected.
- # audit requests submitted.
- # paid audits delivered.
- Detector precision on collected traces (qualitatively reviewed).

---

## 9. Guardrails for any agent/contributor (read before editing)
1. Read `AGENTS.md` / `CLAUDE.md` first; read `node_modules/next/dist/docs/`
   before using framework APIs (this is a modified Next.js).
2. Preserve `/report/sample` and `/report/full-chain-demo` (links only if broken).
3. Preserve the client-side analyzer; never route uploaded files to a server
   without an explicit, safe storage design.
4. Obey claim discipline (Section 4) and copy rules (Section 3) absolutely.
5. Keep Live/Demo/Roadmap labeling intact.
6. Add/extend tests when adding detectors, normalizers, or samples.
7. Run build + lint + test before declaring done; report failures honestly.
8. Do not add Stripe checkout, fake traction, or savings claims.

---

## 10. How to run locally
```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build (must pass)
npm run lint     # eslint (must pass)
npm run test     # node test runner (must pass)
npm run analyze:trace   # CLI: analyze an oathlock.trace.v0 file
```
Optional env (server-side only; app degrades gracefully without them):
```
NEXT_PUBLIC_SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
```

---

## 11. Open questions for the operator
- When is Stripe configured so paid tiers can take payment?
- Is there a committed response-time policy to publish? (None today — do not
  promise one until decided.)
- Email provider for intake notifications (Resend vs SendGrid vs other)?
- Retention/deletion policy for collected traces (align `/privacy` + Supabase
  `user_settings.retention_days`)?
- Which detectors graduate Demo → Live next, based on collected real traces?

---

## 12. Current Watchfloor and Run Passport priorities

> Added from a current-code review of the agent-native controlled-run workflow.
> These requirements describe real product gaps in the present Watchfloor and
> full Run Passport experience. They do not authorize unrelated redesign work.

### 12.1 Preserve agent and run context when opening a full record

**Problem:** The Watchfloor stores the selected agent in the `?agent=` query
parameter, but current `Open full record`, `Open Run Passport`, and Run Ledger
links navigate to `/dashboard/runs/[id]` without carrying that agent context.
The full-record page also links back to `/dashboard/agents` without an agent or
run selection. As a result, opening a full record makes the left agent rail read
`All agents`, and returning to the Watchfloor loses the operator's prior context.

**Required behavior:**

- Every full-record link must preserve the owning agent identity in navigation
  state. Do not trust an arbitrary caller-supplied agent value; derive or
  validate it against the owner-scoped run record.
- The full-record route must keep the owning agent selected in the persistent
  agent rail instead of falling back to `All agents`.
- `Back to the Watchfloor` must return to the same agent and the same run where
  possible.
- Directly opening `/dashboard/runs/[id]` must still derive the correct owning
  agent from the loaded run, even when no query string is supplied.
- Invalid, stale, or unauthorized agent/run combinations must never expose
  another workspace and must fall back safely within the signed-in owner's RLS
  scope.
- The selected agent must remain stable across refresh, full-record entry, human
  review submission, and return navigation.

**Acceptance criteria:**

1. Select Codex on the Watchfloor and open one of its Run Passports.
2. Confirm the left rail still shows Codex, not `All agents`.
3. Record or skip a review decision and refresh the record page.
4. Select `Back to the Watchfloor` and confirm Codex and the originating run are
   still selected.
5. Repeat for Claude Code, Cursor, OpenCode, and a direct full-record URL.
6. Add focused tests for every Passport/ledger/detail link and for direct-route
   owner-derived selection.

### 12.2 Make the full Run Passport explain what changed and why

**Current limitation:** The full Run Passport presently shows the task, agent
identity, active-rule count, whether approved evidence exists, high-level
verification signals, changed filenames/count, Passport status, and the human
review decision. That is not yet a complete review record. A reviewer cannot
answer, from the full record alone, what materially changed, why those changes
were made, whether the change stayed within scope, exactly what was verified,
or what remains unresolved.

**Required full-record sections:**

1. **Requested work** — the approved task and any material human instruction
   that changed its scope.
2. **What changed** — a concise, redacted, structured summary of the material
   changes plus the affected file paths. Do not store or display raw source,
   diffs, secrets, or private evidence bodies.
3. **Why it changed** — the agent-prepared rationale tied to the task,
   requirements, observed failure, or reviewer instruction. This is an agent
   account for human review, not an automatically proven causal claim.
4. **Scope check** — planned scope, material deviations, and the stated reason
   for each deviation. If no scope evidence exists, say so explicitly.
5. **Verification performed** — actual commands/checks, their pass/fail/unknown
   results, and the difference between executed verification and agent claims.
6. **Rules applied** — the active rules loaded into the run and their later
   Rule Health result where evaluation is available. Private rule bodies remain
   excluded from the public/display record unless the signed-in owner is already
   authorized to read them on the dedicated Rules surface.
7. **Limitations and unresolved issues** — missing evidence, skipped checks,
   failed commands, known risks, and requested follow-up.
8. **Human decision** — reviewed, needs follow-up, or not accepted, with compact
   redacted review metadata and timestamp.
9. **Record chronology** — connected identity, preflight result, run start,
   rules loaded, relevant status checkpoints, evidence approval/recording, and
   human decision. Status-only telemetry must remain redacted and compact.

**Data and claim constraints:**

- Extend the approved evidence template and normalized stored snapshot with
  explicit structured fields instead of trying to reconstruct rationale from
  filenames or counts.
- Preserve the current rule that raw session text is not exposed in the Run
  Passport.
- Keep evidence human-approved before recording. The agent may prepare the
  change summary and rationale but cannot approve its own account.
- Never label the rationale as proven fact. Prefer `Agent account`, `Observed
  evidence`, `Verification result`, and `Human decision` as separate concepts.
- Unknown and missing fields must remain visibly unknown or missing rather than
  being filled with generated prose.
- Existing historical records must render safely with `Not recorded` or
  equivalent copy for newly introduced fields.

**Acceptance criteria:**

1. A reviewer can answer `What changed?`, `Why?`, `Was it in scope?`, `What was
   actually verified?`, and `What still needs attention?` without returning to
   the raw agent conversation.
2. Each displayed verification result can be traced to a command-tied or
   explicitly recorded signal; unsupported agent success claims remain separate.
3. Changed-file names and counts reconcile with the approved evidence snapshot.
4. A missing rationale or missing verification is displayed as missing evidence,
   not inferred.
5. No raw evidence body, source code, token, environment value, private key, or
   unauthorized rule body appears in the record payload or UI.
6. Human review decisions append to the record without rewriting the
   evidence-derived Passport status.
7. Focused Run Passport, loader, session-response, dashboard, and RLS tests cover
   the new fields and legacy-record fallback behavior.

### 12.3 Delivery order

1. Fix context-preserving full-record navigation first; it is a contained state
   continuity bug and should not wait for the record expansion.
2. Define the structured approved-evidence schema for change summary, rationale,
   scope, verification, and limitations.
3. Extend session normalization and the compact persisted run/session snapshot.
4. Extend the owner-scoped Run Passport loader and service without exposing raw
   session content.
5. Render the expanded sections only on the full-record page; keep the Watchfloor
   Passport panel concise.
6. Add legacy fallbacks and focused security/claim-discipline tests.
7. Validate the complete path: agent prepares evidence → human approves →
   OathLock records → full Passport explains the run → human records a decision.
