import { z } from "zod";
import { markCredentialLookup } from "./computer-use-latency";
import { createReadOnlyLocalStore, ownsWorkingTask, validStageTimingInput, type LocalStore } from "./local-store";
import type { StageTimingEvent, Task } from "./inbox-core";
import type { VerifiedIdentity } from "./identity-core";
import type { WebBrokerClient } from "./web-broker-client";

export interface ManagedDesktop {
  desktopContext():Promise<{identity:VerifiedIdentity;token:string;tasks:Task[]}>;
  desktopCheckpoint(taskId:string):Promise<ReturnType<LocalStore["readWorkingContext"]>>;
  desktopReceipt(input:Parameters<LocalStore["inspectComputerOperation"]>[0]):Promise<ReturnType<LocalStore["inspectComputerOperation"]>>;
}
export type ManagedWriter = Pick<LocalStore, "saveWorkingContext" | "acknowledgeOwnerWorkflowEvidence" | "recordStageTiming"
  | "tasksForSession" | "readWorkingContext" | "inspectComputerOperation" | "isOwnerConversationSession" | "identityCredentialForSession"
  | "claimComputerOperation" | "settleComputerOperation" | "releaseComputerOperation" | "flushStageTiming">;

export function managedMcpStore(root: string, provider: string, sessionId: string, web: WebBrokerClient): LocalStore & ManagedDesktop {
  const reader = createReadOnlyLocalStore(root) as LocalStore;
  // Only cache the bearer sent to the owner pipe. The broker checks it on every request.
  let credential:ReturnType<LocalStore["identityCredentialForSession"]>;
  async function write<T>(op: string, fields = {}, token?: string): Promise<T> {
    if (!credential) {
      const start = performance.now();
      try { credential = reader.identityCredentialForSession(provider, sessionId); }
      finally { markCredentialLookup(start); }
    }
    const active = credential;
    if (!active || (token && token !== active.token) || !web.managedWrite) throw Error("Inactive managed session");
    return web.managedWrite<T>(active.token, { op, ...fields });
  }
  let timing = Promise.resolve();
  return {
    ...reader,
    async desktopContext(){
      try {
        const result=await write<{identity:VerifiedIdentity;tasks:Task[]}>("context");
        if(result.identity.sessionId!==sessionId)throw Error("Session changed");
        return {...result,token:credential!.token};
      }catch(error){credential=null;throw error;}
    },
    desktopCheckpoint:taskId=>write("checkpoint",{taskId}),
    desktopReceipt:input=>write("inspect",{input}),
    // The owner issues the credential before launch. An agent pipe cannot mint a replacement.
    ensureManagedIdentityCredential: async () => reader.identityCredentialForSession(provider, sessionId),
    claimComputerOperation: input => write("claim", { input }),
    releaseComputerOperation: input => write("release", { input }),
    settleComputerOperation: input => write("settle", { input }),
    saveWorkingContext: (token, taskId, revision, checkpoint) => write("save", { taskId, revision, checkpoint }, token),
    acknowledgeOwnerWorkflowEvidence: (token, taskId, ids) => write("ack", { taskId, ids }, token),
    recordStageTiming(taskId, event) {
      if (!validStageTimingInput(taskId, event)) return false;
      timing = timing.then(() => write<void>("timing", { taskId, event })).catch(() => undefined);
      return true;
    },
    flushStageTiming: async () => { await timing; await write("flush").catch(() => undefined); },
  };
}

const operation = z.object({
  handle:z.string(), sessionId:z.string(), targetId:z.string().min(1).max(512), taskId:z.string().optional(),
  operationId:z.string(), fingerprint:z.string(), workId:z.string().optional(), state:z.enum(["applied","uncertain"]).optional(),
});

export function applyManagedWrite(store: Partial<ManagedWriter> & Pick<LocalStore,"getTask">, identity: VerifiedIdentity,
  token: string, body: Record<string,unknown>) {
  const {op, taskId} = body;
  function requireOwner(id: string) {
    const task = store.getTask(id);
    if (!task || !ownsWorkingTask(task, identity)) throw Error("Task does not belong to this session");
  }
  if(op==="context" && store.tasksForSession && store.isOwnerConversationSession && store.identityCredentialForSession){
    if(store.identityCredentialForSession(identity.provider,identity.sessionId)?.token!==token)throw Error("Ambiguous credential");
    if(store.isOwnerConversationSession(identity.sessionId))throw Error('Reply-only owner conversation turn. If the owner asked for an action, return only {"kind":"act"} to get tools. Otherwise answer here.');
    const tasks=store.tasksForSession(identity.handle,identity.sessionId)
      .filter(t=>!t.resultSummary && !t.retiredAt && (t.deliveredSession===identity.sessionId || t.delivery?.threadId===identity.sessionId || !t.deliveredAt && (t.a2a || t.replyToTaskId)))
      .map(({stageTiming:_timing,...t})=>t);
    return {identity,tasks};
  }
  if(op==="checkpoint" && typeof taskId==="string" && store.readWorkingContext)return store.readWorkingContext(token,taskId);
  if (op === "flush" && store.flushStageTiming) return store.flushStageTiming();
  if (typeof taskId === "string") {
    if (op === "save" && store.saveWorkingContext) return store.saveWorkingContext(token,taskId,z.number().int().parse(body.revision),body.checkpoint);
    if (op === "ack" && store.acknowledgeOwnerWorkflowEvidence) return store.acknowledgeOwnerWorkflowEvidence(token,taskId,z.array(z.string()).max(128).parse(body.ids));
    if (op === "timing" && store.recordStageTiming) {
      requireOwner(taskId);
      return store.recordStageTiming(taskId,body.event as StageTimingEvent);
    }
  }
  const input = operation.parse(body.input);
  if (input.sessionId !== identity.sessionId || input.handle !== identity.handle) throw Error("Wrong operation owner");
  if (input.taskId !== undefined) requireOwner(input.taskId);
  if(op==="inspect" && store.inspectComputerOperation)return store.inspectComputerOperation(input);
  if (op === "claim" && store.claimComputerOperation) return store.claimComputerOperation(input);
  if (op === "release" && store.releaseComputerOperation) return store.releaseComputerOperation(input);
  if (op === "settle" && input.state && store.settleComputerOperation) return store.settleComputerOperation({...input,state:input.state});
  throw Error("Unsupported managed write");
}
