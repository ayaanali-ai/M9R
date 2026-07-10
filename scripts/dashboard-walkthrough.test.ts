import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

test("dashboard has no guided walkthrough component or auto-start flow", () => {
  assert.equal(existsSync(resolve(root, "src/components/product/DashboardWalkthrough.tsx")), false);
  assert.equal(existsSync(resolve(root, "src/lib/dashboard-walkthrough.ts")), false);
  const shell = read("src/components/product/ProductShell.tsx");
  assert.doesNotMatch(shell, /Walkthrough|walkthrough-target|data-tour/);
});

test("Help provides static product documentation without launching a tour", () => {
  const help = read("src/app/dashboard/help/page.tsx");
  assert.match(help, /How OathLock works/);
  assert.match(help, /What is a Run Passport\?/);
  assert.doesNotMatch(help, /guided walkthrough|WalkthroughTrigger|data-tour/i);
});

test("reviewer demo remains seeded and local-only without a guided checklist", () => {
  const page = read("src/app/dashboard/agents/page.tsx");
  const demo = read("src/components/product/ReviewerDemoWorkspace.tsx");
  assert.match(page, /isReviewerDemoAppMetadata/);
  assert.match(demo, /Seeded\/redacted evidence/);
  assert.match(demo, /No production record is changed/);
  assert.doesNotMatch(demo, /fetch\(|walkthrough|checklist|data-tour/i);
});
