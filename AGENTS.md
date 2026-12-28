<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# M9R Engineering Contract (Mandatory for Claude Code & Codex)

Follow `BUILD_INSTALL_FLOW.md` for all builds, packaging, and installs. Read `HANDOFF.md` at the start of every session and update it before ending every session.

## 1. Architecture Invariants (Hard Rules)
- **One source of truth per concept:** Never add a second registry, status flag, polling timer, or fallback map that decides something another module already decides.
- **Subtract before adding:** Bug fixes must stay small and targeted (under 250 net changed lines unless explicitly executing an approved rewrite section in `HANDOFF.md`). Never stack workarounds on top of broken code.
- **No English regexes as safety or control gates:** Stop, pause, cancel, approve, and recipient targeting must use structured UI events or a tiny strict grammar. High-risk clicks are gated by the broker approval gate, never by loose regexes on goal prose.
- **Never block the broker main thread:** No `execFileSync`/`spawnSync` (never `powershell.exe`), no `Atomics.wait`, and no synchronous `DatabaseSync` `busy_timeout` sleeps on the broker event loop.
- **No one-way daemon bricks:** Every error latch, lease, or fence guard must have a proven recovery path that does NOT require restarting `m9r-web-broker.exe`.
- **Resource & Promise hygiene:** Every `LocalStore` opened outside the broker must close in `try { ... } finally { store.close(); }`. Every async store mutation and promise must be `await`ed or explicitly `.catch()`-handled (`@typescript-eslint/no-floating-promises` must pass with 0 errors).

## 2. Repo & Build Discipline
- **One working folder, one trunk:** Work only in `C:\RunLeak\runleak` on the branch in `scripts/trunk-branch.txt`. Do NOT create new git worktrees.
- **Ignore archived/web clutter:** Never read, edit, or copy patterns from `docs/archive/`, `launch-site/`, `diagnostics/`, or dead modules.
- **Stop growing monoliths:** When fixing logic in a file over 1,000 lines, extract a small focused helper module rather than bloating the file further.

## 3. Mandatory Fix Workflow (No Exceptions)
1. **Reproduce first:** Write a deterministic failing test proving the exact bug across the real interacting modules (no toy 2-control UIA mocks; no mocking away the cross-module seam under test).
2. **Fix the class, not just one trigger:** Check sibling call sites for the same wrong assumption before editing.
3. **Never stack unverified phases:** Run `npx tsc --noEmit -p .` and targeted tests after EVERY fix. Never batch multiple features before running tests.
4. **Never skip tests or dismiss failures as "unrelated flakes":** Reproduce every failing test in isolation and root-cause it before declaring done.
5. **Fallback-removal rule:** Any commit removing an existing fallback, retry, or guard MUST name the original commit/bug that added it and prove why that failure mode is still covered.
6. **Separate source status from live status:** Passing unit tests != installed acceptance. Never claim a fix is live until the installed runtime's `/health` buildId matches HEAD and the live scenario is verified.
7. **No real side effects while proving a failure:** Never execute real OS side effects, live auth CLIs, browser tabs, or real `~/.m9r` writes when proving a test fails against pre-fix code — stub external launchers/side effects first.

## Definition of done (each item, including parallel work)

- Before edits, record the user outcome, real entry points, positive and negative cases, measurable targets and independent evidence. Reuse the existing path. Remove proven duplication. Keep scope small enough to finish end to end.
- Mark **feature complete** only after every requirement, caller, runtime connection, failure and recovery path is implemented and tested. A helper, mock, prompt change or isolated test alone cannot establish product behavior. List any gaps as open.
- Then run installed acceptance through the requested surface on the exact build. Use unseen variations and an independent outcome witness. Keep fixtures, browser and full product timings separate. Never encode benchmark answers, read hidden state to drive actions, cherry-pick runs or substitute dubbed audio for measured latency. Respect paid-run and privacy limits.
- On failure, reopen the item, isolate the cause, reproduce it before fixing, repeat the checks and rerun acceptance. If blocked, record the missing proof. Do not advance on an assumed pass.
- After acceptance, review the diff and live evidence for regressions, missing wiring, unnecessary complexity, safety and misleading metrics. Fix findings and repeat affected checks. Only then mark **complete**. Keep the regression in the normal suite and update HANDOFF.md per item.

## 4. Required Completion Report (Every Task / Handoff)
Always output these 5 items verbatim and update `HANDOFF.md`:
1. Root cause (`file:line` and wrong assumption)
2. Files changed + net lines added/deleted (`git diff --stat`)
3. New regression test name + proof it failed before the fix
4. Exact commands run + exact pass/fail/skip counts
5. Status (`source-only` | `dev-tested` | `candidate-built` | `installed-live-verified`)
