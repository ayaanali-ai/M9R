/**
 * Free-plan workspace limits.
 * ----------------------------------------------------------------------------
 * Pure entitlement tests plus structural checks for the server/UI wiring. The
 * live Supabase behavior is covered by the central service queries and RLS.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  FREE_PLAN_LIMIT_MESSAGE,
  resolveUserPlan,
  workspaceUsageFor,
} from "../src/lib/plan-limits-service.ts";

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

test("no subscription or plan row is treated as free", () => {
  assert.equal(resolveUserPlan({ subscription: null, userMetadata: null }), "free");
});

test("free user with 0 workspaces can create a workspace", () => {
  const usage = workspaceUsageFor("free", 0);
  assert.equal(usage.maxWorkspaces, 2);
  assert.equal(usage.limitReached, false);
});

test("free user with 1 workspace can create a second workspace", () => {
  const usage = workspaceUsageFor("free", 1);
  assert.equal(usage.maxWorkspaces, 2);
  assert.equal(usage.limitReached, false);
});

test("free user with 2 workspaces cannot create a third workspace", () => {
  const usage = workspaceUsageFor("free", 2);
  assert.equal(usage.limitReached, true);
  assert.equal(usage.message, FREE_PLAN_LIMIT_MESSAGE);
});

test("paid user is not blocked by the free cap", () => {
  const usage = workspaceUsageFor("paid", 12);
  assert.equal(usage.maxWorkspaces, null);
  assert.equal(usage.limitReached, false);
});

test("wrong-user and deleted workspaces are not counted", () => {
  const svc = read("src/lib/plan-limits-service.ts");
  const countFn = svc.slice(svc.indexOf("export async function countUserWorkspaces"));
  assert.match(countFn, /fromTable\(db, "projects"\)/);
  assert.match(countFn, /\.eq\("owner_id", userId\)/);
  assert.match(countFn, /\.is\("deleted_at", null\)/);
});

test("workspace creation is server-enforced before inserts", () => {
  const svc = read("src/lib/projects-service.ts");
  const createProject = svc.slice(svc.indexOf("export async function createProject"));
  const createDefault = svc.slice(svc.indexOf("async function createDefaultWorkspace"), svc.indexOf("/**\n * Resolve the workspace"));
  assert.match(createProject, /await assertCanCreateWorkspace\(db, userId\)/);
  assert.match(createDefault, /await assertCanCreateWorkspace\(db, userId\)/);

  const route = read("src/app/api/projects/route.ts");
  assert.match(route, /err instanceof PlanLimitError/);
  assert.match(route, /code: err\.code/);
});

test("dashboard create UI shows usage and disables creation at the free cap", () => {
  const projects = read("src/components/product/ProjectsView.tsx");
  const switcher = read("src/components/product/WorkspaceSwitcher.tsx");
  assert.match(projects, /workspaceUsage/);
  assert.match(projects, /createLimitReached/);
  assert.match(projects, /workspaceUsage\.workspaceCount/);
  assert.match(projects, /workspaceUsage\.maxWorkspaces/);
  assert.match(projects, /workspaceUsage\?\.message/);
  assert.match(switcher, /workspaceUsage/);
  assert.match(switcher, /createLimitReached/);
  assert.match(switcher, /workspaceUsage\?\.message/);
});
