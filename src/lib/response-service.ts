/**
 * Response Service — DB-facing writes/reads for Run Room exchanges (Phase 3).
 * ----------------------------------------------------------------------------
 * Same trust model as dispatch-service.ts: service-role writes scoped in app
 * code, cookie-client reads scoped by RLS.
 */

import { supabase } from "@/lib/supabase";
import { createClient } from "@/lib/supabase/server";
import { AgentJoinError } from "@/lib/agent-join-service";
import { validateResponse, type ResponseInput, type ResponseType, type ResponseSenderRole } from "@/lib/response";

function requireService() {
  if (!supabase) {
    throw new AgentJoinError("OathLock agent backend is not configured.", "DB_NOT_CONFIGURED", 503);
  }
  return supabase;
}

/** Same "migration not applied yet" fallback as dispatch-service.ts. */
function isMissingTableError(err: { code?: string | null; message?: string | null } | null): boolean {
  if (!err) return false;
  return err.code === "42P01" || err.code === "PGRST205" || /Could not find the table/i.test(err.message ?? "");
}

export interface PublishResponseResult {
  ok: boolean;
  id: string | null;
  errors: string[];
}

export async function publishResponse(input: ResponseInput): Promise<PublishResponseResult> {
  const result = validateResponse(input);
  if (!result.ok || !result.normalized) {
    return { ok: false, id: null, errors: result.errors.map((e) => `${e.field}: ${e.message}`) };
  }
  const r = result.normalized;

  try {
    const db = requireService();
    const { data, error } = await db
      .from("responses")
      .insert({
        workspace_id: r.workspaceId,
        run_id: r.runId,
        dispatch_id: r.dispatchId,
        schema_version: r.schemaVersion,
        type: r.type,
        sender_role: r.senderRole,
        sender: r.sender,
        recipient: r.recipient,
        body: r.body,
        scope: r.scope,
        resolution_state: r.resolutionState,
      })
      .select("id")
      .single();

    if (error) {
      if (isMissingTableError(error)) return { ok: true, id: null, errors: [] };
      console.error("publishResponse failed:", error.message, error.code);
      return { ok: false, id: null, errors: [error.message] };
    }

    // A resolving Response closes the Dispatch it answers (best-effort — this
    // never blocks the Response itself from having been recorded).
    if (r.dispatchId && r.resolutionState === "resolved") {
      const { error: dispatchError } = await db
        .from("dispatches")
        .update({ resolution_state: "resolved" })
        .eq("id", r.dispatchId);
      if (dispatchError && !isMissingTableError(dispatchError)) {
        console.error("resolving parent dispatch failed:", dispatchError.message, dispatchError.code);
      }
    }

    return { ok: true, id: (data as { id: string }).id, errors: [] };
  } catch (err) {
    console.error("publishResponse threw:", err instanceof Error ? err.message : err);
    return { ok: false, id: null, errors: ["Response publish failed."] };
  }
}

export interface ResponseEntry {
  id: string;
  runId: string;
  dispatchId: string | null;
  type: ResponseType;
  senderRole: ResponseSenderRole;
  sender: string;
  recipient: string;
  body: string;
  scope: string[];
  resolutionState: string;
  createdAt: string;
}

/** Read all Responses for one run (RLS-scoped) — used to build the Run Thread. */
export async function listResponsesForRun(runId: string): Promise<ResponseEntry[]> {
  const db = await createClient();
  if (!db) return [];
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return [];

  const { data, error } = await db
    .from("responses")
    .select("id, run_id, dispatch_id, type, sender_role, sender, recipient, body, scope, resolution_state, created_at")
    .eq("run_id", runId)
    .order("created_at", { ascending: true });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  return ((data ?? []) as Array<{
    id: string;
    run_id: string;
    dispatch_id: string | null;
    type: string;
    sender_role: string;
    sender: string;
    recipient: string;
    body: string;
    scope: string[] | null;
    resolution_state: string;
    created_at: string;
  }>).map((row) => ({
    id: row.id,
    runId: row.run_id,
    dispatchId: row.dispatch_id,
    type: row.type as ResponseType,
    senderRole: row.sender_role as ResponseSenderRole,
    sender: row.sender,
    recipient: row.recipient,
    body: row.body,
    scope: row.scope ?? [],
    resolutionState: row.resolution_state,
    createdAt: row.created_at,
  }));
}
