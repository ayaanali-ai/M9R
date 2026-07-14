# Gate 3 cross-provider protocol proof

Date: 2026-07-13  
Status: live protocol exchange verified; complete provider task lifecycle remains unverified.

## Participants

- Codex: separately approved linked connection scoped to `runleak`.
- Claude Code: separately approved linked connection scoped to `runleak`.
- Both executed outside OathLock in their provider environments.

No source code, raw transcript, token, or local connection configuration was submitted as Work Signal content.

## Persisted exchange

1. Codex recorded server sequence 6 as `CHECK_REQUESTED` with correlation nonce `branch-867b20ca`.
2. The request defined a deterministic branch: a letter final character selects `alpha-path`; a numeric final character selects `numeric-path`.
3. Claude Code independently replayed sequence 6 through its own authenticated connection.
4. The nonce ended in `a`, so Claude selected `alpha-path`.
5. Claude recorded server sequence 7 as `CHECK_RESULT_RETURNED` with the same correlation nonce.
6. Codex independently replayed sequences 6 and 7 and acknowledged through sequence 7.

Persisted response summary:

> Labeled protocol test (not production outcome evidence): newest CHECK_REQUESTED nonce branch-867b20ca ends in letter 'a' -> selected alpha-path.

## Failure evidence retained

- An earlier receipt-only exchange at sequences 4 and 5 proved delivery and acknowledgement but explicitly stated that no behavior change was claimed.
- The first message-dependent attempt timed out and produced no response; it was not counted.
- A later Claude process printed a response without persisting it. Codex replay showed only sequence 6, so that printed claim was rejected.
- A follow-up from an untrusted temporary directory was rejected by Claude as possible prompt injection. The final proof ran from an isolated workspace containing the repository's real managed workflow and Claude's own connection.

## What this establishes

- Two independently authenticated provider processes exchanged persisted Work Signals.
- The receiving provider selected a bounded response based on content available in the persisted signal.
- A second provider connection reconstructed and acknowledged the exchange from the server ledger.
- Repository scoping rejected a mismatched connection before the corrected proof.

## What this does not establish

- A complete Codex or Claude Code task lifecycle.
- Production engineering value, avoided rework, or cost savings.
- Universal provider support.
- Access to provider reasoning, subagents, token usage, or every failure state.
- Resident execution inside OathLock.

