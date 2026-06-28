# OathLock — Agent Join v0 (proof)

The first agent-native layer. A human sends their coding agent to OathLock; the
agent follows machine-readable instructions to connect a repo/workspace, gets a
human-approved scoped token, and runs the loop:

> First run creates evidence. Future runs get rules.

**Human-owned. Agent-operated.**

## Core principles (enforced, not aspirational)

- **No human approval → no persistent agent connection.** A connection and its
  token only exist *after* a human approves a claim (`approveClaim` is the only
  code path that creates them).
- **No evidence → no workspace behavior rule.** The rules endpoint never invents
  starter behavior rules. With no evidence it returns honest **baseline mode**.
- **Tokens are returned once; only a hash is stored.** `agent_tokens` holds
  `token_hash` only.

## Why the claim URL is one-time setup

The claim URL proves **human ownership/approval** of a workspace–agent
connection. It is single-use:

1. The agent calls `POST /api/agent/register` and receives a `claim_url`,
   `claim_id`, secret `setup_code`, and `expires_at` (30-minute TTL).
2. The agent hands the human the `claim_url` only (never the `setup_code`).
3. The human opens `/claim/[claimId]`, confirms they started this, and approves.
   Approval binds the connection to a workspace **they own** and mints a token.
4. The claim transitions `pending → approved` and cannot be reused.

The claim URL **approves the connection. It does not create rules.**

## First-run baseline mode

On a freshly connected workspace there is no session evidence yet, so
`GET /api/agent/rules` returns:

```json
{
  "mode": "baseline",
  "message": "No evidence-backed workspace rules exist yet. Complete the task, then submit an approved/redacted session so OathLock can generate the first rules.",
  "rules": [],
  "operating_instructions": [
    "Do not upload secrets, credentials, or tokens to OathLock.",
    "Ask the human before submitting any session.",
    "Submit only an approved, redacted session after the work is done."
  ]
}
```

`operating_instructions` are **OathLock operating guidance**, not workspace
behavior rules — they are always-true safety instructions, clearly separated.

## Returning-run rules mode

Once a session has been submitted and rules promoted into the workspace,
`GET /api/agent/rules` returns `mode: "active"` with the evidence-backed rules
(`rules:read` scope required).

## Token scopes

Default scopes minted on approval (never admin):

- `rules:read` — read the workspace's active rules
- `session:submit` — submit approved, redacted sessions
- `rule_result:submit` — report rules followed/violated
- `export:generate` — generate rule exports

Explicitly **not** allowed: billing access, workspace deletion, reading all
historical sessions, arbitrary file upload, admin settings, changing workspace
ownership.

## What agents can and cannot do

| Can | Cannot |
| --- | --- |
| Request a claim (human must approve) | Sign up / connect autonomously |
| Read active workspace rules | Read other workspaces / all sessions |
| Submit an approved, redacted session | Submit without `human_approved_submission: true` |
| Generate rule exports | Access billing, delete/transfer the workspace |

## Token delivery limitation (documented honestly)

OathLock cannot push the token to the agent at approval time, so the raw token
must be retrievable by the polling agent **once**. We hold the raw token
transiently on the `agent_claims` row (`one_time_token`) between approval and the
first authenticated `claim-status` poll, then **null it** and stamp
`token_retrieved_at`. The durable store (`agent_tokens`) only ever holds the
hash. This is the safest minimal v0; a future version can replace the transient
hold with a short-lived KV/secret store.

## Sign-in return path (open-redirect-safe)

A human who opens `/claim/[claimId]` while signed out must be able to sign in and
return to the **same** claim page (otherwise the claim stays pending forever and
the agent never gets its token). The flow:

1. The claim page renders a "Sign in to approve this claim" link:
   `/auth?next=/claim/<claimId>` (built by `buildSignInHref`).
2. `/auth`, the sign-in form, and the OAuth/email callback all resolve their
   post-login destination through `safeRelativePath(next)`.
3. After auth, the human lands back on `/claim/<claimId>` and clicks Approve.

`safeRelativePath` only accepts same-origin **relative** paths starting with a
single `/`; it rejects absolute URLs, protocol-relative (`//evil.com`) and
backslash (`/\evil.com`) variants, and whitespace/control-char smuggling,
falling back to `/dashboard`. This is never an automatic approval — approve and
reject stay explicit human clicks, and the setup_code/token never touch the
browser.

## Persistence status

- `agent_claims`, `agent_connections`, `agent_tokens`, `agent_sessions` are
  created by `supabase-agent-join.sql`.
- Session **analysis** reuses the existing pipeline (`redactSession` →
  `normalizeRawSession` → `normalizeToTrace` → `generateBlackboxReport` →
  `generateRulesFromReport`). The report payload + generated-rules summary are
  returned in the response. Report **persistence** and one-click rule promotion
  from an agent submission are future work — the agent submission stores only
  honest, non-sensitive session metadata in `agent_sessions` (never raw
  content).

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/agent/register` | none | Request a claim |
| GET | `/api/agent/claim-status` | `setup_code` | Poll status / retrieve token once |
| POST | `/api/agent/claim/[claimId]` | human cookie | Approve / reject |
| GET | `/api/agent/rules` | Bearer token | Active rules or baseline |
| POST | `/api/agent/session` | Bearer token | Submit approved redacted session |

Public surfaces: `/agents` (human explainer), `/agent.md` + `/skill.md`
(machine-readable contract), `/claim/[claimId]` (human approval).

## Manual smoke test

1. Visit `/agents`.
2. Copy the agent instruction.
3. Open `/agent.md` and confirm it is machine-readable (text/markdown).
4. `POST /api/agent/register` with a valid payload:
   ```bash
   curl -sS -X POST http://localhost:3000/api/agent/register \
     -H 'content-type: application/json' \
     -d '{"agent_kind":"claude-code","repo_hint":"me/repo","rule_targets":["CLAUDE.md"],"capabilities":["rules:read"],"consent_mode":"human_required"}'
   ```
5. Confirm `claim_url`, `claim_id`, `setup_code`, `expires_at` are returned.
6. Open the claim URL **while signed out**. The page shows a "Sign in to
   approve this claim" state whose link is `/auth?next=/claim/<claimId>`. Sign
   in (password or OAuth) and confirm the browser returns to the **same claim
   URL**, not /dashboard.
7. Approve. The approval result is shown inline — the page does not redirect to
   the dashboard before showing it.
8. Poll status:
   ```bash
   curl -sS 'http://localhost:3000/api/agent/claim-status?claim_id=CLAIM_ID&setup_code=SETUP_CODE'
   ```
9. Confirm the scoped token is returned **once** (a second poll omits it).
10. Call rules:
    ```bash
    curl -sS http://localhost:3000/api/agent/rules -H 'authorization: Bearer oak_...'
    ```
11. Confirm baseline mode if no rules exist.
12. Submit an approved, redacted session:
    ```bash
    curl -sS -X POST http://localhost:3000/api/agent/session \
      -H 'authorization: Bearer oak_...' -H 'content-type: application/json' \
      -d '{"agent_kind":"claude-code","session_format":"markdown","redaction_status":"redacted","human_approved_submission":true,"session_text":"...redacted..."}'
    ```
13. Confirm the report/rules summary is generated through the existing pipeline,
    and that `human_approved_submission:false` is rejected with 403.

## Automated tests

`scripts/agent-join.test.ts` covers the pure policy (registration validation,
secrets, baseline payload, scopes), the `/agent.md` + `/skill.md` content
contract, and the session-analysis wrapper (source quality, server-side
redaction, no rules from weak evidence). DB-backed route behavior is covered by
the manual smoke test above.
