# OathLock Dashboard UX Plan

Goal: turn the dashboard from a stack of generic, DB-noun panels into a premium,
agent-first operating workspace. Organized by user workflow:

`Agent → Current state → Needs approval → Rules → Evidence → Proof → Next action`

## Current issues (before this pass)

- `/dashboard/agents` rendered the new `AgentWorkspaceClient` **and** a tall stack
  of duplicate panels below it (Current/recent runs, Run-linked sessions, Rules
  for review, Active rules, Two-run proof, Product Trial). Result: "stacked cards".
- No way to click an agent (Claude Code / Codex / …) and see only its state.
- Approvals (the main operational action) were buried in a mid-page panel.
- Run B readiness was implicit; the user couldn't tell what unblocks the loop.
- Nav labels were DB nouns ("Report Rules", "Workspace Rules", "Reports").

## Target information architecture

- **Status strip** — compact pills: Connected agents, Active runs, Needs
  approval, Rules for review, Active rules.
- **Three zones**: left agent rail (All + the five kinds) · center agent detail
  with tabs (Now / Runs / Evidence / Rules / Proof) · right "Needs approval"
  drawer (Connection approvals, Rule approvals, Evidence needing review).
- **Per-agent workflow steps**: Connect agent → Start run → Submit evidence →
  Review rules → Active rules → Later proof, each with done/current/needs/
  blocked/empty.
- **Run B readiness**: blocked (0 active rules) / ready (active rules present) /
  mismatch (active rules but the agent's last run loaded 0).
- **Legacy/synthetic quarantine**: legacy/unlinked data is collapsed under
  "Advanced / legacy data"; the synthetic proof is opt-in and labeled "not real
  data". Never shown as current activity.

## Phase 1 — Agent Workspace (DONE in this pass)

- `src/lib/agent-workspace-data.ts` — pure, testable agent-first model:
  per-agent connection/runs/sessions, recommendation attribution by source
  session `agent_kind`, Run B readiness, workspace status strip.
- `src/components/product/AgentWorkspaceClient.tsx` — three-zone interactive
  client (rail + tabs + approval drawer), readiness badges, copy-setup-command,
  collapsible legacy + synthetic toggle, promote via the shared
  `PromoteRuleButton` (role="alert" on failure).
- `src/app/dashboard/agents/page.tsx` — fetches owner-scoped data, builds the
  model, renders only the client (removed the duplicate stacked panels).
- `ProductShell` nav reorganized: Agent Workspace, Rules, Evidence, Projects,
  Settings (gear), with consistent inline-SVG icons and an active-state
  indicator.
- Tests: `agent-workspace-data.test.ts` (pure attribution/readiness) and an
  updated `agent-dashboard.test.ts` (structure + legacy/synthetic safety + nav).

### Deferred from Phase 1 (follow-ups)

- Live polling inside the Runs tab (the previous `AgentRunsLive` 7s poll). The
  workspace currently server-renders and `router.refresh()`es after promotion.
  Re-introduce per-agent live phase polling as an enhancement.
- A dedicated `/dashboard` Overview page (today `/dashboard` redirects to the
  Agent Workspace).

## Phase 2 — Rules & Evidence pages

- `/dashboard/workspace-rules` ("Rules"): mirror the workspace's Rules tab —
  Rules for review vs Active rules, with promotion and legacy collapse.
- `/dashboard/traces` ("Evidence"): make run-linked evidence primary; keep the
  blackbox report view but lead with agent/run context and clear timestamps.
- Unify the rule/evidence components shared with the Agent Workspace tabs.

## Phase 3 — Visual polish (DONE in this pass)

The two leftover screens still on the pre-`ol-*` styling layer (`settings-*`
classes, raw `zinc` Tailwind, hardcoded `#0d0d0d` inset-glow boxes) were
migrated onto the Phase 1 token system, and the shared badge/empty-state
vocabulary was unified across pages.

- **Accent regression fixed**: `--accent` in `globals.css` was a `var(--accent)`
  self-reference (introduced in the Phase 1 token unify) that resolved to
  nothing and blanked every maroon accent app-wide. Restored to the literal
  `#8f1d2c`.
- **New `ol-empty` primitive** (`globals.css`): one cohesive "nothing here yet"
  region (dashed hairline + centered glyph), replacing per-screen empty boxes.
- `ProjectsView`: `product-panel` → `ol-panel`; buttons → the `ol-btn` family;
  active marker → `ol-lozenge--active`; raw input → `product-input`.
- `SettingsView`: section shells → `ol-panel`; every button → `ol-btn`; plan
  badge → `ol-lozenge` tones; danger zone → the canonical `ol-destructive-zone`;
  API-keys empty state → `ol-empty`; `zinc-*` text → semantic `--ol-text-*`.
- `WorkspaceRulesView`: status/confidence badges → shared `ol-lozenge` tones
  (a status reads the same tone here and in the Agent Workspace); header,
  sections, loading, and empty states → `ol-panel` / `ol-empty`.

Original Phase 3 checklist (all addressed):

- Consistent badge tones and button verbs across all pages (no "View").
- Subtle hover/press/disabled/loading states; collapsible sections everywhere.
- Cohesive empty states and spacing; reduce bordered-box density.
- Audit `/dashboard/projects` and `/dashboard/settings` bodies for clutter.

## Non-negotiables (unchanged by UX work)

- Auth, RLS, agent token security, human approval, and redaction are untouched.
- No synthetic/demo/legacy/unlinked data shown as live/current.
- Conservative claims only: no guaranteed improvement; usage/quality only with
  real metadata/objective signals.
