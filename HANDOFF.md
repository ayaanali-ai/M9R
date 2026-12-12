# M9R Handoff (single shared state for Claude Code <-> Codex)

Read this at the start of every session; update it before ending every session.

## Current state
- Trunk branch: `codex/recovery-build-20261110` (from `scripts/trunk-branch.txt`)
- Base HEAD before Section 1 cleanup: `aff1a59d` (three owner-workflow coordination fixes + 6 e2e baseline tests)
- Safety tag: `backup/pre-cleanup-2026-12-11` (annotated, on `aff1a59d`)

## Stabilization roadmap
- [x] **Section 1:** Repo safety, agent contract & zero-risk subtraction (this pass)
- [ ] **Section 2:** Minimum CI gates — ESLint `no-floating-promises` in CI and Guard 3B, zero-new-skip gate, 10 MB event-loop-lag test, fault-injection recovery tests, captured Win11 UIA fixtures
- [ ] **Section 3:** P0 single-agent, storage, safety & rollback fixes — foreground-input-lease, process-liveness, atomic-file, approval-commands handle leaks, rollback.ts Git fix, runtime-install-transaction + replaceRuntimeFile, computer-use-policy + web-ui-bridge control/redact fixes, 40% observe failure rate + Win11 Save As/Notepad
- [ ] **Section 4:** Multiplayer & owner-workflow coordination rewrite (~900 lines replacing ~4,000+): 6 E2E invariant tests first (done: `scripts/owner-workflow-coordination.e2e.test.ts`) -> 1 SQLite workflow DAG + 1 per-connection dispatcher actor + post_note/handoff_step + 1 short-lived window fence
- [ ] **Section 5:** Clean-machine install/rollback verification & first live acceptance receipts

## Known open finding (from Phase 1 baseline, not fixed)
`owner.resume()` uses a "steer" continuation that does not revive a workflow branch that was genuinely paused while nothing is active (no new provider turn is sent). Belongs to Section 4. Also: pausing in the same tick a branch's final provider "result" is landing can fence that turn and skip its auto-review.

## Worktrees (after `git worktree prune`; 9 stale registrations were pruned)
"Clean" = no uncommitted changes outside `engine/candidates/`. Clean does NOT prove the branch's commits are merged or pushed — owner must confirm before removal. Nothing was removed.

| path | branch | state | safe to remove |
|---|---|---|---|
| C:/RunLeak/M9R | m9r-work | dirty (7) | no |
| .claude/worktrees/agent-a16c8c8f3d5ebe93f | worktree-agent-a16c8c8f3d5ebe93f | dirty (2) | no |
| .claude/worktrees/agent-aa0b7b89a66277c5e | worktree-agent-aa0b7b89a66277c5e | dirty (26) | no |
| .claude/worktrees/agent-ad37e69dff34e9215 | worktree-agent-ad37e69dff34e9215 | dirty (2) | no |
| .claude/worktrees/agent-ad3b37ef22ade8bb0 | worktree-agent-ad3b37ef22ade8bb0 | dirty (7) | no |
| .claude/worktrees/agent-adbb51c4eb640e470 | worktree-agent-adbb51c4eb640e470 | dirty (2) | no |
| .claude/worktrees/restore-managed-provider | codex/m9r-21-item-audit-close-20261017 | dirty (6) | no |
| .oathlock/worktrees/codex-context-loading | codex/codex-context-loading | dirty (6) | no |
| .oathlock/worktrees/immersive-homepage | codex/immersive-homepage | dirty (28) | no |
| .workcache/m9r-desktop-home-recovery | codex/site-recovery-20261207-desktop-home | dirty (10) | no |
| .workcache/m9r-live-site | codex/website-item-2-compact-flow | clean | yes, if branch merged/pushed |
| .worktrees/background-foreground-behavior | codex/background-foreground-behavior | clean | yes, if branch merged/pushed |
| .worktrees/combined-candidate-20261109 | codex/recovery-full-multiplayer-20261109 | clean | yes, if branch merged/pushed |
| .worktrees/demo-ready-20261110 | codex/demo-ready-20261110 | clean | yes, if branch merged/pushed |
| .worktrees/install-a2a-10175ace | codex/recovery-a2a-m9r-cursor-20261109 | dirty (25) | no |
| .worktrees/main-sync-20261015 | codex/main-sync-20261015 | clean | yes, if branch merged/pushed |
| .worktrees/multiplayer-ready-review | codex/multiplayer-release-candidate | clean | yes, if branch merged/pushed |
| .worktrees/multiplayer-stream-runtime | codex/multiplayer-stream-runtime | clean | yes, if branch merged/pushed |
| .worktrees/pill-1229 | (detached 3595ddfd) | clean | yes, if commit reachable elsewhere |
| .worktrees/quality-pass-20261109 | codex/quality-pass-20261109 | dirty (2) | no |
| .worktrees/recovery-a2a-m9r-cursor-20261109 | codex/recovery-a2a-m9r-cursor-clean-20261109 | dirty (24) | no |
| .worktrees/recovery-t228-mode-removal | codex/recovery-t228-mode-removal | clean | yes, if branch merged/pushed |
| .worktrees/release-candidate-20261108 | falsifying-tests-chrome-gmail-20261109 | dirty (3) | no |
| .worktrees/rollback-d0cf9e88-review-20261110 | (detached d0cf9e88) | clean | yes, if commit reachable elsewhere |
| .worktrees/typecheck-fix-20261015 | codex/fix-root-typecheck-20261015 | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-aware-prototype | prototype/aware-generator | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-background-input | feat/background-input-channels | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-claude-fixes | claude/one-pill | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-cursor-anim-wt | feat/cursor-overlay-move-anim | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-dashboard | claude/dashboard-v2 | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-jev | claude/jev-assign | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-launch | launch/m9r-pill-rooms-dashboard | dirty (7) | no |
| C:/RunLeak/runleak-pill-app | fix/pill-dictation-and-workspace-window | clean | yes, if branch merged/pushed |
| C:/RunLeak/runleak-track-b | codex/track-b-openbot | dirty (15) | no |
| C:/RunLeak/wt-audit-extract | codex-audit-extracted | clean | yes, if branch merged/pushed |
| C:/RunLeak/wt-audit-old | (detached bca2457d) | clean | yes, if commit reachable elsewhere |
| C:/tmp/oathlock-recording-deploy | (detached f60745bd) | dirty (2) | no |

(Relative paths are under `C:/RunLeak/runleak/`.)

## Dead/Legacy Modules Audited (Grep Results)
Nothing below was deleted in this pass.

- **`src/lib/native/web-live-sessions.ts` (1,423 lines):** still imported by live code. `managed-provider-owner.ts` imports `CODEX_WEB_PREFACE, opencodeExePath, projectRoomId, sharedProjectMemory, webAgentPrompt, webMcpServerCommand, writeWebMcpConfig, WebAgentConfig, WebLiveSessionsDeps`; `scripts/m9r-web-broker.ts` imports `loadAgentsConfig, projectRoomId`. Also imported by tests (`logical-task-context.test.ts`, `native-store-and-hook.test.ts`, `web-live-sessions.test.ts`) and gated in `scripts/implementation-order-gate.mjs`. **`createWebLiveSessions` (line 517 to EOF) has no production caller** — only `scripts/web-live-sessions.test.ts` calls it, and `production-boundary.test.ts` asserts the broker does NOT reference it. -> Needs Safe Extraction: move the live exports into a small module, then delete `createWebLiveSessions` and its test.
- **`src/lib/native/multiplayer-run-coordinator.ts`:** imported by `src/lib/native/multiplayer-runtime.ts` (live) and its own test; listed in `scripts/build-cli.mjs` and the implementation-order gate. Not dead.
- **`src/lib/native/multiplayer-surface.ts`:** no importer in `src/`. Referenced only by `scripts/multiplayer-surface.test.ts` and the `scripts/build-cli.mjs` module list. Likely dead in production -> candidate for removal with its test and the build-cli entry (needs `build-cli.mjs` edit, out of scope for Section 1).
- **`pill/chatter.html`, `pill/src/chatter.ts`, `pill/src/chatter.css`:** NOT dead. `pill/vite.config.ts:24` builds the `chatter` entry and `overlay/src-tauri/tauri.conf.json:52` loads `chatter.html`; `overlay/src-tauri/src/main.rs` drives a `chatter` window.
- **`hook/` (Rust crate: Cargo.toml, src, target):** the shipped `m9r-hook.exe` is retired (`scripts/install-m9r.test.mjs` asserts it is never installed). No `package.json`/workflow/Cargo reference to the crate found. `scripts/build-engine.mjs:228` and `n1/n2-acceptance.mjs` reference the JS `m9r-hook.js`, not this crate. -> Candidate for removal; confirm with owner. (`hook/target` is build output.)

### Needs Safe Extraction / Removal
- `createWebLiveSessions` in `web-live-sessions.ts` (see above).
- `multiplayer-surface.ts` + `scripts/multiplayer-surface.test.ts` + `build-cli.mjs` module-list entry.
- `hook/` Rust crate.

### Deletion candidates NOT removed because they are referenced
- `oathlock-session.md` — used by `scripts/agent-run-cli.test.ts` (lines 162-257).
- `examples/sample-traces/oathlock-{clean,messy}-coding-agent.{json,jsonl}` — used by `scripts/export-oathlock-trace.ts`, `scripts/analyze-oathlock-trace.ts`, `scripts/oathlock-trace-fixtures.test.ts`.
- Docs kept in `docs/` because code/README references them: `CHATTER_MESSAGE_TEMPLATE_RULES.md`, `INSTALL_EXTENSION.md`, `SECURITY.md`, `M9R_CUMULATIVE_RELIABILITY_AND_DEMO_TRACKER_2026-10-10.md` (`build-engine.mjs`), `OPEN_CORE_*.md` + `PUBLIC_RELEASE_ALLOWLIST.md` (open-core release scripts).
- Also kept (current work, deliberate): `M9R_MASTER_RECONCILIATION_AUDIT_2026-12-11.md`, `M9R_GEMINI_CROSSCHECK_AUDIT_2026-12-11.md`, `M9R_UNIFIED_FIX_PLAN_2026-12-11.md`. These were not on the keep-list but are the active Section 4 inputs (the e2e test file cites two of them).

### Removed this pass (zero references in src/ scripts/ overlay/ pill/ package.json .github/)
- `docs/recovery/*.zip` (4), `docs/recovery/pill-installed-c6169a92{,-portraits.md}`, `docs/recovery/pill-preview-3ed31da1/`
- `diagnostics/M9R_WP0_*` (20 files), `diagnostics/checkpoints/` (3 files)
- `prototypes/aware/` (3 files; code survives on branch `prototype/aware-generator`)
- 62 unreferenced top-level docs moved to `docs/archive/` via `git mv`.

## Last Session Handoff
- Model: Claude Sonnet 5.5 (`claude-sonnet-5-5`)
- Last commit before this pass: `aff1a59d`
- Next exact step: Section 2 — add the ESLint `no-floating-promises` CI gate (start by running it and counting current violations).
