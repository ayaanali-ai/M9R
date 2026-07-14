# OathLock V2 — Pending Schema Audit

**Date:** 2026-07-12 (findings 1–4 and 6 re-verified against source and closed same day; see below)
**Verdict:** Gate 1 presence schema applied and transactionally verified on the RunLeak Supabase project. Gate 2/2B Work Signal schema applied per the user on 2026-07-12. The Dispatch/Response/Finding/Evidence SQL below already has the required corrections written into it, but has **not been applied to the remote database** — these are source-level fixes pending a migration run, not yet-designed fixes.

This is a static audit of the repository SQL. No remote database was queried or changed by this update.

## Findings — resolved in source (pending remote application)

### 1. Cross-workspace references — RESOLVED in source
`supabase-dispatches.sql`, `supabase-responses.sql`, and `supabase-findings.sql` all bind run-scoped rows to workspace ownership via composite `FOREIGN KEY (run_id, workspace_id) REFERENCES agent_runs(id, workspace_id)` (and the equivalent for `dispatches`/`findings` targets) — not independent, unbound foreign keys. Verified present in source on 2026-07-12; **not yet applied to the remote database.**

### 2. Response-to-Dispatch consistency — RESOLVED in source
`supabase-responses.sql` has `FOREIGN KEY (dispatch_id, run_id, workspace_id) REFERENCES dispatches(id, run_id, workspace_id)` — a response cannot reference a dispatch from a different run or workspace at the database level. **Not yet applied to the remote database.**

### 3. Finding adoption consistency — RESOLVED in source
`supabase-findings.sql`'s `findings_adoptions` table has its own `workspace_id` column and composite foreign keys to both `findings(id, workspace_id)` and `agent_runs(id, workspace_id)` — cross-workspace adoption is impossible at the schema level. **Not yet applied to the remote database.**

### 4. Evidence approval default — RESOLVED in source
`supabase-evidence-records.sql`'s `human_approved_submission` column has **no default** and a `CHECK (human_approved_submission = true)` constraint — a missing value fails the insert rather than silently becoming an approval. **Not yet applied to the remote database.**

### 5. Realtime delivery — still open, now explicitly deferred (see Gate 2B in the master plan)
Gate 2B shipped a pull-based cursor replay + self-acknowledgement model (`work_signal_cursors`, `GET /api/agent/signals`, `POST /api/agent/signals/ack`) instead of Supabase Broadcast. This was a deliberate, human-approved choice to ship a real, verifiable delivery mechanism now rather than block on Broadcast wiring. Broadcast/push fan-out remains unbuilt and is tracked as an explicit future upgrade in `OATHLOCK_V2_MASTER_PLAN.md`, not silently dropped.

### 6. Heartbeat ordering and replay protection — RESOLVED and remotely verified
`supabase-agent-presence.sql` persists `adapter_instance_id`, monotonic `sequence`, `execution_origin`, `idempotency_key`, `received_at`, and `lease_expires_at`, with `UNIQUE (connection_id, adapter_instance_id, sequence)` and `UNIQUE (connection_id, idempotency_key)`. Per the remote verification record below, this file specifically was applied and confirmed against the real RunLeak Supabase project.

## Non-blocking observations

- V2 tables enable RLS and grant only SELECT to authenticated users; writes are intended to remain server/service-role mediated.
- Existing owner-read policies are directionally correct, but service-role code must retain explicit workspace predicates because service-role access bypasses RLS.
- Existing comments are conservative about self-declared capabilities and GitHub references.
- Indexes cover the primary recent-workspace and run lookup paths, but heartbeat/event indexes must be designed after the final schema.

## Gate 1 exit requirements

- [x] Pending definitions bind run-scoped V2 references to workspace ownership.
- [x] Explicit evidence approval cannot be obtained from a default value.
- [x] Presence enables RLS and authenticated read-only access.
- [x] Heartbeat service lookups and writes are token-bound and workspace-scoped.
- [x] Heartbeats are authenticated, ordered, idempotent, leased, and server-timestamped in application code.
- [ ] Realtime subscription failure renders a degraded UI state.
- [x] SQL policy/idempotency tests cover the Gate 1 definitions.
- [x] Remote advisors and rollback-only test queries ran after explicit human authorization.

## Remote verification record

- Confirmed the linked project name and repository project reference matched RunLeak before applying changes.
- Applied only `supabase-agent-presence.sql`; later V2 Dispatch/Response/Finding/Evidence tables remain absent.
- Confirmed duplicate adapter sequence rejection with a real unique constraint.
- Confirmed connection/workspace mismatch rejection with a real foreign key.
- Confirmed invalid lease expiry rejection with a real check constraint.
- Confirmed RLS enabled and authenticated writes revoked.
- Confirmed an authenticated owner saw only their own rollback-only presence row across two owners.
- Supabase advisors completed with no Gate 1 presence finding. Existing warnings elsewhere are outside this gate and remain tracked as separate hardening work.
