# M9R build / update / install flow — locked, enforced in code

This is the one place to look (or to point another agent at) for how M9R gets
built, packaged, and installed. It is linked from `AGENTS.md` so every Claude
Code session in this repo sees it automatically. If this document and the code
ever disagree, the code wins — fix one or the other immediately, don't leave
them split.

Everything below used to be *decided* (see the "locked in" section this file
replaces, formerly in `PROGRESS_NOTES.md`) but not *enforced*. As of
2026-11-11 it is enforced as real guard code, found by trying to trip each
guard on a live build/install run.

## 1. One folder, one trunk (guards 1A / 2B / 3A)

- **1A** — there is exactly one working folder: `C:\RunLeak\runleak`. No
  long-lived worktrees, no second checkout.
- **2B** — the designated trunk branch is whatever is written in
  `scripts/trunk-branch.txt` (currently `codex/recovery-build-20261110`,
  tonight's recovery branch — this is a placeholder carried over from the
  recovery effort, not a final naming decision; update that file, not this
  one, when the long-term convention changes).
- **3A**, enforced in `scripts/build-candidate.mjs` (runs first, before
  anything else): refuses to build unless —
  1. `cwd` is exactly `C:\RunLeak\runleak` (or `CI=1` is set, for a CI
     checkout's own directory),
  2. the current branch matches `scripts/trunk-branch.txt`,
  3. `git status --porcelain=v1` is clean, with **no exceptions** besides
     `engine/candidates/` (this script's own prior outputs — never source).

  Anything else untracked or modified is a hard refusal. There is no
  "just this once" override. If a build trips this and you didn't expect it,
  the fix is to commit, gitignore, or delete the offending path — never to
  widen the exception list casually. (`build-engine.mjs` runs a second,
  content-aware dirty check of its own — see §3 below — with a short,
  deliberate exclusion list for retained local evidence; that list is not the
  same regex as 3A's, and both have been tripped and verified for real.)
- **3B**, enforced in `scripts/build-candidate.mjs`, immediately after 3A and
  before any compile step: runs `npx tsc --noEmit -p .` across the whole
  project and hard-refuses the build if it does not pass clean. 3A only
  proves the tree is clean and on trunk; it says nothing about whether the
  source is actually valid. A real regression shipped past that gap on
  2026-11-11: a fix referenced `deps` inside a function that does not close
  over it (`createPersistentWindowsStageHost`, a standalone factory, not a
  closure inside `createWindowsDesktopStageManager`), compiled fine under
  the bundler (no cross-file type resolution there), and only surfaced
  **after a real install**, live, as `Blocked: M9R could not launch Notepad
  because the native desktop helper is unavailable (deps is not defined)`.
  `tsc --noEmit` catches that class of error in seconds; nothing before this
  guard ever ran it as part of the build. 3B runs first, before the ~10
  minute from-source compile, so a typecheck failure fails fast instead of
  burning a full build first. The second half of 3B runs
  `node scripts/lint-floating-promises.mjs` (`npm run lint:floating-promises`; `npm run lint:native` is the faster, cached, native-only local variant): type-aware
  ESLint `@typescript-eslint/no-floating-promises` as a hard error over `src/`
  and the broker/CLI entry scripts (`scripts/m9r-*.ts`), configured in
  `eslint.config.mjs`. A dropped durable-store write typechecks and passes
  tests but loses state or crashes under load, so any violation refuses the
  build. Fix it by awaiting the promise, or by attaching an explicit `.catch`
  on a genuinely best-effort call; `eslint-disable` for this rule is not
  allowed. `check:native`, `check:full`, and CI run the same check.

- **3C**, immediately after the typecheck: runs `node scripts/run-test-suite.mjs all`
  and refuses compilation if the aggregate behavioral suite fails. Its explicit
  manifest is `scripts/test-files.json`; real-desktop side-effect tests remain
  separate from this build gate. Passing it does not establish live acceptance.
  Native renderer tests are also run separately with `cargo test` before a
  cursor change is released; compilation alone is not a renderer test.

## 2. The pill is always built from source (guard 4A)

There is no committed, "owner-accepted" `m9r-overlay.exe` and no manual
accept step. After exact manifest and symbol verification the engine builder records
local SHA-256 receipts for the native host and overlay separately. Reuse requires
matching source, toolchain, lockfile and output hashes. Pill changes invalidate
the embedded overlay. A miss runs Cargo or the Tauri build from source and the
overlay build removes prior EXE and PDB outputs first. `M9R_OVERLAY_EXE` as a build input is
explicitly rejected.

This replaced a design where a pre-built, manually-"accepted"
`release-assets/accepted-ui/m9r-overlay.exe` was copied instead — the exact
gap that let a real pill source fix (hiding the work-mode toggle) sit
committed for hours without ever actually shipping, discovered live on
2026-11-11. That design is gone, not deprecated — don't resurrect a
static-pill shortcut for "speed."

Verified for real: a full `build-candidate.mjs` run shows
`Compiling m9r-overlay v0.1.0` and `Packaged .../m9r-overlay.exe, built fresh
from overlay/ source this run` every time.

## 3. Candidate build (`npm run build:candidate`)

`scripts/build-candidate.mjs`:
1. Runs guard 3A (above).
2. Builds the CLI, engine (SEA executables), native-input-host, and pill —
   all from source — into an isolated `engine/candidates/<timestamp>-<short
   sha>/` directory. Never touches `cli/dist`, `engine/dist`, or
   `~/.m9r/bin`.
3. `build-engine.mjs` independently computes source provenance via content
   diffs (`git diff --quiet`, not just `git status`, so native tooling
   touching a tracked file's mtime doesn't false-positive) plus
   `git ls-files --others --exclude-standard`, against a short, explicit list
   of retained-local-evidence path patterns (diagnostics, scratch roots,
   private trackers, `engine/` itself, etc. — see
   `heldLocalProvenancePatterns` in that file). Anything untracked outside
   that list makes the runtime fingerprint "dirty" and should be investigated
   — it has caught real stale scratch directories before (e.g.
   `.scratch-lease-test/`, found and deleted 2026-11-11).
4. Verifies the runtime manifest hash-by-hash, verifies the pill binary's own
   hash against that manifest, writes `candidate-build.json` and
   `candidate.json` receipts, and packages the ZIP + sha256 sidecar via
   `package-engine-release.ps1 -Candidate` (which intentionally does **not**
   run the separate, stable/non-candidate `accepted-runtime.json` equality
   check — that check is for the different, untouched stable-release
   pipeline).

## 4. Install only from a tagged release (guard 5B)

`scripts/install-m9r.ps1`, inside `Assert-AcceptedRuntimePackage` /
`Assert-LocalCandidateReceipt`:
- A normal (non-local-candidate) install downloads a numbered GitHub release
  and verifies it against the owner-accepted runtime policy — unchanged by
  any of tonight's work.
- A **local candidate** install (`-AllowLocalCandidate -PackagePath ...
  -CandidateReceiptPath ...`) verifies the external `candidate.json` receipt
  matches the ZIP and runtime artifacts exactly, **and** requires the
  receipt's `sourceCommit` to be pointed at by a tag matching `release-*` in
  this repo (e.g. `release-20261110-recovery-v6`). No tag, no install —
  "Nothing was installed."

  Verified for real on 2026-11-11: an untagged commit's candidate was
  refused with `Refusing to install candidate source commit <sha>: it is not
  pointed at by any 'release-*' tag`; tagging that same commit let the
  installer proceed past the guard to the real first-run consent prompt.

### CI update-manifest signing requirement

The tagged-release workflow (`.github/workflows/m9r-engine-release.yml`) signs
`m9r-update-manifest.json` and its detached `.sig` after packaging and before
publishing. Before creating any `m9r-engine-v*` tag, configure the repository
Actions secret `M9R_UPDATE_SIGNING_PRIVATE_KEY_BASE64` with the base64-encoded
PKCS#8 Ed25519 private-key PEM corresponding to
`release-assets/update-public-key.pem`. The signer verifies the signature
against that same public key before writing the manifest assets. The workflow
stops before publishing if the secret is absent, malformed, or uses a different
key. It decodes the key only under `RUNNER_TEMP` and removes the temporary PEM
in a `finally` block. Secret availability was not verified during this source change, so a
tagged release job must not be assumed ready until the repository secret is
configured.

## 5. Branch / worktree cleanup (6A / 6B)

Separate operational chore — deciding when the recovery branch
(`codex/recovery-build-20261110`) merges into or is renamed to a long-term
trunk, and cleaning up any stray worktrees. Not part of the guard code above,
not blocking it.

## 6. Development feedback (never a candidate or install receipt)

- `npm run check:native` checks all native TypeScript production sources and the
  selected workflow fixtures, then runs the 24-file critical native test profile.
  Its scoped TypeScript cache is `.workcache/native-dev.tsbuildinfo`; it does not
  change the full project config or its release gate. This profile is for native
  changes, not frontend or Rust acceptance.
- `npm run check:full` runs the unchanged full-project TypeScript check and the
  aggregate release test manifest. Both commands normally run their two checks
  concurrently; append `-- --serial` to measure a serial comparison.
- Each invocation writes elapsed times, exit codes and logs to a unique directory
  under `.workcache/code-check/`. Reports explicitly say `developmentOnly: true`
  and `releaseAcceptance: false`. Failure stays failure; no automatic retries or
  passing-result cache is used. Local broker tests need permission to bind/connect
  to localhost; a sandbox `EACCES` is not a passing result.
- `run-test-suite.mjs` batches named profiles with the same process isolation,
  concurrency bound and Windows argument-size bound as the full suite. It reports
  batch and total durations. The owner-pipe ACK latency benchmark runs in its
  own test process with test concurrency set to one, so unrelated test workers
  cannot skew its wall-clock measurement. The release manifest must include every critical
  native test named by `NATIVE_TEST_FILES`; deleting one fails the gate.
- Native Rust or pill changes still require the appropriate component checks.
  This workflow does not reuse or install component binaries, remove full gates,
  avoid the clean-tree requirement, or replace the fresh pill build in section 2.

Guard 3A/3B/3C and the candidate/install scripts are unchanged: they run their own
full checks even if a development report already exists. Eleven previously omitted
workflow suites plus four surface/mutation suites were added to the manifest in
this pass; the existing retired-delivery exclusions were not broadened.

## 7. Push checks and local development installs

Run `npm run hooks:install` once per checkout. The pre-push hook runs
`npm run verify:push`, including the CI checks, native Cargo check and
`npm run check:guardrails`. Keep scratch notes in `.workcache/`. After
shrinking a protected file, run `npm run check:guardrails -- --update-ratchet`
and commit the lower ceilings. Review the live proofs in `scripts/feature-map.json`.

On clean, reviewed trunk HEAD with an explicit local `release-*` tag (guard
5B), run `npm run install:dev`. It runs the push checks, rebuilds the CLI
and engine with verified component reuse, runs focused tests, and calls the
standard package and install scripts. It checks installed hashes and broker
health. Development receipts stay in `.workcache/dev-install/` and carry
no release acceptance. Milestones and releases still require the full
`npm run build:candidate` flow.

## Verifying these guards still work

Each guard was confirmed by deliberately tripping it, not just by reading the
code:
- 3A: ran `build-candidate.mjs` against a dirty tree (refused), then against
  a clean one (proceeded).
- 3B: `npx tsc --noEmit -p .` confirmed clean on the current tree (the fix
  for the 2026-11-11 `deps`-out-of-scope regression, see above). Tripping it
  for real (a deliberately broken reference, full `build-candidate.mjs` run,
  confirm the hard refusal, then revert) is still open — left for the next
  full build/install pass rather than run here.
- 4A: read the real build output and confirmed `overlay/src-tauri` was
  actually compiled, not copied.
- 5B: ran `install-m9r.ps1 -AllowLocalCandidate` against an untagged commit's
  candidate (refused), then against the same candidate after tagging its
  commit (proceeded to the consent prompt).

If you change any of these three scripts, re-run the same three checks before
trusting the change.
