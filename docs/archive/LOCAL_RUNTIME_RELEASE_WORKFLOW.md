# Local M9R runtime release workflow

This document describes the local install layout and the source-level update path for the engine, hook, broker, pill, and native input runtime. The transaction changes in this branch are staged source changes; they have not been installed into the live runtime.

## One installed runtime

The installed runtime lives at `%USERPROFILE%\.m9r\bin`. Each component has one canonical filename there; updates replace changed files at those same paths. `install-manifest.json` records which paths M9R owns, and `m9r-build-info.json` identifies the exact runtime build and artifact hashes.

An update stages and hashes the complete package before touching the install. It skips files whose hashes already match, replaces changed files at their canonical paths, removes only stale files recorded in the M9R ownership manifest, then verifies the resulting files. Temporary transaction data exists only while the update can still roll back. A successful update removes the transaction snapshots. If a target is locked or changes during the transaction, the update rolls back and reports the exact path; it does not rename a running executable to a `.m9r-retired-*` sibling.

The full engine package is required before reconciling old runtime paths. A hook-only CLI update preserves the existing engine, pill, broker, and native input files because that smaller package cannot authoritatively describe the complete runtime. The standalone installer includes its managed broker in the same runtime transaction and refreshes the broker's separate ownership hash after the transaction succeeds.

## One generated build output

`cli/dist` and `engine/dist` are generated outputs, not historical version stores. Each builder writes a complete staged directory, verifies it, then replaces the destination directory as one snapshot. It does not merge the new runtime with leftover files from an older build. If the prior output is not a valid complete output, publication stops and preserves it for audit. If a prior snapshot remains after a verified publication, the build reports the exact path and the next run removes it only after validating the new output and the prior snapshot.

The engine builder always rebuilds the CLI into the selected output directory before packaging it. `npm run build:engine` and `npm run build:candidate` use that same orchestrated path; the candidate's CLI and engine outputs stay together under its unique directory. This prevents a direct engine build from accidentally bundling a stale `cli/dist`. The standalone install remains separate from this source/build verification.

## Build and review a candidate

From the repository root, run `npm run build:candidate` on Windows. The command builds the CLI and runtime under a unique `engine/candidates/<UTC-time>-<source-commit>/` directory and packages that same runtime. The candidate receipt records the source commit, whether the source tree was dirty, runtime build ID, accepted pill hash, and package checksum.

The candidate builder uses `release-assets/accepted-ui/m9r-overlay.exe` as the pill input and verifies it against `release-assets/accepted-runtime.json`. It does not publish into `cli/dist` or `engine/dist`, change the accepted runtime policy, or write to the installed `%USERPROFILE%\.m9r\bin`. A candidate with `sourceDirty: true` is not a clean release candidate; review its exact source changes before promotion.

If packaging fails after the runtime has been built, resume packaging that exact verified runtime with `npm run build:candidate -- --resume .\engine\candidates\<candidate-id>`. Resume refuses paths outside `engine/candidates/`, rechecks the full runtime manifest, and will not overwrite a completed candidate.

## Promote and install

Review `candidate.json`, `runtime/m9r-build-info.json`, and the package checksum. A candidate is eligible only when its source commit is clean, the runtime manifest lists the exact packaged artifact set, its pill hash matches the accepted pill, and the package checksum verifies.

Promotion means copying the reviewed candidate's `runtime/m9r-build-info.json` to `release-assets/accepted-runtime.json`. That file is the one release allowlist used by the package builder and installer. Do not promote based only on a candidate's timestamp or folder name. Before promotion of a candidate already installed locally, compare every artifact hash against `%USERPROFILE%\.m9r\bin` and confirm its `activeRuntime` build ID and source commit match the candidate.

The standalone installer previews and verifies the package, stops M9R-owned pill and broker services, applies the runtime file transaction, then starts the broker again. It does not kill provider work by process name. If Windows reports a locked executable, the update fails closed and names the exact file. Close the owning M9R/provider process and retry; no second installed runtime is created.

The pill checks for an accepted release at startup and hourly. When one is available, it offers an **Update** button in the compact notch and an update action in the expanded sidebar. Both call the desktop host's `apply_update` command, which launches the tagged-release installer with the exact version; that installer verifies the release package and accepted runtime identity before changing installed files. The update overlay appears while the host hands off to the installer, which stops the pill and relaunches it after installation.

The installer handoff currently reports that it started, not that the full update later succeeded. If the detached installer fails after launch, the current pill has no in-app recovery message; improving that handoff and recovery UX remains follow-up work. The older `managed-runtime-update.ts` coordinator is not wired and uses a provider supervisor/session model; do not connect it to M9R's direct provider-process architecture.

**Open release evaluation:** decide whether M9R needs a publisher code-signing identity and signed Windows binaries before public distribution. Check certificate acquisition and renewal, signing and timestamping in the release pipeline, and the first-run SmartScreen experience. Until that is evaluated, the release package's SHA-256 and accepted-runtime checks remain the current integrity controls; they identify and validate package contents but do not establish a Windows publisher identity.

## OpenCode comparison

OpenCode's Windows desktop updater uses a downloaded installer and an install/restart handoff. Its maintainers say the installer copy at the cache root is intentionally retained for future delta updates, while the pending installer is electron-updater's download; they expect the cache to stay bounded at about two copies, not to grow once per release. That is a deliberate bandwidth tradeoff, but it does not meet M9R's stricter “one installed copy, no leftover generations” policy. See the [OpenCode updater controller](https://github.com/anomalyco/opencode/blob/dev/packages/desktop/src/main/updater-controller.ts) and the maintainers' [Windows updater cache explanation](https://github.com/anomalyco/opencode/issues/60179). The issue also records that the pending copy may remain after an update until the next download.

M9R keeps only the active install at its canonical paths after a successful update. It may create short-lived staged/rollback files during the transaction, but it removes them after verification. Git history is the source history; it is not an installed runtime generation.

`engine/candidates/` is ignored by Git and excluded from the root Docker build context. Candidate folders are release staging, not installed runtimes. Keep the accepted candidate and any candidate still under review; remove a completed candidate only after confirming that no acceptance receipt or recovery checkpoint points to it.
