import { NextRequest, NextResponse } from "next/server";
import { sanitizeString, containsActiveContent } from "@/lib/agent-join";
import {
  authenticateAgent,
  bearerFrom,
  recordAgentSession,
} from "@/lib/agent-join-service";
import { analyzeAgentSession } from "@/lib/agent-session-analysis";
import { evaluateRuleHealth } from "@/lib/rule-health";
import { handleAgentError } from "../_shared";

// ---------------------------------------------------------------------------
// POST /api/agent/session — submit an approved, redacted session for analysis.
//
// Requires a Bearer agent token + scope. human_approved_submission MUST be true.
// Reuses the EXISTING redaction → normalize → report → rules pipeline (via
// analyzeAgentSession) — it does not duplicate report logic. Raw session content
// is never logged or persisted; only honest metadata is stored.
// ---------------------------------------------------------------------------

export const maxDuration = 60;

const MAX_SESSION_CHARS = 500_000; // generous, but bounded.

export async function POST(req: NextRequest) {
  try {
    const agent = await authenticateAgent(bearerFrom(req.headers.get("authorization")));
    if (!agent) {
      return NextResponse.json({ error: "Invalid or missing agent token." }, { status: 401 });
    }
    if (!agent.scopes.includes("session:submit")) {
      return NextResponse.json({ error: "Token lacks session:submit scope." }, { status: 403 });
    }

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    // Consent gate — without explicit human approval we never analyze content.
    if (body.human_approved_submission !== true) {
      return NextResponse.json(
        { error: "human_approved_submission must be true. Ask the human before submitting." },
        { status: 403 },
      );
    }

    const agentKind = sanitizeString(body.agent_kind, 32) || null;
    const sessionFormat = sanitizeString(body.session_format, 32) || null;
    const redactionStatus = sanitizeString(body.redaction_status, 32) || null;

    const sessionText =
      typeof body.session_text === "string"
        ? body.session_text
        : typeof body.session_summary === "string"
          ? body.session_summary
          : "";

    if (!sessionText.trim()) {
      return NextResponse.json(
        { error: "Provide session_text or session_summary." },
        { status: 400 },
      );
    }
    if (sessionText.length > MAX_SESSION_CHARS) {
      return NextResponse.json({ error: "Session is too large." }, { status: 413 });
    }
    if (containsActiveContent(sessionText)) {
      return NextResponse.json({ error: "Prohibited content detected." }, { status: 400 });
    }

    // Run the existing pipeline (re-redacts defensively; never logs raw content).
    const analysis = await analyzeAgentSession(sessionText, sessionFormat ? `session.${sessionFormat}` : undefined);

    // Rule Health — compare this session against the rules the agent loaded.
    // Evidence-based and conservative; agent self-reports never override findings.
    const ruleHealth = evaluateRuleHealth({
      rulesLoaded: body.rules_loaded,
      findings: analysis.findings,
      signals: {
        filesEdited: analysis.parserConfidence.filesEdited,
        commandsDetected: analysis.parserConfidence.commandsDetected,
        turnsDetected: analysis.parserConfidence.turnsDetected,
        parserConfidence: analysis.parserConfidence.confidence,
      },
      agentReported: {
        followed: body.rules_followed,
        violated: body.rules_violated,
      },
    });

    // Persist honest metadata only (no raw content). Best-effort.
    await recordAgentSession(agent, {
      agentKind,
      sessionFormat,
      sourceQuality: analysis.sourceQuality,
      humanApproved: true,
      findingsCount: analysis.findingsCount,
      rulesGenerated: analysis.rules.activeCount + analysis.rules.needsReviewCount,
      summary: analysis.rules.message,
    });

    return NextResponse.json({
      ok: true,
      redaction_status: redactionStatus,
      source_quality: analysis.sourceQuality,
      source_quality_label: analysis.sourceLabel,
      parser_confidence: analysis.parserConfidence,
      findings: analysis.findings,
      findings_count: analysis.findingsCount,
      rules: analysis.rules,
      rule_health: ruleHealth,
      no_new_rule_reason: analysis.noNewRuleReason,
      server_redaction: analysis.redaction,
      note: analysis.note,
      next_step:
        analysis.rules.recommended
          ? "Review the generated rules in your OathLock dashboard; promote the ones you trust so future runs can fetch them."
          : "No evidence-backed rules were generated from this session. Run again and submit a session with clearer execution evidence.",
    });
  } catch (err) {
    return handleAgentError(err);
  }
}
