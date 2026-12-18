const TEST_FILE_NAME = /^[a-z0-9][a-z0-9._-]*\.test\.(?:ts|mjs|js)$/i;

/** Critical native workflow coverage: also required in the release manifest. */
export const NATIVE_TEST_FILES = Object.freeze([
  "spatial-render.test.ts", "owner-pipe.test.ts", "m9r-compatibility.test.ts", "managed-provider-adapters.test.ts",
  "managed-provider-supervisor.test.ts", "managed-provider-owner-queue.test.ts", "efficiency-metrics.test.ts",
  "test-suite-runner-core.test.mjs", "logical-task-context.test.ts", "native-front-door-core.test.ts",
  "task-desktop-stage.test.ts", "computer-execution-loop.test.ts", "computer-use-program.test.ts",
  "computer-use-recovery.test.ts", "multiplayer-task-context.test.ts", "multiplayer-a2a.test.ts",
  "native-hook-server.test.ts", "live-session-core.test.ts", "mcp-inbox.test.ts", "eyes.test.ts", "demo-room.test.ts",
  "multiplayer-runtime.test.ts", "multiplayer-dispatch-fence.test.ts",
  "cua-stage-driver.test.ts", "windows-desktop-stage.test.ts", "task-stage-actions.test.ts",
  "stage-popup-click-gate.test.ts", "uia-win11-fixtures.test.ts", "mcp-stage-text-cap-parity.test.ts",
  "owner-work-mode.test.ts", "task-stage-notice.test.ts", "native-dismiss-command.test.ts",
  "page-notes-store.test.ts", "process-tree-termination.test.ts", "local-store-sqlite.test.ts", "local-store-perf.test.ts",
  "local-store-worker.test.ts", "local-store-performance-gate.test.ts", "process-liveness.test.ts", "daemon-fault-recovery.test.ts", "test-manifest-completeness.test.ts",
  "approval-commands.test.ts", "foreground-input-lease.test.ts",
  "runtime-install-transaction.test.ts", "native-codex-watch.test.ts", "owner-workflow-coordination.e2e.test.ts", "workflow-store-invariants.test.ts", "owner-dispatch-invariants.test.ts", "numbered-observation.test.ts", "execution-accuracy.test.ts", "mcp-call-overhead.test.ts", "multiplayer-coordination-invariants.test.ts", "connection-dispatcher.test.ts", "voice.test.ts", "web-ui-bridge.test.ts", "multiplayer-mutation-scheduler.test.ts", "local-store-mutation-receipts.test.ts",
]);

export function requireNativeReleaseCoverage(files) {
  const missing = NATIVE_TEST_FILES.filter(file => !files.includes(file));
  if (missing.length) throw new Error(`Critical native tests are missing from the release manifest: ${missing.join(", ")}`);
}

export function testSummary(output) {
  // Anchor to the reporter's own summary line and take the LAST one: a test that prints "skipped 1 duplicate ..." (or
  // "pass 3 ...") to the console must never be mistaken for the summary.
  const read = label => Number([...output.matchAll(new RegExp(`^(?:ℹ|#)\\s+${label}\\s+(\\d+)\\s*$`, "gm"))].at(-1)?.[1] ?? 0);
  return { tests: read("tests"), pass: read("pass"), fail: read("fail"), cancelled: read("cancelled"), skipped: read("skipped"), todo: read("todo") };
}

/** Gate 2B: the only skips the suite may contain. Anything else that skips is a test that silently stopped
 * proving something, so it fails the run. Add an entry only with the exact test name and the reason it must skip. */
export const ALLOWED_SKIPPED_TESTS = Object.freeze([
  Object.freeze({
    file: "install-m9r.test.mjs",
    test: "standalone package consent, setup, integrity, and uninstall paths",
    reason: "Needs the owner-promoted installer package identity; a local engine/dist fixture is deliberately not accepted.",
  }),
]);

/** Names of the tests node:test reported as skipped (spec reporter prints them as `﹣ name (1.2ms) # reason`). */
export function skippedTestNames(output) {
  return [...output.matchAll(/^[ \t]*\uFE63 (.+?)(?: \([\d.]+ms\))?(?: # .*)?\r?$/gmu)].map(match => match[1]);
}

/** Skipped test names not covered by the allowlist (one allowlist entry covers one skipped test). */
export function unexpectedSkippedTests(skippedNames, allowed = ALLOWED_SKIPPED_TESTS) {
  const budget = new Map();
  for (const entry of allowed) budget.set(entry.test, (budget.get(entry.test) ?? 0) + 1);
  const unexpected = [];
  for (const name of skippedNames) {
    const left = budget.get(name) ?? 0;
    if (left > 0) budget.set(name, left - 1); else unexpected.push(name);
  }
  return unexpected;
}

export function testNodeArgs(files, concurrency = 8) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Test concurrency must be between 1 and 16.");
  validateTestFileManifest(files, files);
  return ["--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "--import", "./scripts/register-alias.mjs", "--test", `--test-concurrency=${concurrency}`,
    ...files.map(file => `./scripts/${file}`)];
}

/** Development feedback only. Candidate builds still run their own full gates. */
export function codeCheckPlan(profile) {
  if (profile !== "native" && profile !== "full") throw new Error("Choose native or full code checks.");
  // Phases run one after another; steps inside a phase run in parallel. The tests run ALONE (phase 1): several of
  // them assert 20-second child-process and timer deadlines, and a whole-project typecheck plus a type-aware lint
  // saturating the CPU beside them starved those timers (a 548 s watchdog test, 2026-12-11). The two CPU-heavy
  // static checks share phase 2, after the tests are done.
  return [
    { name: "typecheck", phase: 2, args: ["node_modules/typescript/bin/tsc", "--noEmit", "-p", profile === "native" ? "scripts/tsconfig.native-dev.json" : "."] },
    { name: "tests", phase: 1, args: ["scripts/run-test-suite.mjs", profile === "native" ? "native" : "all"] },
    // Gate 2A: floating promises fail every development check, not only the candidate build.
    // native: the native/broker/CLI surface only, with ESLint's cache (fast inner loop); full: every covered file, uncached.
    { name: "lint-floating-promises", phase: 2, args: profile === "native"
      ? ["scripts/lint-floating-promises.mjs", "--scope=native", "--cache"] : ["scripts/lint-floating-promises.mjs"] },
  ];
}

export function validateTestFileManifest(files, availableFiles) {
  if (!Array.isArray(files)) throw new Error("The full test manifest must be an array.");
  const available = new Set(availableFiles);
  const seen = new Set();

  for (const file of files) {
    if (typeof file !== "string" || !TEST_FILE_NAME.test(file)) throw new Error("Invalid test file name in the full test manifest.");
    if (seen.has(file)) throw new Error(`Duplicate test file in the full test manifest: ${file}`);
    if (!available.has(file)) throw new Error(`Full test manifest references a missing test file: ${file}`);
    seen.add(file);
  }

  if (seen.size === 0) throw new Error("The full test manifest is empty.");
  return [...seen];
}

/** Keep child Node command lines safely below the Windows CreateProcess limit. */
export function splitTestFilesIntoBatches(files, options = {}) {
  const maxArgumentChars = options.maxArgumentChars ?? 8000;
  if (!Number.isSafeInteger(maxArgumentChars) || maxArgumentChars < 1) throw new Error("The test runner argument budget must be a positive integer.");
  const isolatedFiles = new Set(options.isolateFiles ?? []);

  const validated = validateTestFileManifest(files, files);
  const batches = [];
  let batch = [];
  let batchChars = 0;

  for (const file of validated) {
    const argument = `./scripts/${file}`;
    if (argument.length > maxArgumentChars) throw new Error(`Test file argument exceeds the test runner argument budget: ${file}`);
    if (isolatedFiles.has(file)) {
      if (batch.length > 0) {
        batches.push(batch);
        batch = [];
        batchChars = 0;
      }
      batches.push([file]);
      continue;
    }
    const nextChars = batchChars + argument.length + (batch.length === 0 ? 0 : 1);
    if (batch.length > 0 && nextChars > maxArgumentChars) {
      batches.push(batch);
      batch = [];
      batchChars = 0;
    }

    batchChars += argument.length + (batch.length === 0 ? 0 : 1);
    batch.push(file);
  }

  if (batch.length > 0) batches.push(batch);
  return batches;
}
