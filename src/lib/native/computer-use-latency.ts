import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ComputerUseTelemetry } from "./computer-use-contract";
import { redactSecrets, type StageTimingEvent } from "./inbox-core";

const revisionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const taskPattern = /^T[0-9]{1,12}$/;
export const MCP_CALL_ID_HEADER = "x-m9r-call-id";
export const isMcpCallId = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("mcp-") && revisionPattern.test(value.slice(4));

interface McpCallTrace {
  callId: string;
  taskId?: string;
  multipleTasks?: boolean;
  firstBrokerRequestAt?: string;
  credentialMs?: number;
  pipeConnectMs?: number;
  lastBrokerResponseAt?: string;
  brokerStatus?: number;
  refusalCode?: string;
  issuingCallId?: string;
  supersedingCallId?: string;
}

const mcpCalls = new AsyncLocalStorage<McpCallTrace>();
type EyesPhase = "queued"|"acquired"|"fenced"|"start"|"ready"|"submit"|"firstPoint"|"reply";
type EyesTrace = { started: number; offsets: Partial<Record<EyesPhase,number>> };
const brokerCalls = new AsyncLocalStorage<{ callId: string; operationStoreMs: number; operationStoreCalls: number; eyes?: EyesTrace }>();

// First occurrence only, including programs that split across multiple submissions.
export function eyesTiming() {
  const trace = brokerCalls.getStore()?.eyes;
  return (phase: EyesPhase) => {
    if (trace) trace.offsets[phase] ??= milliseconds(performance.now() - trace.started);
  };
}
const stamp = () => new Date().toISOString();
const milliseconds = (value: number) => Math.round(value * 100) / 100;
const revision = (value: unknown) => typeof value === "string" && revisionPattern.test(value) ? value : undefined;
const fields = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const brokerStoreOperations = new Set(["a2a", "task_state", "task_update", "claim_work", "complete_work", "release_work", "claim_workflow_evidence",
  "render", "spatial", "send", "cursor", "claim_inbox", "mark_results_shown", "result"]);

export function currentMcpCallId(): string | undefined {
  return mcpCalls.getStore()?.callId;
}

export function bindMcpTimingTask(taskId: string): string {
  const trace = mcpCalls.getStore();
  if (trace && taskPattern.test(taskId) && !trace.multipleTasks) {
    if (trace.taskId && trace.taskId !== taskId) {
      trace.multipleTasks = true;
      trace.taskId = undefined;
    } else trace.taskId = taskId;
  }
  return taskId;
}

export function markCredentialLookup(start: number): void {
  const trace = mcpCalls.getStore();
  if (trace && !trace.firstBrokerRequestAt) trace.credentialMs = milliseconds(performance.now() - start);
}

export function markMcpBrokerRequest(pipeStart?: number): void {
  const trace = mcpCalls.getStore();
  if (!trace || trace.firstBrokerRequestAt) return;
  trace.firstBrokerRequestAt = stamp();
  if (pipeStart !== undefined) trace.pipeConnectMs = milliseconds(performance.now() - pipeStart);
}

export function markMcpBrokerResponse(status?: number): void {
  const trace = mcpCalls.getStore();
  if (trace) {
    trace.lastBrokerResponseAt = stamp();
    trace.brokerStatus = status && status >= 400 && status < 600 ? status : undefined;
  }
}

export function recordMcpRefusal(code: string, issuingCallId?: string, supersedingCallId?: string): void {
  const trace = mcpCalls.getStore();
  if (trace) Object.assign(trace, { refusalCode: code, issuingCallId, supersedingCallId });
}

/**
 * A failing call's message text never enters the log, but a size alone cannot distinguish two different failures (the 2026-12
 * observe tool-error audit could not name its throw sites). The fingerprint is the first 8 hex of a SHA-256 over the message with
 * digit runs and long hex ids collapsed, so one failure keeps one fingerprint across tasks/stages and any candidate source string
 * can be matched offline by hashing it the same way.
 */
export function errorFingerprint(message: string): string {
  const normalized = message.replace(/[0-9a-f]{12,}/gi, "#").replace(/[0-9]+/g, "#").trim();
  return createHash("sha256").update(normalized).digest("hex").slice(0, 8);
}

/** Splits one MCP call into time before the broker request (bridge/schema/boundary work), the broker round trips, and time after. */
export function phaseSplit(receivedAt: string, firstRequestAt?: string, lastResponseAt?: string): { preBrokerMs?: number; brokerMs?: number; postBrokerMs?: number } {
  const received = Date.parse(receivedAt), first = firstRequestAt ? Date.parse(firstRequestAt) : NaN, last = lastResponseAt ? Date.parse(lastResponseAt) : NaN;
  if (!Number.isFinite(first) || !Number.isFinite(last)) return {};
  const ended = Date.now();
  return { preBrokerMs: Math.max(0, first - received), brokerMs: Math.max(0, last - first), postBrokerMs: Math.max(0, ended - last) };
}

function diagnostic(cause: unknown, result: CallToolResult | undefined, input: ReturnType<typeof fields>) {
  const value = fields(result?.structuredContent);
  const failure = cause ?? fields(value?.result)?.error ?? value?.error;
  const detail = fields(failure);
  const fallback = result ? "tool-error" : "handler-error";
  const code = detail?.code ?? value?.errorCode ?? value?.code ?? mcpCalls.getStore()?.brokerStatus ?? detail?.name;
  const message = detail?.message ?? (typeof failure === "string" ? failure : undefined)
    ?? value?.errorMessage ?? value?.message ?? result?.content.find(b => b.type === "text")?.text;
  const sanitize = (s: string) => redactSecrets(s.replace(/\bBearer\s+\S+/gi,"Bearer [redacted]")
    .replace(/(["']?(?:token|password|secret|api[_-]?key|authorization)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,"$1[redacted]")
    .replace(/[\u0000-\u001f\u007f]/g," "));
  let text = typeof message === "string" ? message : fallback;
  if (typeof input?.token === "string" && input.token) text = text.replaceAll(input.token,"[redacted]");
  return {
    errorCode: typeof code === "number" && Number.isFinite(code) ? code
      : typeof code === "string" && /^[\w.:-]{1,80}$/.test(code) && code !== input?.token ? sanitize(code) : fallback,
    errorMessage: sanitize(text).trim().slice(0,512) || fallback,
  };
}
function markerCounts(tool:string,steps:unknown,result?:CallToolResult){
  if(tool!=="m9r_computer_program"||!Array.isArray(steps))return {};
  const markerRequested=fields(fields(steps[0])?.followMarker)?.count;
  const bounded=(n:unknown)=>typeof n==="number"&&Number.isInteger(n)&&n>=0&&n<=64;
  if(!bounded(markerRequested))return {};
  const block=result?.content[0];
  if(block?.type==="text")try{
    const marker=fields(JSON.parse(block.text)?.timings?.marker);
    const markerSent=marker?.sent;
    const profile=fields(marker?.profile);
    const markerProfile=profile && Object.fromEntries(["frames","waitUs","readUs","mapUs","patchUs","splitFrames","savedPixels","ageSamples","ageTotalUs","maxAgeUs",
      "staleFrames","detectUs","scaled","inputUs","readyUs"]
      .filter(key=>Number.isSafeInteger(profile[key]) && Number(profile[key])>=0).map(key=>[key,profile[key]]));
    if(bounded(markerSent))return {markerRequested,markerSent,markerProfile};
  }catch{/* Failure text may be plain. Never log the raw tool response. */}
  return {markerRequested};
}
export async function traceMcpCall(tool: string, args: unknown, run: () => Promise<CallToolResult>,
  log?: (line: string) => void): Promise<CallToolResult> {
  const callId = `mcp-${randomUUID()}`;
  const receivedAt = stamp();
  const tick = performance.now();
  const input = fields(args);
  const rawRevision = input?.targetRevision ?? fields(input?.action)?.targetRevision;
  const suppliedRevision = revision(rawRevision);
  const inputAction = fields(input?.action);
  const actionKind = typeof inputAction?.kind === "string" && /^[a-z_]{1,40}$/.test(inputAction.kind) ? inputAction.kind : undefined;
  const targetMode = typeof input?.mode === "string" && ["background", "owner-preview"].includes(input.mode) ? input.mode : undefined;
  return mcpCalls.run({ callId }, async () => {
    let result: CallToolResult | undefined;
    let failure: unknown;
    try {
      result = await run();
      return result;
    } catch (cause) {
      failure = cause;
      throw cause;
    } finally {
      try {
        const trace = mcpCalls.getStore()!;
        const value = fields(result?.structuredContent);
        const action = fields(value?.result);
        const error = fields(action?.error ?? value?.error);
        const issuedRevision = revision(fields(value?.target)?.revision);
        let responseTextBytes = 0;
        let imageBlocks = 0;
        let imageBase64Bytes = 0;
        for (const block of result?.content ?? []) {
          if (block.type === "text") responseTextBytes += Buffer.byteLength(block.text, "utf8");
          if (block.type === "image") { imageBlocks++; imageBase64Bytes += block.data.length; }
        }
        const errorText = typeof value?.error === "string" ? value.error : undefined;
        const toolError = typeof error?.code === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(error.code) ? error.code : undefined;
        const refusalCode = result?.isError ? trace.refusalCode ?? (action?.dispatchStatus === "not-dispatched" ? toolError : undefined) : undefined;
        const dispatchStatus = typeof action?.dispatchStatus === "string"
          && ["dispatched", "not-dispatched", "unknown"].includes(action.dispatchStatus) ? action.dispatchStatus : undefined;
        const effectStatus = typeof action?.effectStatus === "string"
          && ["verified", "mismatch", "not-checked", "unknown"].includes(action.effectStatus) ? action.effectStatus : undefined;
        log?.(`[mcp-call] ${JSON.stringify({
          callId, tool, taskId: trace.taskId ?? null, receivedAt,
          ...(tool==="m9r_computer_program" && input?.appId==="chrome" && Array.isArray(input.steps) &&
            /^https:\/\/(?:www\.)?youtube\.com\//i.test(String(fields(input.steps[0])?.navigate)) && fields(input.steps.at(-1))?.verify ? {youtubePlan:true} : {}),
          firstBrokerRequestAt: trace.firstBrokerRequestAt ?? null, lastBrokerResponseAt: trace.lastBrokerResponseAt ?? null,
          credentialMs: trace.credentialMs, pipeConnectMs: trace.pipeConnectMs,
          respondedAt: stamp(), durationMs: milliseconds(performance.now() - tick),
          ...phaseSplit(receivedAt, trace.firstBrokerRequestAt, trace.lastBrokerResponseAt),
          outcome: !result ? "handler-error" : result.isError ? refusalCode ? "refused" : "tool-error" : "ok",
          ...(!result || (result.isError && !refusalCode) ? diagnostic(failure,result,input) : {}),
          refusalCode: refusalCode ?? null, responseTextBytes, imageBlocks, imageBase64Bytes, ...markerCounts(tool,input?.steps,result),
          ...(result?.isError && actionKind ? { actionKind } : {}), ...(result?.isError && targetMode ? { requestedMode: targetMode } : {}),
          ...(result?.isError && errorText ? { errorFingerprint: errorFingerprint(errorText) } : {}),
          ...(dispatchStatus ? { dispatchStatus } : {}), ...(effectStatus ? { effectStatus } : {}),
          issuedRevision: issuedRevision ?? null, suppliedRevision: suppliedRevision ?? null,
          ...(rawRevision !== undefined && !suppliedRevision ? { suppliedRevisionFormat: "invalid" } : {}),
          ...(refusalCode && trace.issuingCallId ? { issuingCallId: trace.issuingCallId } : {}),
          ...(refusalCode && trace.supersedingCallId ? { supersedingCallId: trace.supersedingCallId } : {}),
          ...(trace.multipleTasks ? { multipleTasks: true } : {}),
        })}`);
      } catch { /* Recording telemetry must never change the tool outcome. */ }
    }
  });
}

export function currentStageCallId(): string | undefined {
  return brokerCalls.getStore()?.callId ?? currentMcpCallId();
}

export function correlateStageTiming<T extends StageTimingEvent>(event: T, callId = currentStageCallId()): T {
  if (!callId) return event;
  return { ...event, operationId: event.operationId ?? callId, detail: [`callId=${callId}`, event.detail].filter(Boolean).join(";") };
}

export function observeBrokerOperationStore(durationMs: number): void {
  const trace = brokerCalls.getStore();
  if (!trace) return;
  trace.operationStoreMs += durationMs;
  trace.operationStoreCalls++;
}

export function createBrokerCallMonitor() {
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  let sampleStarted = 0;
  return {
    start() { sampleStarted = performance.now(); histogram.enable(); },
    stop() { histogram.disable(); },
    async run<T>(callId: unknown, route: string, body: unknown, operation: () => T | Promise<T>): Promise<T> {
      if (!isMcpCallId(callId)) return operation();
      const request = fields(body);
      const taskId = route === "/web/mcp/eyes" ? request?.id : request?.taskId;
      const operationName = route === "/web/mcp/store"
        ? (typeof request?.action === "string" && brokerStoreOperations.has(request.action) ? request.action : "unknown")
        : undefined;
      const receivedAt = stamp();
      const started = performance.now();
      const eyes = route === "/web/mcp/eyes" ? { started, offsets: {} } : undefined;
      const trace = { callId, operationStoreMs: 0, operationStoreCalls: 0, eyes };
      let outcome: "ok" | "error" = "error";
      let status: number | undefined;
      let diagnosticCode: string | undefined;
      try {
        const result = await brokerCalls.run(trace, operation);
        const response = fields(result);
        if (response?.ok === true || fields(response?.body)?.ok === true) outcome = "ok";
        if (typeof response?.status === "number") status = response.status;
        if (operationName && typeof response?.diagnosticCode === "string") diagnosticCode = response.diagnosticCode;
        return result;
      } finally {
        try {
          const now = performance.now();
          const eventLoopWindowMs = now - sampleStarted;
          const eventLoopDelay = histogram.count ? { sampleCount: histogram.count, p95Ms: milliseconds(histogram.percentile(95) / 1e6),
            maxMs: milliseconds(histogram.max / 1e6) } : null;
          process.stderr.write(`[broker-call] ${JSON.stringify({ callId, route,
            operation: operationName, status, diagnosticCode,
            eyesOffsetsMs: eyes?.offsets,
            taskId: typeof taskId === "string" && taskPattern.test(taskId) ? taskId : null,
            receivedAt, handledAt: stamp(), durationMs: milliseconds(now - started), outcome,
            operationStoreMs: milliseconds(trace.operationStoreMs), operationStoreCalls: trace.operationStoreCalls,
            eventLoopWindowMs: milliseconds(eventLoopWindowMs), eventLoopDelay,
          })}\n`);
          if (eventLoopWindowMs >= 30_000) { histogram.reset(); sampleStarted = now; }
        } catch { /* Timing output does not affect the broker response. */ }
      }
    },
  };
}

/** Engineering budgets, not timeouts: crossing one must never replay input. */
export const COMPUTER_USE_LATENCY_BUDGET_MS = Object.freeze({ observationMs: 2_000, routingMs: 25, actionMs: 2_000, verificationMs: 25, totalMs: 5_000 });
type Phase = keyof typeof COMPUTER_USE_LATENCY_BUDGET_MS;
const samples: { timingsMs: Partial<Record<Phase, number>>; exceeded: Phase[]; priorReceiptFound: boolean }[] = [];

/** Process-local and bounded. No target, app, text, provider or user identifiers. */
export function recordComputerUseLatency(telemetry: ComputerUseTelemetry): void {
  const timingsMs: Partial<Record<Phase, number>> = {};
  const exceeded: Phase[] = [];
  for (const phase of Object.keys(COMPUTER_USE_LATENCY_BUDGET_MS) as Phase[]) {
    const value = telemetry.timingsMs[phase];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    timingsMs[phase] = value;
    if (value > COMPUTER_USE_LATENCY_BUDGET_MS[phase]) exceeded.push(phase);
  }
  samples.push({ timingsMs, exceeded, priorReceiptFound: telemetry.priorReceiptFound });
  if (samples.length > 256) samples.shift();
}

/** Internal diagnostics only; never registered as an agent tool. */
export function computerUseLatencySnapshot() {
  return samples.map((sample) => ({ ...sample, timingsMs: { ...sample.timingsMs }, exceeded: [...sample.exceeded] }));
}

export interface ComputerUseLatencyPhaseSummary {
  count: number;
  avgMs: number;
  maxMs: number;
  budgetMs: number;
  exceededCount: number;
}

export interface ComputerUseLatencySummary {
  sampleCount: number;
  phases: Partial<Record<Phase, ComputerUseLatencyPhaseSummary>>;
}

/** Aggregated, bounded, process-local. Safe to print or export as a benchmark baseline. */
export function computerUseLatencySummary(): ComputerUseLatencySummary {
  const phases: Partial<Record<Phase, ComputerUseLatencyPhaseSummary>> = {};
  for (const phase of Object.keys(COMPUTER_USE_LATENCY_BUDGET_MS) as Phase[]) {
    const values = samples.map((sample) => sample.timingsMs[phase]).filter((value): value is number => typeof value === "number");
    if (values.length === 0) continue;
    const sum = values.reduce((total, value) => total + value, 0);
    phases[phase] = {
      count: values.length,
      avgMs: Math.round((sum / values.length) * 100) / 100,
      maxMs: Math.max(...values),
      budgetMs: COMPUTER_USE_LATENCY_BUDGET_MS[phase],
      exceededCount: samples.filter((sample) => sample.exceeded.includes(phase)).length,
    };
  }
  return { sampleCount: samples.length, phases };
}
