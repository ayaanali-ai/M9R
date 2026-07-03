/**
 * Plan limits for OathLock workspaces.
 * ----------------------------------------------------------------------------
 * The app currently has no required billing table, so missing plan/subscription
 * data is treated as free. Keep this service central so future billing rows can
 * be wired without scattering entitlement checks through product code.
 */

export type UserPlan = "free" | "paid" | "unknown";

export interface PlanLimits {
  maxWorkspaces: number | null;
}

export interface WorkspacePlanUsage {
  plan: UserPlan;
  workspaceCount: number;
  maxWorkspaces: number | null;
  limitReached: boolean;
  message: string | null;
}

export const FREE_PLAN_MAX_WORKSPACES = 2;
export const FREE_PLAN_LIMIT_MESSAGE =
  "Free plan limit reached. Free users can create up to 2 workspaces.";

export class PlanLimitError extends Error {
  readonly status = 403;
  readonly code = "FREE_WORKSPACE_LIMIT_REACHED";
  readonly usage: WorkspacePlanUsage;

  constructor(usage: WorkspacePlanUsage) {
    super(FREE_PLAN_LIMIT_MESSAGE);
    this.name = "PlanLimitError";
    this.usage = usage;
  }
}

type DbError = { code?: string | null; message?: string | null };
type QueryResult = { data?: unknown; error?: DbError | null; count?: number | null };
type FromBuilder = {
  select(columns: string, options?: Record<string, unknown>): QueryBuilder;
};
type QueryBuilder = PromiseLike<QueryResult> & {
  eq(column: string, value: unknown): QueryBuilder;
  in(column: string, values: readonly unknown[]): QueryBuilder;
  order(column: string, options?: Record<string, unknown>): QueryBuilder;
  limit(count: number): QueryBuilder;
  maybeSingle(): Promise<QueryResult>;
  is(column: string, value: unknown): QueryBuilder;
};
type DbClient = { from(table: string): FromBuilder };

function fromTable(db: unknown, table: string): FromBuilder {
  return (db as DbClient).from(table);
}

function missingOptionalPlanSurface(error: DbError | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    /relation .* does not exist|table .* does not exist|column .* does not exist/i.test(error.message ?? "")
  );
}

export function normalizeUserPlan(value: unknown): UserPlan {
  const plan = String(value ?? "").trim().toLowerCase();
  if (!plan) return "unknown";
  if (["free", "trial", "starter", "hobby"].includes(plan)) return "free";
  if (["paid", "pro", "team", "teams", "business", "enterprise", "growth"].includes(plan)) {
    return "paid";
  }
  return "unknown";
}

function planFromMetadata(metadata: unknown): UserPlan {
  if (!metadata || typeof metadata !== "object") return "unknown";
  const data = metadata as Record<string, unknown>;
  return normalizeUserPlan(data.plan ?? data.subscription_plan ?? data.tier);
}

export function resolveUserPlan(input: {
  subscription?: Record<string, unknown> | null;
  userMetadata?: unknown;
}): UserPlan {
  const subscription = input.subscription;
  if (subscription) {
    const status = String(subscription.status ?? "").toLowerCase();
    const active = ["active", "trialing", "paid"].includes(status);
    const plan = normalizeUserPlan(
      subscription.plan ?? subscription.tier ?? subscription.plan_id ?? subscription.price_id,
    );
    if (active && plan !== "free") return "paid";
    if (plan === "free") return "free";
  }

  const metadataPlan = planFromMetadata(input.userMetadata);
  if (metadataPlan === "paid") return "paid";
  return "free";
}

export function getPlanLimits(plan: UserPlan): PlanLimits {
  return plan === "paid" ? { maxWorkspaces: null } : { maxWorkspaces: FREE_PLAN_MAX_WORKSPACES };
}

export function workspaceUsageFor(plan: UserPlan, workspaceCount: number): WorkspacePlanUsage {
  const limits = getPlanLimits(plan);
  const count = Math.max(0, Math.floor(workspaceCount));
  const limitReached = limits.maxWorkspaces !== null && count >= limits.maxWorkspaces;
  return {
    plan,
    workspaceCount: count,
    maxWorkspaces: limits.maxWorkspaces,
    limitReached,
    message: limitReached ? FREE_PLAN_LIMIT_MESSAGE : null,
  };
}

async function readCurrentSubscription(db: unknown, userId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await fromTable(db, "subscriptions")
    .select("plan, tier, plan_id, price_id, status, created_at")
    .eq("user_id", userId)
    .in("status", ["active", "trialing", "paid"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (missingOptionalPlanSurface(error)) return null;
    throw error;
  }
  return (data as Record<string, unknown> | null) ?? null;
}

async function readUserMetadata(db: unknown, userId: string): Promise<unknown> {
  const { data, error } = await fromTable(db, "users")
    .select("metadata")
    .eq("id", userId)
    .maybeSingle();
  if (error) {
    if (missingOptionalPlanSurface(error)) return null;
    throw error;
  }
  return (data as { metadata?: unknown } | null)?.metadata ?? null;
}

export async function getUserPlan(db: unknown, userId: string): Promise<UserPlan> {
  const subscription = await readCurrentSubscription(db, userId);
  const metadata = subscription ? null : await readUserMetadata(db, userId);
  return resolveUserPlan({ subscription, userMetadata: metadata });
}

export async function countUserWorkspaces(db: unknown, userId: string): Promise<number> {
  const { count, error } = await fromTable(db, "projects")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", userId)
    .is("deleted_at", null);

  if (error) throw error;
  return Math.max(0, count ?? 0);
}

export async function getWorkspacePlanUsage(db: unknown, userId: string): Promise<WorkspacePlanUsage> {
  const [plan, workspaceCount] = await Promise.all([
    getUserPlan(db, userId),
    countUserWorkspaces(db, userId),
  ]);
  return workspaceUsageFor(plan, workspaceCount);
}

export async function assertCanCreateWorkspace(db: unknown, userId: string): Promise<WorkspacePlanUsage> {
  const usage = await getWorkspacePlanUsage(db, userId);
  if (usage.limitReached) throw new PlanLimitError(usage);
  // TODO: move count+create into a Postgres RPC/transaction if workspace creation
  // becomes high-concurrency. Today this is the safest check available through
  // the existing Supabase client architecture.
  return usage;
}
