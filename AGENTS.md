<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# M9R engineering contract

Read HANDOFF.md at session start. Update its current state before ending. Follow BUILD_INSTALL_FLOW.md for builds, packaging and installs. Use only C:\RunLeak\runleak on scripts/trunk-branch.txt's branch. No worktrees. Ignore docs/archive/, launch-site/, diagnostics/ and dead modules.

## Understand
Record outcome, real entry points, positive/negative cases, measurable targets and independent witness before edits. First reproduce each bug with a deterministic failing test across real modules. Stub external effects only. Never use real OS mutations, auth CLIs, browser tabs or ~/.m9r writes to demonstrate pre-fix failure.

## Implement
Fix the cause across callers. One authority per concept. Subtract duplication first. Keep fixes under 250 net changed lines unless HANDOFF approves a rewrite. Extract focused helpers for files over 1,000 lines. Commits removing guards, retries or fallbacks must identify the original commit/bug and prove continued coverage.

Use structured events or tiny strict grammar for controls and recipients. No prose regex safety gates. Broker owns high-risk approvals. Never block broker with synchronous processes, PowerShell, Atomics.wait or SQLite busy sleeps. Prove recovery without broker restart for every latch, lease and fence. Close nonbroker LocalStore in finally. Await or catch all promises. Zero floating-promise violations.

## Verify
Use npm run verify:quick for early feedback, npm run verify for pending changes against HEAD. Static imports miss dynamic wiring. Add explicit integration cases. Keep verify:push and BUILD_INSTALL_FLOW.md gates independent. verify:release runs push + full development checks only.
After EACH fix run npx tsc --noEmit -p . and targeted tests. Reproduce every failure in isolation and fix its cause. Keep regressions in normal suites. Feature complete requires all callers, wiring, failure and recovery paths tested.
Then verify installed /health buildId matches HEAD and exercise the requested surface with unseen variations and independent outcomes. Respect paid/privacy limits. Separate fixture, browser and product timings. No hidden-state answers, scripted benchmark shortcuts, cherry-picking or dubbed timing. Reopen failures and repeat after fixes. Review diff and live evidence for regressions, missing wiring, complexity, safety and misleading metrics. Complete only after acceptance and review. Document blockers and update HANDOFF per item.

## Required completion report

1. Root cause (`file:line` and wrong assumption)
2. Files changed + net lines added/deleted (`git diff --stat`)
3. New regression test name + proof it failed before the fix
4. Exact commands run + exact pass/fail/skip counts
5. Status (`source-only` | `dev-tested` | `candidate-built` | `installed-live-verified`)
