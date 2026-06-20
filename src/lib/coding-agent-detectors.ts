// Coding-Agent Waste Detectors — turn a NormalizedManualTrace into qualitative,
// evidence-backed findings about common AI coding-agent waste patterns.
//
// CLAIM DISCIPLINE: These detectors read structured manual evidence only. They
// do NOT measure tokens, cost, latency, energy, or heat, and they invent no
// numbers. Findings are qualitative unless real measured trace data exists.
// Output is explicitly "detector findings from manual normalized evidence."

import type {
  NormalizedManualTrace,
  QualitativeLabel,
} from "@/lib/manual-trace-normalizer";

export type CodingAgentFinding = {
  id: string;
  type:
    | "redundant_file_read"
    | "build_fix_loop"
    | "ambiguous_edit_retry"
    | "scope_creep"
    | "claims_drift"
    | "duplicate_copy";
  title: string;
  severity: "low" | "medium" | "high";
  summary: string;
  evidence: string[];
  affectedFields: string[];
  preventionPlan: string[];
  confidence: "low" | "medium" | "high";
};

// Map a qualitative risk label to a finding severity. "none"/"unknown" yield no
// severity (no finding fires from the label alone).
function severityFromLabel(label: QualitativeLabel): CodingAgentFinding["severity"] | null {
  switch (label) {
    case "high":
      return "high";
    case "moderate":
      return "medium";
    case "low":
      return "low";
    default:
      return null; // none | unknown
  }
}

function bump(
  s: CodingAgentFinding["severity"],
): CodingAgentFinding["severity"] {
  return s === "low" ? "medium" : "high";
}

function hasPattern(trace: NormalizedManualTrace, needle: string): boolean {
  return trace.suspected_waste_patterns.some((p) =>
    p.toLowerCase().includes(needle.toLowerCase()),
  );
}

function linesMatching(items: string[], re: RegExp): string[] {
  return items.filter((l) => re.test(l));
}

// 1. Redundant File Read Detector
function detectRedundantFileRead(
  trace: NormalizedManualTrace,
): CodingAgentFinding | null {
  const labelSeverity = severityFromLabel(trace.repeated_context_risks);
  const patternHit =
    hasPattern(trace, "Repeated context") || hasPattern(trace, "Redundant edits");
  const evidenceLines = linesMatching(
    [...trace.limitations, ...trace.known_errors],
    /re-?read|modified since read|repeated (file|context)|inspect/i,
  );

  if (!labelSeverity && !patternHit && evidenceLines.length === 0) return null;

  const severity = labelSeverity ?? (patternHit ? "medium" : "low");
  const evidence: string[] = [];
  if (trace.repeated_context_risks !== "none" && trace.repeated_context_risks !== "unknown") {
    evidence.push(`repeated_context_risks = ${trace.repeated_context_risks}`);
  }
  if (patternHit) evidence.push("suspected_waste_patterns mentions repeated/redundant reads");
  evidence.push(...evidenceLines);

  return {
    id: "ca-redundant-file-read",
    type: "redundant_file_read",
    title: "Redundant file reads",
    severity,
    summary:
      "The run shows signs of re-reading or re-inspecting files (including 'modified since read' churn) rather than reading once and editing decisively.",
    evidence,
    affectedFields: ["repeated_context_risks", "suspected_waste_patterns", "limitations"],
    preventionPlan: [
      "Read each file once in a tight window, then edit before anything else can touch it.",
      "Avoid broad re-reads; target only the lines you intend to change.",
      "When tools/linters edit files mid-task, re-read the minimal region, not the whole file.",
    ],
    confidence: labelSeverity ? "medium" : "low",
  };
}

// 2. Build-Fix Loop Detector
function detectBuildFixLoop(
  trace: NormalizedManualTrace,
): CodingAgentFinding | null {
  const buildFailed = trace.build_result === "fail";
  const lintFailed = trace.lint_result === "fail";
  const patternHit = hasPattern(trace, "Build/lint fix loops");
  const correction = severityFromLabel(trace.correction_loops);
  const errorEvidence = linesMatching(
    trace.known_errors,
    /error|failed|build|lint|type ?error|syntax/i,
  );

  if (!buildFailed && !lintFailed && !patternHit && !correction && errorEvidence.length === 0)
    return null;

  let severity: CodingAgentFinding["severity"] = correction ?? "low";
  if (buildFailed || lintFailed) severity = bump(severity);

  const evidence: string[] = [];
  if (buildFailed) evidence.push("build_result = fail");
  if (lintFailed) evidence.push("lint_result = fail");
  if (trace.correction_loops !== "none" && trace.correction_loops !== "unknown") {
    evidence.push(`correction_loops = ${trace.correction_loops}`);
  }
  if (patternHit) evidence.push("suspected_waste_patterns mentions build/lint fix loops");
  evidence.push(...errorEvidence.slice(0, 5));

  return {
    id: "ca-build-fix-loop",
    type: "build_fix_loop",
    title: "Build/lint fix loop",
    severity,
    summary:
      "Repeated build/lint failures or correction loops suggest edits were made without verifying they compile/lint, causing rework.",
    evidence,
    affectedFields: ["build_result", "lint_result", "correction_loops", "known_errors"],
    preventionPlan: [
      "Build/lint after each major section rather than only at the end.",
      "Fix the root cause of a failure before making further edits.",
      "Cap correction attempts; stop and re-plan if the same error recurs.",
    ],
    confidence: buildFailed || lintFailed ? "high" : "medium",
  };
}

// 3. Ambiguous Edit Retry Detector
function detectAmbiguousEditRetry(
  trace: NormalizedManualTrace,
): CodingAgentFinding | null {
  const labelSeverity = severityFromLabel(trace.redundant_edit_risks);
  const patternHit = hasPattern(trace, "Redundant edits");
  const evidenceLines = linesMatching(
    [...trace.limitations, ...trace.known_errors],
    /ambiguous|non-?unique|anchor|re-?anchor|multiple matches|patch (failed|retry)|retry/i,
  );

  if (!labelSeverity && !patternHit && evidenceLines.length === 0) return null;

  return {
    id: "ca-ambiguous-edit-retry",
    type: "ambiguous_edit_retry",
    title: "Ambiguous edit retries",
    severity: labelSeverity ?? "low",
    summary:
      "Edits appear to have failed or been retried due to non-unique anchors or ambiguous matches, requiring re-anchoring.",
    evidence: [
      ...(labelSeverity ? [`redundant_edit_risks = ${trace.redundant_edit_risks}`] : []),
      ...(patternHit ? ["suspected_waste_patterns mentions redundant edits"] : []),
      ...evidenceLines,
    ],
    affectedFields: ["redundant_edit_risks", "suspected_waste_patterns", "known_errors"],
    preventionPlan: [
      "Anchor edits on a unique surrounding context, not a string that repeats.",
      "Prefer reading the exact region first, then replacing a uniquely-identified block.",
      "When a match is ambiguous, add more context instead of retrying the same anchor.",
    ],
    confidence: labelSeverity ? "medium" : "low",
  };
}

// 4. Broad Rewrite / Scope Creep Detector
function detectScopeCreep(
  trace: NormalizedManualTrace,
): CodingAgentFinding | null {
  const fileCount = trace.files_changed.length;
  const patternHit =
    hasPattern(trace, "Redundant edits") || hasPattern(trace, "rewrite");
  const sweepEvidence = linesMatching(
    [...trace.limitations, ...trace.commands_run],
    /\bsed\b|broad (sweep|rewrite)|many files|unrelated/i,
  );

  // Threshold is directional, not a measurement: many files touched is a scope
  // signal, not proof of waste.
  const manyFiles = fileCount >= 8;
  if (!manyFiles && !patternHit && sweepEvidence.length === 0) return null;

  const severity: CodingAgentFinding["severity"] =
    fileCount >= 14 ? "high" : fileCount >= 8 ? "medium" : "low";

  return {
    id: "ca-scope-creep",
    type: "scope_creep",
    title: "Broad rewrite / scope creep",
    severity,
    summary:
      "A large or broad set of files was touched (or a sweep was used), which risks changes beyond the requested scope.",
    evidence: [
      `files_changed count = ${fileCount}`,
      ...(patternHit ? ["suspected_waste_patterns mentions rewrites/redundant edits"] : []),
      ...sweepEvidence,
    ],
    affectedFields: ["files_changed", "commands_run", "suspected_waste_patterns"],
    preventionPlan: [
      "Scope each change to the minimum files required by the request.",
      "Replace broad sweeps (e.g. sed across many files) with targeted edits where feasible.",
      "If a wide change is necessary, state why and confirm it is in scope.",
    ],
    confidence: manyFiles ? "medium" : "low",
  };
}

// 5. Claims Drift Detector
function detectClaimsDrift(
  trace: NormalizedManualTrace,
): CodingAgentFinding | null {
  const labelSeverity = severityFromLabel(trace.claims_risks);
  const haystack = [
    trace.objective,
    ...trace.suspected_waste_patterns,
    ...trace.limitations,
  ].join(" \n ");
  const driftEvidence = linesMatching(
    haystack.split("\n"),
    /guaranteed|production-proven|exact (energy|heat|mass)|customer savings|orbital|mars|converts heat|solves/i,
  );

  if (!labelSeverity && driftEvidence.length === 0) return null;

  return {
    id: "ca-claims-drift",
    type: "claims_drift",
    title: "Claims drift risk",
    severity: labelSeverity ?? "medium",
    summary:
      "Wording in the run risks overclaiming (e.g. guaranteed savings; exact energy/heat/mass; customer or production validation; orbital/space claims).",
    evidence: [
      ...(labelSeverity ? [`claims_risks = ${trace.claims_risks}`] : []),
      ...driftEvidence.map((l) => l.trim()).filter(Boolean),
    ],
    affectedFields: ["claims_risks", "objective", "limitations"],
    preventionPlan: [
      "Downgrade absolute claims to 'detected', 'estimated', or 'modeled'.",
      "Keep energy/heat/burden labeled as configurable estimates with the required caveat.",
      "Never assert customer savings, production validation, or exact physical figures.",
    ],
    confidence: labelSeverity ? "high" : "medium",
  };
}

// 6. Duplicate Copy / Repeated Caveat Detector
function detectDuplicateCopy(
  trace: NormalizedManualTrace,
): CodingAgentFinding | null {
  const evidence = linesMatching(
    [...trace.limitations, ...trace.known_errors],
    /caveat|duplicate|centraliz|repeated (copy|inline)|inline cop|fixture/i,
  );
  // Also flag if the same file path appears to host repeated copy concerns via
  // notes; keep simple and qualitative.
  if (evidence.length === 0) return null;

  return {
    id: "ca-duplicate-copy",
    type: "duplicate_copy",
    title: "Duplicate copy / repeated caveat",
    severity: "low",
    summary:
      "Evidence suggests repeated inline copies of caveats, claims text, sample numbers, or fixtures that should be centralized into one source.",
    evidence,
    affectedFields: ["limitations", "known_errors"],
    preventionPlan: [
      "Centralize the caveat/claims text into one exported constant and import it.",
      "Hold sample numbers in a single fixture module; derive dependent values.",
      "Avoid pasting the same block into multiple pages/components.",
    ],
    confidence: "low",
  };
}

const DETECTORS = [
  detectRedundantFileRead,
  detectBuildFixLoop,
  detectAmbiguousEditRetry,
  detectScopeCreep,
  detectClaimsDrift,
  detectDuplicateCopy,
];

export function detectCodingAgentWaste(
  trace: NormalizedManualTrace,
): CodingAgentFinding[] {
  return DETECTORS.map((d) => d(trace)).filter(
    (f): f is CodingAgentFinding => f !== null,
  );
}
