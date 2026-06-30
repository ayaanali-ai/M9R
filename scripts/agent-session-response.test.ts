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

// Structured evidence summary: lists a changed file and command-tied test
// results as plain markdown (no agent-native tool calls).
const STRUCTURED_EVIDENCE_SESSION = `# Session

Changed file:
- scripts/oathlock-cli.test.ts

Focused test:
Command:
node --import ./scripts/register-alias.mjs --test ./scripts/oathlock-cli.test.ts

Result:
passed, 28/28

Full test:
Command:
npm test

Result:
passed, 455/455

No commit or push was performed.
No secrets exposed.
`;

test("structured markdown evidence yields files_edited 1 and a measurability block", async () => {
  const analysis = await analyzeAgentSession(STRUCTURED_EVIDENCE_SESSION, "session.markdown_export", {
    humanApprovedSubmission: true,
  });
  const body = buildAgentSessionResponse(analysis, { rulesLoaded: [], redactionStatus: "human_reviewed" });

  // files_edited reflects the explicitly listed changed file (was 0 before).
  assert.equal(body.parser_confidence.filesEdited, 1);

  // The measurability block carries the objective signals OathLock extracted.
  assert.equal(body.measurable_signals.hasObjectiveSignals, true);
  assert.equal(body.measurable_signals.changedFiles, 1);
  assert.equal(body.measurable_signals.tests, "focused passed, full passed");
  assert.equal(body.measurable_signals.build, "not supplied");
  assert.equal(body.measurable_signals.lint, "not supplied");
  assert.equal(body.measurable_signals.humanApproval, "supplied");

  // Derived compare-layer signals are populated (later run will carry these).
  assert.equal(analysis.qualitySignals.testsPassed, true);
  assert.equal(analysis.qualitySignals.humanApproval, true);
});

test("markdown Human approval supplied yields measurable approval without CLI flag", async () => {
  const analysis = await analyzeAgentSession(
    `${STRUCTURED_EVIDENCE_SESSION}\nHuman approval:\nsupplied\n`,
    "session.markdown_export",
  );

  assert.equal(analysis.measurableSignals.humanApproval, "supplied");
  assert.equal(analysis.qualitySignals.humanApproval, true);
});

test("markdown Human approval pending does not count without CLI approval", async () => {
  const analysis = await analyzeAgentSession(
    `${STRUCTURED_EVIDENCE_SESSION}\nHuman approval: pending\n`,
    "session.markdown_export",
  );

  assert.equal(analysis.measurableSignals.humanApproval, "not supplied");
  assert.equal(analysis.qualitySignals.humanApproval, false);
});

test("route delegates response shaping to buildAgentSessionResponse", () => {
  const routeSrc = readFileSync(
    resolve(process.cwd(), "src/app/api/agent/session/route.ts"),
    "utf8",
  );
  assert.match(routeSrc, /buildAgentSessionResponse/, "route must call the response builder");
  assert.match(routeSrc, /rulesLoaded:\s*body\.rules_loaded/, "route must pass rules_loaded through");
});
