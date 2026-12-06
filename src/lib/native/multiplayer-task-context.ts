import { z } from "zod";
import { MAX_ACTIVE_AGENTS } from "./multiplayer-contract";

/**
 * Task-local coordination state. This is deliberately separate from an A2A
 * transport message: a user control changes this state, while an agent
 * message is only one evidence-bearing event inside the task room.
 */

const identifier = z.string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:%-]*$/);

const boundedLabel = z.string()
  .trim()
  .min(1)
  .max(280)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "Task labels cannot contain control characters.");

export const taskStateSchema = z.enum([
  "active",
  "paused-owner",
  "waiting-user",
  "waiting-agent",
  "replanning",
  "completed",
  "canceled",
]);

export const taskControlKindSchema = z.enum([
  "continuation",
  "clarification",
  "pause",
  "resume",
  "redirect",
  "cancel",
  "new-task",
]);

export const taskIntentModeSchema = z.enum([
  "explain",
  "prepare",
  "advance",
  "submit",
]);

/** How one action wants to use a surface. This is chosen per action, not per task. */
export const taskDeliveryModeSchema = z.enum([
  "background-semantic",
  "visible-semantic",
  "exclusive-input",
]);

export const taskProgressKindSchema = z.enum([
  "observation",
  "operation-completed",
  "artifact-changed",
  "postcondition-verified",
  "blocker",
]);

export const taskAssignmentSchema = z.object({
  assignmentId: identifier,
  workKey: identifier,
  agentId: identifier,
  planRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  status: z.enum(["proposed", "claimed", "completed", "released"]),
  summary: boundedLabel,
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const taskProgressWitnessSchema = z.object({
  witnessId: identifier,
  kind: taskProgressKindSchema,
  /** A stable, non-secret fingerprint of the observed task state. */
  stateFingerprint: identifier,
  summary: boundedLabel,
  operationId: identifier.optional(),
  surfaceId: identifier.optional(),
  observationRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  at: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const taskAgentProgressSchema = z.object({
  agentId: identifier,
  lastWitness: taskProgressWitnessSchema.optional(),
  noProgressStreak: z.number().int().min(0).max(32),
}).strict();

export const taskParticipantSchema = z.object({
  agentId: identifier,
  branchId: identifier,
  provider: boundedLabel,
}).strict();

export const taskObservationSchema = z.object({
  surfaceId: identifier,
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  stateFingerprint: identifier,
  observedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const taskArtifactSchema = z.object({
  artifactId: identifier,
  kind: identifier,
  label: boundedLabel,
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const taskAgentStatusSchema = z.object({
  agentId: identifier,
  intent: boundedLabel.optional(),
  goal: boundedLabel.optional(),
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

/** Advisory presence only. surfaceId is an opaque broker identity, not a native handle. */
export const taskWindowLeaseSchema = z.object({
  agentId: identifier,
  surfaceId: identifier,
  label: boundedLabel.optional(),
  expiresAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const windowWriterRequestSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("request"), surfaceId: identifier }).strict(),
  z.object({ operation: z.literal("grant"), surfaceId: identifier, agentId: identifier }).strict(),
  z.object({ operation: z.literal("release"), surfaceId: identifier }).strict(),
]);
export type WindowWriterRequest = z.infer<typeof windowWriterRequestSchema>;

/** Agent supplied results are kept distinct from broker-recorded artifacts. */
export const taskResultReportSchema = z.object({
  resultId: identifier,
  agentId: identifier,
  summary: boundedLabel,
  provenance: z.literal("agent-reported"),
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const taskDecisionSchema = z.object({
  decisionId: identifier,
  question: boundedLabel,
  options: z.array(boundedLabel).max(16).optional(),
  resolved: z.boolean(),
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export const taskContextSchema = z.object({
  taskId: identifier,
  conversationId: identifier,
  runId: identifier,
  state: taskStateSchema,
  intentMode: taskIntentModeSchema,
  allowAdvance: z.boolean(),
  allowSubmit: z.boolean(),
  planRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(taskParticipantSchema).min(1).max(MAX_ACTIVE_AGENTS),
  /** Agents that have actually joined this task, distinct from the configured roster. */
  members: z.array(identifier).max(MAX_ACTIVE_AGENTS).default([]),
  agentStatuses: z.array(taskAgentStatusSchema).max(MAX_ACTIVE_AGENTS).default([]),
  windowLeases: z.array(taskWindowLeaseSchema).max(64).default([]),
  windowWriters: z.array(z.object({
    surfaceId: identifier,
    agentId: identifier,
    expiresAt: z.number().int().nonnegative(),
    pendingAgentIds: z.array(identifier).max(MAX_ACTIVE_AGENTS),
  }).strict()).max(32).optional(),
  resultReports: z.array(taskResultReportSchema).max(32).default([]),
  assignments: z.array(taskAssignmentSchema).max(128),
  observations: z.array(taskObservationSchema).max(128),
  artifacts: z.array(taskArtifactSchema).max(128),
  pendingDecisions: z.array(taskDecisionSchema).max(64),
  progress: z.object({
    lastWitness: taskProgressWitnessSchema.optional(),
    noProgressStreak: z.number().int().min(0).max(32),
    /** Message-derived progress is a projection scoped to its sender, never a task-global latch. */
    byAgent: z.array(taskAgentProgressSchema).max(MAX_ACTIVE_AGENTS).default([]),
  }).strict(),
  createdAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict().superRefine((context, issue) => {
  const agentIds = context.participants.map((participant) => participant.agentId);
  if (new Set(agentIds).size !== agentIds.length) issue.addIssue({ code: "custom", path: ["participants"], message: "Task participants must be unique." });
  if (new Set(context.members).size !== context.members.length
    || context.members.some((agentId) => !agentIds.includes(agentId))) issue.addIssue({ code: "custom", path: ["members"], message: "Task members must be unique configured participants." });
  if (context.agentStatuses.some((status) => !context.members.includes(status.agentId))) issue.addIssue({ code: "custom", path: ["agentStatuses"], message: "Agent status must belong to a task member." });
  if (context.windowLeases.some((lease) => !context.members.includes(lease.agentId))) issue.addIssue({ code: "custom", path: ["windowLeases"], message: "Window lease must belong to a task member." });
  if (context.resultReports.some((report) => !context.members.includes(report.agentId))) issue.addIssue({ code: "custom", path: ["resultReports"], message: "Result report must belong to a task member." });
  const assignmentIds = context.assignments.map((assignment) => assignment.assignmentId);
  if (new Set(assignmentIds).size !== assignmentIds.length) issue.addIssue({ code: "custom", path: ["assignments"], message: "Task assignments must be unique." });
  if (context.updatedAt < context.createdAt) issue.addIssue({ code: "custom", path: ["updatedAt"], message: "Task updatedAt cannot precede createdAt." });
});

export const taskControlSchema = z.object({
  controlId: identifier,
  taskId: identifier,
  kind: taskControlKindSchema,
  summary: boundedLabel,
  requestedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  /** Optional new plan text is intentionally bounded and never persisted as provider credentials. */
  planRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
}).strict();

export type TaskState = z.infer<typeof taskStateSchema>;
export type TaskControlKind = z.infer<typeof taskControlKindSchema>;
export type TaskIntentMode = z.infer<typeof taskIntentModeSchema>;
export type TaskDeliveryMode = z.infer<typeof taskDeliveryModeSchema>;
export type TaskProgressWitness = z.infer<typeof taskProgressWitnessSchema>;
export type TaskAssignment = z.infer<typeof taskAssignmentSchema>;
export type TaskObservation = z.infer<typeof taskObservationSchema>;
export type TaskArtifact = z.infer<typeof taskArtifactSchema>;
export type TaskAgentStatus = z.infer<typeof taskAgentStatusSchema>;
export type TaskWindowLease = z.infer<typeof taskWindowLeaseSchema>;
export type TaskResultReport = z.infer<typeof taskResultReportSchema>;
export type TaskDecision = z.infer<typeof taskDecisionSchema>;
export type TaskParticipant = z.infer<typeof taskParticipantSchema>;
export type TaskContext = z.infer<typeof taskContextSchema>;
export type TaskControl = z.infer<typeof taskControlSchema>;

export type TaskControlResult =
  | { readonly ok: true; readonly context: TaskContext; readonly changed: boolean; readonly newTask: boolean }
  | { readonly ok: false; readonly code: "invalid" | "terminal" | "not-applicable" | "new-task"; readonly error: string; readonly context: TaskContext };

export type ProgressResult =
  | { readonly ok: true; readonly accepted: boolean; readonly waiting: boolean; readonly context: TaskContext }
  | { readonly ok: false; readonly code: "invalid" | "terminal"; readonly error: string; readonly context: TaskContext };

export interface TaskContextStore {
  snapshot(): TaskContext;
  applyControl(control: TaskControl): TaskControlResult;
  recordObservation(observation: TaskObservation): TaskContext;
  recordArtifact(artifact: TaskArtifact): TaskContext;
  setDecision(decision: TaskDecision): TaskContext;
  recordProgress(witness: TaskProgressWitness): ProgressResult;
  recordAgentProgress(agentId: string, witness: TaskProgressWitness): ProgressResult;
  addMembers(agentIds: readonly string[], at?: number): TaskContext;
  updateAgentBoard(agentId: string, update: { intent?: string; goal?: string; lease?: { operation: "claim" | "release"; surfaceId: string; label?: string; ttlMs?: number }; result?: { resultId: string; summary: string } }, at?: number):
    | { readonly ok: true; readonly context: TaskContext }
    | { readonly ok: false; readonly error: string; readonly context: TaskContext };
  requestUserInput(at?: number): TaskContext;
  complete(at?: number): TaskContext;
  claimAssignment(assignment: TaskAssignment):
    | { readonly ok: true; readonly context: TaskContext; readonly duplicate: boolean }
    | { readonly ok: false; readonly code: "invalid" | "conflict" | "terminal"; readonly error: string; readonly context: TaskContext };
  completeAssignment(assignmentId: string, at?: number):
    | { readonly ok: true; readonly context: TaskContext; readonly duplicate: boolean }
    | { readonly ok: false; readonly code: "missing" | "terminal"; readonly error: string; readonly context: TaskContext };
  releaseAssignment(assignmentId: string, at?: number): TaskContext;
}

export interface CreateTaskContextInput {
  readonly taskId: string;
  readonly conversationId: string;
  readonly runId: string;
  readonly intentMode?: TaskIntentMode;
  readonly allowAdvance?: boolean;
  readonly allowSubmit?: boolean;
  readonly participants: readonly TaskParticipant[];
  /** Previously persisted state; correlation must match the creation inputs exactly. */
  readonly initial?: TaskContext;
  readonly now?: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function parseContext(value: unknown): TaskContext {
  return taskContextSchema.parse(value);
}

function update(context: TaskContext, patch: Partial<TaskContext>, at: number): TaskContext {
  return parseContext({ ...context, ...patch, updatedAt: Math.max(context.updatedAt, at) });
}

/**
 * Create one task-local state machine. It is intentionally in-memory: the
 * broker/store owns persistence, while this module makes every transition
 * explicit and testable before it is persisted.
 */
export function createTaskContext(input: CreateTaskContextInput): TaskContextStore {
  const at = input.now ?? Date.now();
  let context = input.initial ? parseContext(input.initial) : parseContext({
      taskId: input.taskId,
      conversationId: input.conversationId,
      runId: input.runId,
      state: "active",
      intentMode: input.intentMode ?? "prepare",
      allowAdvance: input.allowAdvance ?? false,
      allowSubmit: input.allowSubmit ?? false,
      planRevision: 0,
      participants: input.participants,
      members: [],
      agentStatuses: [],
      windowLeases: [],
      resultReports: [],
      assignments: [],
      observations: [],
      artifacts: [],
      pendingDecisions: [],
      progress: { noProgressStreak: 0, byAgent: [] },
      createdAt: at,
      updatedAt: at,
    });
  if (context.taskId !== input.taskId || context.conversationId !== input.conversationId || context.runId !== input.runId
    || JSON.stringify([...context.participants].sort((left, right) => left.agentId.localeCompare(right.agentId)))
      !== JSON.stringify([...input.participants].sort((left, right) => left.agentId.localeCompare(right.agentId)))) {
    throw new Error("Persisted M9R task state does not match this task, conversation, run, or participant roster.");
  }

  const terminal = () => context.state === "completed" || context.state === "canceled";
  const transition = (state: TaskState, timestamp: number, patch: Partial<TaskContext> = {}) => {
    context = update(context, { ...patch, state }, timestamp);
  };

  return {
    snapshot() { return clone(context); },

    addMembers(agentIdsInput, timestamp = Date.now()) {
      if (terminal()) return clone(context);
      const allowed = new Set(context.participants.map((participant) => participant.agentId));
      const additions = agentIdsInput.map((agentId) => identifier.parse(agentId));
      if (additions.some((agentId) => !allowed.has(agentId))) throw new Error("Task member is not part of the configured multiplayer roster.");
      const members = [...new Set([...context.members, ...additions])].slice(0, MAX_ACTIVE_AGENTS);
      context = update(context, { members }, timestamp);
      return clone(context);
    },

    updateAgentBoard(agentIdInput, boardUpdate, timestamp = Date.now()) {
      const agentId = identifier.parse(agentIdInput);
      if (terminal()) return { ok: false, error: "A terminal task cannot update its coordination board.", context: clone(context) };
      if (!context.members.includes(agentId)) return { ok: false, error: "This agent has not joined the shared task.", context: clone(context) };
      if (!boardUpdate || (!boardUpdate.intent && !boardUpdate.goal && !boardUpdate.lease && !boardUpdate.result)) {
        return { ok: false, error: "Provide an intent, goal, window lease, or result report to update the task board.", context: clone(context) };
      }
      const updates: Partial<TaskContext> = {};
      if (boardUpdate.intent !== undefined || boardUpdate.goal !== undefined) {
        let intent: string | undefined;
        let goal: string | undefined;
        try {
          if (boardUpdate.intent !== undefined) intent = boundedLabel.parse(boardUpdate.intent);
          if (boardUpdate.goal !== undefined) goal = boundedLabel.parse(boardUpdate.goal);
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "Invalid task intent or goal.", context: clone(context) };
        }
        const statuses = context.agentStatuses.filter((status) => status.agentId !== agentId);
        const prior = context.agentStatuses.find((status) => status.agentId === agentId);
        statuses.push({ agentId, ...(intent ?? prior?.intent ? { intent: intent ?? prior?.intent } : {}), ...(goal ?? prior?.goal ? { goal: goal ?? prior?.goal } : {}), updatedAt: timestamp });
        updates.agentStatuses = statuses.slice(-MAX_ACTIVE_AGENTS);
      }
      if (boardUpdate.lease) {
        const lease = boardUpdate.lease;
        let surfaceId: string;
        let label: string | undefined;
        try {
          surfaceId = identifier.parse(lease.surfaceId);
          if (lease.label !== undefined) label = boundedLabel.parse(lease.label);
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "Invalid advisory window lease.", context: clone(context) };
        }
        const live = context.windowLeases.filter((item) => item.expiresAt > timestamp && !(item.agentId === agentId && item.surfaceId === surfaceId));
        if (lease.operation === "claim") {
          const ttlMs = Math.max(1_000, Math.min(300_000, Math.trunc(lease.ttlMs ?? 60_000)));
          live.push({ agentId, surfaceId, ...(label ? { label } : {}), updatedAt: timestamp, expiresAt: timestamp + ttlMs });
        }
        updates.windowLeases = live.slice(-64);
      }
      if (boardUpdate.result) {
        let resultId: string;
        let summary: string;
        try {
          resultId = identifier.parse(boardUpdate.result.resultId);
          summary = boundedLabel.parse(boardUpdate.result.summary);
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "Invalid result report.", context: clone(context) };
        }
        const existing = context.resultReports.find((report) => report.resultId === resultId);
        if (existing && existing.agentId !== agentId) return { ok: false, error: "Result ID is already owned by another task participant.", context: clone(context) };
        updates.resultReports = [...context.resultReports.filter((report) => report.resultId !== resultId), {
          resultId, agentId, summary, provenance: "agent-reported" as const, updatedAt: timestamp,
        }].slice(-32);
      }
      context = update(context, updates, timestamp);
      return { ok: true, context: clone(context) };
    },

    applyControl(inputControl) {
      let control: TaskControl;
      try { control = taskControlSchema.parse(inputControl); }
      catch (error) {
        return { ok: false, code: "invalid", error: error instanceof Error ? error.message : "Invalid task control.", context: clone(context) };
      }
      if (control.taskId !== context.taskId) return { ok: false, code: "invalid", error: "Task control belongs to a different task.", context: clone(context) };
      if (control.kind === "new-task") return { ok: false, code: "new-task", error: "A new task requires a new task context.", context: clone(context) };
      if (terminal()) return { ok: false, code: "terminal", error: "A terminal task cannot receive another control.", context: clone(context) };
      const before = context;
      switch (control.kind) {
        case "pause":
          if (context.state === "paused-owner") return { ok: true, context: clone(context), changed: false, newTask: false };
          transition("paused-owner", control.requestedAt);
          break;
        case "resume":
        case "continuation":
          if (context.state === "paused-owner" || context.state === "waiting-user" || context.state === "waiting-agent") transition("active", control.requestedAt);
          break;
        case "clarification":
          transition("replanning", control.requestedAt, { planRevision: context.planRevision + 1 });
          break;
        case "redirect":
          transition("active", control.requestedAt, { planRevision: context.planRevision + 1, progress: { ...context.progress, noProgressStreak: 0, byAgent: [] } });
          break;
        case "cancel":
          transition("canceled", control.requestedAt);
          break;
      }
      return { ok: true, context: clone(context), changed: before.updatedAt !== context.updatedAt || before.state !== context.state, newTask: false };
    },

    recordObservation(observation) {
      if (terminal()) return clone(context);
      const parsed = taskObservationSchema.parse(observation);
      const next = context.observations.filter((item) => item.surfaceId !== parsed.surfaceId);
      next.push(parsed);
      context = update(context, { observations: next.slice(-128), progress: { ...context.progress, noProgressStreak: 0, byAgent: [] } }, parsed.observedAt);
      return clone(context);
    },

    recordArtifact(artifactInput) {
      if (terminal()) return clone(context);
      const artifact = taskArtifactSchema.parse(artifactInput);
      const artifacts = context.artifacts.filter((item) => item.artifactId !== artifact.artifactId);
      artifacts.push(artifact);
      context = update(context, { artifacts: artifacts.slice(-128), progress: { ...context.progress, noProgressStreak: 0, byAgent: [] } }, artifact.updatedAt);
      return clone(context);
    },

    setDecision(decisionInput) {
      if (terminal()) return clone(context);
      const decision = taskDecisionSchema.parse(decisionInput);
      const decisions = context.pendingDecisions.filter((item) => item.decisionId !== decision.decisionId);
      decisions.push(decision);
      context = update(context, { pendingDecisions: decisions.slice(-64) }, decision.updatedAt);
      return clone(context);
    },

    recordProgress(witnessInput) {
      let witness: TaskProgressWitness;
      try { witness = taskProgressWitnessSchema.parse(witnessInput); }
      catch (error) {
        return { ok: false, code: "invalid", error: error instanceof Error ? error.message : "Invalid progress witness.", context: clone(context) };
      }
      if (terminal()) return { ok: false, code: "terminal", error: "A terminal task cannot record progress.", context: clone(context) };
      const prior = context.progress.lastWitness;
      // The fingerprint represents observed task state. A caller changing the
      // descriptive kind must not reset a no-progress streak without a state
      // change.
      const duplicate = prior?.stateFingerprint === witness.stateFingerprint;
      const streak = duplicate ? context.progress.noProgressStreak + 1 : 0;
      const waiting = streak >= 2;
      context = update(context, {
        progress: { ...context.progress, lastWitness: witness, noProgressStreak: Math.min(32, streak) },
        state: waiting ? "waiting-agent" : context.state === "waiting-agent" ? "active" : context.state,
      }, witness.at);
      return { ok: true, accepted: !duplicate, waiting, context: clone(context) };
    },

    recordAgentProgress(agentIdInput, witnessInput) {
      let witness: TaskProgressWitness;
      try { witness = taskProgressWitnessSchema.parse(witnessInput); }
      catch (error) {
        return { ok: false, code: "invalid", error: error instanceof Error ? error.message : "Invalid progress witness.", context: clone(context) };
      }
      const agentId = identifier.parse(agentIdInput);
      if (terminal()) return { ok: false, code: "terminal", error: "A terminal task cannot record progress.", context: clone(context) };
      if (!context.participants.some((participant) => participant.agentId === agentId)) {
        return { ok: false, code: "invalid", error: "Progress sender is not a task participant.", context: clone(context) };
      }
      if (!context.members.includes(agentId)) return { ok: false, code: "invalid", error: "Progress sender has not joined this task.", context: clone(context) };
      const byAgent = [...context.progress.byAgent];
      const index = byAgent.findIndex((item) => item.agentId === agentId);
      const prior = index >= 0 ? byAgent[index] : undefined;
      const duplicate = prior?.lastWitness?.stateFingerprint === witness.stateFingerprint;
      const streak = duplicate ? (prior?.noProgressStreak ?? 0) + 1 : 0;
      const next = { agentId, lastWitness: witness, noProgressStreak: Math.min(32, streak) };
      if (index >= 0) byAgent[index] = next;
      else byAgent.push(next);
      context = update(context, { progress: { ...context.progress, byAgent } }, witness.at);
      return { ok: true, accepted: !duplicate, waiting: streak >= 2, context: clone(context) };
    },

    requestUserInput(timestamp = Date.now()) {
      if (!terminal()) transition("waiting-user", timestamp);
      return clone(context);
    },

    complete(timestamp = Date.now()) {
      if (!terminal()) transition("completed", timestamp);
      return clone(context);
    },

    claimAssignment(assignmentInput) {
      let assignment: TaskAssignment;
      try { assignment = taskAssignmentSchema.parse(assignmentInput); }
      catch (error) {
        return { ok: false, code: "invalid", error: error instanceof Error ? error.message : "Invalid task assignment.", context: clone(context) };
      }
      if (terminal()) return { ok: false, code: "terminal", error: "A terminal task cannot claim work.", context: clone(context) };
      if (!context.participants.some((participant) => participant.agentId === assignment.agentId)) {
        return { ok: false, code: "invalid", error: "Assignment agent is not a task participant.", context: clone(context) };
      }
      const existing = context.assignments.find((item) => item.assignmentId === assignment.assignmentId);
      if (existing) {
        const same = existing.assignmentId === assignment.assignmentId
          && existing.workKey === assignment.workKey
          && existing.agentId === assignment.agentId
          && existing.planRevision === assignment.planRevision
          && existing.status === assignment.status
          && existing.summary === assignment.summary;
        return same
          ? { ok: true, context: clone(context), duplicate: true }
          : { ok: false, code: "conflict", error: "Assignment ID is already bound to different work.", context: clone(context) };
      }
      const activeSameWork = context.assignments.find((item) => item.workKey === assignment.workKey && ["proposed", "claimed"].includes(item.status));
      if (activeSameWork) {
        return { ok: false, code: "conflict", error: `Work ${assignment.workKey} is already claimed by ${activeSameWork.agentId} as ${activeSameWork.assignmentId}.`, context: clone(context) };
      }
      context = update(context, { assignments: [...context.assignments, assignment].slice(-128) }, assignment.updatedAt);
      return { ok: true, context: clone(context), duplicate: false };
    },

    completeAssignment(assignmentId, timestamp = Date.now()) {
      if (terminal()) return { ok: false, code: "terminal", error: "A terminal task cannot complete another assignment.", context: clone(context) };
      const existing = context.assignments.find((item) => item.assignmentId === assignmentId);
      if (!existing) return { ok: false, code: "missing", error: "No shared-work assignment matches this ID.", context: clone(context) };
      if (existing.status === "completed") return { ok: true, context: clone(context), duplicate: true };
      if (existing.status !== "claimed") return { ok: false, code: "missing", error: "Only a claimed shared-work assignment can be completed.", context: clone(context) };
      const assignments = context.assignments.map((item) => item.assignmentId === assignmentId
        ? { ...item, status: "completed" as const, updatedAt: Math.max(item.updatedAt, timestamp) }
        : item);
      context = update(context, { assignments }, timestamp);
      return { ok: true, context: clone(context), duplicate: false };
    },

    releaseAssignment(assignmentId, timestamp = Date.now()) {
      if (terminal()) return clone(context);
      const assignments = context.assignments.map((item) => item.assignmentId === assignmentId ? { ...item, status: "released" as const, updatedAt: timestamp } : item);
      context = update(context, { assignments }, timestamp);
      return clone(context);
    },
  };
}

