import * as vm from "node:vm";
import { performance } from "node:perf_hooks";

/**
 * Broker-owned program execution for computer-use plans.
 *
 * The program never receives a process, filesystem, network, or native handle.
 * It can only call the two capability-scoped functions supplied by the broker:
 * observe() and act(). Every call is therefore re-authorized by the normal M9R
 * identity, target, lease, and operation-receipt path.
 */
export interface ComputerUseProgramApi {
  observe(input: Record<string, unknown>): Promise<unknown>;
  act(input: Record<string, unknown>, deadline: { signal: AbortSignal; expiresAt: number }): Promise<unknown>;
  sleep(ms: number): Promise<void>;
  actionCanContinue?(result: unknown): boolean;
}

export interface ComputerUseProgramInput {
  code: string;
  timeoutMs?: number;
  maxCalls?: number;
}

export interface ComputerUseProgramResult {
  value: unknown;
  calls: number;
  elapsedMs: number;
}

const MAX_PROGRAM_LENGTH = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_CALLS = 128;
const MAX_MAX_CALLS = 512;

function boundedInteger(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`Program value must be an integer from 1 to ${max}.`);
  }
  return value;
}

function serializable(value: unknown): unknown {
  try {
    const encoded = JSON.stringify(value);
    if (encoded === undefined || encoded.length > 2 * 1024 * 1024) throw new Error("Program result is not serializable or is too large.");
    return JSON.parse(encoded) as unknown;
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Program result is not serializable.");
  }
}

export async function runComputerUseProgram(input: ComputerUseProgramInput, api: ComputerUseProgramApi): Promise<ComputerUseProgramResult> {
  if (typeof input.code !== "string" || input.code.trim().length === 0) throw new Error("Program code is required.");
  if (input.code.length > MAX_PROGRAM_LENGTH) throw new Error(`Program code exceeds the ${MAX_PROGRAM_LENGTH}-character limit.`);
  const timeoutMs = boundedInteger(input.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxCalls = boundedInteger(input.maxCalls, DEFAULT_MAX_CALLS, MAX_MAX_CALLS);
  let calls = 0;
  let closed = false;
  let pendingDesktop = 0;
  let capabilityFailure: { error: unknown } | undefined;
  // Provider-authored programs can accidentally start multiple desktop
  // capabilities at once (for example Promise.all([m9r.act(...),
  // m9r.act(...)] )). A computer-use program is a stateful sequence: the
  // second operation must not race the first against the same UI and stale
  // revision. Preserve call order at the capability boundary. Independent
  // read-only work inside the host remains concurrent where explicitly used.
  let capabilityTail: Promise<void> = Promise.resolve();
  const started = performance.now();
  const controller = new AbortController();
  const deadline = { signal: controller.signal, expiresAt: Date.now() + timeoutMs };
  const expire = () => {
    closed = true;
    const error = new Error(`Program timed out after ${timeoutMs}ms.`);
    controller.abort(error);
    return error;
  };
  const count = () => {
    // Once the host has given up waiting and returned a timeout to its
    // caller, the script's own async IIFE keeps running underneath (vm's
    // `timeout` option only bounds synchronous execution, not awaited work;
    // Promise.race below never cancels the losing promise). Refusing every
    // further capability call here is what actually stops it from sending
    // more desktop input or re-resolving stage revisions after its caller
    // has moved on to recovery.
    if (performance.now() - started >= timeoutMs) throw new Error(`Program timed out after ${timeoutMs}ms; no further m9r calls are honored.`);
    if (closed) throw new Error("Program has finished; no further m9r calls are honored.");
    calls += 1;
    if (calls > maxCalls) throw new Error(`Program call budget exceeded (${maxCalls}).`);
  };
  const enqueueCapability = <T>(work: () => Promise<T>, desktop = true): Promise<T> => {
    try { count(); }
    catch (error) {
      if (!closed) {
        capabilityFailure ??= { error };
        closed = true;
      }
      const refused = Promise.reject<T>(error);
      void refused.catch(() => {});
      return refused;
    }
    if (desktop) pendingDesktop++;
    const result = capabilityTail.then(async () => {
      // Let an already-settled program body close the queue before a
      // fire-and-forget call can reach the desktop.
      await new Promise<void>(resolve => setImmediate(resolve));
      if (closed) throw new Error("Program has finished; queued m9r calls are not honored.");
      if (performance.now() - started >= timeoutMs) throw expire();
      return work();
    }).then(value => {
      if (desktop) pendingDesktop--;
      return value;
    }, error => {
      if (desktop) pendingDesktop--;
      if (!closed) {
        capabilityFailure = { error };
        closed = true;
      }
      throw error;
    });
    capabilityTail = result.then(() => undefined, () => undefined);
    return result;
  };
  const exposed = Object.freeze({
    observe: (value: Record<string, unknown>) => enqueueCapability(() => api.observe(value)),
    act: (value: Record<string, unknown>) => enqueueCapability(async () => {
      const result = await api.act(value, deadline);
      // Return the receipt to the awaiting branch for inspection, while
      // closing both queued and future capabilities before any more input.
      if (api.actionCanContinue?.(result) === false && !closed) {
        capabilityFailure = { error: new Error("An action did not confirm safe continuation. The program was closed. Inspect its receipt.") };
        closed = true;
      }
      return result;
    }),
    sleep: (ms: number) => enqueueCapability(async () => {
      if (!Number.isSafeInteger(ms) || ms < 0 || ms > 10_000) throw new Error("Program sleep must be an integer from 0 to 10000.");
      await new Promise<void>((resolve) => setTimeout(resolve, ms));
    }, false),
  });
  const sandbox: Record<string, unknown> = {
    m9r: exposed,
    // Explicitly shadow ambient Node globals. The capability object above is
    // the only supported way to touch the computer.
    process: undefined,
    require: undefined,
    module: undefined,
    exports: undefined,
    Buffer: undefined,
    fetch: undefined,
    WebAssembly: undefined,
    console: Object.freeze({ log() {}, warn() {}, error() {} }),
  };
  vm.createContext(sandbox, { name: "m9r-computer-program" });
  const script = new vm.Script(`(async () => {\n${input.code}\n})()`, { filename: "m9r-program" });
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  // The script's own IIFE rejection is handled below (or, on a timeout,
  // never awaited at all) -- give it an immediate catch so an eventual
  // rejection from the still-running script never surfaces as an unhandled
  // promise rejection in this process.
  let value: unknown;
  try {
    // Synchronous VM failure must also close capabilities; an async branch may
    // already have scheduled work before runInContext throws.
    const promise = (script.runInContext(sandbox, { timeout: timeoutMs }) as Promise<unknown>)
      .then(async (result) => {
        closed = true;
        if (pendingDesktop > 0) {
          // Drain the in-flight call so its receipt and evidence can settle.
          // Closing first prevents queued calls from reaching the desktop.
          await capabilityTail;
          if (!capabilityFailure) throw new Error("The program exited with unfinished m9r calls. Inspect any action receipts before sending new input.");
        }
        if (capabilityFailure) throw capabilityFailure.error;
        return result;
      }, async (error) => {
        closed = true;
        await capabilityTail;
        throw capabilityFailure ? capabilityFailure.error : error;
      });
    promise.catch(() => {});
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(expire()),
        Math.max(0, timeoutMs - (performance.now() - started)));
    });
    value = await Promise.race([promise, timeoutPromise]);
  } catch (error) {
    // A rejection from the sandboxed script carries an Error constructed in
    // the vm context's own realm, so `error instanceof Error` is false for
    // it in this (host) realm -- duck-type the message instead of losing it
    // to a generic fallback.
    const message = error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : "The program threw a non-Error value.";
    throw new Error(message);
  } finally {
    closed = true;
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
  }
  return { value: serializable(value), calls, elapsedMs: Math.max(0, performance.now() - started) };
}

export const COMPUTER_USE_PROGRAM_LIMITS = Object.freeze({
  maxProgramLength: MAX_PROGRAM_LENGTH,
  defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
  maxTimeoutMs: MAX_TIMEOUT_MS,
  defaultMaxCalls: DEFAULT_MAX_CALLS,
  maxMaxCalls: MAX_MAX_CALLS,
});

export const CALCULATOR_MULTIPLY_RECIPE = "calculator-multiply-v1";
export type CalculatorMultiplyRecipe = { id: typeof CALCULATOR_MULTIPLY_RECIPE; left: number; right: number };

export function ownerRequestedCalculatorRecipe(goal: string, recipe: CalculatorMultiplyRecipe): boolean {
  const match = /^\s*(?:@[\w-]+[\s,:]*)*(?:please\s+)?run recipe calculator-multiply-v1 (?:for )?([1-9]\d{0,4})\s*[x×*]\s*([1-9]\d?)[.!\s]*$/i.exec(goal);
  return match !== null && Number(match[1]) === recipe.left && Number(match[2]) === recipe.right;
}

/** The v1 recipe starts from the prepared Calculator display and never resets it. */
export function calculatorMultiplyProgram(taskId: string, recipe: CalculatorMultiplyRecipe): ComputerUseProgramInput {
  const { left, right } = recipe;
  if (!/^T[0-9]{1,12}$/.test(taskId) || recipe.id !== CALCULATOR_MULTIPLY_RECIPE
    || !Number.isSafeInteger(left) || left < 1 || left > 99_999 || !Number.isSafeInteger(right) || right < 1 || right > 99) {
    throw new Error("The Calculator recipe inputs are invalid.");
  }
  const digitLabels = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
  const rightDigits = String(right);
  const display = (value: number) => `Display is ${value}`;
  const steps = [
    { button: "Multiply by", expected: `Expression is ${left} ×` },
    ...[...rightDigits].map((digit, index) => ({ button: digitLabels[Number(digit)], expected: display(Number(rightDigits.slice(0, index + 1))) })),
    { button: "Equals", expected: display(left * right) },
  ];
  return { maxCalls: 24, timeoutMs: 40_000, code: `
    const observe = () => m9r.observe({ target: "app-window", mode: "background", representation: "structured" });
    const steps = ${JSON.stringify(steps)};
    const prefix = ${JSON.stringify(`${taskId}:${CALCULATOR_MULTIPLY_RECIPE}:${left}:${right}`)};
    const normalize = (label) => String(label || "").replace(/(\\d),(?=\\d)/g, "$1").trim();
    const controls = (item) => item.observation?.controls || [];
    const isCalculator = (item) => item.observation?.structure?.status === "complete"
      && /^(?:calculator|calc(?:\\.exe)?)$/i.test(item.observation.structure.appName || "");
    const hasEffect = (item, expected) => controls(item).filter((entry) => /^text$/i.test(entry.role || "")
      && normalize(entry.label) === expected).length === 1;
    const matchingButtons = (item, button) => controls(item).filter((entry) => entry.label === button && /^button$/i.test(entry.role || "")
      && entry.enabled !== false && (entry.actions || []).some((action) => /^(?:invoke|click|press)$/i.test(action)));
    let state = await observe();
    const targetId = state.target.targetId;
    const windowRef = state.observation?.structure?.windowRef;
    const sameWindow = (item) => windowRef && item.target.targetId === targetId && item.observation?.structure?.windowRef === windowRef;
    let completedSteps = 0;
    const stop = (reason, receipt) => ({ recipe: ${JSON.stringify(CALCULATOR_MULTIPLY_RECIPE)}, status: "stopped", completedSteps, reason, receipt: receipt || null });
    if (!isCalculator(state) || !sameWindow(state) || !hasEffect(state, ${JSON.stringify(display(left))})
      || controls(state).some((entry) => /^Expression is\\s+\\S/.test(normalize(entry.label)))
      || steps.some(({ button }) => matchingButtons(state, button).length !== 1)) {
      return stop("Prepare the exact background Calculator with the requested left operand and no pending calculation. The required controls must be visible and unique.");
    }
    for (const { button, expected } of steps) {
      const matches = matchingButtons(state, button);
      if (!isCalculator(state) || matches.length !== 1 || !sameWindow(state)) return stop("The Calculator target or control changed.");
      const outcome = await m9r.act({ kind: "click", operationId: prefix + ":" + completedSteps,
        targetId, targetRevision: state.target.revision,
        locator: { kind: "element", ref: matches[0].ref, snapshotId: state.target.revision } });
      if (outcome.result.dispatchStatus !== "dispatched" || !outcome.target || !outcome.observation) {
        return stop("The action was not confirmed with a fresh observation. Inspect the receipt before any further input.", outcome.result);
      }
      state = outcome;
      for (let probe = 0; probe < 2 && !hasEffect(state, expected); probe++) {
        await m9r.sleep(75);
        state = await observe();
      }
      if (!isCalculator(state) || !sameWindow(state) || !hasEffect(state, expected)) {
        return stop("The expected Calculator read-back did not appear. Inspect it before proceeding.", outcome.result);
      }
      completedSteps++;
    }
    return { recipe: ${JSON.stringify(CALCULATOR_MULTIPLY_RECIPE)}, status: "verified", completedSteps,
      result: ${left * right}, targetId, revision: state.target.revision };
  ` };
}
