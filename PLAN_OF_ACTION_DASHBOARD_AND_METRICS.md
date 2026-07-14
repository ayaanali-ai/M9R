# Plan of Action — Dashboard Truthfulness & Usage Metrics

Scope: the Watchfloor/Callsigns/Efficiency UI pass done in this session, plus
the token/cost automation work started here. This is a companion to
`OATHLOCK_V2_SCORE_PLAN.md` (the reliability/write-safety gates) — that plan
covers Gates 12–15; this one covers UI truthfulness and usage metrics, which
that plan doesn't touch. Read both before continuing.

## Done this session (verified: `npm test` 815/815, `npx tsc --noEmit` clean)

1. **Approval Center accessibility** — added `aria-live="polite"` / `role="log"`
   to the approvals list (`src/components/product/AgentWorkspaceClient.tsx`,
   `ApprovalCenter`) so screen readers announce new decisions.
2. **The Wire flooding the page** — was rendering every dispatch flat with no
   scroll container, pushing the whole Watchfloor down. Now grouped by run
   (`WireRunGroup` in `src/components/product/WirePanel.tsx`), collapsed to
   latest event + count, expandable, in a `max-h-80` scroll region.
3. **Hidden scrollbars** — added `.wf-no-scrollbar` utility
   (`src/app/globals.css`), applied to the Wire and Approval Center lists.
4. **Floor-before-Wire ordering** — `AgentWorkspaceClient` (The Floor) now
   renders above the Wire on `/dashboard/agents` (`src/app/dashboard/agents/page.tsx`).
5. **Approval Center split** — evidence/passport approvals now render under an
   "Evidence & Passport Review" header, separate from "Rules & Instructions"
   (same file, `renderAgentGroup` helper + `evidenceGrouped`/`otherGrouped`
   split).
6. **Run Ledger state filters** — added state-chip filtering (All/Stale/
   Reviewed/etc., built from whatever states are actually present in the data)
   to `RunLedgerPanel`.
7. **Callsigns duplication fixed** — the page queried `agent_connections` raw
   with no dedup, so every reconnect (`npx oathlock init` re-run) added a new
   card. Now reuses the existing `dedupeConnections()` helper
   (`src/lib/agent-dashboard-presenter.ts`) via `src/lib/callsign-service.ts`
   (added `createdAt` to `CallsignView`) and
   `src/app/dashboard/callsigns/page.tsx`. Cards now show
   "+N older reconnects collapsed here" instead of silently hiding history.
8. **Efficiency page under-reporting known data** — `agent_runs.behavior`
   already had `inputTokens`/`outputTokens`/`costUsd` (used elsewhere by run
   comparison) but the Efficiency page only queried `totalTokens`. Wired the
   rest through `src/lib/efficiency-metrics.ts` (`RunTokenSample`,
   `ModeTokenSummary`, `TokenEfficiencyReport` gained the new fields, all
   optional/nullable — never fabricate a number), `src/app/api/agent/efficiency/route.ts`,
   and `src/app/dashboard/efficiency/page.tsx`.
9. **Automatic usage/cost capture started** — `src/lib/resident-provider-adapters.ts`
   already spawns Claude Code / Codex and captures their raw stream-json
   stdout, but discarded the usage fields those CLIs report natively. Added
   `extractProviderUsage()` (reuses `extractTokenUsage`/`extractCost` from
   `src/lib/usage-normalization.ts`, which already understands
   `input_tokens`/`usage.total_tokens`/etc.) and wired it onto
   `ProviderResult.usage` in `parseCodexResult`/`parseClaudeCodeResult`. Also
   added `total_cost_usd`/`totalCostUsd` to `extractCost()`'s candidate keys —
   that's Claude Code's actual top-level cost field on its `result` event,
   which wasn't matched before. Tests added in
   `scripts/resident-provider-adapters.test.ts` and covered by existing
   `scripts/usage-normalization.test.ts`.
10. **Automation completed end-to-end for the resident path** — see "Gap 1 —
    CLOSED" below. Extraction → event payload → durable storage → merge onto
    `agent_runs.behavior` at adoption time, all wired and tested (820/820
    `npm test`, `tsc --noEmit` clean).

## Remaining automation gap

### Gap 1: resident results never reach `agent_runs` — CLOSED

Turned out `runResidentCycle` in `src/lib/oathlock-resident-core.ts` IS the
production caller of `executeProviderLaunch` (the earlier scoping pass missed
it because it's only referenced by name in `resident-daemon.test.ts`, not
grepped directly). The full chain is now wired end to end, no schema
migration needed since `launch_events.payload` and `agent_runs.behavior` are
both `jsonb`:

1. `parseCodexResult`/`parseClaudeCodeResult` extract `usage` from the CLI's
   own JSON events (done in the earlier pass this session).
2. `executeProviderLaunch` now attaches `usage` to the `return_result`
   `recordEvent` call (`resident-provider-adapters.ts`).
3. `validateLaunchEventSubmission` (`resident-service-contract.ts`) now
   parses and validates that `usage` field (new `LaunchEventUsage` type,
   numeric-or-null only, never coerces missing to 0) and only accepts it on
   `return_result` events.
4. `recordResidentLaunchEvent` (`resident-service.ts`) persists it into
   `launch_events.payload.usage` — durable, queryable, no migration required.
5. `recordResultAdoption` (`result-adoption-service.ts`) — the point where a
   `launch_grant_id` first gets tied to a real `run_id` — now reads back the
   grant's `return_result` event and merges `usage` into
   `agent_runs.behavior` (additive merge: existing fields win over nulls,
   never overwrites real data with unknown; best-effort, wrapped in try/catch
   so a usage-carryover failure can never block the adoption decision itself).

Tests: `scripts/resident-service.test.ts` (usage validation),
`scripts/result-adoption.test.ts` (merge invariants — also added this file to
`npm test`, it was never in the script list before this session, so its
existing 3 tests plus the new one were never actually running in CI).

**What's left here, if anything:** this only fires for resident-launched runs
that get adopted. If most real usage in this workspace comes through the
resident path, `agent_runs.behavior.costUsd` etc. should start showing real
numbers on the Efficiency page the next time a resident result is adopted —
worth checking after the next real resident run completes.

### Gap 2: the manual `submit-session` flow has no CLI-output capture at all

Most real usage today is NOT via the resident daemon — it's a human running
Claude Code/Codex themselves, then manually running
`oathlock submit-session <file> --approved` with a transcript they wrote
(confirmed: `src/lib/oathlock-cli-core.ts` reads `session_text` from a file
path argument, no stdin/spawn). This is the path actually exercised by
`AGENTS.md`'s "Before finishing" evidence workflow.

**Next step for Codex (bigger, optional):** add a new CLI subcommand, e.g.
`oathlock run -- claude --print --output-format stream-json ...`, that spawns
the agent CLI itself (reusing `buildClaudeCodeLaunchSpec`/
`buildCodexLaunchSpec`/`runProviderProcess` from `resident-provider-adapters.ts`
rather than duplicating spawn logic), captures its JSON output, and feeds it
straight into the existing `normalizeToTrace`/`computeTraceMetrics` pipeline
that `submit-session` already uses — so token/cost gets captured without
asking the agent to remember to self-report it. This is genuinely new CLI
surface, not a small patch — scope it as its own task.

**Do not attempt this for Cursor or OpenCode** — confirmed no first-party JSON
usage export exists for either in this codebase; there's no realistic
automatic-capture path for them today. Leave those on self-report.

## Remaining items to push toward 9/10 (smaller, UI-scoped)

- **Verify "Rules & Instructions" actually renders** — the evidence/rules
  split in `ApprovalCenter` was only visually confirmed for the evidence
  section this session because this workspace's current pending approvals
  happened to be 100% evidence/passport type. Trigger a rule-draft or
  instruction approval and confirm the second header renders correctly.
- **Add component tests for the new UI logic** — `WireRunGroup`'s grouping,
  `RunLedgerPanel`'s state-filter, and `ApprovalCenter`'s evidence/other split
  are all pure-enough logic to unit test but currently only browser-verified.
  Follow the existing pattern in `scripts/agent-dashboard-presenter.test.ts`.
- **Sweep other pages for the same flooding/scrollbar pattern** — Wire and
  Callsigns had the same root cause (no cap, no dedup). Check
  `/dashboard/findings`, `/dashboard/projects`, `/dashboard/rules` for
  unbounded lists with the same symptom before calling this class of bug
  fully closed.
- **`hiddenCount`/hidden-reconnect language consistency** — the Watchfloor
  already had a `hiddenCount` pattern for connections
  (`agent-dashboard-presenter.ts`); Callsigns now uses the same helper. Worth
  a quick check that both surfaces describe collapsed history the same way so
  they don't read as two different concepts to a user switching between them.

## Reference

For the deeper reliability/write-safety/demo-clarity work (Gates 12–15:
stale-lease recovery, idempotent launch, write isolation, autonomous routing)
that's a separate, larger track — see `OATHLOCK_V2_SCORE_PLAN.md`. This
document's items are additive to that plan, not a replacement for it.
