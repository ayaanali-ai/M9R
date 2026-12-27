/**
 * Request/response transport for actions owned by the local OS user.
 * Windows uses a named pipe; POSIX uses a mode-0600 Unix socket.
 * Reaching the pipe is not owner authorization: the broker separately validates
 * the protected owner credential for owner mutations and session tokens for agents.
 */
import { chmodSync, existsSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { currentMcpCallId, markMcpBrokerRequest, markMcpBrokerResponse } from "./computer-use-latency";

const MAX_FRAME_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export interface OwnerPipeRequest {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  /** Protected local owner credential. Agent routes continue to use session tokens. */
  ownerKey?: string;
  callId?: string;
}

export interface OwnerPipeOptions {
  path: string;
  handle(request: OwnerPipeRequest): unknown | Promise<unknown>;
  requestTimeoutMs?(request: OwnerPipeRequest): number;
  /** Optional long-lived push subscription. Return a disposer when the request is accepted. */
  subscribe?(request: OwnerPipeRequest, send: (value: unknown) => void): (() => void) | null;
}

/** Local owner pipe server with an explicit way to release persistent clients during broker shutdown. */
export interface OwnerPipeServer extends Server {
  closeClients(): void;
}

function writeJson(socket: Socket, value: unknown): void {
  const encoded = JSON.stringify(value);
  socket.write(`${Buffer.byteLength(encoded, "utf8") <= MAX_RESPONSE_BYTES ? encoded : JSON.stringify({ ok: false, error: "owner pipe response is too large; verify the operation before replay" })}\n`);
}

export async function startOwnerPipe(options: OwnerPipeOptions): Promise<OwnerPipeServer> {
  if (process.platform !== "win32" && existsSync(options.path)) rmSync(options.path, { force: true });
  const clients = new Set<Socket>();
  const server = createServer((socket) => {
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
    let buffer = "";
    let finished = false;
    let dispatched = false;
    let unsubscribe: (() => void) | null = null;
    let requestGeneration = 0;
    let requestTimer: NodeJS.Timeout | null = null;
    socket.on("error", () => undefined);
    socket.on("close", () => {
      finished = true;
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = null;
      unsubscribe?.();
      unsubscribe = null;
    });
    const finish = (generation: number, value: unknown) => {
      if (finished || !dispatched || generation !== requestGeneration) return;
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = null;
      writeJson(socket, value);
      if (!unsubscribe) {
        dispatched = false;
        dispatchNext();
      }
    };
    const dispatchNext = () => {
      if (finished || dispatched) return;
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      const frame = buffer.slice(0, newline);
      buffer = "";
      dispatched = true;
      const generation = ++requestGeneration;
      try {
        const parsed = JSON.parse(frame) as OwnerPipeRequest;
        if (!parsed || (parsed.method !== "GET" && parsed.method !== "POST") || typeof parsed.path !== "string" || !parsed.path.startsWith("/web/")) {
          finish(generation, { ok: false, error: "invalid owner pipe request" });
          return;
        }
        const send = (value: unknown) => writeJson(socket, value);
        const dispose = options.subscribe?.(parsed, send) ?? null;
        if (dispose) {
          unsubscribe = dispose;
          dispatched = true;
          socket.setTimeout(0);
          return;
        }
        requestTimer = setTimeout(() => finish(generation, { ok: false, error: "owner pipe request timed out; verify the operation before replay" }),
          Math.min(70_000, Math.max(2_000, options.requestTimeoutMs?.(parsed) ?? 2_000)));
        Promise.resolve(options.handle(parsed)).then(
          (value) => finish(generation, value),
          () => finish(generation, { ok: false, error: "owner pipe request failed; verify the operation before replay" }),
        );
      } catch {
        finish(generation, { ok: false, error: "invalid owner pipe JSON" });
      }
    };
    socket.on("data", (chunk) => {
      if (finished || unsubscribe) return;
      // Requests on one connection are serial. Discard pipelined bytes so a
      // retry cannot race an in-flight mutation; clients send the next frame
      // only after receiving this request's acknowledgement.
      if (dispatched) return;
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer, "utf8") > MAX_FRAME_BYTES) {
        finished = true;
        socket.end(`${JSON.stringify({ ok: false, error: "owner pipe request is too large" })}\n`);
        return;
      }
      dispatchNext();
    });
  }) as OwnerPipeServer;
  server.closeClients = () => {
    for (const socket of clients) socket.destroy();
  };
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => { server.off("listening", onListening); reject(error); };
    const onListening = () => { server.off("error", onError); resolve(); };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(options.path);
  });
  if (process.platform !== "win32") {
    try { chmodSync(options.path, 0o600); } catch { /* unsupported filesystems remain usable */ }
  }
  return server;
}

const OWNER_PIPE_CONNECT_ATTEMPTS = 3;
const OWNER_PIPE_RETRY_DELAY_MS = 60;

export function requestOwnerPipe<T = unknown>(path: string, request: OwnerPipeRequest, timeoutMs = 2_000): Promise<T | null> {
  const callId = currentMcpCallId();
  const pipeStart = callId ? performance.now() : undefined;
  const attempt = (attemptNumber: number): Promise<T | null> => new Promise((resolve) => {
    const socket = connect(path);
    let buffer = "";
    let settled = false;
    let connected = false;
    const done = (value: T | null) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* already closed */ }
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(null));
    socket.on("error", (error) => {
      // A failure before "connect" fired never reached the server (most
      // often transient named-pipe-instance contention right after a prior
      // client's own connection just closed), so a retry cannot double-
      // dispatch a mutation. Once connected, the request may already be
      // in flight server-side -- never retry past that point.
      if (!connected && attemptNumber < OWNER_PIPE_CONNECT_ATTEMPTS) {
        settled = true;
        try { socket.destroy(); } catch { /* already closed */ }
        setTimeout(() => { void attempt(attemptNumber + 1).then(resolve, () => resolve(null)); }, OWNER_PIPE_RETRY_DELAY_MS);
        return;
      }
      console.error(`[owner-pipe] connect failed after ${attemptNumber} attempt(s): ${error.message}`);
      done(null);
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer, "utf8") > MAX_RESPONSE_BYTES) { done(null); return; }
      const newline = buffer.indexOf("\n");
      if (newline < 0) {
        return;
      }
      if (callId) markMcpBrokerResponse();
      try { done(JSON.parse(buffer.slice(0, newline)) as T); }
      catch { done(null); }
    });
    socket.on("connect", () => {
      connected = true;
      if (callId) markMcpBrokerRequest(pipeStart);
      socket.write(`${JSON.stringify(callId ? { ...request, callId } : request)}\n`);
    });
  });
  return attempt(1);
}
