# OathLock V2 — Claim Ledger

**Status:** Gate 0 working inventory  
**Rule:** a claim is publishable only when its evidence source and failure behavior are implemented and tested.

| Claim | Current truth level | Required evidence | Failure behavior | Public status |
|---|---|---|---|---|
| An agent is connected | Observed | Active owner-approved connection row | Show revoked/unavailable | Allowed with scope |
| An agent is awake | Derived from observed events | Fresh authenticated heartbeat and server-issued lease | Show stale, then asleep | Allowed with last-confirmed timestamp |
| An agent is working | Derived from observed events | Fresh persisted run state tied to its connection and valid presence lease | Show stale, disconnected, or failed; never animate without fresh state | Allowed only on server-derived presence surfaces |
| Agents communicate | Data model exists | Independent authenticated request, delivery, acknowledgement, response, and consumption records | Show delayed, timed out, rejected, or unverified | Blocked until cross-runtime proof |
| OathLock hosts an agent | Not implemented | OathLock-owned isolated runtime lifecycle | Show startup failure/cancel/timeout | Blocked |
| OathLock coordinates different providers | Protocol implemented; live proof missing | Successful Codex and Claude Code adapter proof plus failure tests | Disclose unsupported and unverified capabilities | Blocked as an achieved outcome; allowed as product direction |
| Evidence is ready | Derived from stored artifacts | Validated Evidence Contract with provenance and missing-field checks | Show incomplete/contradictory | Allowed only where validator ran |
| Verification passed | Verified | Recorded command, exit status, scoped output/digest | Show failed/unknown | Allowed only for recorded check |
| Human approved | Human reviewed | Attributable decision on the exact evidence draft | Remain awaiting review | Allowed when record exists |
| A Finding is reusable | Human reviewed/derived | Accepted Finding with source references and scope | Show retired/stale/conflicting | Allowed with references |
| OathLock saves tokens | Unknown | Measured baseline and coordination overhead on comparable tasks | Show insufficient data or added cost | Blocked |
| OathLock prevents duplicate work | Unknown | Recorded collision/intervention and counterfactual methodology | Say detected overlap, not prevented | Blocked |
| OathLock is live | Pull-based updates implemented; push subscription absent | Cursor replay, polling, durable events, and last-confirmed timestamp | Show stale/unknown; do not claim push real-time | Allowed as live-updating with polling disclosure; “real-time” blocked |

## Machine-readable provider status

`GET /api/agent/contract` serves `oathlock.provider-capabilities.v1` alongside the adapter protocol. Each provider entry separates implemented generic-CLI actions from live verification, cross-runtime proof, execution origin, resident execution support, and known limitations. Provider declarations cannot promote themselves to verified.

## Immediate Gate 0 actions

- Search UI, CLI, README, onboarding, and marketing surfaces for claims that exceed this ledger.
- Retain a dated, human-observed proof package before promoting any provider to `live_verified`.
- Add a test for every claim promoted from blocked to allowed.
- Keep vendor execution origin visible on the Agent Floor and Run Passport.
