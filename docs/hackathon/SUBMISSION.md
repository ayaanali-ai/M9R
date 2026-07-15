# OathLock Hackathon Submission

Replace the bracketed fields before submission. Everything else is written to be copied directly into a hackathon form.

## Submission identity

- Event: `[HACKATHON NAME]`
- Track: `[TRACK]`
- Team: `[TEAM MEMBER NAMES]`
- Repository: https://github.com/tysonali989-collab/OathLock
- Live app: https://oathlock.vercel.app/hackathon
- Demo video: `[VIDEO URL]`

## Title

OathLock: Human Control for Autonomous Coding Agents

## Tagline

Bound the work, inspect the evidence, and approve what enters the record.

## Short description

OathLock is a control plane for AI coding agents. It gives each run active repository rules, bounded authorization, live status, retained evidence, isolated write review, and an explicit human decision before the result enters the trusted record.

## The problem

AI coding agents can execute quickly, but their provider chat history is not a durable control system. Teams need to know which agent acted, what it was allowed to do, which rules it loaded, what changed, what evidence supports the result, and who approved adoption. Without those boundaries, autonomy becomes difficult to review and risky to scale.

## The solution

OathLock connects coding agents to a human-owned workspace. A run starts with active repository rules and an explicit scope. Read-only work can report retained evidence directly. Write work receives an isolated workspace and produces a bounded changed-files manifest. A human can approve or reject that diff before write mode is adopted. The Watchfloor, Run Room, Workgraph, and Run Passport preserve the run state and the review record.

Agent prepares evidence. Human approves evidence. OathLock records.

## How we built it

- Next.js and React provide the public site, authenticated workspace, Watchfloor, Run Room, and review surfaces.
- A Node CLI connects agents, loads rules, reports presence, claims bounded assignments, and records approved evidence.
- Supabase Postgres stores workspace-scoped records with row-level security and explicit lifecycle transitions.
- Resident provider adapters support long-lived agent execution, lease handling, cancellation, timeouts, reconnects, and budget exhaustion.
- Isolated workspaces and bounded manifests keep write output separate until a human decision exists.
- Vercel hosts the application and applies response security headers. Database-backed rate limits protect public and authenticated API boundaries.

## What is technically notable

1. Write mode is gated by a persisted human approval record, not a client-side button state.
2. Resident work uses leases and idempotent claims to handle stale workers and duplicate delivery.
3. The product retains bounded run events instead of storing raw source code or full provider conversations by default.
4. Evidence is labeled conservatively. Unknown information stays unknown, and bundled samples are labeled as samples.
5. The same control model works across provider-specific agents without pretending OathLock runs their model inference.

## Challenges

- Separating a truthful evidence record from an agent's own claims.
- Making long-lived resident workers resilient to stale leases, duplicate claims, provider failure, cancellation, and reconnects.
- Allowing useful write automation without bypassing human adoption control.
- Showing live state across several workspace surfaces without presenting fixtures as real provider activity.

## Accomplishments

- Published the `oathlock` CLI at version 0.4.0.
- Implemented isolated write workspaces, bounded diff manifests, and human diff approval or rejection.
- Added retained event views across Watchfloor, Run Room, Workgraph, and Run Passport workflows.
- Passed 820 full automated tests and 60 resident and resilience tests for this release.
- Deployed production API abuse controls, database-backed rate limiting, privacy routes, and account export or purge paths.

## What we learned

Agent autonomy is easier to trust when every transition is explicit. Identity, scope, lease, evidence, review, and adoption should be modeled as durable state rather than inferred from chat text. The strongest product promise is not that an agent is always right. It is that the human can see and control what becomes trusted.

## What comes next

- Complete the recorded real-user demo video.
- Run the reverse cross-provider live proof where Claude awakens Codex.
- Complete an authenticated two-user penetration and load test with dedicated test identities.
- Add nonce-based Content Security Policy once the production rendering path is validated for it.
- Expand provider adapters while keeping the same bounded authorization contract.

## Judge path

1. Open `/hackathon` for the product thesis and verified release evidence.
2. Open `/demo` for a fast, explicitly bundled report sample.
3. Open `/agents` to connect an agent or enter the authenticated workspace.
4. In the workspace, show Watchfloor, a Run Room, the Workgraph, a diff review decision, and the Run Passport.
5. Open `/security` for the security and privacy posture.
