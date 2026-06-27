/**
 * Guided Analyze Flow v0 tests.
 *
 * Guards the first-time experience: honest copy, "session" (not "trace") as the
 * lead word, consent-gated analysis, redaction-before-analysis, the right
 * agent install targets, and that analysis still routes through the existing
 * evidence-reliability pipeline unchanged.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { redactSession } from "../src/lib/session-redaction.ts";
import { canRunAnalysis } from "../src/lib/analyze-flow.ts";
import { AGENTS, agentInfo, detectAgentFromText, normalizeAgentKind, SESSION_SAFETY_NOTE } from "../src/lib/agent-targets.ts";
import { generateRulesFile } from "../src/lib/rules-file-generator.ts";
import { inspectTraceInput, canGenerate } from "../src/lib/trace-inspection.ts";
import { normalizeToTrace } from "../src/lib/normalize-trace.ts";
import { generateBlackboxReport } from "../src/lib/blackbox-report.ts";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const SOURCES = [
  read("src/components/product/GuidedAnalyze.tsx"),
  read("src/components/report/RuleInstallPanel.tsx"),
  read("src/lib/agent-targets.ts"),
  read("src/lib/session-redaction.ts"),
  read("src/app/analyze/page.tsx"),
].join("\n");

const BANNED = [
  /chain of custody/i,
  /chain-of-custody/i,
  /cryptograph/i,
  /\bMTM\b/,
  /model-to-model/i,
  /real-time supervision/i,
  /automatic monitoring/i,
  /background logging/i,
  /spyware/i,
  /guaranteed sav/i,
  /guaranteed prevent/i,
];

test("guided flow copy avoids banned language", () => {
  for (const re of BANNED) {
    assert.ok(!re.test(SOURCES), `guided flow must not contain ${re}`);
  }
});

test('"trace" is not the primary first-time wording on the analyze page', () => {
  const page = read("src/app/analyze/page.tsx");
  // The page leads with "Analyze agent session" and uses "session" language.
  assert.match(page, /Analyze agent session/);
  assert.match(page, /coding-agent session/i);
  // The H1 must not lead with "Trace".
  const h1 = page.match(/<h1[^>]*>([^<]+)</)?.[1] ?? "";
  assert.ok(!/^\s*trace/i.test(h1), `H1 should not lead with "trace": ${h1}`);
});

test("guided flow uses session-first vocabulary in its steps", () => {
  const flow = read("src/components/product/GuidedAnalyze.tsx");
  assert.match(flow, /Drop a session file or paste a transcript/);
  assert.match(flow, /Paste session/);
  assert.match(flow, /Upload session file/);
  assert.match(flow, /Try sample session/);
});

test("analyze action is disabled until both consent boxes are checked", () => {
  const base = { ready: true, analyzing: false };
  assert.equal(canRunAnalysis({ ...base, consentReviewed: false, consentImperfect: false }), false);
  assert.equal(canRunAnalysis({ ...base, consentReviewed: true, consentImperfect: false }), false);
  assert.equal(canRunAnalysis({ ...base, consentReviewed: false, consentImperfect: true }), false);
  assert.equal(canRunAnalysis({ ...base, consentReviewed: true, consentImperfect: true }), true);
  // Not ready (unparseable) blocks analysis even with consent.
  assert.equal(
    canRunAnalysis({ ready: false, analyzing: false, consentReviewed: true, consentImperfect: true }),
    false,
  );
});

test("source selector includes both Claude Code CLI and Claude Desktop / web (plus Cursor, Codex, Other)", () => {
  const kinds = AGENTS.map((a) => a.kind);
  for (const k of ["claude-code", "claude-app", "cursor", "codex", "other"]) {
    assert.ok(kinds.includes(k as (typeof kinds)[number]), `missing agent ${k}`);
  }
  // The two Claude paths are NOT collapsed into one and carry the right labels.
  assert.equal(agentInfo("claude-code").label, "Claude Code CLI");
  assert.equal(agentInfo("claude-app").label, "Claude Desktop / web");
});

test("legacy claude_code values map to Claude Code CLI", () => {
  assert.equal(normalizeAgentKind("claude_code"), "claude-code");
  assert.equal(normalizeAgentKind("claude"), "claude-code");
  assert.equal(normalizeAgentKind("claude-app"), "claude-app");
  assert.equal(normalizeAgentKind("cursor"), "cursor");
  assert.equal(normalizeAgentKind("unknown-thing"), "other");
});

test("auto-detect distinguishes Claude Code CLI markers from generic Claude conversation", () => {
  // CLI markers → Claude Code CLI.
  assert.equal(detectAgentFromText("⏺ Bash(npm test) in Claude Code"), "claude-code");
  assert.equal(detectAgentFromText("Inside Claude Code I ran /export session.txt"), "claude-code");
  // Generic Claude conversation without tool/terminal markers → Claude Desktop / web.
  assert.equal(
    detectAgentFromText("I asked Claude to help me write an essay and it replied with prose."),
    "claude-app",
  );
  assert.equal(detectAgentFromText("Cursor Composer edited app/x.ts"), "cursor");
  assert.equal(detectAgentFromText("codex exec ran the command"), "codex");
  assert.equal(detectAgentFromText("just some plain prose with no agent markers"), null);
});

test("Claude Code CLI guidance includes /export; Claude Desktop/web does not lead with it", () => {
  const cli = agentInfo("claude-code").getSessionCopy;
  assert.match(cli, /\/export/, "Claude Code CLI guidance must mention /export");
  assert.match(cli, /JSONL/i, "Claude Code CLI guidance mentions local JSONL for advanced users");

  const app = agentInfo("claude-app").getSessionCopy;
  assert.ok(!/\/export/.test(app), "Claude Desktop/web guidance must not use /export as the main path");
  assert.match(app, /copy the relevant conversation text/i, "Claude Desktop/web says manually copy text");
  assert.match(app, /Settings\s*→\s*Privacy/i, "Claude Desktop/web mentions account export with review");
});

test("help drawer carries practical, agent-specific session-getting instructions", () => {
  const cursor = agentInfo("cursor").getSessionCopy;
  assert.match(cursor, /Composer|Chat/);
  const codex = agentInfo("codex").getSessionCopy;
  assert.match(codex, /transcript|session output/i);
  // The honest safety line is always shown.
  assert.match(SESSION_SAFETY_NOTE, /Do not upload secrets/i);
  assert.ok(read("src/components/product/GuidedAnalyze.tsx").includes("SESSION_SAFETY_NOTE"));
});

test("rule install panel maps each agent to the correct export target", () => {
  // Claude Code CLI → CLAUDE.md
  assert.deepEqual(agentInfo("claude-code").installFormats, ["claude"]);
  assert.equal(generateRulesFile("claude", [], { sessionName: "s" }).filename, "CLAUDE.md");

  // Claude Desktop / web → generic copy block (plain), NOT CLAUDE.md.
  assert.deepEqual(agentInfo("claude-app").installFormats, ["plain"]);
  assert.equal(generateRulesFile("plain", [], { sessionName: "s" }).format, "plain");

  // Cursor → .cursor/rules/oathlock.mdc (+ AGENTS.md optional)
  assert.deepEqual(agentInfo("cursor").installFormats, ["cursor", "agents"]);
  assert.equal(generateRulesFile("cursor", [], { sessionName: "s" }).filename, ".cursor/rules/oathlock.mdc");
  assert.equal(generateRulesFile("agents", [], { sessionName: "s" }).filename, "AGENTS.md");

  // Codex → AGENTS.md
  assert.deepEqual(agentInfo("codex").installFormats, ["agents"]);

  // Generic → plain copy block
  assert.deepEqual(agentInfo("other").installFormats, ["plain"]);
  assert.equal(generateRulesFile("plain", [], { sessionName: "s" }).format, "plain");
});

test("each agent's install explanation is short and present", () => {
  for (const a of AGENTS) {
    assert.ok(a.installExplanation.length > 0);
    assert.ok(a.installExplanation.startsWith("Use this when"), a.installExplanation);
  }
});

test("pasted/uploaded text is redacted BEFORE analysis (secret never reaches the pipeline)", async () => {
  const secret = "sk-abcdefghijklmnopqrstuvwxyz1234";
  const session = `## User\nFix the build.\n\n## Assistant\n$ OPENAI_API_KEY=${secret} npm run build\nError: build failed\n$ npm run build\nError: build failed`;

  // Step 3 of the flow: redact, then inspect the REDACTED text.
  const redaction = redactSession(session);
  assert.ok(!redaction.redactedText.includes(secret), "secret removed before analysis");

  const inspection = inspectTraceInput(redaction.redactedText);
  assert.ok(canGenerate(inspection), "redacted session is still analyzable");
  assert.ok(inspection.state === "valid" || inspection.state === "warning");
  const handoffJson = inspection.handoffJson;
  assert.ok(!handoffJson.includes(secret), "secret never reaches the hand-off JSON");

  // Step 4: existing pipeline runs unchanged and preserves evidence reliability.
  const trace = normalizeToTrace(JSON.parse(handoffJson));
  const report = await generateBlackboxReport(trace);
  assert.ok(report.parserConfidence, "report still carries parser confidence");
  assert.ok(typeof report.noNewRuleRecommended === "boolean", "no-new-rule state preserved");
  // Behavioral analysis still works with no usage metadata.
  assert.equal(report.parserConfidence.usageFieldsDetected, false);
  assert.ok(!JSON.stringify(report).includes(secret), "report contains no secret");
});
