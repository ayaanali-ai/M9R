/**
 * Projects (Workspaces) Service — OathLock
 * ----------------------------------------------------------------------------
 * Read/create operations for a user's projects, which OathLock surfaces as
 * "workspaces". Runs as the signed-in user (cookie session) so RLS applies and
 * ownership is correct.
 *
 * The "active" workspace is a UI/session concept stored in a cookie
 * (see lib/active-project), not a DB column — switching is instant and
 * per-browser without a schema change.
 */

import { createClient } from "@/lib/supabase/server";

export class ProjectsServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "ProjectsServiceError";
    this.code = code;
    this.status = status;
  }
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
}

type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
};

function mapRow(row: ProjectRow): ProjectItem {
  return { id: row.id, name: row.name, description: row.description, createdAt: row.created_at };
}

async function requireUserDb() {
  const db = await createClient();
  if (!db) throw new ProjectsServiceError("Supabase is not configured.", "DB_NOT_CONFIGURED", 503);
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) throw new ProjectsServiceError("Sign in to manage workspaces.", "UNAUTHENTICATED", 401);
  return { db, userId: user.id };
}

const COLUMNS = "id, name, description, created_at";

/** List the signed-in user's workspaces, oldest first (the default is first). */
export async function listProjects(): Promise<ProjectItem[]> {
  const { db, userId } = await requireUserDb();
  const { data, error } = await db
    .from("projects")
    .select(COLUMNS)
    .eq("owner_id", userId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("listProjects failed:", error.message);
    throw new ProjectsServiceError("Failed to list workspaces.", "LIST_FAILED", 500);
  }
  return (data ?? []).map((r) => mapRow(r as ProjectRow));
}

/** Create a new workspace owned by the signed-in user. */
export async function createProject(name: string, description?: string): Promise<ProjectItem> {
  if (!name?.trim()) throw new ProjectsServiceError("Workspace name is required.", "BAD_INPUT", 400);
  const { db, userId } = await requireUserDb();

  const { data, error } = await db
    .from("projects")
    .insert({ owner_id: userId, name: name.trim(), description: description?.trim() || null })
    .select(COLUMNS)
    .single();
  if (error || !data) {
    console.error("createProject failed:", error?.message);
    throw new ProjectsServiceError("Failed to create the workspace.", "CREATE_FAILED", 500);
  }
  return mapRow(data as ProjectRow);
}

/** Confirm a project belongs to the signed-in user (used before switching to it). */
export async function userOwnsProject(projectId: string): Promise<boolean> {
  const { db, userId } = await requireUserDb();
  const { data } = await db
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("owner_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  return Boolean(data);
}
