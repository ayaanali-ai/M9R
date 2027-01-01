import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import {traceTurn} from "./latency-telemetry";
import {
  startLiveSession,
  type LiveEvent,
  type LiveProcess,
  type LiveSession,
} from "./live-session-core";
import {
  CodexAppServerAdapter,
  classifyCodexAppServerFailure,
  type CodexAppServerAdapterOptions,
} from "../bridge/codex-app-server-adapter";
import type { AgentServerHandle, AgentSessionHandle, InteractiveProviderEvent } from "../bridge/interactive-provider-adapter";
import type { ProviderAssignment } from "../mission/mission-provider-adapter";
import { createOpenCodeAcpRuntime, type OpenCodeLiveRuntime, type OpenCodeLiveRuntimeOptions } from "./web-opencode-acp";
import type {
  ManagedProviderConnection,
  ManagedProviderCapabilities,
  ManagedProviderConnectionProfile,
  ManagedProviderConnectionSnapshot,
  ManagedProviderContinuation,
  ManagedProviderEvent,
  ManagedProviderModelApply,
  ManagedProviderReady,
  ManagedProviderReadiness,
  ManagedProviderStatus,
  ManagedProviderTask,
} from "./managed-provider-contract";
import {
  validateProviderModelCatalog,
  validateProviderModelSelection,
  type ProviderModelSelection,
} from "./provider-model-core";
import { redactSecrets } from "./inbox-core";
import { classifyProviderFailure } from "./provider-health";
import { AcpStdioProviderAdapter } from "../bridge/acp-stdio-adapter";

interface AsyncEventQueue<T> extends AsyncIterable<T> {
  push(value: T): void;
  end(): void;
}

function createAsyncEventQueue<T>(): AsyncEventQueue<T> {
  const values: T[] = [];
  const waiters: ((result: IteratorResult<T>) => void)[] = [];
  let ended = false;
  return {
    push(value) {
      if (ended) return;
      const waiter = waiters.shift();
      if (waiter) waiter({ done: false, value });
      else values.push(value);
    },
    end() {
      if (ended) return;
      ended = true;
      while (waiters.length) waiters.shift()!({ done: true, value: undefined });
    },
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<T>> {
          if (values.length) return Promise.resolve({ done: false, value: values.shift()! });
          if (ended) return Promise.resolve({ done: true, value: undefined });
          return new Promise((resolve) => waiters.push(resolve));
        },
      };
    },
  };
}

function assertProvider(profile: ManagedProviderConnectionProfile, provider: string): void {
  if (profile.provider !== provider) throw new Error(`managed provider adapter ${provider} cannot own ${profile.provider}`);
}

const MAX_CODEX_WORKER_DIAGNOSTIC_CHARS = 1_200;

function boundedWorkerDiagnostic(value: string): string {
  const clean = redactSecrets(value).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  if (!clean) return "";
  return clean.length > MAX_CODEX_WORKER_DIAGNOSTIC_CHARS
    ? `${clean.slice(0, MAX_CODEX_WORKER_DIAGNOSTIC_CHARS - 15)} [truncated]`
    : clean;
}

function providerDiagnostic(text: string): string {
  const compact = text.trim().replace(/\s+/g, " ");
  return compact ? `: ${compact.slice(-1_024)}` : "";
}

function publicSnapshot(input: {
  profile: ManagedProviderConnectionProfile;
  status: ManagedProviderStatus;
  generation: number;
  activeTaskId?: string;
  doing?: string;
}): ManagedProviderConnectionSnapshot {
  return {
    connectionId: input.profile.connectionId,
    handle: input.profile.handle,
    provider: input.profile.provider,
    cwd: input.profile.cwd,
    status: input.status,
    generation: input.generation,
    ...(input.activeTaskId ? { activeTaskId: input.activeTaskId } : {}),
    ...(input.doing ? { doing: input.doing } : {}),
  };
}

abstract class ManagedProviderConnectionBase implements ManagedProviderConnection {
  readonly profile: ManagedProviderConnectionProfile;
  protected statusValue: ManagedProviderStatus = "stopped";
  protected generationValue = 0;
  protected activeTaskId?: string;
  protected doingValue = "Stopped";
  protected paused = false;
  protected draining = false;
  protected stopping = false;
  protected providerSessionRef?: string;
  protected activeDone?: Promise<void>;
  private resolveActiveDone?: () => void;

  constructor(profile: ManagedProviderConnectionProfile) {
    this.profile = profile;
  }

  protected beginStart(): number {
    if (this.activeTaskId) throw new Error(`@${this.profile.handle} cannot start while task ${this.activeTaskId} is active`);
    this.generationValue += 1;
    // A new provider process is always cold. M9R continuity lives in its
    // durable task context, never in a provider-owned conversation/thread ID.
    this.providerSessionRef = undefined;
    this.statusValue = "starting";
    this.doingValue = "Starting";
    this.paused = false;
    this.draining = false;
    this.stopping = false;
    return this.generationValue;
  }

  protected requireTask(task: ManagedProviderTask): void {
    if (this.paused) throw new Error(`@${this.profile.handle} is paused`);
    if (this.draining || this.stopping) throw new Error(`@${this.profile.handle} is draining`);
    if (task.generation !== this.generationValue) throw new Error("managed provider task runtime generation is stale");
    if (task.connectionId !== this.profile.connectionId || task.handle !== this.profile.handle || task.provider !== this.profile.provider || task.cwd !== this.profile.cwd) {
      throw new Error("managed provider task does not match its selected connection");
    }
    if (!task.taskId.trim() || !task.prompt.trim()) throw new Error("managed provider task must include an ID and prompt");
    if (this.activeTaskId && this.activeTaskId !== task.taskId) throw new Error(`@${this.profile.handle} is already handling task ${this.activeTaskId}`);
  }

  protected beginTask(taskId: string): void {
    if (this.activeTaskId && this.activeTaskId !== taskId) throw new Error(`@${this.profile.handle} is already handling task ${this.activeTaskId}`);
    this.activeTaskId = taskId;
    this.activeDone = new Promise((resolve) => { this.resolveActiveDone = resolve; });
    this.statusValue = "working";
    this.doingValue = "Working";
  }

  protected finishTask(): void {
    this.activeTaskId = undefined;
    this.resolveActiveDone?.();
    this.resolveActiveDone = undefined;
    this.activeDone = undefined;
  }

  protected ready(doing = "Ready"): ManagedProviderReady {
    this.statusValue = "ready";
    this.doingValue = doing;
    return {
      connectionId: this.profile.connectionId,
      generation: this.generationValue,
    };
  }

  protected fail(doing: string): void {
    this.statusValue = "failed";
    this.doingValue = doing;
  }

  protected stopped(doing = "Stopped by you"): void {
    this.generationValue += 1;
    this.statusValue = "stopped";
    this.doingValue = doing;
    this.stopping = true;
    this.paused = false;
    this.draining = false;
    this.finishTask();
  }

  status(): ManagedProviderConnectionSnapshot {
    return publicSnapshot({
      profile: this.profile,
      status: this.statusValue,
      generation: this.generationValue,
      activeTaskId: this.activeTaskId,
      doing: this.doingValue,
    });
  }

  readiness(): ManagedProviderReadiness {
    if (this.generationValue < 1) return { healthy: false, detail: "provider connection has not started" };
    if (this.stopping || this.statusValue === "stopped" || this.statusValue === "failed" || this.statusValue === "draining") {
      return { healthy: false, detail: `provider connection is ${this.statusValue}` };
    }
    if (this.statusValue !== "ready" && this.statusValue !== "working" && this.statusValue !== "paused") {
      return { healthy: false, detail: `provider connection is ${this.statusValue}` };
    }
    return { healthy: true };
  }

  capabilities(): ManagedProviderCapabilities {
    return {
      connectionId: this.profile.connectionId,
      provider: this.profile.provider,
      generation: this.generationValue,
      models: null,
      currentModel: null,
      currentEffort: null,
    };
  }

  async applyModelSelection(selection: ProviderModelSelection): Promise<ManagedProviderModelApply> {
    return {
      ok: false,
      applies: "next-restart",
      error: "this provider connection does not expose live model configuration",
    };
  }

  async pause(): Promise<void> {
    // pause() used to require the caller to interrupt() an active turn first
    // and only then call pause(), an implicit two-step protocol every caller
    // had to know; a caller that just called pause() to suspend work got
    // rejected instead. interrupt() is the same operation every subclass
    // already implements for exactly this purpose, so do it here.
    if (this.activeTaskId) await this.interrupt(this.activeTaskId);
    if (this.statusValue === "stopped") throw new Error(`@${this.profile.handle} is stopped`);
    this.paused = true;
    this.statusValue = "paused";
    this.doingValue = "Paused";
  }

  async resume(): Promise<void> {
    if (!this.paused) return;
    this.paused = false;
    this.statusValue = "ready";
    this.doingValue = "Ready";
  }

  async drain(): Promise<void> {
    if (this.statusValue === "stopped") return;
    this.draining = true;
    this.statusValue = "draining";
    this.doingValue = "Draining";
    if (this.activeDone) await this.activeDone;
  }

  continuation(): ManagedProviderContinuation | undefined {
    return undefined;
  }

  abstract start(continuation?: ManagedProviderContinuation): Promise<ManagedProviderReady>;
  abstract send(task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent>;
  abstract interrupt(taskId: string): Promise<void>;
  abstract cancel(taskId: string): Promise<void>;
  abstract stop(): Promise<void>;
}

export interface ClaudeManagedProviderConnectionOptions {
  desktop?: boolean;
  profile: ManagedProviderConnectionProfile;
  mcpConfigPath: string;
  command?: string;
  diagnostic?: (kind: "stderr" | "exit", details?: { text?: string; exitCode?: number | null }) => void;
  environment?: Record<string, string | undefined>;
  allowApiKey?: boolean;
  profileMode?: "web-only" | "hands";
  appendSystemPrompt?: string;
  model?: string;
  effort?: string;
  allowedTools?: string[];
  spawn?: (command: string, args: string[], cwd: string) => LiveProcess;
}

function defaultClaudeSpawn(command: string, args: string[], cwd: string): LiveProcess {
  const child: ChildProcess = nodeSpawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stdin?.on("error", () => undefined);
  return child as unknown as LiveProcess;
}

class ClaudeManagedProviderConnection extends ManagedProviderConnectionBase {
  get osPid(){return this.live?.osPid;}
  private readonly options: ClaudeManagedProviderConnectionOptions;
  private live?: LiveSession;
  private startup?: Promise<ManagedProviderReady>;
  private queue?: AsyncEventQueue<ManagedProviderEvent>;
  private interruptedTask?: string;
  private availableModels: ManagedProviderCapabilities["models"] = null;
  private selectedModel?: string;
  private selectedEffort?: string;

  constructor(options: ClaudeManagedProviderConnectionOptions) {
    super(options.profile);
    assertProvider(options.profile, "claude-code");
    this.options = options;
    if(options.desktop&&!options.model&&!options.profile.model){
      this.selectedModel="haiku";
      this.selectedEffort=options.effort??options.profile.effort??"low";
    }
  }

  // Initialize can resolve while the CLI is still connecting its MCP workers.
  private async checkMcp(live:LiveSession,catalog:Record<string,unknown>[]){
    for(const delay of [0,500,1000,2000,4000,8000]){
      if(delay)await new Promise<void>(resolve=>setTimeout(resolve,delay).unref());
      if(this.live!==live||this.stopping||live.state().status==="exited")return;
      const status=await live.control({subtype:"mcp_status"},5000);
      const servers=Array.isArray(status.mcpServers)?status.mcpServers:[];
      const server=servers.find(s=>s?.name==="m9r");
      if(server?.status==="connected"||server?.status==="failed"||delay===8000){
        const model=this.selectedModel??this.options.model??this.profile.model??"default";
        const available=this.availableModels?.some(m=>m.id===model)===true;
        const resolved=catalog.find(m=>m.value===model)?.resolvedModel;
        traceTurn("claude-mcp-warm",undefined,undefined,{effort:this.selectedEffort??this.options.effort??this.profile.effort??null,model:typeof resolved==="string"?resolved:model,ready:available&&server?.status==="connected",schemas:server?.tools?.length??null});
        return;
      }
    }
  }
  private async loadModelCatalog(live: LiveSession, attempt = 1): Promise<void> {
    try {
      const response = await live.control({ subtype: "initialize" }, 60_000);
      const raw = Array.isArray(response.models) ? response.models as Array<Record<string, unknown>> : [];
      if(this.live!==live)return;
      if(this.options.desktop&&this.selectedModel==="haiku"&&!this.options.model&&!this.profile.model&&!raw.some(m=>m.value==="haiku")&&raw.some(m=>m.value==="sonnet")){
        await live.control({subtype:"set_model",model:"sonnet"},5000);
        if(this.live!==live)return;
        this.selectedModel="sonnet";
      }
      this.availableModels = validateProviderModelCatalog(raw.map((model) => ({
        id: model.value,
        label: model.displayName,
        description: model.description,
        efforts: Array.isArray(model.supportedEffortLevels)
          ? (model.supportedEffortLevels as unknown[]).filter((level): level is string => typeof level === "string")
            .map((level) => ({ id: level, label: level === "xhigh" ? "Extra high" : level.charAt(0).toUpperCase() + level.slice(1) }))
          : null,
       })));
      if(this.options.environment?.M9R_SESSION_ID?.startsWith("m9r-owner-"))
        void this.checkMcp(live,raw).catch(()=>traceTurn("claude-mcp-unknown"));
    } catch {
      // A CLI that cannot report its catalog stays "catalog unavailable"; nothing is guessed.
      this.availableModels = null;
      if (attempt < 2 && this.live === live && live.state().status !== "exited") {
        const retry = setTimeout(() => {
          if (this.live === live && live.state().status !== "exited") void this.loadModelCatalog(live, attempt + 1);
        }, 15_000);
        (retry as { unref?: () => void }).unref?.();
      }
    }
  }

  capabilities(): ManagedProviderCapabilities {
    return {
      connectionId: this.profile.connectionId,
      provider: this.profile.provider,
      generation: this.generationValue,
      models: this.availableModels,
      // Claude runs its "default" model when launched without --model.
      currentModel: this.selectedModel ?? this.options.model ?? this.profile.model ?? (this.availableModels ? "default" : null),
      currentEffort: this.selectedEffort ?? this.options.effort ?? this.profile.effort ?? null,
    };
  }

  async applyModelSelection(selection: ProviderModelSelection): Promise<ManagedProviderModelApply> {
    const validation = validateProviderModelSelection(this.capabilities(), selection);
    if (!validation.ok) return { ok: false, applies: "next-restart", error: validation.reason };
    const { model, effort } = validation.selection;
    const live = this.live;
    if (effort) this.selectedEffort = effort;
    if (!model) {
      return effort
        ? { ok: true, applies: "next-restart", detail: "Claude takes a new effort level when its process next starts." }
        : { ok: false, applies: "next-restart", error: "No model or effort was selected." };
    }
    if (!live || live.state().status === "exited") {
      this.selectedModel = model;
      return { ok: true, applies: "next-restart", detail: "Claude is not running; the model applies when it next starts." };
    }
    try {
      await live.control({ subtype: "set_model", model });
      this.selectedModel = model;
      return effort
        ? { ok: true, applies: "next-turn", detail: "Model changed now; the effort level applies when Claude next starts." }
        : { ok: true, applies: "next-turn" };
    } catch (error) {
      return { ok: false, applies: "next-restart", error: error instanceof Error ? error.message : String(error) };
    }
  }

  readiness(): ManagedProviderReadiness {
    const base = super.readiness();
    if (!base.healthy) return base;
    try {
      if (!this.live || this.live.state().status === "exited") {
        return { healthy: false, detail: "Claude provider process is no longer live" };
      }
    } catch {
      return { healthy: false, detail: "Claude provider liveness could not be confirmed" };
    }
    return { healthy: true };
  }

  async start(_continuation?: ManagedProviderContinuation): Promise<ManagedProviderReady> {
    if (this.live && this.live.state().status !== "exited" && (this.statusValue === "ready" || this.statusValue === "working")) return this.ready();
    if (this.startup) return this.startup;
    const previous = this.live;
    this.live = undefined;
    const generation = this.beginStart();
    // Fence the previous generation before its exit callback can run. A
    // failed-but-live transport must be reaped before a replacement starts.
    previous?.stop();
    let resolveReady!: (ready: ManagedProviderReady) => void;
    let rejectReady!: (error: Error) => void;
    let settled = false;
    let readyEstablished = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      this.fail(error instanceof Error ? error.message : String(error));
      rejectReady(error instanceof Error ? error : new Error(String(error)));
    };
    const promise = new Promise<ManagedProviderReady>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    this.startup = promise;
    let stderrTail = "";
    const launch = (): void => {
      stderrTail = "";
      const live = startLiveSession({
        config: {
          cwd: this.profile.cwd,
          profile: this.options.profileMode ?? "web-only",
          partialMessages:true,
          mcpConfigPath: this.options.mcpConfigPath,
          command: this.options.command,
          model: this.selectedModel ?? this.options.model ?? this.profile.model,
          effort: this.selectedEffort ?? this.options.effort ?? this.profile.effort,
          allowedTools: this.options.allowedTools,
          appendSystemPrompt: this.options.appendSystemPrompt,
        },
        spawn: this.options.spawn ?? defaultClaudeSpawn,
        env: this.options.environment,
        allowApiKey: this.options.allowApiKey,
        onStderr: (text) => {
          const clean = redactSecrets(text);
          stderrTail = `${stderrTail}${clean}`.slice(-4_096);
          this.options.diagnostic?.("stderr", { text: clean });
        },
        onEvent: (event: LiveEvent) => {
          if (generation !== this.generationValue || this.stopping) return;
          if (event.kind === "init") {
            readyEstablished = true;
            this.providerSessionRef = event.sessionId;
            if (!settled) {
              settled = true;
              resolveReady(this.ready());
            } else if (!this.activeTaskId) this.ready();
            return;
          }
          if(event.kind==="tool" || (event.kind==="text" && event.delta))
            traceTurn(event.kind==="tool"?"claude-tool":"claude-text-delta",this.activeTaskId??undefined);
          if (event.kind === "tool") this.queue?.push({ kind: "tool", name: event.name, summary: event.summary });
          else if (event.kind === "text") {
            if(!event.delta || this.activeTaskId?.startsWith("conversation-"))this.queue?.push(event);
          }
          else if (event.kind === "result") {
            // Claude's stream-json process initializes on the first user
            // message. An eager M9R-owned process is therefore live before
            // its init event; only an error before the first task is a startup
            // failure.
            if (!readyEstablished && !this.activeTaskId && event.isError) {
              const detail = event.text.trim() || stderrTail.trim() || "Claude reported a startup failure";
              const error = new Error(`Claude startup failed: ${detail.slice(0, 1_024)}`);
              if (!settled) fail(error);
              else this.fail(error.message);
              this.live?.stop();
              return;
            }
            if (event.sessionId) this.providerSessionRef = event.sessionId;
            this.queue?.push({ kind: "result", text: event.text, isError: event.isError,
              usage: event.usage ?? null, providerReportedCostUsd: event.reportedCostUsd ?? null });
            const interrupted = this.interruptedTask === this.activeTaskId;
            if (interrupted) this.interruptedTask = undefined;
            this.finishTask();
            if (interrupted) this.ready("Paused; waiting for the owner's next instruction");
            else if (event.isError) this.fail("Claude reported a provider failure");
            else if (!this.draining) this.ready();
            this.queue?.push({ kind: "status", status: this.statusValue, doing: this.doingValue });
            this.queue?.end();
          }
        },
        onExit: (code) => {
          if (generation !== this.generationValue) return;
          this.options.diagnostic?.("exit", { exitCode: code });
          this.live = undefined;
          if (!readyEstablished && !this.activeTaskId) {
            fail(new Error(`Claude exited before readiness (exit ${code ?? "unknown"})${providerDiagnostic(stderrTail)}`));
          }
          if (this.activeTaskId && this.interruptedTask === this.activeTaskId) {
            this.interruptedTask = undefined;
            this.finishTask();
            this.ready("Paused; waiting for the owner's next instruction");
            this.queue?.push({ kind: "status", status: this.statusValue, doing: this.doingValue });
            this.queue?.end();
          } else if (this.activeTaskId) {
            this.queue?.push({ kind: "error", error: `Claude exited with code ${code ?? "unknown"}`, retryable: true });
            this.finishTask();
            this.queue?.end();
          }
          if (readyEstablished && !this.stopping && !this.draining) this.fail(`Claude exited with code ${code ?? "unknown"}`);
        },
      });
      this.live = live;
      if (live.state().status === "exited") {
        fail(new Error(`Claude exited before readiness${providerDiagnostic(stderrTail)}`));
        return;
      }
      void this.loadModelCatalog(live);
      // The stream-json protocol does not emit `system/init` until the first
      // real user turn. Resolve the owner startup at the process boundary so
      // eager boot can launch Claude without deadlocking every connection for
      // a fake initialization timeout. The first task supplies the turn that
      // completes provider initialization and authentication.
      if (!settled) {
        settled = true;
        resolveReady(this.ready("Ready (Claude managed process; first turn initializes provider)"));
      }
    };
    try { launch(); } catch (error) { fail(error); }
    try {
      return await promise;
    } finally {
      if (this.startup === promise) this.startup = undefined;
    }
  }

  async *send(task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
    this.requireTask(task);
    if (!this.live || this.live.state().status === "exited") throw new Error("Claude provider connection is not ready");
    const queue = createAsyncEventQueue<ManagedProviderEvent>();
    this.queue = queue;
    this.beginTask(task.taskId);
    queue.push({ kind: "status", status: "working", doing: "Working" });
    try {
      if (this.live.state().status === "working") this.live.interrupt(task.prompt,task.image);
      else this.live.send(task.prompt,task.image);
      traceTurn("claude-stdin",task.taskId,undefined,{model:this.selectedModel??this.options.model??this.profile.model??null,
        effort:this.selectedEffort??this.options.effort??this.profile.effort??null});
      queue.push({ kind: "accepted" });
    } catch (error) {
      queue.push({ kind: "error", error: error instanceof Error ? error.message : String(error), retryable: true });
      this.finishTask();
      this.fail("Could not send task");
      queue.end();
    }
    yield* queue;
    if (this.queue === queue) this.queue = undefined;
  }

  async interrupt(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId || !this.live) return;
    // Claude multiplexes one untagged result stream. A write to stdin alone
    // cannot release it to the successor — the old result would end that turn.
    const done = this.activeDone;
    this.interruptedTask = taskId;
    const timer = setTimeout(() => {
      if (done === this.activeDone && this.activeTaskId === taskId)
        void this.stop("Interrupted turn did not drain").catch(() => this.fail("Claude could not stop"));
    }, 2000);
    try {
      this.live.interruptCurrentTurn();
      await done;
    } catch (error) {
      this.interruptedTask = undefined;
      throw error;
    } finally {
      clearTimeout(timer);
      if (this.interruptedTask === taskId) this.interruptedTask = undefined;
    }
  }

  async cancel(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId) return;
    await this.stop("Task canceled");
  }

  async stop(doing = "Stopped by you"): Promise<void> {
    const queue = this.queue;
    if (queue) {
      queue.push({ kind: "error", error: doing, retryable: true });
      queue.end();
    }
    const live = this.live;
    this.live = undefined;
    this.stopped(doing);
    live?.stop();
  }
}

export function createClaudeManagedProviderConnection(options: ClaudeManagedProviderConnectionOptions): ManagedProviderConnection {
  return new ClaudeManagedProviderConnection(options);
}

export interface CodexWorkerProcess {
  stdout: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  stderr?: { on(event: "data", listener: (chunk: Buffer | string) => void): unknown };
  on(event: "exit", listener: (code: number | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  kill(): unknown;
}

export interface CodexManagedProviderConnectionOptions {
  profile: ManagedProviderConnectionProfile;
  command: string;
  environment: Record<string, string | undefined>;
  buildArgs(input: { task: ManagedProviderTask; continuation?: ManagedProviderContinuation }): string[];
  spawnWorker: (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => CodexWorkerProcess;
}

function parseCodexLine(line: string): Array<{ kind: "thread"; id: string } | { kind: "say"; text: string } | { kind: "tool"; name: string } | { kind: "done" }> {
  let event: { type?: string; thread_id?: string; item?: Record<string, unknown> };
  try { event = JSON.parse(line); } catch { return []; }
  if (event.type === "thread.started" && typeof event.thread_id === "string") return [{ kind: "thread", id: event.thread_id }];
  if (event.type === "turn.completed") return [{ kind: "done" }];
  const item = event.item ?? {};
  if (event.type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") return [{ kind: "say", text: item.text }];
  if (event.type === "item.started") {
    const tool = /m9r_[a-z_]+/.exec(JSON.stringify(item))?.[0];
    if (tool) return [{ kind: "tool", name: tool }];
  }
  return [];
}

class CodexManagedProviderConnection extends ManagedProviderConnectionBase {
  private readonly options: CodexManagedProviderConnectionOptions;
  private worker?: CodexWorkerProcess;
  private queue?: AsyncEventQueue<ManagedProviderEvent>;
  private interruptedTask?: string;

  constructor(options: CodexManagedProviderConnectionOptions) {
    super(options.profile);
    assertProvider(options.profile, "codex");
    this.options = options;
  }

  async start(_continuation?: ManagedProviderContinuation): Promise<ManagedProviderReady> {
    if (this.statusValue === "ready" || this.statusValue === "working") return this.ready();
    this.beginStart();
    return this.ready("Ready (Codex worker starts cold per turn)");
  }

  async *send(task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
    this.requireTask(task);
    if (this.worker) throw new Error("Codex provider connection already has a worker");
    const generation = this.generationValue;
    const queue = createAsyncEventQueue<ManagedProviderEvent>();
    this.queue = queue;
    this.beginTask(task.taskId);
    queue.push({ kind: "status", status: "working", doing: "Working" });
    let answer = "";
    let terminal = false;
    try {
      const child = this.options.spawnWorker(this.options.command, this.options.buildArgs({ task }), { cwd: this.profile.cwd, env: this.options.environment });
      this.worker = child;
      let buffer = "";
      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        // Keep only a bounded, redacted diagnostic. The worker's stdout is
        // protocol data; stderr is the only place the app-server can explain
        // a non-zero exit, so dropping it made exit code 1 impossible to
        // diagnose after the process was reaped.
        if (stderr.length >= MAX_CODEX_WORKER_DIAGNOSTIC_CHARS * 2) return;
        stderr += chunk.toString();
      });
      child.stdout.on("data", (chunk) => {
        if (generation !== this.generationValue) return;
        buffer += chunk.toString();
        let at: number;
        while ((at = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          for (const event of parseCodexLine(line)) {
            if (event.kind === "thread") this.providerSessionRef = event.id;
            else if (event.kind === "say") { answer = event.text; queue.push({ kind: "text", text: event.text }); }
            else if (event.kind === "tool") queue.push({ kind: "tool", name: event.name });
            else if (event.kind === "done") void event;
          }
        }
      });
      child.on("exit", (code) => {
        if (terminal || generation !== this.generationValue) return;
        terminal = true;
        this.worker = undefined;
        const interrupted = this.interruptedTask === task.taskId;
        if (interrupted) this.interruptedTask = undefined;
        if (interrupted) {
          this.finishTask();
          this.ready("Paused; waiting for the owner's next instruction");
          queue.push({ kind: "status", status: this.statusValue, doing: this.doingValue });
          queue.end();
          return;
        }
        if (code === 0) {
          queue.push({ kind: "result", text: answer, isError: false });
          this.finishTask();
          if (!this.draining) this.ready("Ready (Codex worker starts cold per turn)");
          queue.push({ kind: "status", status: this.statusValue, doing: this.doingValue });
        } else {
          const diagnostic = boundedWorkerDiagnostic(stderr);
          const reason = `Codex worker exited with code ${code ?? "unknown"}${diagnostic ? `: ${diagnostic}` : ""}`;
          queue.push({ kind: "error", error: reason, retryable: true });
          this.finishTask();
          this.fail(diagnostic ? `Codex worker failed: ${diagnostic}` : "Codex worker failed");
        }
        queue.end();
      });
      child.on("error", (error) => {
        if (terminal || generation !== this.generationValue) return;
        terminal = true;
        this.worker = undefined;
        queue.push({ kind: "error", error: error.message, retryable: true });
        this.finishTask();
        this.fail("Could not start Codex worker");
        queue.end();
      });
      // The worker receives its prompt as process arguments. Once spawn has
      // returned and the listeners are attached, the owner has a concrete
      // transport handoff receipt; later process failure is execution failure,
      // not an invitation to replay the task.
      queue.push({ kind: "accepted" });
    } catch (error) {
      queue.push({ kind: "error", error: error instanceof Error ? error.message : String(error), retryable: true });
      this.finishTask();
      this.fail("Could not start Codex worker");
      queue.end();
    }
    yield* queue;
    if (this.queue === queue) this.queue = undefined;
  }

  async interrupt(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId || !this.worker) return;
    this.interruptedTask = taskId;
    this.worker.kill();
  }

  async cancel(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId) return;
    await this.stop("Task canceled");
  }

  async stop(doing = "Stopped by you"): Promise<void> {
    const queue = this.queue;
    if (queue) {
      queue.push({ kind: "error", error: doing, retryable: true });
      queue.end();
    }
    const worker = this.worker;
    this.worker = undefined;
    this.stopped(doing);
    worker?.kill();
  }
}

export function createCodexManagedProviderConnection(options: CodexManagedProviderConnectionOptions): ManagedProviderConnection {
  return new CodexManagedProviderConnection(options);
}

/**
 * Persistent M9R-owned Codex app-server connection. The live transport and its
 * conversation stay together across turns. A replacement process creates a
 * new conversation and receives M9R context; saved vendor sessions are never
 * discovered or resumed.
 */
export interface CodexAppServerManagedProviderConnectionOptions {
  desktop?: boolean;
  profile: ManagedProviderConnectionProfile;
  command: string;
  /** Complete app-server argv, including the `app-server` subcommand. */
  args?: readonly string[];
  shell?: boolean;
  environment: Record<string, string | undefined>;
  missionId: string;
  promptPrefix: string;
  deniedFilePatterns?: string[];
  adapterFactory?: (options: CodexAppServerAdapterOptions) => CodexAppServerAdapter;
}

function managedCodexAssignment(options: CodexAppServerManagedProviderConnectionOptions): ProviderAssignment {
  return {
    missionId: options.missionId,
    dispatchKey: `m9r-${options.profile.connectionId}`,
    goal: `Work for @${options.profile.handle} through M9R's managed desktop route.`,
    executionConstraints: { profile: "web-only" },
    model: options.profile.model ?? null,
    effort: options.profile.effort ?? null,
    deniedFilePatterns: options.deniedFilePatterns ?? [],
  };
}


class CodexAppServerManagedProviderConnection extends ManagedProviderConnectionBase {
  get osPid(){return this.server?.osPid;}
  private readonly options: CodexAppServerManagedProviderConnectionOptions;
  private adapter?: CodexAppServerAdapter;
  private server?: AgentServerHandle;
  private session?: AgentSessionHandle;
  private startup?: Promise<ManagedProviderReady>;
  private cancelledTask?: string;
  private interruptedTask?: string;

  constructor(options: CodexAppServerManagedProviderConnectionOptions) {
    super(options.profile);
    assertProvider(options.profile, "codex");
    this.options = options;
  }

  readiness(): ManagedProviderReadiness {
    const base = super.readiness();
    if (!base.healthy) return base;
    try {
      if (!this.adapter || !this.server || !this.session) {
        return { healthy: false, detail: "Codex app-server connection has no live server/session binding" };
      }
      const health = this.adapter.getServerHealth(this.server);
      return health.state === "alive"
        ? { healthy: true }
        : { healthy: false, detail: health.detail || "Codex app-server process is not alive" };
    } catch {
      return { healthy: false, detail: "Codex app-server liveness could not be confirmed" };
    }
  }

  capabilities(): ManagedProviderCapabilities {
    const models = validateProviderModelCatalog(this.session?.availableModels ?? null);
    return {
      connectionId: this.profile.connectionId,
      provider: this.profile.provider,
      generation: this.generationValue,
      models,
      currentModel: this.session?.model ?? null,
      currentEffort: this.session?.effort ?? null,
    };
  }

  async applyModelSelection(selection: ProviderModelSelection): Promise<ManagedProviderModelApply> {
    const adapter = this.adapter;
    const session = this.session;
    const capabilities = this.capabilities();
    const validation = validateProviderModelSelection(capabilities, selection);
    if (!validation.ok) return { ok: false, applies: "next-restart", error: validation.reason };
    if (!adapter || !session) return { ok: false, applies: "next-restart", error: "Codex app-server connection is not live" };
    try {
      await adapter.configureSession({ session, model: validation.selection.model ?? null, effort: validation.selection.effort ?? null });
      return { ok: true, applies: "next-turn" };
    } catch (error) {
      return { ok: false, applies: "next-restart", error: error instanceof Error ? error.message : String(error) };
    }
  }

  private assignment(): ProviderAssignment {
    return managedCodexAssignment(this.options);
  }

  private createAdapter(): CodexAppServerAdapter {
    const resolved: CodexAppServerAdapterOptions = {
      desktop:this.options.desktop,
      id: `m9r-codex-${this.profile.connectionId}`,
      command: this.options.command,
      args: this.options.args ?? ["app-server"],
      shell: this.options.shell ?? false,
      env: this.options.environment as NodeJS.ProcessEnv,
      developerInstructions: this.options.promptPrefix,
      sandbox: "read-only",
      approvalPolicy: "on-request",
    };
    return this.options.adapterFactory?.(resolved) ?? new CodexAppServerAdapter(resolved);
  }

  private async closeRuntime(): Promise<void> {
    const adapter = this.adapter;
    const server = this.server;
    this.adapter = undefined;
    this.server = undefined;
    this.session = undefined;
    if (adapter && server) await adapter.shutdown(server).catch(() => undefined);
  }

  async start(_continuation?: ManagedProviderContinuation): Promise<ManagedProviderReady> {
    const existingServer = this.server;
    if (this.adapter && existingServer && this.session
      && this.adapter.getServerHealth(existingServer).state === "alive"
      && (this.statusValue === "ready" || this.statusValue === "working")) {
      return this.ready("Ready (Codex app-server connection)");
    }
    if (this.startup) return this.startup;
    await this.closeRuntime();
    const generation = this.beginStart();
    const adapter = this.createAdapter();
    const assignment = this.assignment();
    const promise = (async () => {
      const server = await adapter.launchServer({
        assignment,
        environment: { workingDirectory: this.profile.cwd, kind: "shared" },
      });
      try {
        await adapter.initialize(server);
        const warming=this.options.environment?.M9R_SESSION_ID?.startsWith("m9r-owner-")
          ?adapter.warmMcp?.(server).catch(()=>0):undefined;
        if (generation !== this.generationValue || this.stopping) throw new Error("Codex app-server connection was stopped while starting");
        const session = await adapter.createSession({ server, assignment, executionId: this.profile.connectionId });
        if (generation !== this.generationValue || this.stopping) throw new Error("Codex app-server connection was stopped while starting");
        this.adapter = adapter;
        this.server = server;
        this.session = session;
        if(warming)void warming.then(schemas=>{
          if(this.session!==session||this.stopping)return;
          const available=session.availableModels?.some(m=>m.id===session.model)===true;
          traceTurn("codex-mcp-warm",undefined,undefined,{model:session.model,effort:session.effort,schemas,ready:available&&schemas>0});
        }).catch(()=>traceTurn("codex-mcp-unknown"));
        this.providerSessionRef = session.providerSessionRef ?? undefined;
        return this.ready("Ready (Codex app-server, cold process)");
      } catch (error) {
        await adapter.shutdown(server).catch(() => undefined);
        throw error;
      }
    })().catch((error: unknown) => {
      this.fail(error instanceof Error ? classifyCodexAppServerFailure(error.message) : classifyCodexAppServerFailure(String(error)));
      throw error instanceof Error ? error : new Error(String(error));
    });
    this.startup = promise;
    try {
      return await promise;
    } finally {
      if (this.startup === promise) this.startup = undefined;
    }
  }

  async *send(task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
    this.requireTask(task);
    const adapter = this.adapter;
    const session = this.session;
    const health = adapter && this.server ? adapter.getServerHealth(this.server) : undefined;
    if (!adapter || !session || !this.server || health?.state !== "alive") {
      const reason = health?.detail || "Codex app-server connection is not ready";
      // A server can exit between turns without having an active queue to
      // receive a provider.failed event. Marking the logical connection
      // failed here lets the supervisor relaunch it on the next dispatch
      // instead of leaving a permanently-ready, dead runtime behind.
      this.fail(reason);
      throw new Error(reason);
    }
    const generation = this.generationValue;
    this.beginTask(task.taskId);
    this.cancelledTask = undefined;
    yield { kind: "status", status: "working", doing: "Working" };
    let answer = "";
    let completed = false;
    let failure: string | undefined;
    try {
      const iterator = adapter.prompt({ session, text: task.prompt, ...(task.image?{image:task.image}:{}),
        onSubmitted:fields=>traceTurn("codex-turn-start",task.taskId,undefined,fields) })[Symbol.asyncIterator]();
      const first = iterator.next();
      yield { kind: "accepted" };
      let next = await first;
      while (!next.done) {
        if (generation !== this.generationValue || this.stopping) return;
        const event: InteractiveProviderEvent = next.value;
        if (event.type === "provider.reply_text" && typeof event.payload.text === "string") {
          answer += event.payload.text;
          traceTurn("codex-text-delta",task.taskId);
          yield { kind: "text", text: event.payload.text, delta: true };
        } else if (event.type === "provider.activity") {
          // The app server emits item/started for ordinary text and reasoning too.
          const speech = event.payload.activityKind === "agentMessage.started" || event.payload.activityKind === "reasoning.started";
          if(event.payload.activityKind==="mcpToolCall.started")traceTurn("codex-tool",task.taskId);
          const name = typeof event.payload.summary === "string"
            ? event.payload.summary
            : typeof event.payload.activityKind === "string" ? event.payload.activityKind : "Codex activity";
          if (!speech) yield { kind: "tool", name, summary: typeof event.payload.status === "string" ? event.payload.status : undefined };
        } else if (event.type === "provider.failed") {
          failure = typeof event.payload.reason === "string" ? event.payload.reason : "Codex app-server reported a provider failure";
        } else if (event.type === "provider.completed") {
          completed = true;
        }
        next = await iterator.next();
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (this.interruptedTask === task.taskId) {
      this.interruptedTask = undefined;
      this.cancelledTask = undefined;
      this.finishTask();
      this.ready("Paused; waiting for the owner's next instruction");
      yield { kind: "status", status: this.statusValue, doing: this.doingValue };
      return;
    }
    if (this.cancelledTask === task.taskId) failure = "Task canceled";
    if (failure || !completed) {
      this.finishTask();
      const classified = classifyCodexAppServerFailure(failure ?? "Codex app-server ended the turn without a completion event");
      this.fail(classified);
      yield { kind: "error", error: classified, retryable: true };
      return;
    }
    this.finishTask();
    if (!this.draining) this.ready("Ready (Codex app-server connection)");
    else {
      this.statusValue = "draining";
      this.doingValue = "Draining";
    }
    yield { kind: "result", text: answer.trim(), isError: false };
    yield { kind: "status", status: this.statusValue, doing: this.doingValue };
  }

  async interrupt(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId || !this.adapter || !this.session) return;
    this.interruptedTask = taskId;
    try {
      await this.adapter.cancelTurn({ session: this.session });
    } catch (error) {
      this.interruptedTask = undefined;
      throw error;
    }
  }

  async cancel(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId || !this.adapter || !this.session) return;
    this.cancelledTask = taskId;
    await this.adapter.cancelTurn({ session: this.session });
  }

  async stop(doing = "Stopped by you"): Promise<void> {
    this.cancelledTask = undefined;
    this.stopped(doing);
    await this.closeRuntime();
  }
}

export function createCodexAppServerManagedProviderConnection(options: CodexAppServerManagedProviderConnectionOptions): ManagedProviderConnection {
  return new CodexAppServerManagedProviderConnection(options);
}

export interface OpenCodeManagedProviderConnectionOptions {
  profile: ManagedProviderConnectionProfile;
  exe: string;
  environment: Record<string, string | undefined>;
  missionId: string;
  model?: string;
  runtimeFactory?: (options: OpenCodeLiveRuntimeOptions) => OpenCodeLiveRuntime;
}

class OpenCodeManagedProviderConnection extends ManagedProviderConnectionBase {
  get osPid(){return this.runtime?.osPid;}
  private readonly options: OpenCodeManagedProviderConnectionOptions;
  private runtime?: OpenCodeLiveRuntime;
  private startup?: Promise<ManagedProviderReady>;
  private cancelledTask?: string;
  private interruptedTask?: string;
  private availableModels: ManagedProviderCapabilities["models"] = null;

  constructor(options: OpenCodeManagedProviderConnectionOptions) {
    super(options.profile);
    assertProvider(options.profile, "opencode");
    this.options = options;
  }

  readiness(): ManagedProviderReadiness {
    const base = super.readiness();
    if (!base.healthy) return base;
    try {
      if (!this.runtime || this.runtime.alive?.() === false) {
        return { healthy: false, detail: "OpenCode ACP runtime is no longer live" };
      }
    } catch {
      return { healthy: false, detail: "OpenCode ACP liveness could not be confirmed" };
    }
    return { healthy: true };
  }

  capabilities(): ManagedProviderCapabilities {
    return {
      connectionId: this.profile.connectionId,
      provider: this.profile.provider,
      generation: this.generationValue,
      models: this.availableModels,
      // ACP exposes the available catalog and accepts configuration updates,
      // but this runtime does not report the model actually used by a turn.
      currentModel: null,
      currentEffort: null,
    };
  }

  async applyModelSelection(selection: ProviderModelSelection): Promise<ManagedProviderModelApply> {
    const runtime = this.runtime;
    const validation = validateProviderModelSelection(this.capabilities(), selection);
    if (!validation.ok) return { ok: false, applies: "next-restart", error: validation.reason };
    if (!runtime?.configureModel) return { ok: false, applies: "next-restart", error: "OpenCode ACP does not expose live model configuration" };
    try {
      await runtime.configureModel(validation.selection.model ?? null, validation.selection.effort ?? null);
      return { ok: true, applies: "next-turn" };
    } catch (error) {
      return { ok: false, applies: "next-restart", error: error instanceof Error ? error.message : String(error) };
    }
  }

  async start(_continuation?: ManagedProviderContinuation): Promise<ManagedProviderReady> {
    if (this.runtime && this.runtime.alive?.() !== false && (this.statusValue === "ready" || this.statusValue === "working")) return this.ready();
    if (this.startup) return this.startup;
    const previous = this.runtime;
    this.runtime = undefined;
    const generation = this.beginStart();
    previous?.close();
    const runtimeFactory = this.options.runtimeFactory ?? createOpenCodeAcpRuntime;
    const promise = (async () => {
      const runtime = runtimeFactory({
        exe: this.options.exe,
        cwd: this.profile.cwd,
        env: this.options.environment,
        handle: this.profile.handle,
        missionId: this.options.missionId,
        model: this.options.model ?? this.profile.model,
        effort: this.profile.effort,
      });
      this.runtime = runtime;
      const ready = await runtime.ready();
      if (generation !== this.generationValue || this.stopping) {
        runtime.close();
        throw new Error("OpenCode provider connection was stopped while starting");
      }
      this.providerSessionRef = ready.sessionId;
      this.availableModels = validateProviderModelCatalog(ready.availableModels ?? null);
      return this.ready("Ready (OpenCode ACP, cold process)");
    })().catch((error: unknown) => {
      const classified = classifyProviderFailure("OpenCode", AcpStdioProviderAdapter.failure(error));
      this.fail(classified.message);
      throw new Error(classified.message, {cause:error});
    });
    this.startup = promise;
    try {
      return await promise;
    } finally {
      if (this.startup === promise) this.startup = undefined;
    }
  }

  async *send(task: ManagedProviderTask): AsyncIterable<ManagedProviderEvent> {
    this.requireTask(task);
    if (!this.runtime || this.runtime.alive?.() === false) throw new Error("OpenCode provider connection is not ready");
    const runtime = this.runtime;
    this.beginTask(task.taskId);
    this.cancelledTask = undefined;
    yield { kind: "status", status: "working", doing: "Working" };
    let answer = "";
    let completed = false;
    let failure: string | undefined;
    try {
      let notifySubmitted!: () => void;
      const submitted = new Promise<"submitted">((resolve) => { notifySubmitted = () => resolve("submitted"); });
      const response = runtime.prompt(task.prompt, { onRequestSubmitted: notifySubmitted });
      const iterator = response[Symbol.asyncIterator]();
      const first = iterator.next();
      const initial = await Promise.race([submitted, first]);
      if (initial === "submitted") yield { kind: "submitted" };
      let next = initial === "submitted" ? await first : initial;
      let accepted = false;
      while (!next.done) {
        const event = next.value;
        if (!accepted && ["provider.accepted", "provider.tool_call", "provider.reply_text", "provider.activity", "provider.completed"].includes(event.type)) {
          accepted = true;
          yield { kind: "accepted" };
        }
        if (event.type === "provider.reply_text" && typeof event.payload.text === "string") {
          answer += event.payload.text;
          yield { kind: "text", text: event.payload.text, delta: true };
        } else if (event.type === "provider.activity" || event.type === "provider.tool_call") {
          const name = typeof event.payload.summary === "string" ? event.payload.summary : typeof event.payload.activityKind === "string" ? event.payload.activityKind : "OpenCode activity";
          yield { kind: "tool", name };
        } else if (event.type === "provider.failed") {
          failure = typeof event.payload.reason === "string" ? event.payload.reason : "OpenCode reported a provider failure";
        } else if (event.type === "provider.completed") {
          completed = true;
        }
        next = await iterator.next();
      }
    } catch (error) {
      failure = AcpStdioProviderAdapter.failure(error);
    }
    if (this.interruptedTask === task.taskId) {
      this.interruptedTask = undefined;
      this.cancelledTask = undefined;
      this.finishTask();
      this.ready("Paused; waiting for the owner's next instruction");
      yield { kind: "status", status: this.statusValue, doing: this.doingValue };
      return;
    }
    if (this.cancelledTask === task.taskId) failure = "Task canceled";
    if (failure || !completed) {
      const classified = classifyProviderFailure("OpenCode", failure ?? "ended the turn without a completion event");
      this.finishTask();
      this.fail(classified.message);
      yield { kind: "error", error: classified.message, retryable: classified.retryable };
      return;
    }
    this.finishTask();
    if (!this.draining) this.ready("Ready (OpenCode ACP connection)");
    else {
      this.statusValue = "draining";
      this.doingValue = "Draining";
    }
    yield { kind: "result", text: answer.trim(), isError: false };
    yield { kind: "status", status: "ready", doing: "Ready (OpenCode ACP connection)" };
  }

  async interrupt(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId || !this.runtime) return;
    this.interruptedTask = taskId;
    try {
      await this.runtime.cancelTurn();
    } catch (error) {
      this.interruptedTask = undefined;
      throw error;
    }
  }

  async cancel(taskId: string): Promise<void> {
    if (this.activeTaskId !== taskId || !this.runtime) return;
    this.cancelledTask = taskId;
    await this.runtime.cancelTurn();
  }

  async stop(doing = "Stopped by you"): Promise<void> {
    const runtime = this.runtime;
    this.runtime = undefined;
    this.stopped(doing);
    runtime?.close();
  }
}

export function createOpenCodeManagedProviderConnection(options: OpenCodeManagedProviderConnectionOptions): ManagedProviderConnection {
  return new OpenCodeManagedProviderConnection(options);
}
