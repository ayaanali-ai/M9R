import { LocalStateCapacityError, LocalTaskCapacityError, MutationReceiptCapacityError, type LocalStoreWriteMethod } from "./local-store";

export { isLocalStoreWriteMethod as isStoreWorkerMethod } from "./local-store";
export type StoreWorkerMethod = LocalStoreWriteMethod;
export type StoreWorkerRequest =
  | { type: "run"; id: number; sentAt: number; method: StoreWorkerMethod; args: unknown[] }
  | { type: "close"; id: number; sentAt: number }
  | { type: "continue-state"; revision: number };

export type StoreStateEdit =
  | { field: string; kind: "set"; value: unknown }
  | { field: string; kind: "delete" }
  | { field: string; kind: "resize"; length: number }
  | { field: string; kind: "remove"; index: number }
  | { field: string; kind: "item"; index: number; value: unknown };

export type StoreWorkerReply =
  | { type: "state-chunk"; base: number | undefined; revision: number; edits: StoreStateEdit[] }
  | { type: "state-commit"; base: number | undefined; revision: number }
  | { type: "ready" }
  | { type: "fatal"; error: WorkerError }
  | { type: "result"; id: number; revision: number; value: unknown }
  | { type: "refused"; id: number; error: WorkerError };

interface WorkerError {
  name: string;
  message: string;
  code?: string;
  errcode?: number;
  method?: string;
  phase?: string;
  cause?: WorkerError;
}

export class LocalStoreWriteUncertainError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalStoreWriteUncertainError";
  }
}

export function serializeWorkerError(value: unknown): WorkerError {
  const error = (value instanceof Error ? value : new Error(String(value))) as Error & { code?: unknown; errcode?: unknown };
  return {
    name: error.name,
    message: error.message,
    ...(typeof error.code === "string" && { code: error.code }),
    ...(typeof error.errcode === "number" && { errcode: error.errcode }),
    ...(error instanceof LocalStoreWriteUncertainError && error.cause instanceof Error && { cause: serializeWorkerError(error.cause) }),
  };
}

export function deserializeWorkerError(value: WorkerError): Error {
  const error = Object.assign(new Error(value.message), value);
  if (value.cause) Object.defineProperty(error, "cause", { value: deserializeWorkerError(value.cause) });
  const prototype = value.name === "MutationReceiptCapacityError" ? MutationReceiptCapacityError.prototype
    : value.name === "LocalStateCapacityError" ? LocalStateCapacityError.prototype
    : value.name === "LocalTaskCapacityError" ? LocalTaskCapacityError.prototype
    : value.name === "LocalStoreWriteUncertainError" ? LocalStoreWriteUncertainError.prototype
    : Error.prototype;
  return Object.setPrototypeOf(error, prototype);
}
