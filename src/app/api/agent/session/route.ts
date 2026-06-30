import { NextRequest, NextResponse } from "next/server";
import { sanitizeString, containsActiveContent } from "@/lib/agent-join";
import {
  authenticateAgent,
  bearerFrom,
  recordAgentSession,
  recordRecommendedRulesForAgent,
} from "@/lib/agent-join-service";
import { linkSessionToRun } from "@/lib/agent-run-service";
import { analyzeAgentSession, buildAgentSessionResponse } from "@/lib/agent-session-analysis";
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
    const analysis = await analyzeAgentSession(sessionText, sessionFormat ? `session.${sessionFormat}` : undefined, {
      humanApprovedSubmission: true,
      rulesLoaded: body.rules_loaded,
    });
    const responseBody = buildAgentSessionResponse(analysis, {
      rulesLoaded: body.rules_loaded,
      rulesFollowed: body.rules_followed,
      rulesViolated: body.rules_violated,
      redactionStatus,
    });

    // Persist honest metadata only (no raw content). Best-effort.
    const sessionId = await recordAgentSession(agent, {
      agentKind,
      sessionFormat,
      sourceQuality: analysis.sourceQuality,
      humanApproved: true,
      findingsCount: analysis.findingsCount,
      rulesGenerated: analysis.rules.activeCount + analysis.rules.needsReviewCount,
      summary: analysis.rules.message,
      ruleHealth: responseBody.rule_health,
      behavior: {
        retries: analysis.behavior.retries,
        repeatedCommands: analysis.behavior.repeatedCommands,
        repeatedFileEdits: analysis.behavior.repeatedFileEdits,
        failedCommands: analysis.behavior.failedCommands,
        toolCalls: analysis.behavior.toolCalls,
        changedFiles: analysis.behavior.changedFiles,
        verificationPresent: analysis.behavior.verificationPresent,
        totalTokens: analysis.usage.totalTokens,
        costUsd: analysis.usage.cost,
        inputTokens: analysis.usage.inputTokens,
        outputTokens: analysis.usage.outputTokens,
        testsPassed: analysis.qualitySignals.testsPassed,
        buildPassed: analysis.qualitySignals.buildPassed,
        lintPassed: analysis.qualitySignals.lintPassed,
        humanApproval: analysis.qualitySignals.humanApproval,
      },
    });

    // Persist any generated rules as RECOMMENDED (needs_review) so the human can
    // promote them in the dashboard. Never auto-activated. Best-effort.
    if (analysis.generatedRules.length > 0) {
      await recordRecommendedRulesForAgent(
        agent,
        analysis.generatedRules.map((r) => ({
          title: r.title,
          body: r.body,
          ruleType: r.ruleType,
          confidence: r.confidence,
          evidenceSummary: r.evidenceSummary,
          sourceFindingId: r.sourceFindingId,
          expectedPrevention: r.expectedPrevention,
        })),
        sessionFormat ? `agent session (${sessionFormat})` : "agent session",
        sessionId,
      );
    }

    // The CLI links a submission to its active run by run_id (telemetry only).
    const runId = sanitizeString(body.run_id, 64);

    // If linked to a run, store the conservative Rule Health snapshot on it so the
    // dashboard two-run proof can show whether the loaded rule held. Counts +
    // per-rule status only — never session content. The linkage RESULT is surfaced
    // so the CLI never claims a run is proof-ready when linkage/persistence failed.
    let runLinkage: { run_linked: boolean; snapshots_persisted: boolean; linked_run_id: string | null; migration_required: boolean; warnings: string[] } | null = null;
    if (runId) {
      const rh = responseBody.rule_health;
      const warnings: string[] = [];
      try {
        const result = await linkSessionToRun(agent, runId, sessionId, {
          complete: true,
          behavior: {
            retries: analysis.behavior.retries,
            repeatedCommands: analysis.behavior.repeatedCommands,
            repeatedFileEdits: analysis.behavior.repeatedFileEdits,
            failedCommands: analysis.behavior.failedCommands,
            toolCalls: analysis.behavior.toolCalls,
            changedFiles: analysis.behavior.changedFiles,
            verificationPresent: analysis.behavior.verificationPresent,
            totalTokens: analysis.usage.totalTokens,
            costUsd: analysis.usage.cost,
            inputTokens: analysis.usage.inputTokens,
            outputTokens: analysis.usage.outputTokens,
            testsPassed: analysis.qualitySignals.testsPassed,
            buildPassed: analysis.qualitySignals.buildPassed,
            lintPassed: analysis.qualitySignals.lintPassed,
            humanApproval: analysis.qualitySignals.humanApproval,
          },
          ruleHealth: rh
            ? {
                evaluated: rh.evaluated,
                summary: rh.summary as unknown as Record<string, number>,
                items: Array.isArray(rh.items)
                  ? rh.items.map((it) => ({
                      status: String(it.status),
                      title: typeof it.title === "string" ? it.title : undefined,
                      evidenceLevel: typeof it.evidenceLevel === "string" ? it.evidenceLevel : undefined,
                    }))
                  : [],
              }
            : null,
        });
        if (result.warning) warnings.push(result.warning);
        // Rule Health was evaluated but neither the run row nor (implicitly) the
        // session snapshot could persist it → say so rather than pretend.
        if (!result.runLinked) {
          warnings.push("This submission is NOT linked to a run, so two-run proof/compare will not be available for it.");
        }
        runLinkage = {
          run_linked: result.runLinked,
          snapshots_persisted: result.snapshotsPersisted,
          linked_run_id: result.linkedRunId,
          migration_required: result.migrationRequired,
          warnings,
        };
      } catch (err) {
        // Defensive: linkSessionToRun reports failures via its result, but never
        // let an unexpected throw turn into a silent ok:true with broken proof.
        console.error("linkSessionToRun failed:", err instanceof Error ? err.message : err);
        runLinkage = {
          run_linked: false,
          snapshots_persisted: false,
          linked_run_id: null,
          migration_required: false,
          warnings: ["Run linkage failed unexpectedly; two-run proof will not be available for this run."],
        };
      }
    }

    return NextResponse.json(runLinkage ? { ...responseBody, ...runLinkage } : responseBody);
  } catch (err) {
    return handleAgentError(err);
  }
}
