// Build the distributable M9R CLI from the TypeScript source.
//
// Single source of truth: src/lib/m9r-cli-core.ts + scripts/m9r-cli.ts
// are transpiled (type-strip only, no bundling) into cli/dist/*.js as ESM, with
// the `@/` alias rewritten to a relative import and a shebang on the entry.
//
// Run from anywhere: paths resolve from this file, not the cwd. Used by
// `npm run build:cli` and by the cli package's `prepack` hook before `npm pack`.

import { readFileSync, writeFileSync, mkdirSync, rmSync, chmodSync, cpSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import ts from "typescript";
import { buildSync } from "esbuild";
import { publishGeneratedDirectory } from "./engine-build-transaction.mjs";
import { validateCliRelativeImports } from "./cli-import-validation.mjs";
import { bundleLocalStoreWorker } from "./local-store-worker-bundle.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cliDir = resolve(repoRoot, "cli");
// Normal development still publishes to cli/dist. Candidate/release builds can
// point elsewhere so assembling an update never mutates the currently accepted
// build inputs.
const finalOutDir = resolve(process.env.M9R_CLI_OUTPUT_DIR || resolve(cliDir, "dist"));
const outDir = resolve(dirname(finalOutDir), `.dist-stage-${process.pid}-${randomUUID()}`);

const SHEBANG = "#!/usr/bin/env node\n";

function buildMarker() {
  // A wall-clock timestamp inside cli/dist becomes part of every SEA
  // executable and makes byte-identical source produce a different runtime
  // identity on every build.  The source commit already changes whenever a
  // clean release build is allowed to change, so use it as the freshness
  // marker as well as the reproducibility anchor.  Keep a stable fallback for
  // package consumers that build outside a Git checkout.
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
  });
  const commit = !result.error && result.status === 0 ? String(result.stdout).trim() : "";
  return /^[a-f0-9]{40}$/i.test(commit) ? `git:${commit.toLowerCase()}` : "unversioned";
}

function transpile(tsSource) {
  return ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      // Keep output clean; we are not bundling or down-leveling modules.
      removeComments: false,
    },
  }).outputText;
}

function build() {
  // Build into a unique sibling so an interrupted build cannot destroy the
  // last usable CLI distribution. The completed directory replaces cli/dist.
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // 1. Bootstrap core — pure string/path logic; its only "@/" import is
  //    type-only and is erased by transpilation.
  const bootstrapTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-bootstrap-core.ts"), "utf8");
  writeFileSync(resolve(outDir, "oathlock-bootstrap-core.js"), transpile(bootstrapTs));

  // 2. Adapter contract — pure protocol/capability data used by `doctor`.
  // Ship it with the CLI so the distributable never depends on the app's `@/`
  // alias or repository source tree at runtime.
  const adapterContractTs = readFileSync(resolve(repoRoot, "src/lib/adapter-contract.ts"), "utf8");
  writeFileSync(resolve(outDir, "adapter-contract.js"), transpile(adapterContractTs));

  const attributionTs = readFileSync(resolve(repoRoot, "src/lib/native-event-attribution.ts"), "utf8");
  writeFileSync(resolve(outDir, "native-event-attribution.js"), transpile(attributionTs));
  const nativeSyncTs = readFileSync(resolve(repoRoot, "src/lib/native-event-sync.ts"), "utf8");
  writeFileSync(resolve(outDir, "native-event-sync.js"), transpile(nativeSyncTs)
    .replace(/["']@\/lib\/native\/local-store["']/g, '"./local-store.js"')
    .replace(/["']@\/lib\/native-event-attribution["']/g, '"./native-event-attribution.js"'));


  // `m9r connect` agent-CLI detection -- pure logic, no `@/` imports of its own.
  const agentDetectionTs = readFileSync(resolve(repoRoot, "src/lib/agent-detection-core.ts"), "utf8");
  writeFileSync(resolve(outDir, "agent-detection-core.js"), transpile(agentDetectionTs));

  // Item #35 cross-agent session capture -- setup-core (pure, no `@/` imports)
  // and the drain-side core (imports session-redaction.ts).
  const captureSetupCoreTs = readFileSync(resolve(repoRoot, "src/lib/cross-agent-capture-setup-core.ts"), "utf8");
  writeFileSync(resolve(outDir, "cross-agent-capture-setup-core.js"), transpile(captureSetupCoreTs));
  const captureCoreTs = readFileSync(resolve(repoRoot, "src/lib/cross-agent-capture-core.ts"), "utf8");
  const captureCoreJs = transpile(captureCoreTs)
    .replace(/["']@\/lib\/session-redaction["']/g, '"./session-redaction.js"')
    .replace(/["']@\/lib\/memory-distill-core["']/g, '"./memory-distill-core.js"');
  writeFileSync(resolve(outDir, "cross-agent-capture-core.js"), captureCoreJs);
  const distillTs = readFileSync(resolve(repoRoot, "src/lib/memory-distill-core.ts"), "utf8");
  writeFileSync(resolve(outDir, "memory-distill-core.js"), transpile(distillTs).replace(/["']@\/lib\/session-redaction["']/g, '"./session-redaction.js"'));
  const opencodeBackfillTs = readFileSync(resolve(repoRoot, "src/lib/opencode-capture-backfill-core.ts"), "utf8");
  const opencodeBackfillJs = transpile(opencodeBackfillTs)
    .replace(/["']@\/lib\/cross-agent-capture-core["']/g, '"./cross-agent-capture-core.js"')
    .replace(/["']@\/lib\/native\/opencode-executable["']/g, '"./opencode-executable.js"');
  writeFileSync(resolve(outDir, "opencode-capture-backfill-core.js"), opencodeBackfillJs);

  const providerAdapterConfigTs = readFileSync(resolve(repoRoot, "packages/runtime-core/src/provider-adapter-config.ts"), "utf8");
  writeFileSync(resolve(outDir, "provider-adapter-config.js"), transpile(providerAdapterConfigTs));

  const agentJoinTs = readFileSync(resolve(repoRoot, "src/lib/agent-join.ts"), "utf8");
  writeFileSync(resolve(outDir, "agent-join.js"), transpile(agentJoinTs));

  const redactionTs = readFileSync(resolve(repoRoot, "src/lib/session-redaction.ts"), "utf8");
  writeFileSync(resolve(outDir, "session-redaction.js"), transpile(redactionTs));

  const formatEnumLabelTs = readFileSync(resolve(repoRoot, "src/lib/format-enum-label.ts"), "utf8");
  writeFileSync(resolve(outDir, "format-enum-label.js"), transpile(formatEnumLabelTs));

  // Usage normalization — import-free cost/token extraction used by the
  // provider adapters. Shipped so the distributable stays self-contained.
  const usageNormalizationTs = readFileSync(resolve(repoRoot, "src/lib/usage-normalization.ts"), "utf8");
  writeFileSync(resolve(outDir, "usage-normalization.js"), transpile(usageNormalizationTs));

  const agentTaskRoutingTs = readFileSync(resolve(repoRoot, "src/lib/agent-task-routing.ts"), "utf8");
  writeFileSync(resolve(outDir, "agent-task-routing.js"), transpile(agentTaskRoutingTs));

  const residentActivityJournalTs = readFileSync(resolve(repoRoot, "src/lib/resident-activity-journal.ts"), "utf8");
  const residentActivityJournalJs = transpile(residentActivityJournalTs)
    .replace(/['"]@\/lib\/session-redaction['"]/g, '"./session-redaction.js"')
    .replace(/['"]@\/lib\/format-enum-label['"]/g, '"./format-enum-label.js"')
    .replace(/['"]@\/lib\/agent-join['"]/g, '"./agent-join.js"')
    .replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"');
  writeFileSync(resolve(outDir, "resident-activity-journal.js"), residentActivityJournalJs);

  const residentWriteIsolationTs = readFileSync(resolve(repoRoot, "src/lib/resident-write-isolation.ts"), "utf8");
  writeFileSync(resolve(outDir, "resident-write-isolation.js"), transpile(residentWriteIsolationTs));

  const providerAdaptersTs = readFileSync(resolve(repoRoot, "src/lib/resident-provider-adapters.ts"), "utf8");
  const providerAdaptersJs = transpile(providerAdaptersTs)
    .replace(/['"]@\/lib\/session-redaction['"]/g, '"./session-redaction.js"')
    .replace(/['"]@\/lib\/usage-normalization['"]/g, '"./usage-normalization.js"')
    .replace(/['"]@\/lib\/agent-task-routing['"]/g, '"./agent-task-routing.js"')
    .replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"')
    .replace(/['"]@\/lib\/resident-write-isolation['"]/g, '"./resident-write-isolation.js"');
  writeFileSync(resolve(outDir, "resident-provider-adapters.js"), providerAdaptersJs);

  const residentCoreTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-resident-core.ts"), "utf8");
  const residentCoreJs = transpile(residentCoreTs)
    .replace(/['"]@\/lib\/resident-provider-adapters['"]/g, '"./resident-provider-adapters.js"')
    .replace(/['"]@\/lib\/agent-task-routing['"]/g, '"./agent-task-routing.js"')
    .replace(/['"]@\/lib\/resident-activity-journal['"]/g, '"./resident-activity-journal.js"')
    .replace(/['"]@\/lib\/format-enum-label['"]/g, '"./format-enum-label.js"')
    .replace(/['"]@\/lib\/agent-join['"]/g, '"./agent-join.js"')
    .replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"')
    .replace(/['"]@\/lib\/resident-write-isolation['"]/g, '"./resident-write-isolation.js"');
  writeFileSync(resolve(outDir, "oathlock-resident-core.js"), residentCoreJs);

  const residentServicePlanTs = readFileSync(resolve(repoRoot, "src/lib/resident-service-plan.ts"), "utf8");
  writeFileSync(resolve(outDir, "resident-service-plan.js"), transpile(residentServicePlanTs));

  const residentSupervisorTs = readFileSync(resolve(repoRoot, "src/lib/resident-supervisor.ts"), "utf8");
  writeFileSync(resolve(outDir, "resident-supervisor.js"), transpile(residentSupervisorTs));

  const residentProfileSourceTs = readFileSync(resolve(repoRoot, "src/lib/resident-profile-source.ts"), "utf8");
  writeFileSync(resolve(outDir, "resident-profile-source.js"), transpile(residentProfileSourceTs));

  const windowsServiceTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-windows-service.ts"), "utf8");
  writeFileSync(resolve(outDir, "oathlock-windows-service.js"), transpile(windowsServiceTs));

  const autostartTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-autostart.ts"), "utf8");
  writeFileSync(resolve(outDir, "oathlock-autostart.js"), transpile(autostartTs));

  const watchdogTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-watchdog.ts"), "utf8");
  writeFileSync(resolve(outDir, "oathlock-watchdog.js"), transpile(watchdogTs));

  // Mission ACP Bridge — the autonomous @mention-triggered agent chain
  // (dev-mcp-server.ts's send_message/submit_evidence, real ACP sessions,
  // the Mission Relay client). Previously deliberately excluded from this
  // whitelist (see local-mission-bridge-runner.ts's own comment, now
  // out of date) so it only ever ran from a full monorepo checkout via tsx
  // -- meaning a real npx-installed user got the raw terminal bridge but
  // never autonomous mention-triggered work. Every file below was traced
  // for its actual (non-type-only) runtime imports before being added; type-
  // only imports (mission-domain.ts, mission-process-host.ts,
  // mission-runtime-activity.ts, mission-relay-service.ts, interactive-
  // provider-adapter.ts) are erased by transpilation and deliberately not
  // shipped, since none of them are needed at runtime and several would
  // have pulled in far more (mission-process-host -> mission-scheduler-
  // store, which is Supabase-backed and has no place in a distributable
  // CLI). If that assumption is ever wrong for one of them, the failure
  // mode is a loud, immediate "Cannot find module" naming the exact file.
  const missionProtocolVersionsTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-protocol-versions.ts"), "utf8");
  writeFileSync(resolve(outDir, "mission-protocol-versions.js"), transpile(missionProtocolVersionsTs));

  const missionFeatureFlagsTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-feature-flags.ts"), "utf8");
  writeFileSync(resolve(outDir, "mission-feature-flags.js"), transpile(missionFeatureFlagsTs));

  const bridgeProtocolTs = readFileSync(resolve(repoRoot, "src/lib/bridge/bridge-protocol.ts"), "utf8");
  const bridgeProtocolJs = transpile(bridgeProtocolTs)
    .replace(/['"]@\/lib\/mission\/mission-protocol-versions['"]/g, '"./mission-protocol-versions.js"');
  writeFileSync(resolve(outDir, "bridge-protocol.js"), bridgeProtocolJs);

  const missionProviderAdapterTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-provider-adapter.ts"), "utf8");
  const missionProviderAdapterJs = transpile(missionProviderAdapterTs)
    .replace(/['"]\.\/mission-process-host['"]/g, '"./mission-process-host.js"')
    .replace(/['"]\.\/mission-runtime-activity['"]/g, '"./mission-runtime-activity.js"');
  writeFileSync(resolve(outDir, "mission-provider-adapter.js"), missionProviderAdapterJs);

  const interactiveProviderAdapterTs = readFileSync(resolve(repoRoot, "src/lib/bridge/interactive-provider-adapter.ts"), "utf8");
  const interactiveProviderAdapterJs = transpile(interactiveProviderAdapterTs)
    .replace(/['"]@\/lib\/mission\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]@\/lib\/mission\/mission-process-host['"]/g, '"./mission-process-host.js"');
  writeFileSync(resolve(outDir, "interactive-provider-adapter.js"), interactiveProviderAdapterJs);

  const bridgeSessionRegistryTs = readFileSync(resolve(repoRoot, "src/lib/bridge/bridge-session-registry.ts"), "utf8");
  const bridgeSessionRegistryJs = transpile(bridgeSessionRegistryTs)
    .replace(/['"]@\/lib\/mission\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]\.\/interactive-provider-adapter['"]/g, '"./interactive-provider-adapter.js"');
  writeFileSync(resolve(outDir, "bridge-session-registry.js"), bridgeSessionRegistryJs);

  const missionRelayProtocolTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-relay-protocol.ts"), "utf8");
  writeFileSync(resolve(outDir, "mission-relay-protocol.js"), transpile(missionRelayProtocolTs));

  const devMcpServerTs = readFileSync(resolve(repoRoot, "src/lib/bridge/dev-mcp-server.ts"), "utf8");
  const chatEvidenceSchemaTs = readFileSync(resolve(repoRoot, "src/lib/bridge/chat-evidence-schema.ts"), "utf8");
  writeFileSync(resolve(outDir, "chat-evidence-schema.js"), transpile(chatEvidenceSchemaTs));
  // Real, live-caught bug: dev-mcp-server.ts was refactored (item #32 phase 2)
  // to import its governed tool implementations (read_file/str_replace/tree/
  // rg/git_read/send_message) from governed-agent-tools.ts, but this build
  // script was never updated to bundle that new sibling file or rewrite the
  // new "@/lib/bridge/governed-agent-tools" import -- so the compiled/
  // published dev-mcp-server.js threw ERR_MODULE_NOT_FOUND for "@/lib" the
  // instant Codex/OpenCode/Claude Code tried to spawn it, silently reporting
  // send_message (and every other dev tool) as unavailable to the model.
  // governed-agent-tools.ts only imports Node builtins, so it can be copied
  // through verbatim with no further rewriting needed.
  const governedAgentToolsTs = readFileSync(resolve(repoRoot, "src/lib/bridge/governed-agent-tools.ts"), "utf8");
  writeFileSync(resolve(outDir, "governed-agent-tools.js"), transpile(governedAgentToolsTs));
  const devMcpServerJs = transpile(devMcpServerTs)
    .replace(/['"]@\/lib\/bridge\/chat-evidence-schema['"]/g, '"./chat-evidence-schema.js"')
    .replace(/['"]@\/lib\/bridge\/governed-agent-tools['"]/g, '"./governed-agent-tools.js"');
  writeFileSync(resolve(outDir, "dev-mcp-server.js"), devMcpServerJs);

  const acpProviderRegistryTs = readFileSync(resolve(repoRoot, "src/lib/bridge/acp-provider-registry.ts"), "utf8");
  const acpProviderRegistryJs = transpile(acpProviderRegistryTs)
    .replace(/['"]\.\/interactive-provider-adapter['"]/g, '"./interactive-provider-adapter.js"')
    .replace(/['"]\.\/acp-stdio-adapter['"]/g, '"./acp-stdio-adapter.js"')
    .replace(/['"]\.\/codex-app-server-adapter['"]/g, '"./codex-app-server-adapter.js"');
  writeFileSync(resolve(outDir, "acp-provider-registry.js"), acpProviderRegistryJs);

  const codexAppServerClientTs = readFileSync(resolve(repoRoot, "src/lib/bridge/codex-app-server-client.ts"), "utf8");
  writeFileSync(resolve(outDir, "codex-app-server-client.js"), transpile(codexAppServerClientTs));

  const codexAppServerAdapterTs = readFileSync(resolve(repoRoot, "src/lib/bridge/codex-app-server-adapter.ts"), "utf8");
  const codexAppServerAdapterJs = transpile(codexAppServerAdapterTs)
    .replace(/['"]@\/lib\/mission\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]@\/lib\/session-redaction['"]/g, '"./session-redaction.js"')
    .replace(/['"]\.\/acp-stdio-adapter['"]/g, '"./acp-stdio-adapter.js"')
    .replace(/['"]\.\/codex-app-server-client['"]/g, '"./codex-app-server-client.js"')
    .replace(/['"]\.\/interactive-provider-adapter['"]/g, '"./interactive-provider-adapter.js"');
  writeFileSync(resolve(outDir, "codex-app-server-adapter.js"), codexAppServerAdapterJs);

  const acpStdioAdapterTs = readFileSync(resolve(repoRoot, "src/lib/bridge/acp-stdio-adapter.ts"), "utf8");
  const acpStdioAdapterJs = transpile(acpStdioAdapterTs)
    .replace(/['"]@\/lib\/mission\/mission-feature-flags['"]/g, '"./mission-feature-flags.js"')
    .replace(/['"]@\/lib\/mission\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]@\/lib\/session-redaction['"]/g, '"./session-redaction.js"')
    .replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"')
    .replace(/['"]\.\/interactive-provider-adapter['"]/g, '"./interactive-provider-adapter.js"');
  writeFileSync(resolve(outDir, "acp-stdio-adapter.js"), acpStdioAdapterJs);

  const acpClientTs = readFileSync(resolve(repoRoot, "src/lib/bridge/acp-client.ts"), "utf8");
  const acpClientJs = transpile(acpClientTs)
    .replace(/['"]@\/lib\/mission\/mission-feature-flags['"]/g, '"./mission-feature-flags.js"')
    .replace(/['"]@\/lib\/mission\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]\.\/bridge-session-registry['"]/g, '"./bridge-session-registry.js"')
    .replace(/['"]\.\/interactive-provider-adapter['"]/g, '"./interactive-provider-adapter.js"')
    .replace(/['"]\.\/acp-provider-registry['"]/g, '"./acp-provider-registry.js"');
  writeFileSync(resolve(outDir, "acp-client.js"), acpClientJs);

  const missionEvidenceReporterTs = readFileSync(resolve(repoRoot, "src/lib/bridge/mission-evidence-reporter.ts"), "utf8");
  const missionEvidenceReporterJs = transpile(missionEvidenceReporterTs)
    .replace(/['"]\.\/acp-client['"]/g, '"./acp-client.js"')
    .replace(/['"]@\/lib\/mission\/mission-domain['"]/g, '"./mission-domain.js"');
  writeFileSync(resolve(outDir, "mission-evidence-reporter.js"), missionEvidenceReporterJs);

  const missionRelayClientTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-relay-client.ts"), "utf8");
  const missionRelayClientJs = transpile(missionRelayClientTs)
    .replace(/['"]\.\.\/bridge\/acp-client['"]/g, '"./acp-client.js"')
    .replace(/['"]\.\.\/bridge\/interactive-provider-adapter['"]/g, '"./interactive-provider-adapter.js"')
    .replace(/['"]\.\/mission-relay-protocol['"]/g, '"./mission-relay-protocol.js"')
    .replace(/['"]\.\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]\.\/mission-runtime-activity['"]/g, '"./mission-runtime-activity.js"')
    .replace(/['"]\.\/mission-relay-service['"]/g, '"./mission-relay-service.js"');
  writeFileSync(resolve(outDir, "mission-relay-client.js"), missionRelayClientJs);

  const workspacePromptQueueTs = readFileSync(resolve(repoRoot, "src/lib/bridge/workspace-prompt-queue.ts"), "utf8");
  writeFileSync(resolve(outDir, "workspace-prompt-queue.js"), transpile(workspacePromptQueueTs));

  const workspaceTurnTimingTs = readFileSync(resolve(repoRoot, "src/lib/bridge/workspace-turn-timing.ts"), "utf8");
  writeFileSync(resolve(outDir, "workspace-turn-timing.js"), transpile(workspaceTurnTimingTs));

  const deliveryStateTs = readFileSync(resolve(repoRoot, "src/lib/delivery-state.ts"), "utf8");
  writeFileSync(resolve(outDir, "delivery-state.js"), transpile(deliveryStateTs));

  const resultTruncationTs = readFileSync(resolve(repoRoot, "src/lib/bridge/result-truncation.ts"), "utf8");
  writeFileSync(resolve(outDir, "result-truncation.js"), transpile(resultTruncationTs));

  const restartRecoveryTs = readFileSync(resolve(repoRoot, "src/lib/bridge/restart-recovery.ts"), "utf8");
  writeFileSync(resolve(outDir, "restart-recovery.js"), transpile(restartRecoveryTs));

  const deliveryLedgerTs = readFileSync(resolve(repoRoot, "src/lib/bridge/delivery-ledger.ts"), "utf8");
  writeFileSync(resolve(outDir, "delivery-ledger.js"), transpile(deliveryLedgerTs).replace(/['"]\.\.\/delivery-state['"]/g, '"./delivery-state.js"'));

  writeFileSync(resolve(outDir, "typing-speed.js"), transpile(readFileSync(resolve(repoRoot, "src/lib/typing-speed.ts"), "utf8")));

  // Native front door (setup, uninstall, send). Modules import each other as "./x", which ESM
  // needs as "./x.js"; every module this list ships must be listed here or the CLI breaks at runtime.
  for (const name of ["public-media", "agent-input-stream", "owner-work-mode", "owner-pointer-guard", "browser-tab-identity", "native-control-region", "atomic-file", "browser-space-ledger", "windows-desktop-stage", "stream-hosts", "teammate-delegation", "process-liveness", "cua-driver-host", "cursor-notch-spawn", "caret-presentation", "workspace-annotations", "cua-stage-driver", "agent-cursor-overlay-host", "broker-runtime-health", "foreground-input-lease", "desktop-input-errors", "stage-errors", "stage-save-as", "task-desktop-stage", "key-names", "task-stage-actions", "task-stage-apps", "windows-installed-apps", "task-stage-notice", "computer-use-contract", "computer-use-policy", "computer-use-router", "multiplayer-action-policy", "multiplayer-task-context", "multiplayer-runtime", "universal-intent-resolver", "workflow-preferences", "observation-modality-ledger", "action-evidence", "computer-use-mcp", "provider-usage-core", "mention-core", "inbox-core", "teammate-outcomes", "task-lifecycle-events", "approval-core", "risk-core", "approval-commands", "feed-core", "feed-writer", "memory-hint-core", "memory-command", "task-execution-context", "task-delivery-pump", "codex-delivery-core", "codex-liveness", "codex-delivery", "codex-watch-core", "codex-watch", "claude-registry", "claude-delivery", "identity-core", "mcp-connection-core", "mcp-connection-env", "mcp-runtime-path", "local-store", "local-store-sqlite", "owner-workflow", "process-tree-termination", "logical-task-context", "agent-credential-store", "runtime-install-transaction", "runtime-build-identity", "engine-update-core", "update-lifecycle-core", "update-lifecycle", "provider-update-compatibility-core", "provider-update-lifecycle-core", "provider-update-monitor", "provider-update-route-actions", "provider-session-reconciliation", "multiplayer-contract", "multiplayer-presence", "multiplayer-run-coordinator", "multiplayer-a2a", "multiplayer-target-identity", "multiplayer-mutation-scheduler", "multiplayer-dispatch-fence", "runtime-readiness", "latency-telemetry", "web-broker-paths", "web-broker-runtime", "owner-pipe", "web-broker-core", "turn-scheduler-core", "web-broker-server", "web-broker-client", "web-ui-bridge", "desktop-pill-state", "desktop-pill-presence", "web-authority-core", "web-authority-store", "web-authority-cli", "web-setup-core", "opencode-model-core", "opencode-plugin-refresh", "opencode-executable", "legacy-browser-extension-cleanup-core", "web-powers-core", "page-notes-core", "page-notes-store", "network-core-client", "network-core-mcp-tools", "vendor-launch-core", "claude-session-id-core", "live-session-core", "session-activity-core", "project-room", "cloud-memory", "hosted-agent-session-core", "opencode-session-core", "opencode-cli-core", "mcp-stdio-supervisor", "install-core", "onboarding-steps", "native-commands", "a2a-thread-format", "mcp-server", "m9r-prompt-markers", "multiplayer-inbox-delivery", "rollback-core", "rollback", "memory-log", "relationship-log", "capped-log"]) {
    const source = readFileSync(resolve(repoRoot, `src/lib/native/${name}.ts`), "utf8");
    const js = transpile(source)
      .replace('"../typing-speed"', '"./typing-speed.js"')
      .replace(/from\s+["']\.\/([a-z0-9-]+)["']/g, 'from "./$1.js"')
      .replace(/["']\.\/m9r-prompt-markers["']/g, '"./m9r-prompt-markers.js"')
      .replace(/["']\.\.\/bridge\/governed-agent-tools["']/g, '"./governed-agent-tools.js"')
      .replace(/["']@\/lib\/memory-distill-core["']/g, '"./memory-distill-core.js"')
      .replace(/["']\.\.\/adapter-contract["']/g, '"./adapter-contract.js"')
      .replace(/["']\.\.\/agent-detection-core["']/g, '"./agent-detection-core.js"');
    writeFileSync(resolve(outDir, `${name}.js`), js);
  }
  // The brokered JS program is imported by computer-use-mcp and is kept in a
  // separate pass so the legacy native module allowlist remains reviewable.
  for (const name of ["computer-use-program"]) {
    const source = readFileSync(resolve(repoRoot, `src/lib/native/${name}.ts`), "utf8");
    writeFileSync(resolve(outDir, `${name}.js`), transpile(source).replace(/from\s+["']\.\/([a-z0-9-]+)["']/g, 'from "./$1.js"'));
  }
  for (const name of ["computer-use-recovery", "computer-use-latency", "task-completion-contract", "task-working-context", "receipt-persistence", "shared-window-input", "observation-payload", "observation-numbered-list", "stage-image-delivery", "action-wire-aliases", "stage-action-evidence", "hook-handler"]) {
    const source = readFileSync(resolve(repoRoot, `src/lib/native/${name}.ts`), "utf8");
    writeFileSync(resolve(outDir, `${name}.js`), transpile(source).replace(/from\s+["']\.\/([a-z0-9-]+)["']/g, 'from "./$1.js"'));
  }
  const localPresenceHeartbeatTs = readFileSync(resolve(repoRoot, "src/lib/native/local-presence-heartbeat.ts"), "utf8");
  writeFileSync(resolve(outDir, "local-presence-heartbeat.js"), transpile(localPresenceHeartbeatTs));
  const mcpEntryTs = readFileSync(resolve(repoRoot, "scripts/m9r-mcp.ts"), "utf8");
  writeFileSync(resolve(outDir, "m9r-mcp.js"), transpile(mcpEntryTs).replace(/["']@\/lib\/native\/([a-z-]+)["']/g, '"./$1.js"'));

  // Pre-bundle the LocalStore worker (P0-01) into a sibling CJS asset next to the broker bundle,
  // the same way the loop above writes plain sibling .js files. The broker reads this file at
  // startup instead of calling esbuild itself: esbuild is not a declared runtime dependency, and
  // requiring it from the shipped broker .exe would mean shipping esbuild's own toolchain (and its
  // native binary) just to start the broker. Pre-bundling here, at CLI-build time where esbuild is
  // already in use, keeps the shipped runtime free of that dependency entirely.
  writeFileSync(resolve(outDir, "local-store-worker.cjs"), bundleLocalStoreWorker());

  buildSync({
    absWorkingDir: repoRoot,
    entryPoints: [resolve(repoRoot, "scripts/m9r-web-broker.ts")],
    outfile: resolve(outDir, "m9r-web-broker.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    define: { "import.meta.url": "__m9rBrokerUrl" },
  banner: { js: 'const __m9rBrokerUrl = require("node:url").pathToFileURL(__filename).href;' },
    tsconfig: resolve(repoRoot, "tsconfig.json"),
    logLevel: "silent",
    // The broker's dev-only fallback (no pre-built sibling asset found, e.g. running this file
    // directly from source without a build step) dynamically imports the esbuild-based bundler.
    // Keep that import external rather than inlined: esbuild (and its native binary) must never
    // end up embedded in the shipped broker bundle, only reachable, unresolved, on the rare dev
    // path that actually calls it.
    external: ["esbuild", "./local-store-worker-bundle.mjs"],
  });

  const missionParticipantIdsTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-participant-ids.ts"), "utf8");
  writeFileSync(resolve(outDir, "mission-participant-ids.js"), transpile(missionParticipantIdsTs));

  const workspaceCursorTs = readFileSync(resolve(repoRoot, "src/lib/mission/workspace-cursor.ts"), "utf8");
  writeFileSync(resolve(outDir, "workspace-cursor.js"), transpile(workspaceCursorTs));

  // The local Bridge renews the same authenticated presence lease used by
  // the server-side router. Ship its protocol constants with the CLI rather
  // than leaving the generated Bridge import pointed at the monorepo source.
  const agentHeartbeatTs = readFileSync(resolve(repoRoot, "src/lib/agent-heartbeat.ts"), "utf8");
  writeFileSync(
    resolve(outDir, "agent-heartbeat.js"),
    transpile(agentHeartbeatTs).replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"'),
  );
  // bridge-runtime imports conversation-routing (and, through it, agent-presence).
  // Ship both flattened next to it; without them every provider bridge crashes on
  // ERR_MODULE_NOT_FOUND the moment the packaged CLI starts it.
  const agentPresenceTs = readFileSync(resolve(repoRoot, "src/lib/agent-presence.ts"), "utf8");
  writeFileSync(resolve(outDir, "agent-presence.js"), transpile(agentPresenceTs));
  const conversationRoutingTs = readFileSync(resolve(repoRoot, "src/lib/conversation-routing.ts"), "utf8");
  writeFileSync(
    resolve(outDir, "conversation-routing.js"),
    transpile(conversationRoutingTs)
      .replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"')
      .replace(/['"]@\/lib\/agent-presence['"]/g, '"./agent-presence.js"'),
  );
  const workspaceResultIdempotencyTs = readFileSync(resolve(repoRoot, "src/lib/bridge/workspace-result-idempotency.ts"), "utf8");
  writeFileSync(resolve(outDir, "workspace-result-idempotency.js"), transpile(workspaceResultIdempotencyTs));
  const providerCooldownCoreTs = readFileSync(resolve(repoRoot, "src/lib/native/provider-cooldown-core.ts"), "utf8");
  writeFileSync(resolve(outDir, "provider-cooldown-core.js"), transpile(providerCooldownCoreTs));
  const bridgeRuntimeTs = readFileSync(resolve(repoRoot, "services/mission-bridge/src/bridge-runtime.ts"), "utf8");
  const bridgeRuntimeJs = transpile(bridgeRuntimeTs)
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/bridge\/bridge-protocol['"]/g, '"./bridge-protocol.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/bridge\/acp-client['"]/g, '"./acp-client.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/bridge\/mission-evidence-reporter['"]/g, '"./mission-evidence-reporter.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/mission\/mission-provider-adapter['"]/g, '"./mission-provider-adapter.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/mission\/mission-feature-flags['"]/g, '"./mission-feature-flags.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/agent-heartbeat['"]/g, '"./agent-heartbeat.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/conversation-routing['"]/g, '"./conversation-routing.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/mission\/mission-relay-client['"]/g, '"./mission-relay-client.js"')
    .replace('"../../../src/lib/bridge/workspace-turn-timing"', '"./workspace-turn-timing.js"')
    .replace('"../../../src/lib/bridge/delivery-ledger"', '"./delivery-ledger.js"')
    .replace('"../../../src/lib/bridge/restart-recovery"', '"./restart-recovery.js"')
    .replace('"../../../src/lib/bridge/result-truncation"', '"./result-truncation.js"')
    .replace('"../../../src/lib/delivery-state"', '"./delivery-state.js"')
    .replace('"../../../src/lib/mission/mission-participant-ids"', '"./mission-participant-ids.js"')
    .replace('"../../../src/lib/mission/workspace-cursor"', '"./workspace-cursor.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/bridge\/workspace-prompt-queue['"]/g, '"./workspace-prompt-queue.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/bridge\/workspace-result-idempotency['"]/g, '"./workspace-result-idempotency.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/native\/provider-cooldown-core['"]/g, '"./provider-cooldown-core.js"')
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/native\/m9r-prompt-markers['"]/g, '"./m9r-prompt-markers.js"')
    // Dynamic import (inside ensureTerminalPane), not a static one -- this
    // one was missing from the rewrite list entirely. Confirmed live: the
    // packaged CLI crashed every provider the moment M9R_TERMINAL_PANES
    // was actually turned on (ERR_MODULE_NOT_FOUND, wrong relative path once
    // the file it's computed from moved into cli/dist/), meaning terminal
    // panes have never actually run end-to-end through the real CLI build.
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/mission\/mission-pty-runtime['"]/g, '"./mission-pty-runtime.js"');
  const bridgeRuntimeWithProviderConfig = bridgeRuntimeJs
    .replace(/['"]\.\.\/\.\.\/\.\.\/src\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"');
  writeFileSync(resolve(outDir, "bridge-runtime.js"), bridgeRuntimeWithProviderConfig);

  // mission-pty-runtime's own dependency chain -- mission-pty-host and
  // mission-pty-protocol are same-directory sibling imports that stay valid
  // relative imports once all three land flattened in the same outDir, so
  // only the top-level file's own import (rewritten above) needs a rule.
  const missionPtyProtocolTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-pty-protocol.ts"), "utf8");
  writeFileSync(resolve(outDir, "mission-pty-protocol.js"), transpile(missionPtyProtocolTs));
  // Node's native ESM loader (unlike a bundler or ts-node) requires an
  // explicit extension on a relative specifier -- "./mission-pty-protocol"
  // resolves fine under TypeScript/Next.js but throws ERR_MODULE_NOT_FOUND
  // here, confirmed live. Same reason every other file in this script gets
  // its imports rewritten; these two just also need the plain co-located
  // case handled, not only the "../../../src/..." case.
  const missionPtyHostTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-pty-host.ts"), "utf8");
  const missionPtyHostJs = transpile(missionPtyHostTs)
    .replace('"./mission-pty-protocol"', '"./mission-pty-protocol.js"');
  writeFileSync(resolve(outDir, "mission-pty-host.js"), missionPtyHostJs);
  const missionPtyRuntimeTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-pty-runtime.ts"), "utf8");
  const missionPtyRuntimeJs = transpile(missionPtyRuntimeTs)
    .replace('"./mission-pty-host"', '"./mission-pty-host.js"')
    .replace('"./mission-pty-protocol"', '"./mission-pty-protocol.js"')
    .replace('"./mission-relay-protocol"', '"./mission-relay-protocol.js"');
  writeFileSync(resolve(outDir, "mission-pty-runtime.js"), missionPtyRuntimeJs);

  // Item #28 Part A owner terminal runtime — dynamically imported from
  // m9r-cli.ts's startTerminalRuntime(), so it never showed up as a static
  // import for the entry rewrite below to catch; needs its own rule here.
  const ownerPtyRuntimeTs = readFileSync(resolve(repoRoot, "src/lib/mission/owner-pty-runtime.ts"), "utf8");
  const ownerPtyRuntimeJs = transpile(ownerPtyRuntimeTs)
    .replace('"./mission-relay-client"', '"./mission-relay-client.js"')
    .replace('"./mission-pty-runtime"', '"./mission-pty-runtime.js"')
    .replace(/["']\.\.\/native\/agent-credential-store["']/g, '"./agent-credential-store.js"');
  writeFileSync(resolve(outDir, "owner-pty-runtime.js"), ownerPtyRuntimeJs);

  // Item #11/#29 local memory exporter — same dynamic-import situation as
  // owner-pty-runtime.js above. Now redacts every transcript through
  // session-redaction.ts (item #35's capture-pipeline hardening) before
  // writing it to disk, so it gained one real "@/" import.
  const memoryExportCoreTs = readFileSync(resolve(repoRoot, "src/lib/memory-export-core.ts"), "utf8");
  const memoryExportCoreJs = transpile(memoryExportCoreTs)
    .replace(/["']@\/lib\/session-redaction["']/g, '"./session-redaction.js"')
    .replace(/["']@\/lib\/cross-agent-capture-core["']/g, '"./cross-agent-capture-core.js"');
  writeFileSync(resolve(outDir, "memory-export-core.js"), memoryExportCoreJs);

  // Item #9 Phase 1a — resident-served real files, no Tauri needed.
  const missionFsProtocolTs = readFileSync(resolve(repoRoot, "src/lib/mission/mission-fs-protocol.ts"), "utf8");
  const missionFsProtocolJs = transpile(missionFsProtocolTs)
    .replace('"./mission-pty-protocol"', '"./mission-pty-protocol.js"');
  writeFileSync(resolve(outDir, "mission-fs-protocol.js"), missionFsProtocolJs);

  const fsTreeHostTs = readFileSync(resolve(repoRoot, "src/lib/bridge/fs-tree-host.ts"), "utf8");
  const fsTreeHostJs = transpile(fsTreeHostTs)
    .replace('"../mission/mission-fs-protocol"', '"./mission-fs-protocol.js"');
  writeFileSync(resolve(outDir, "fs-tree-host.js"), fsTreeHostJs);

  const ownerFsRuntimeTs = readFileSync(resolve(repoRoot, "src/lib/mission/owner-fs-runtime.ts"), "utf8");
  const ownerFsRuntimeJs = transpile(ownerFsRuntimeTs)
    .replace('"./mission-relay-client"', '"./mission-relay-client.js"')
    .replace('"../bridge/fs-tree-host"', '"./fs-tree-host.js"')
    .replace('"./mission-fs-protocol"', '"./mission-fs-protocol.js"')
    .replace(/["']\.\.\/native\/agent-credential-store["']/g, '"./agent-credential-store.js"');
  writeFileSync(resolve(outDir, "owner-fs-runtime.js"), ownerFsRuntimeJs);

  const localMissionBridgeBootstrapTs = readFileSync(resolve(repoRoot, "src/lib/bridge/local-mission-bridge-bootstrap.ts"), "utf8");
  const localMissionBridgeBootstrapJs = transpile(localMissionBridgeBootstrapTs)
    .replace(/['"]\.\.\/\.\.\/\.\.\/services\/mission-bridge\/src\/bridge-runtime['"]/g, '"./bridge-runtime.js"')
    .replace(/['"]\.\.\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"')
    .replace(/['"]\.\.\/oathlock-watchdog['"]/g, '"./oathlock-watchdog.js"')
    .replace(/['"]\.\.\/oathlock-cli-core['"]/g, '"./oathlock-cli-core.js"')
    .replace(/['"]\.\.\/native\/agent-credential-store['"]/g, '"./agent-credential-store.js"');
  writeFileSync(resolve(outDir, "local-mission-bridge-bootstrap.js"), localMissionBridgeBootstrapJs);

  const localMissionBridgeRunnerTs = readFileSync(resolve(repoRoot, "src/lib/bridge/local-mission-bridge-runner.ts"), "utf8");
  const localMissionBridgeRunnerJs = transpile(localMissionBridgeRunnerTs)
    .replace(/['"]\.\/local-mission-bridge-bootstrap['"]/g, '"./local-mission-bridge-bootstrap.js"')
    .replace(/['"]\.\.\/resident-supervisor['"]/g, '"./resident-supervisor.js"');
  writeFileSync(resolve(outDir, "local-mission-bridge-runner.js"), localMissionBridgeRunnerJs);

  // Local terminal bridge — packaged with the CLI so users can launch literal
  // provider terminals with `oathlock terminal bridge` from any repository.
  const terminalProtocolTs = readFileSync(resolve(repoRoot, "packages/runtime-core/src/local-terminal-protocol.ts"), "utf8");
  writeFileSync(resolve(outDir, "local-terminal-protocol.js"), transpile(terminalProtocolTs));

  const terminalLauncherTs = readFileSync(resolve(repoRoot, "src/lib/local-terminal-runtime-launcher.ts"), "utf8");
  const terminalLauncherJs = transpile(terminalLauncherTs)
    .replace(/['"]@\/lib\/local-terminal-protocol['"]/g, '"./local-terminal-protocol.js"');
  writeFileSync(resolve(outDir, "local-terminal-runtime-launcher.js"), terminalLauncherJs);

  const terminalBridgeCoreTs = readFileSync(resolve(repoRoot, "src/lib/local-terminal-bridge-core.ts"), "utf8");
  const terminalBridgeCoreJs = transpile(terminalBridgeCoreTs)
    .replace(/['"]@\/lib\/local-terminal-protocol['"]/g, '"./local-terminal-protocol.js"');
  writeFileSync(resolve(outDir, "local-terminal-bridge-core.js"), terminalBridgeCoreJs);

  const terminalSessionTs = readFileSync(resolve(repoRoot, "src/lib/local-terminal-session-manager.ts"), "utf8");
  const terminalSessionJs = transpile(terminalSessionTs)
    .replace(/['"]@\/lib\/local-terminal-bridge-core['"]/g, '"./local-terminal-bridge-core.js"')
    .replace(/['"]@\/lib\/resident-activity-journal['"]/g, '"./resident-activity-journal.js"');
  writeFileSync(resolve(outDir, "local-terminal-session-manager.js"), terminalSessionJs);

  const localProviderWorkspacePageTs = readFileSync(resolve(repoRoot, "src/lib/local-provider-workspace-page.ts"), "utf8");
  const localProviderWorkspacePageJs = transpile(localProviderWorkspacePageTs)
    .replace(/['"]@\/lib\/local-terminal-protocol['"]/g, '"./local-terminal-protocol.js"')
    .replace(/['"]@\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"');
  writeFileSync(resolve(outDir, "local-provider-workspace-page.js"), localProviderWorkspacePageJs);

  const terminalBridgeTs = readFileSync(resolve(repoRoot, "scripts/oathlock-terminal-bridge.ts"), "utf8");
  const terminalBridgeJs = transpile(terminalBridgeTs)
    .replace(/['"]\.\.\/src\/lib\/local-terminal-bridge-core['"]/g, '"./local-terminal-bridge-core.js"')
    .replace(/['"]\.\.\/src\/lib\/local-terminal-session-manager['"]/g, '"./local-terminal-session-manager.js"')
    .replace(/['"]\.\.\/src\/lib\/resident-activity-journal['"]/g, '"./resident-activity-journal.js"')
    .replace(/['"]\.\.\/src\/lib\/resident-supervisor['"]/g, '"./resident-supervisor.js"')
    .replace(/['"]\.\.\/src\/lib\/local-terminal-protocol['"]/g, '"./local-terminal-protocol.js"')
    .replace(/['"]\.\.\/src\/lib\/local-provider-workspace-page['"]/g, '"./local-provider-workspace-page.js"')
    .replace(/['"]\.\.\/src\/lib\/provider-adapter-config['"]/g, '"./provider-adapter-config.js"')
    .replace(/['"]\.\.\/src\/lib\/native\/agent-credential-store['"]/g, '"./agent-credential-store.js"');
  writeFileSync(resolve(outDir, "oathlock-terminal-bridge.js"), terminalBridgeJs);

  // 3. Core — node-only imports plus app aliases rewritten to shipped files.
  const coreTs = readFileSync(resolve(repoRoot, "src/lib/oathlock-cli-core.ts"), "utf8");
  const coreJs = transpile(coreTs)
    .replace(/["']@\/lib\/oathlock-bootstrap-core["']/g, '"./oathlock-bootstrap-core.js"')
    .replace(/["']@\/lib\/adapter-contract["']/g, '"./adapter-contract.js"')
    .replace(/["']@\/lib\/provider-adapter-config["']/g, '"./provider-adapter-config.js"')
    .replace(/["']@\/lib\/agent-detection-core["']/g, '"./agent-detection-core.js"')
    .replace(/["']@\/lib\/cross-agent-capture-setup-core["']/g, '"./cross-agent-capture-setup-core.js"')
    .replace(/["']@\/lib\/agent-heartbeat["']/g, '"./agent-heartbeat.js"')
    .replace(/["']@\/lib\/native\/native-commands["']/g, '"./native-commands.js"')
    .replace(/["']@\/lib\/native\/memory-command["']/g, '"./memory-command.js"')
    .replace(/["']@\/lib\/native\/agent-credential-store["']/g, '"./agent-credential-store.js"');
  writeFileSync(resolve(outDir, "oathlock-cli-core.js"), coreJs);

  // 4. Entry — rewrite the "@/lib/oathlock-cli-core" alias to a relative import,
  //    then prepend the shebang so it runs as a bin.
  const entryTs = readFileSync(resolve(repoRoot, "scripts/m9r-cli.ts"), "utf8");
  let entryJs = transpile(entryTs)
    .replace(/['"]\.\.\/src\/lib\/native\/windows-desktop-stage['"]/g, '"./windows-desktop-stage.js"')
    .replace(/['"]\.\.\/src\/lib\/native\/cua-stage-driver['"]/g, '"./cua-stage-driver.js"')
    .replace(/['"]\.\.\/src\/lib\/native\/task-desktop-stage['"]/g, '"./task-desktop-stage.js"')
    .replace(/['"]\.\.\/src\/lib\/native\/task-stage-apps['"]/g, '"./task-stage-apps.js"')
    .replace(
    /["']@\/lib\/oathlock-cli-core["']/g,
    '"./oathlock-cli-core.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/oathlock-resident-core["']/g,
    '"./oathlock-resident-core.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/resident-service-plan["']/g,
    '"./resident-service-plan.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/local-terminal-runtime-launcher["']/g,
    '"./local-terminal-runtime-launcher.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/native\/install-core["']/g,
    '"./install-core.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/resident-supervisor["']/g,
    '"./resident-supervisor.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/resident-profile-source["']/g,
    '"./resident-profile-source.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/oathlock-windows-service["']/g,
    '"./oathlock-windows-service.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/oathlock-autostart["']/g,
    '"./oathlock-autostart.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/oathlock-watchdog["']/g,
    '"./oathlock-watchdog.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/cross-agent-capture-core["']/g,
    '"./cross-agent-capture-core.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/local-terminal-protocol["']/g,
    '"./local-terminal-protocol.js"',
  );
  entryJs = entryJs.replace(
    /["']@\/lib\/local-terminal-bridge-core["']/g,
    '"./local-terminal-bridge-core.js"',
  );
  entryJs = entryJs
    .replace(/["']@\/lib\/native\/local-store["']/g, '"./local-store.js"')
    .replace(/["']@\/lib\/native\/approval-core["']/g, '"./approval-core.js"')
    .replace(/["']@\/lib\/native\/web-broker-paths["']/g, '"./web-broker-paths.js"')
    .replace(/["']@\/lib\/native\/web-authority-cli["']/g, '"./web-authority-cli.js"')
    .replace(/["']@\/lib\/native\/vendor-launch-core["']/g, '"./vendor-launch-core.js"');
  entryJs = entryJs
    .replace(/["']@\/lib\/agent-detection-core["']/g, '"./agent-detection-core.js"')
    .replace(/["']@\/lib\/native\/([a-z-]+)["']/g, '"./$1.js"');
  entryJs = entryJs.replace(
    /["']@\/lib\/provider-adapter-config["']/g,
    '"./provider-adapter-config.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\/oathlock-terminal-bridge["']/g,
    '"./oathlock-terminal-bridge.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\.\/src\/lib\/mission\/owner-pty-runtime["']/g,
    '"./owner-pty-runtime.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\.\/src\/lib\/mission\/owner-fs-runtime["']/g,
    '"./owner-fs-runtime.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\.\/src\/lib\/memory-export-core["']/g,
    '"./memory-export-core.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\.\/src\/lib\/cross-agent-capture-core["']/g,
    '"./cross-agent-capture-core.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\.\/src\/lib\/opencode-capture-backfill-core["']/g,
    '"./opencode-capture-backfill-core.js"',
  );
  entryJs = entryJs.replace(
    /["']\.\.\/src\/lib\/native-event-sync["']/g,
    '"./native-event-sync.js"',
  );

  if (!entryJs.startsWith(SHEBANG)) entryJs = SHEBANG + entryJs;
  const entryPath = resolve(outDir, "m9r.js");
  writeFileSync(entryPath, entryJs);
  // Keep the historical `oathlock` executable as a compatibility alias while
  // `m9r-cli` is the primary package/bin name. It must be the same compiled
  // entry rather than a wrapper that reintroduces source-relative imports.
  writeFileSync(resolve(outDir, "oathlock.js"), entryJs);
  // Best-effort executable bit (npm also sets this on install).
  try {
    chmodSync(entryPath, 0o755);
  } catch {
    /* non-POSIX filesystem — npm handles the bit at install time */
  }

  // Leaf modules that several compiled files import through the app's `@/` alias. Without this pass the packaged CLI
  // crashes on start with ERR_MODULE_NOT_FOUND ("Cannot find package '@/lib'").
  for (const [source, name] of [["src/lib/native/m9r-compatibility.ts", "m9r-compatibility"], ["src/lib/native/broker-update-record.ts", "broker-update-record"], ["src/lib/native/broker-startup-core.ts", "broker-startup-core"], ["src/lib/terminal-config.ts", "terminal-config"], ["packages/web-protocol-placeholder/src/index.ts", "web-protocol-placeholder"]]) {
    writeFileSync(resolve(outDir, `${name}.js`), transpile(readFileSync(resolve(repoRoot, source), "utf8")));
  }
  for (const file of readdirSync(outDir)) {
    if (!file.endsWith(".js")) continue;
    const path = resolve(outDir, file);
    const before = readFileSync(path, "utf8");
    const after = before
      .replace(/["'](?:@\/lib\/native|(?:\.\.\/)+src\/lib\/native)\/m9r-compatibility["']/g, '"./m9r-compatibility.js"')
      .replace(/["'](?:@\/lib\/native|(?:\.\.\/)+src\/lib\/native)\/broker-startup-core["']/g, '"./broker-startup-core.js"')
      .replace(/["'](?:@\/lib\/native|(?:\.\.\/)+src\/lib\/native)\/agent-credential-store["']/g, '"./agent-credential-store.js"')
      .replace(/["']\.\/native\/agent-credential-store["']/g, '"./agent-credential-store.js"')
      .replace(/["']@\/lib\/terminal-config["']/g, '"./terminal-config.js"')
      .replace(/["'](?:\.\.\/)+packages\/web-protocol-placeholder\/src\/index["']/g, '"./web-protocol-placeholder.js"');
    if (after !== before) writeFileSync(path, after);
  }

  // A running resident/bridge process has no way to know a rebuild happened
  // out from under it. The marker is intentionally source-derived rather than
  // wall-clock-derived: it still changes on every clean source release, while
  // repeated builds of the same source remain byte-identical for reproducible
  // SEA artifacts and stable runtime identities.
  writeFileSync(resolve(outDir, "build-info.json"), JSON.stringify({ builtAt: buildMarker() }, null, 2) + "\n");

  validateCliRelativeImports(outDir);

  // Validate every generated executable entrypoint before publishing. A
  // missing generated module must fail this build, not the subsequent SEA
  // packaging or a user's first provider/desktop command. No verification
  // bundle ships; this is only a dependency-graph check.
  for (const entry of ["m9r.js", "m9r-mcp.js", "dev-mcp-server.js", "native-commands.js", "multiplayer-runtime.js", "codex-watch.js"]) {
    buildSync({ entryPoints: [resolve(outDir, entry)], bundle: true,
      platform: "node", format: "esm", write: false, logLevel: "warning",
      // The CLI has a fallback import for source checkouts; packaged builds
      // ship m9r-web-broker.cjs beside the entry and the SEA build externalizes
      // this same optional path.
      external: entry === "m9r.js" ? ["./m9r-web-broker"] : [] });
  }
  publishGeneratedDirectory(outDir, finalOutDir);
  console.log(`Built CLI -> ${finalOutDir}`);
}

try {
  build();
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
