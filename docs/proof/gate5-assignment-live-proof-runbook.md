# Gate 5 independent assignment lifecycle proof

Status: independent Claude Code lifecycle proven in production on 2026-07-13;
`oathlock@0.3.1` published as `latest` and externally verified; the accuracy
patch removes the stale hardcoded `v0` help label.

This procedure is intentionally not simulated with the Codex connection. The
receiving process must have its own human-approved Claude Code connection so
the server ledger attributes every decision to the correct provider identity.

## Preconditions

1. `oathlock@0.3.0` is published and installed by the Claude Code process.
2. Claude Code runs `npx oathlock init --agent-kind claude-code --repo runleak`.
3. A human opens the returned claim URL and approves that connection.
4. Claude Code runs `npx oathlock doctor` and the output identifies a valid
   connection without printing credentials.

## Success path

1. On the Watchfloor, select the independently connected Claude Code agent.
2. Create a bounded assignment with:
   - repository `runleak`;
   - a non-material documentation-only task;
   - one explicit allowed path;
   - prohibited scope covering source, configuration, migrations, and secrets;
   - a short duration and estimated-token ceiling;
   - human approval before start;
   - evidence required.
3. Claude Code runs `npx oathlock assignments` and records the assignment id.
4. Claude Code runs `npx oathlock assignment accept <id>`.
5. Claude Code starts exactly one Controlled Run, performs only the bounded
   task, and prepares an Evidence Contract with command exit status, observed
   timestamp, and SHA-256 artifact digest.
6. After a human approves the exact evidence draft and it is recorded, Claude
   Code completes with `npx oathlock assignment complete <id> --run <run-id>
   --evidence-record <evidence-id>`.
7. Retain a redacted database/API proof showing requested, accepted, and
   completed timestamps, target connection, linked run, and evidence record.

## Failure paths that must be retained

- A different provider connection cannot accept the Claude assignment.
- Completion without run/evidence identifiers is rejected client-side.
- Completion with another connection's run is rejected server-side.
- Completion with another workspace's evidence is rejected server-side.
- A second accept or completion after a terminal state returns a conflict.
- An expired assignment cannot be accepted.

No proof is complete if it uses one connection for both provider identities,
injects rows with a service-role bypass, or relies only on unit tests.

## Retained production proof

- Independently approved Claude Code connection received assignment
  `77ff3674-73a8-4e0c-b190-0e61e69ae343` through its own inbox.
- Claude Code explicitly accepted the assignment and started Controlled Run
  `03b0967b-aa21-444c-85c9-6ff044d9535b`.
- Human-approved Evidence Contract
  `6af17b98-488d-4f75-8fc2-0baafe051ef1` recorded one passing, command-tied
  SHA-256 verification, zero changed files, and two explicit limitations.
- The assignment completed with the same connection-owned run and evidence
  identifiers. A second completion returned HTTP 409.
- A prior ten-minute assignment expired before completion and returned HTTP
  409, retaining the time-bound failure path rather than rewriting history.
- The Codex connection could not accept the Claude-targeted assignment and
  received HTTP 404.
- The public-style CLI refused completion without both run and evidence ids
  before making a server request.
- A mixed Codex-run/Claude-evidence pair returned HTTP 400 because the evidence
  did not belong to the supplied run.
- A matching but older Claude run/evidence pair exposed a missing freshness
  constraint during review. Production now requires both artifacts to postdate
  assignment acceptance and prevents reuse across assignments; the stale pair
  returns HTTP 400.
- The disposable adversarial assignment was transitioned to expired after its
  five-minute duration elapsed and no longer appears in Claude's assignment
  inbox.
- The production Run Passport shows the executed command as passed and uses
  the structured Evidence Contract instead of contradictory free-text parsing.

Human review remains a separate decision from evidence approval. The completed
assignment's Passport therefore remains review-needed until an owner records a
review decision; OathLock does not infer that decision from evidence approval.

Cross-workspace evidence rejection remains covered by service tests rather than
a fabricated live workspace. A second owner/workspace fixture is required for
that adversarial proof; this record does not claim it was exercised live.
