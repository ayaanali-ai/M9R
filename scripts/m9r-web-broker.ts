/**
 * Starts the local M9R owner broker. The desktop runtime uses the authenticated
 * owner pipe and native desktop/browser routes; the legacy browser-extension
 * transport is intentionally not enabled by this production entry point.
 *
 * No isolated browser daemon or extension transport is part of this entry
 * point. Browser automation goes through the native desktop/UIA route
 * (nativeDesktopRoute) against the owner's own signed-in window.
 */
import {ownerReflex} from "@/lib/native/local-reflexes";
import {correctVideo,earlySkill} from "@/lib/native/jit-skill-cache";
import {routineDispatch} from "@/lib/native/jit-skills";
import { elevenVoice } from "../src/lib/native/eleven-voice";
import { readFile } from "node:fs/promises";
import { createBrokerHealthSampler } from "@/lib/native/broker-runtime-health";
import { createOverlayHangCapture } from "@/lib/native/overlay-hang-capture";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { defaultStoreRoot } from "@/lib/native/local-store";
import { createBrokerLocalStore } from "./broker-local-store";
import { runReconnectProvider, runUndoTask, type ApprovalIo } from "@/lib/native/approval-commands";
import { connectOneAgent, parseArgs } from "@/lib/oathlock-cli-core";
import { createNodeCliDeps } from "@/lib/native/node-cli-deps";
import { checkEngineUpdate, parseUpdateConfig } from "@/lib/native/update-lifecycle";
import { createEyesHost } from "@/lib/native/eyes-host";
import { createTaskDesktopStageService } from "@/lib/native/task-desktop-stage";
import { killOrphanedAgentCursorOverlayHosts, killStaleAgentCursorOverlayHosts } from "@/lib/native/agent-cursor-overlay-host";
import { createCappedLogStream, DEFAULT_MAX_LOG_BYTES } from "@/lib/native/capped-log";
import { readOwnerWorkMode, setOwnerWorkMode } from "@/lib/native/owner-work-mode";
import { writeWebActivity } from "@/lib/native/feed-writer";
import { apiKeyLaunchBlock } from "@/lib/native/vendor-launch-core";
import { loadAgentsConfig, projectRoomId } from "@/lib/native/web-live-sessions";
import { createManagedProviderOwner } from "@/lib/native/managed-provider-owner";
import { createWebUiBridge } from "@/lib/native/web-ui-bridge";
import { createPageNotesStore } from "@/lib/native/page-notes-store";
import { pullCloudNotes, pushCloudNote } from "@/lib/native/cloud-memory";
import { startDesktopOverlay, desktopPillRunning, desktopPillHeartbeatPath, desktopPillReadiness } from "@/lib/native/desktop-pill-presence";
import {channel as diagnosticChannel} from "node:diagnostics_channel";
import {readFileSync as readPulse} from "node:fs";
import { DEFAULT_BROKER_PORT, brokerKeyPath, ownerKeyPath, ownerPipePath } from "@/lib/native/web-broker-paths";
import { loadOrCreateBrokerKey, startWebBroker } from "@/lib/native/web-broker-server";
import type { StageApprovalRequest } from "@/lib/native/web-broker-core";
import { createWebAuthority } from "@/lib/native/web-authority-core";
import { createWebAuthorityStore } from "@/lib/native/web-authority-store";
import { createMultiplayerDispatchFence } from "@/lib/native/multiplayer-dispatch-fence";
import { createMultiplayerInboxDelivery } from "@/lib/native/multiplayer-inbox-delivery";
import { createMultiplayerRuntime, sharedBroadcastRoot } from "@/lib/native/multiplayer-runtime";
import { ownerWorkflowSteps } from "@/lib/native/owner-workflow";
import { createOwnerWorkflowSynthesis } from "@/lib/native/owner-workflow-synthesis";
import type { MultiplayerRoster } from "@/lib/native/multiplayer-contract";
import { clearDesktopPillState, writeDesktopPillStateAsync } from "@/lib/native/desktop-pill-state";
import { readRuntimeBuildIdentity } from "@/lib/native/runtime-build-identity";
import { findStalledProgressTasks } from "@/lib/native/progress-watchdog";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const smoke = process.argv[1]?.endsWith("dev-unpacked.mjs") && args.includes("--smoke");
  // The broker owns provider work through the managed adapters. Codex's
  // persistent app-server is selected by the managed owner; the user's
  // interactive Codex application/session is never used as M9R's source of
  // truth. The explicit legacy ACP escape hatch is not enabled here.
  const homeIndex = args.indexOf("--home");
  if (homeIndex >= 0 && args[homeIndex + 1]) process.env.M9R_HOME = args[homeIndex + 1];
  const portIndex = args.indexOf("--port");
  if (portIndex >= 0 && args[portIndex + 1]) process.env.M9R_WEB_BROKER_PORT = args[portIndex + 1];
  const projectRootIndex = args.indexOf("--project-root");
  if (projectRootIndex >= 0 && args[projectRootIndex + 1]) process.env.M9R_PROJECT_ROOT = args[projectRootIndex + 1];
  const projectRoot = resolve(process.env.M9R_PROJECT_ROOT?.trim() || process.cwd());
  process.env.M9R_PROJECT_ROOT = projectRoot;
  const runtimeIdentity = readRuntimeBuildIdentity(process.execPath);
  const verifiedRuntimeBuildId = runtimeIdentity.status === "verified" ? runtimeIdentity.buildId : undefined;
  const runtimeBuildFingerprint = verifiedRuntimeBuildId;
  const eleven = elevenVoice(process.env);
  const workflowSynthesis = createOwnerWorkflowSynthesis(process.env.M9R_TEAM_SYNTHESIS_OPENAI_KEY, process.env.M9R_TEAM_SYNTHESIS_MODEL);
  delete process.env.M9R_TEAM_SYNTHESIS_OPENAI_KEY;
  const managedEnvironment: Record<string, string | undefined> = { ...process.env };
  const root = defaultStoreRoot(homedir(), process.env);
  // The broker is normally started by its own hidden Scheduled Task
  // (conhost --headless), which has no stdout/stderr redirection of its
  // own -- every console.log/console.error line, including this process's
  // own uncaughtException/unhandledRejection handlers below and every
  // diagnostic log anywhere in the broker's dependency tree, previously
  // went nowhere durable and was unrecoverable after the fact (confirmed
  // live: a manual ad-hoc relaunch was the only way anyone had ever
  // actually captured this process's own output to a file). Tee both
  // streams to a durable, append-only log here, independent of how this
  // process was launched, so that is never true again.
  const brokerLogPath = join(root, "broker.log");
  try {
    const logStream = createCappedLogStream(brokerLogPath);
    for (const stream of [process.stdout, process.stderr] as const) {
      const originalWrite = stream.write.bind(stream);
      stream.write = ((chunk: unknown, ...rest: unknown[]) => {
        try {
          // Keep the diagnostic tee bounded if disk falls behind. Console output still flows.
          if ((typeof chunk === "string" || chunk instanceof Uint8Array)
              && logStream.writableLength + Buffer.byteLength(chunk) <= DEFAULT_MAX_LOG_BYTES) logStream.write(chunk);
        } catch { /* the console output itself is unaffected */ }
        return (originalWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof stream.write;
    }
  } catch { /* logging to a file is best-effort; the broker must still start without it */ }
  // Share one store connection across the broker, pill, desktop stage, and managed providers.
  const store = await createBrokerLocalStore(root);
  const key = loadOrCreateBrokerKey(brokerKeyPath(root));
  const ownerId = process.env.M9R_OWNER_ID?.trim() || "local-machine";
  const authorityStore = createWebAuthorityStore(root);
  const authority = createWebAuthority({ ownerId });
  authority.restore(authorityStore.load());
  const port = Number(process.env.M9R_WEB_BROKER_PORT) || DEFAULT_BROKER_PORT;
  // The in-page pill: agents the owner types to, one M9R-owned connection per agent and folder.
  const pageNotes = createPageNotesStore(root);
  // A note saved from the pill lands in the same project-room memory agents read at session start.
  const sessionOwner: { current?: ReturnType<typeof createManagedProviderOwner> } = {};
  let desktopStateWriteTimer: ReturnType<typeof setTimeout> | null = null;
  let scheduleDesktopStateWrite = () => {};
  // store.colorFor is async (it may persist a new assignment), but every UI snapshot that
  // renders a color is synchronous. Cache resolved colors and backfill asynchronously; a handle's
  // color is empty for one tick the first time it's ever seen, then stable from cache after.
  const colorCache = new Map<string, string>();
  const colorFor = (handle: string): string => {
    const cached = colorCache.get(handle);
    if (cached !== undefined) return cached;
    colorCache.set(handle, "");
    void store.colorFor(handle).then((color) => {
      colorCache.set(handle, color);
      scheduleDesktopStateWrite();
    });
    return "";
  };
  const ui = createWebUiBridge({
    localCommand:command=>ownerReflex(eyes,command),
    activeDesktopTask:()=>eyes.pendingTask(),correctVideo:handle=>correctVideo(root,handle),
    activeWindow:()=>eyes.foreground.title,
    screen:()=>eyes.foreground.screen,
    elementRect: id => eyes.foreground.rect(id),
    ownerWorkMode: () => { try { return readOwnerWorkMode(root); } catch { return "working"; } },
    setOwnerWorkMode: (mode) => setOwnerWorkMode(root, mode),
    colorFor,
    modelState: () => sessionOwner.current?.modelState(),
    selectModel: (handle, selection) => sessionOwner.current
      ? sessionOwner.current.selectModel(handle, selection)
      : { ok: false as const, applies: "next-restart" as const, error: "M9R-owned provider supervisor is not ready" },
    onChange: () => scheduleDesktopStateWrite(),
    saveNote: async (text) => {
      const result = await pageNotes.append({ room: projectRoomId(projectRoot), agent: "you", text, source: "agent" });
      if (result.ok) void pushCloudNote(root, text); // best effort: also appears in the team's dashboard when this machine is connected
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    },
  });
  scheduleDesktopStateWrite = () => {
    if (desktopStateWriteTimer) return;
    // The owner pipe pushes live updates directly. Keep the disk snapshot only
    // for startup recovery, coalescing streamed token/activity changes.
    desktopStateWriteTimer = setTimeout(() => {
      desktopStateWriteTimer = null;
      // Off the event loop; a failed write leaves the pill its last good state.
      void writeDesktopPillStateAsync(root, ui.snapshot()).catch(() => undefined);
    }, 150);
    desktopStateWriteTimer.unref?.();
  };
  // Keep a local copy of the team's saved notes fresh for the agents' session prompts (no-op until `m9r cloud connect`).
  // Schedule from completion so a wake cannot overlap missed refreshes and orphan scans.
  let maintenanceTimer: NodeJS.Timeout | undefined;
  let stoppedMaintenance = false;
  async function refresh(sweep: boolean) {
    try {
      if (sweep) await killOrphanedAgentCursorOverlayHosts(nativeInputHostPath);
      if (!stoppedMaintenance) await pullCloudNotes(root);
    } finally {
      if (!stoppedMaintenance) maintenanceTimer = setTimeout(() => {
        void refresh(true).catch(() => undefined);
      }, 5 * 60_000).unref();
    }
  }
  // A real POST /web/shutdown (m9r web restart, or any owner-triggered restart) must stop this whole process, not just
  // close the HTTP socket, or the unref'd-less feed timer below keeps Node running forever with nothing left listening.
  let requestShutdown: () => Promise<void> = async () => {};
  // The stage service is built before the broker that owns the approval list, so it reads the route lazily:
  // money-gated stage clicks hold for the owner through the same pill approvals as web actions.
  const stageApprovals: { requestApproval?: (request: StageApprovalRequest) => Promise<boolean> } = {};
  const config = loadAgentsConfig(root, { cwd: projectRoot });
  const multiplayerRoster: MultiplayerRoster = {
    runId: "m9r-owner",
    agents: config.agents.map((agent) => ({
      agentId: `agent-${agent.handle}`,
      branchId: `branch-${agent.handle}`,
      provider: agent.provider,
      handle: agent.handle,
    })),
  } as const;
  const priorA2AMessages = store.snapshot().tasks.flatMap((task) => task.a2a ? [{
    messageId: task.a2a.messageId,
    agentId: task.a2a.senderAgentId,
    taskId: task.a2a.taskId,
    conversationId: task.a2a.conversationId,
    progressFingerprint: task.a2a.progressFingerprint,
    progressKind: task.a2a.progressKind,
    summary: task.a2a.summary,
    createdAt: Date.parse(task.createdAt),
  }] : []);
  const multiplayer = createMultiplayerRuntime({
    roster: multiplayerRoster,
    recipientActive: id => sessionOwner.current?.snapshot().some(agent =>
      `agent-${agent.handle}` === id && (agent.status === "working" || !!agent.activeTaskId)) ?? false,
    resolveSharedBroadcastRoot: (taskId, identity, recipient) => sharedBroadcastRoot(store.snapshot().tasks, taskId, identity, recipient),
    knownMessages: store.snapshot().tasks.flatMap((task) => task.a2a?.wireMessage ? [task.a2a.wireMessage] : []),
    initialTaskContexts: store.listMultiplayerTaskContexts(),
    persistTaskContext: (context) => store.setMultiplayerTaskContext(context),
    knownMessageReferences: store.snapshot().tasks.flatMap((task) => task.a2a ? [{
      messageId: task.a2a.messageId,
      agentId: task.a2a.senderAgentId,
      recipientAgentIds: [task.a2a.recipientAgentId],
      taskId: task.a2a.taskId,
      conversationId: task.a2a.conversationId,
      replyDepth: task.a2a.replyDepth,
    }] : []),
    priorMessages: priorA2AMessages,
    lifecycleEvents: store.lifecycleEvents,
    getTask: store.getTask,
    contextTasks: () => store.snapshot().tasks,
    workflowFinished: (workflowId) => {
      const workflow = store.listOwnerWorkflows(projectRoot, "open").find((item) => item.id === workflowId);
      if (!workflow) return true; // settled or compacted
      return ownerWorkflowSteps(workflow).every((step) => {
        const task = store.getTask(step.taskId);
        return !task || task.retiredAt || ["completed", "canceled", "failed", "paused"].includes(task.receipt?.state ?? "")
          || ["done", "failed"].includes(task.delivery?.state ?? "");
      });
    },
  });
  multiplayer.setDelivery(createMultiplayerInboxDelivery({
    store,
    agents: config.agents.map((agent) => ({ handle: agent.handle, agentId: `agent-${agent.handle}` })),
    sessionIdOf: (handle) => sessionOwner.current?.sessionIdOf(handle),
  }));
  // One broker-owned mutation fence is shared by the browser route and the
  // desktop stage service. Both dispatch real input from this process, so this
  // is the only place a shared lease can arbitrate same-target contention.
  const mutationFence = createMultiplayerDispatchFence({ store, recoverDesktop:true, isWindowGone: (identity): Promise<boolean> => taskStages.isWindowGone(identity) });
  const nativeInputHostPath = join(root, "bin", "m9r-native-input-host.exe");
  // Sweeps only exact-path helper instances whose recorded parent has exited;
  // a second broker startup cannot terminate a helper owned by a live broker.
  await killStaleAgentCursorOverlayHosts(nativeInputHostPath);
  void refresh(false).catch(() => undefined);
  const eyes = createEyesHost(nativeInputHostPath,store);
  const taskStages = createTaskDesktopStageService({ onStageProgress:ui.stageProgress, eyes, store, mutationFence, onAnnotation: ui.annotate, onCursorEmerged: (event) => ui.cursorEmerged(event), beginWindowWrite: multiplayer.beginWindowWrite,
    approvals: () => stageApprovals.requestApproval ? { requestApproval: stageApprovals.requestApproval } : undefined });
  const pillActionIo = (output: string[], errors: string[]): ApprovalIo => ({
    env: { ...process.env, M9R_SEND_AS_HUMAN: "1" },
    out: (line) => { output.push(line); },
    err: (line) => { errors.push(line); },
    // The pill's explicit Undo click confirms the already-previewed operation.
    confirm: async () => true,
  });
  const broker = await startWebBroker({ eleven, ownerKey:loadOrCreateBrokerKey(ownerKeyPath(root)), presentationRoom:(h,s)=>sessionOwner.current?.presentationRoom(h,s), canPresent:(h,s)=>sessionOwner.current?.canPresent(h,s)??false, board:()=>({...eyes.foreground.board(ui.currentAnnotations()),roles:ui.roles()}), eyes:taskStages.eyes, key, port, renderRoot: join(root, "renders"), taskStages, nativeDesktopRoute: true, agentMcpStore: store, mutationFence, multiplayerRuntime: multiplayer,
    onAgentTaskCreated: (token, taskId) => { void taskStages.primeCursor(token, taskId); },
    deliverOwnerTask: (taskId) => sessionOwner.current
      ? sessionOwner.current.deliverOwnerTask(taskId)
      : { ok: false, error: "M9R-owned provider supervisor is not ready" },
    ownerId, authority, authorityStore, modeFile: join(root, "room-mode.txt"), ownerPipePath: ownerPipePath(root), ui,
    pillActions: {
      async dismiss(taskId) {
        const count = await store.dismiss([taskId]);
        return count ? `Cleared ${count} from the overlay list.` : "Nothing to clear.";
      },
      async undo(taskId, apply) {
        const output: string[] = [], errors: string[] = [];
        const code = await runUndoTask(pillActionIo(output, errors), root, taskId, apply, true);
        const message = output.at(-1) ?? errors.at(-1);
        if (code !== 0) throw new Error(message ?? "Undo did not complete.");
        return message ?? "Undo completed.";
      },
      async reconnect(provider) {
        const output: string[] = [], errors: string[] = [];
        const code = await runReconnectProvider(pillActionIo(output, errors), provider);
        const message = output.at(-1) ?? errors.at(-1);
        if (code !== 0) throw new Error(message ?? "Provider reconnect could not start.");
        return message ?? "Provider sign-in opened.";
      },
      // Use the same first-connection claim flow for bundled agents and generic ACP providers.
      // Bundled adapters need no terminal command; Gemini uses its ACP entry point.
      async connect(provider, command, args) {
        const nativeProviders = new Set(["claude-code", "codex", "opencode"]);
        const genericProvider = provider === "gemini" && command === "gemini" && Array.isArray(args) && args.length === 1 && args[0] === "--acp";
        if (!nativeProviders.has(provider) && !genericProvider) throw new Error("Choose a supported provider: Claude Code, Codex, OpenCode, or Gemini.");
        const output: string[] = [], errors: string[] = [];
        const deps = { ...createNodeCliDeps(root, process.env), out: (line: string) => output.push(line), err: (line: string) => errors.push(line) };
        const cliArgs = ["init", "--agent-kind", provider];
        if (genericProvider) cliArgs.push("--adapter-command", command, "--adapter-args", JSON.stringify(args), "--adapter-shell");
        const parsed = parseArgs(cliArgs);
        const code = await connectOneAgent(deps, provider, parsed);
        if (code !== 0) {
          const error = errors.at(-1) ?? "M9R could not complete this connection. Check that the provider is installed, then try again.";
          if (output.some((line) => line.includes("could not verify it as active"))) {
            throw new Error("M9R could not verify this saved connection. Sign in again to the provider, then try connecting once more.");
          }
          throw new Error(error.replace(/\s*npx m9r-cli[^\n]*/g, ""));
        }
        if (output.some((line) => line.includes("a real provider authentication was observed by the server"))) return "M9R has verified this agent connection.";
        if (output.some((line) => line.includes("no provider process has authenticated yet"))) return "The M9R connection exists. Start this agent and send an M9R task to verify it is ready.";
        return "Connection approved and saved. Start this agent and send an M9R task to verify it is ready.";
      },
      async checkForUpdate() {
        const configPath = process.env.M9R_UPDATE_CONFIG?.trim() || join(root, "update-config.json");
        const config = parseUpdateConfig(JSON.parse(await readFile(configPath, "utf8")) as unknown);
        const result = await checkEngineUpdate({ currentVersion: process.env.M9R_RUNTIME_VERSION?.trim() || config.currentVersion, source: config.source });
        return JSON.stringify({ phase: result.state.phase, currentVersion: result.state.currentVersion, availableVersion: result.state.availableVersion, checkedAt: result.state.checkedAt, error: result.state.error });
      },
    },
    loopGuard: { repeat: 3, budget: 120, windowMs: 10 * 60_000 }, onShutdownRequested: () => requestShutdown() });
  stageApprovals.requestApproval = (request) => broker.requestStageApproval(request);
  // The broker already autostarts at login; piggyback the desktop pill's launch onto that same moment
  // with canonical-path checks, durable launch diagnostics and bounded startup retries.
  const stopPillStartup = smoke ? () => {} : startDesktopOverlay(root);
  if (!smoke) eyes.follow();
  const providerSessions = createManagedProviderOwner({
    initialWindow:taskStages.initialWindow,
    routine:routineDispatch(root,()=>eyes.foreground.snapshot().window,id=>store.getTask(id)?.receipt?.state==="completed",taskStages.eyes),
    clearAnnotations:ui.clearAnnotations,
    roleHeader: () => "Owner role assignments (agent to role) "+JSON.stringify(ui.roles()),
    worldHeader: intent => [earlySkill(root,intent,eyes.foreground.snapshot().window),
      "Use live UIA labels directly in m9r_computer_program when sufficient.",
      eyes.foreground.header(ui.currentAnnotations())].filter(Boolean).join("\n"),
    agents: config.agents, storeRoot: root, repoRoot: projectRoot, brokerPort: broker.port,
    store, env: managedEnvironment, synthesizeOwnerWorkflow: workflowSynthesis, runtimeBuildFingerprint, verifiedRuntimeBuildId, onEvent: (event) => ui.onSessionEvent(event),
    onProviderStart: (line) => { process.stderr.write(`${line}\n`); },
    onOwnerTaskCreated: (taskId) => { void taskStages.primeCursorForOwner(taskId); },
  });
  sessionOwner.current = providerSessions;
  ui.attachSessions(providerSessions);
  await writeDesktopPillStateAsync(root, ui.snapshot());
  // The broker is the M9R owner boundary for the desktop path. Restore every
  // configured logical provider connection as soon as the broker is alive so
  // the pill does not depend on a provider app, a provider hook, or an inbox
  // read to make the first task usable after sign-in/reboot. Each provider is
  // isolated: one missing CLI/login must not prevent the other connections or
  // the owner broker from coming up.
  if (!smoke) void providerSessions.start().then(async (startup) => {
    diagnosticChannel("m9r.dev.boot").publish(()=>{
      const states=providerSessions.snapshot();
      const sessions=["codex","claude-code"].every(provider=>states.some(s=>s.provider===provider&&s.status==="idle"
        &&!startup.failures.some(f=>f.handle===s.handle)));
      const beat=desktopPillReadiness(readPulse(desktopPillHeartbeatPath(root),"utf8"),Date.now());
      return {sessions,overlay:beat.ready,pid:beat.pid};
    });
    for (const failure of startup.failures) {
      process.stderr.write(`M9R managed provider @${failure.handle} did not start: ${failure.error}\n`);
    }
    try { await writeDesktopPillStateAsync(root, ui.snapshot()); } catch { /* the broker remains usable */ }
  }).catch((error: unknown) => {
    process.stderr.write(`M9R managed provider startup failed: ${error instanceof Error ? error.message : String(error)}\n`);
  });
  // The pill receives live state over the owner pipe. The versioned file remains
  // a one-shot startup snapshot, refreshed by actual state changes above.
  process.stdout.write(`M9R web broker listening on 127.0.0.1:${broker.port}\n`);
  process.stdout.write(`Project root: ${projectRoot}\n`);
  process.stdout.write(`Agents (${config.source === "default" ? "defaults; add agents.json to your M9R folder to change" : config.source}): ${config.agents.map((a) => `@${a.handle} (${a.provider}, ${a.folder})`).join(", ")}\n`);
  for (const problem of config.problems) process.stdout.write(`  note: ${problem}\n`);
  const blocked = apiKeyLaunchBlock(process.env, false);
  if (blocked) process.stdout.write(`  warning: agents will not start. ${blocked}\n`);
  // A separately persisted, redacted web-surface feed beside the native feed; never mutates feed.json.
  let lastWeb = "";
  const webTimer = setInterval(() => {
    const body = JSON.stringify(ui.recentWeb());
    if (body === lastWeb) return;
    lastWeb = body;
    try { writeWebActivity(root, ui.recentWeb()); } catch { /* the pill feed is optional */ }
  }, 1000);
  // One pill at a time: the desktop pill beats a heartbeat file; while it is running the in-page pill steps aside.
  const sampleHealth = createBrokerHealthSampler((sample) => process.stderr.write(`[runtime-health] ${JSON.stringify(sample)}\n`));
  const captureOverlayHang = createOverlayHangCapture(root, verifiedRuntimeBuildId);
  let presenceRead: Promise<void> | undefined;
  let presenceStopped = false;
  let lastPresenceTick = performance.now();
  let maxTimerDelayMs = 0;
  const presenceTimer = setInterval(() => {
    const tick = performance.now();
    maxTimerDelayMs = Math.max(maxTimerDelayMs, tick - lastPresenceTick - 2_000);
    lastPresenceTick = tick;
    if (presenceRead) return;
    presenceRead = readFile(desktopPillHeartbeatPath(root), "utf8").catch(() => null).then(text => {
      if (presenceStopped) return;
      ui.setDesktopPill(desktopPillRunning(text, Date.now()));
      sampleHealth(text, maxTimerDelayMs);
      captureOverlayHang(text);
      maxTimerDelayMs = 0;
    }).catch(() => { /* Presence and its diagnostics are best effort. */ })
      .finally(() => { presenceRead = undefined; });
  }, 2_000);
  // No execution-progress watchdog existed anywhere on the managed-provider path before this --
  // only receipt-transition history, which says a task entered a state, never whether it has
  // stalled since. Log-only for now (repair priority per the 2026-11-14 audit put result binding
  // first): flag, never kill, any still-open task whose receipt has not advanced in a while, so a
  // real stall is visible in broker.log instead of indistinguishable from a long legitimate turn.
  const PROGRESS_STALL_MS = 10 * 60_000;
  const reportedProgressStalls = new Map<string, string>();
  const progressWatchdog = setInterval(() => {
    try {
      const stalled = findStalledProgressTasks(store.snapshot().tasks, Date.now(), PROGRESS_STALL_MS);
      const currentIds = new Set(stalled.map((entry) => entry.taskId));
      for (const id of reportedProgressStalls.keys()) if (!currentIds.has(id)) reportedProgressStalls.delete(id);
      for (const entry of stalled) {
        // Receipt updatedAt is the diagnostic revision: repeat the warning only
        // after a receipt transition, not every minute for the same old task.
        const revision = `${entry.receiptState}:${entry.receiptUpdatedAt}`;
        if (reportedProgressStalls.get(entry.taskId) === revision) continue;
        reportedProgressStalls.set(entry.taskId, revision);
        process.stderr.write(`[progress-watchdog] task=${entry.taskId} receiptState=${entry.receiptState} staleMs=${entry.staleMs}\n`);
      }
    } catch { /* diagnostic only; must never affect broker uptime */ }
  }, 60_000);
  progressWatchdog.unref();
  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;
    stopPillStartup();
    presenceStopped = true;
    stoppedMaintenance = true;
    clearTimeout(maintenanceTimer);
    clearInterval(webTimer); clearInterval(presenceTimer); clearInterval(progressWatchdog);
    if (desktopStateWriteTimer) clearTimeout(desktopStateWriteTimer);
    desktopStateWriteTimer = null;
    ui.close(); clearDesktopPillState(root);
    // Keep the broker listener alive until stage/runtime cleanup finishes. The authenticated
    // shutdown caller uses listener closure as its signal that owned resources have drained.
    stopPromise = (async () => {
      await providerSessions.shutdown();
      eyes.close();
      await taskStages.close();
      await broker.close();
      await store.flushStageTiming();
      await store.close();
    })().catch((error: unknown) => {
      // A failed drain must leave the broker available so an authenticated retry can
      // attempt cleanup again. Keeping a rejected promise here would make every later
      // shutdown request fail without re-running the stage close operation.
      stopPromise = undefined;
      throw error;
    });
    return stopPromise;
  };
  const requestStop = (): Promise<void> => {
    const operation = stop();
    void operation.then(() => process.exit(0), (error) => {
      process.stderr.write(`M9R web broker shutdown did not complete: ${error instanceof Error ? error.message : String(error)}\n`);
    });
    return operation;
  };
  requestShutdown = requestStop;
  process.on("SIGINT", () => { void requestStop(); });
  process.on("SIGTERM", () => { void requestStop(); });
  if (smoke) {
    try {
      const response=await fetch("http://127.0.0.1:"+broker.port+"/health",{signal:AbortSignal.timeout(5000)});
      const health=await response.json();
      if (!response.ok || !health.ok || health.broker!=="alive") throw Error("Unpacked broker health failed");
      if(!process.env.M9R_DEV_BUILD_ID||health.buildId!==process.env.M9R_DEV_BUILD_ID||health.brokerPid!==process.pid)
        throw Error("Unpacked smoke build identity mismatch");
      console.log("Verified unpacked build",health.buildId);
      console.log("Unpacked /health OK",Math.round(performance.now()),"ms since Node startup");
    } finally { await stop(); }
    process.exit(0);
  }
}

// Handle stdio failures at the stream so reporting an error cannot feed it
// back into the process-level handlers through a closed stderr pipe.
let stderrFailed = false;
const safeStderrWrite = (message: string): void => {
  if (stderrFailed || process.stderr.destroyed || process.stderr.writableEnded) return;
  try { process.stderr.write(message); } catch { stderrFailed = true; }
};
process.stderr.on("error", () => { stderrFailed = true; });
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE" || error.code === "ERR_STREAM_DESTROYED" || error.code === "ERR_STREAM_WRITE_AFTER_END") return;
  safeStderrWrite(`M9R web broker stdout failed: ${error.message}\n`);
});
process.on("uncaughtException", (error) => {
  safeStderrWrite(`M9R web broker: recovered from an unexpected error: ${error instanceof Error ? error.message : String(error)}\n`);
});
process.on("unhandledRejection", (error) => {
  safeStderrWrite(`M9R web broker: recovered from an unhandled rejection: ${error instanceof Error ? error.message : String(error)}\n`);
});

main().catch((error) => {
  safeStderrWrite(`M9R web broker failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
