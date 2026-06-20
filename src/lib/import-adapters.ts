// Import Adapters — convert existing AI coding-session logs/summaries into a
// NormalizedManualTrace. No live recording, no external AI, no invented metrics.
//
// CLAIM DISCIPLINE: Adapters only STRUCTURE existing text. They never create
// measured token, model-call, cost, latency, energy, or heat data. All exact_*
// fields remain null unless a real measured value is present in the source log
// (and these adapters do not parse such values, so they stay null). See
// docs/claims.md.

import {
  normalizeManualTrace,
  type ManualTraceInput,
  type NormalizedManualTrace,
} from "@/lib/manual-trace-normalizer";

export type ImportAdapterKind =
  | "claude_code_summary"
  | "codex_summary"
  | "opencode_summary"
  | "generic_terminal_log";

export const ADAPTER_LABELS: Record<ImportAdapterKind, string> = {
  claude_code_summary: "Claude Code summary",
  codex_summary: "Codex summary",
  opencode_summary: "OpenCode summary",
  generic_terminal_log: "Generic terminal log",
};

// --- generic text helpers -------------------------------------------------

function lines(text: string): string[] {
  return text.split(/\r?\n/);
}

// Pull the body lines that follow a labeled header (e.g. "Files changed:") up
// to the next blank line or the next header-like line.
function sectionBody(text: string, headerPatterns: RegExp[]): string[] {
  const ls = lines(text);
  const out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const line = ls[i];
    if (headerPatterns.some((re) => re.test(line))) {
      // Capture inline value after a colon on the header line itself.
      const inline = line.split(/:/).slice(1).join(":").trim();
      if (inline) out.push(inline);
      // Then capture subsequent indented / bullet / non-empty lines.
      for (let j = i + 1; j < ls.length; j++) {
        const next = ls[j];
        if (!next.trim()) break;
        if (/^\s*[A-Z][A-Za-z /]+:\s*$/.test(next)) break; // next header
        out.push(next.trim());
      }
    }
  }
  return out;
}

function joinSection(text: string, headerPatterns: RegExp[]): string {
  return sectionBody(text, headerPatterns).join("\n");
}

// Lines that look like build/lint output, routed by keyword. A line is kept if
// it mentions the tool keyword (build/lint) or carries a result marker on its
// own (exit code, "compiled successfully", check/cross glyphs).
function outputLines(text: string, keyword: RegExp): string {
  const RESULT_MARKER = /\bexit\s*\d+\b|compiled successfully|✓|✔|✖/i;
  return lines(text)
    .filter((l) => keyword.test(l) || RESULT_MARKER.test(l))
    .join("\n");
}

// --- adapter-specific extraction -----------------------------------------

type Extracted = Omit<ManualTraceInput, "runName" | "objective" | "rawSummary">;

function extractClaudeCode(text: string): Extracted {
  return {
    filesChanged: joinSection(text, [
      /^\s*files changed/i,
      /^\s*components created/i,
      /^\s*pages updated/i,
    ]),
    commandsRun: joinSection(text, [/^\s*commands? run/i, /\bnpm run\b/i]),
    buildOutput: outputLines(text, /\bbuild\b/i),
    lintOutput: outputLines(text, /\blint\b/i),
    knownErrors: joinSection(text, [
      /^\s*known errors?/i,
      /^\s*remaining (technical )?debt/i,
      /\bmodified since read\b/i,
      /\bambiguous match\b/i,
      /\bedit retry\b/i,
      /\bbuild-?fix loop\b/i,
    ]),
    notes: joinSection(text, [
      /^\s*what could not be measured/i,
      /^\s*quality preserved/i,
      /^\s*suspected waste patterns?/i,
    ]),
  };
}

function extractCodex(text: string): Extracted {
  return {
    filesChanged: joinSection(text, [/^\s*changed files/i, /^\s*files? (changed|edited)/i]),
    commandsRun: joinSection(text, [/^\s*commands? executed/i, /^\s*tests? run/i, /\bnpm run\b/i]),
    buildOutput: outputLines(text, /\bbuild\b/i),
    lintOutput: outputLines(text, /\blint\b/i),
    knownErrors: joinSection(text, [
      /^\s*errors? fixed/i,
      /^\s*known issues?/i,
    ]),
    notes: joinSection(text, [/^\s*pr summary/i, /^\s*validation/i]),
  };
}

function extractOpenCode(text: string): Extracted {
  return {
    filesChanged: joinSection(text, [/^\s*files? edited/i, /^\s*tasks? completed/i]),
    commandsRun: joinSection(text, [/^\s*terminal output/i, /^\s*failed commands?/i, /\bnpm run\b/i]),
    buildOutput: outputLines(text, /\bbuild\b/i),
    lintOutput: outputLines(text, /\blint\b/i),
    knownErrors: joinSection(text, [/^\s*failed commands?/i, /^\s*todos?/i, /\btodo\b/i]),
    notes: joinSection(text, [/^\s*todos?/i]),
  };
}

function extractGenericTerminal(text: string): Extracted {
  return {
    filesChanged: "",
    commandsRun: lines(text)
      .filter((l) => /\b(npm|npx|pnpm|yarn|git|node|tsc|eslint|next)\b/.test(l))
      .join("\n"),
    buildOutput: outputLines(text, /\bbuild\b/i),
    lintOutput: outputLines(text, /\blint\b/i),
    knownErrors: lines(text)
      .filter((l) =>
        /error|failed|exit\s*[1-9]|TS\d{3,}|stack trace|at .+\(.+:\d+:\d+\)/i.test(l),
      )
      .join("\n"),
    notes: "",
  };
}

const EXTRACTORS: Record<ImportAdapterKind, (text: string) => Extracted> = {
  claude_code_summary: extractClaudeCode,
  codex_summary: extractCodex,
  opencode_summary: extractOpenCode,
  generic_terminal_log: extractGenericTerminal,
};

export function importAgentLog(input: {
  kind: ImportAdapterKind;
  rawText: string;
  runName?: string;
  objective?: string;
}): NormalizedManualTrace {
  const extracted = EXTRACTORS[input.kind](input.rawText);

  const manualInput: ManualTraceInput = {
    runName: input.runName?.trim() || `Imported ${ADAPTER_LABELS[input.kind]}`,
    objective: input.objective?.trim() || "",
    // Keep the full raw text as the summary so the normalizer's generic keyword
    // heuristics (waste patterns, risks) still fire on top of adapter sections.
    rawSummary: input.rawText,
    ...extracted,
  };

  const trace = normalizeManualTrace(manualInput);

  // Record provenance in limitations without altering any numeric field.
  return {
    ...trace,
    limitations: [
      `Imported via ${ADAPTER_LABELS[input.kind]} adapter (structured from an existing log).`,
      ...trace.limitations,
    ],
  };
}
