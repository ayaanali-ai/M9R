/**
 * /api/agent/session response contract — Rule Health wiring
 * ----------------------------------------------------------------------------
 * Guards the regression the production smoke surfaced: the session response must
 * always carry a `rule_health` section, and it must be evaluated whenever the
 * caller sends a non-empty `rules_loaded` (as the direct API smoke did).
 *
 * We exercise the real response builder over the real analysis pipeline (no DB,
 * no auth, no network — those stay in the route), and statically assert the
 * route delegates to the builder so the wiring can't silently regress.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  analyzeAgentSession,
  buildAgentSessionResponse,
} from "../src/lib/agent-session-analysis.ts";

// A realistic edit-thrash session: the same file edited many times for one fix.
const EDIT_THRASH_SESSION = `# Claude Code session

## User
Fix the failing auth test.

## Assistant
I'll update the handler.

\`\`\`bash
$ npm test
FAIL src/auth.test.ts
\`\`\`

Edit(src/auth.ts)
Edit(src/auth.ts)
Edit(src/auth.ts)
Edit(src/auth.ts)
Edit(src/auth.ts)

\`\`\`bash
$ npm test
FAIL src/auth.test.ts
\`\`\`

Edit(src/auth.ts)
Edit(src/auth.ts)
`;

const SMOKE_RULES_LOADED = [
  {
    id: "smoke-edit-thrash",
    title: "Inspect root cause before re-editing the same file",
    rule_type: "edit_thrash_prevention",
  },
];

test("session response always includes a rule_health section", async () => {
  const analysis = await analyzeAgentSession("just some plain text, nothing technical");
  const body = buildAgentSessionResponse(analysis, {
    rulesLoaded: [],
    redactionStatus: "human_reviewed",
  });

  assert.ok("rule_health" in body, "rule_health must always be present");
  // No loaded rules → evaluated false (honest), but the key still exists.
  assert.equal(body.rule_health.evaluated, false);
  assert.equal(body.redaction_status, "human_reviewed");
  assert.equal(body.ok, true);
});

test("rule_health.evaluated === true when rules_loaded is sent (smoke payload)", async () => {
  const analysis = await analyzeAgentSession(EDIT_THRASH_SESSION, "session.markdown_export");
  const body = buildAgentSessionResponse(analysis, {
    rulesLoaded: SMOKE_RULES_LOADED,
    rulesFollowed: [],
    rulesViolated: [],
    redactionStatus: "human_reviewed",
  });

  assert.equal(body.rule_health.evaluated, true);
  assert.equal(body.rule_health.items.length, 1);
  assert.equal(body.rule_health.items[0].rule_id, "smoke-edit-thrash");
  // The summary buckets must add up to the loaded rule count.
  const total = Object.values(body.rule_health.summary).reduce((a, b) => a + b, 0);
  assert.equal(total, 1);
  assert.match(body.next_step, /Review rule candidates in the dashboard and promote the ones you trust\./);
});

test("route delegates response shaping to buildAgentSessionResponse", () => {
  const routeSrc = readFileSync(
    resolve(process.cwd(), "src/app/api/agent/session/route.ts"),
    "utf8",
  );
  assert.match(routeSrc, /buildAgentSessionResponse/, "route must call the response builder");
  assert.match(routeSrc, /rulesLoaded:\s*body\.rules_loaded/, "route must pass rules_loaded through");
});
