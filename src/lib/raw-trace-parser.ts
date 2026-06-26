/**
 * Raw output parser — OathLock
 * ----------------------------------------------------------------------------
 * Turns messy, unstructured agent/terminal output (what a "vibe coder" actually
 * has) into the structured trace shape the Blackbox Report engine consumes —
 * with REAL parsing, not invented numbers.
 *
 * Claim discipline (non-negotiable, mirrors the rest of OathLock):
 *  - We extract only what the text literally shows: shell commands, file reads,
 *    file writes/edits, and errors. Each becomes a concrete step.
 *  - token_usage and cost are NEVER fabricated — they stay absent, so the report
 *    honestly says "not measurable" rather than guessing.
 *  - If we can't find structure, we say so (ok: false) instead of returning a
 *    hollow one-step trace that produces bullshit findings.
 *
 * Output is plain JSON in the snake_case trace shape, ready for
 * normalizeToTrace() → generateBlackboxReport().
 */

// --- Line-level detectors ---------------------------------------------------

// A path like src/lib/foo.ts, app/page.tsx, ./utils/x.js, or a bare file.ext.
const PATH_RE =
  /(?:\.?\/)?(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:tsx?|jsx?|mjs|cjs|css|scss|json|md|mdx|svg|txt|ya?ml|toml|py|rb|go|rs|java|sql|sh|html?)\b/g;

// A line that's running a command. Either an explicit shell prompt, or a known
// tool at the start of the (trimmed) line.
const SHELL_PROMPT_RE = /^\s*(?:[$>#]|PS\s*[^>]*>)\s+(.+)$/;
const COMMAND_LEAD_RE =
  /^\s*(npm|npx|pnpm|yarn|bun|git|node|tsc|eslint|next|vite|python3?|pip3?|cargo|go|make|docker|kubectl|curl|jest|vitest|pytest|rake|bundle)\b.*/i;
const RUNNING_RE = /(?:running|executing|\$\s*run|exec(?:uting)?)[:\s]+[`'"]?([^`'"\n]+)/i;

// File operations expressed in prose ("Reading src/x.ts", "Edited app/y.tsx").
const READ_RE = /\b(?:read(?:ing)?|cat|open(?:ed|ing)?|loaded|viewing)\b/i;
const WRITE_RE = /\b(?:wr(?:ite|ote|iting)|edit(?:ed|ing)?|creat(?:e|ed|ing)|modif(?:y|ied|ying)|updat(?:e|ed|ing)|patch(?:ed|ing)?|append(?:ed|ing)?)\b/i;

// Errors / failures.
const ERROR_RE =
  /\b(?:error|exception|traceback|failed|failure|cannot|can't|not found|ENOENT|undefined is not|is not defined|unexpected|panic|fatal|✗|✖|❌)\b/i;

// Tool / function-call style markers.
const TOOL_RE = /\b(?:tool|function|calling|invoke[ds]?)\b[:\s]+[`'"]?([A-Za-z0-9_.-]+)/i;

// Step / turn boundaries the agent itself emitted.
const STEP_MARKER_RE = /^\s*(?:step|turn|iteration|action|##?#?\s*step)\s*#?\s*\d+/i;

// Model identifiers, for honest model-handoff detection downstream.
const MODEL_RE = /\b(gpt-[\w.-]+|claude-[\w.-]+|gemini-[\w.-]+|o[13]-?[\w.-]*|llama-?[\w.-]+|mistral-[\w.-]+)\b/i;

// Task/objective hints.
const TASK_RE = /^\s*(?:task|objective|goal|prompt|request|user)[:\s]+(.+)$/i;

type RawStep = {
  step: number;
  actor: "agent";
  model?: string;
  tool?: string;
  files_read?: string[];
  files_written?: string[];
  shell_commands?: string[];
  errors?: string[];
};

function paths(line: string): string[] {
  const m = line.match(PATH_RE);
  return m ? [...new Set(m)] : [];
}

/** Pull a shell command out of a line, or null. */
function commandIn(line: string): string | null {
  const prompt = line.match(SHELL_PROMPT_RE);
  if (prompt) return prompt[1].trim();
  const running = line.match(RUNNING_RE);
  if (running) return running[1].trim();
  if (COMMAND_LEAD_RE.test(line)) return line.trim();
  return null;
}

export interface RawParseResult {
  ok: boolean;
  /** The parsed trace as a plain JSON object (snake_case), or null. */
  trace: Record<string, unknown> | null;
  stepCount: number;
  /** Human, honest summary of what was (or wasn't) extracted. */
  note: string;
}

/**
 * Parse raw agent/terminal output into a trace. Deterministic and side-effect
 * free. Returns ok:false (with guidance) when no structure can be found.
 */
export function parseRawOutput(raw: string): RawParseResult {
  const text = (raw ?? "").trim();
  if (!text) {
    return { ok: false, trace: null, stepCount: 0, note: "Nothing to parse — paste some output first." };
  }

  const lines = text.split(/\r?\n/);
  const steps: RawStep[] = [];
  let current: RawStep | null = null;
  let taskSummary: string | null = null;
  let lastModel: string | undefined;

  // Tallies, to describe honestly what we found.
  let nCommands = 0;
  let nReads = 0;
  let nWrites = 0;
  let nErrors = 0;

  const ensureStep = (): RawStep => {
    if (!current) {
      current = { step: steps.length + 1, actor: "agent" };
      if (lastModel) current.model = lastModel;
      steps.push(current);
    }
    return current;
  };
  const newStep = () => {
    current = null;
    return ensureStep();
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;

    // Capture the task once, from an explicit marker or the first line.
    if (!taskSummary) {
      const t = line.match(TASK_RE);
      if (t) taskSummary = t[1].trim();
    }

    // Track the most recent model mention; attach to the open step (the most
    // recently pushed one) and remember it for the next step we create.
    const model = line.match(MODEL_RE)?.[1];
    if (model) {
      lastModel = model;
      const open = steps[steps.length - 1];
      if (open) open.model = model;
    }

    // --- Boundaries: a command, explicit step marker, or tool call starts a step.
    const cmd = commandIn(line);
    if (cmd) {
      const step = STEP_MARKER_RE.test(line) || current ? newStep() : ensureStep();
      step.shell_commands = [...(step.shell_commands ?? []), cmd];
      nCommands += 1;
      // A command line can itself carry an inline error (e.g. "npm test → failed").
      if (ERROR_RE.test(line)) {
        step.errors = [...(step.errors ?? []), line.trim()];
        nErrors += 1;
      }
      continue;
    }

    if (STEP_MARKER_RE.test(line)) {
      newStep();
      continue;
    }

    const tool = line.match(TOOL_RE)?.[1];
    if (tool && !READ_RE.test(line) && !WRITE_RE.test(line)) {
      const step = newStep();
      step.tool = tool;
      continue;
    }

    // --- Attach file ops / errors to the current (or a fresh) step.
    const filePaths = paths(line);
    if (filePaths.length && WRITE_RE.test(line)) {
      const step = ensureStep();
      step.files_written = [...new Set([...(step.files_written ?? []), ...filePaths])];
      nWrites += 1;
      continue;
    }
    if (filePaths.length && READ_RE.test(line)) {
      const step = ensureStep();
      step.files_read = [...new Set([...(step.files_read ?? []), ...filePaths])];
      nReads += 1;
      continue;
    }

    if (ERROR_RE.test(line)) {
      const step = ensureStep();
      step.errors = [...(step.errors ?? []), line.trim()];
      nErrors += 1;
      continue;
    }
  }

  const signalCount = nCommands + nReads + nWrites + nErrors;
  if (steps.length === 0 || signalCount === 0) {
    return {
      ok: false,
      trace: null,
      stepCount: 0,
      note:
        "Couldn't find commands, file operations, or errors to structure. Paste raw agent/terminal output, or structured JSON with a steps[] array.",
    };
  }

  // Derive simple per-step retry counts: a step whose command repeats an earlier
  // failing command is a retry. Conservative and evidence-based.
  annotateRetries(steps);

  const trace = {
    schema: "oathlock.trace.v0",
    variant: "messy",
    provenance: "Parsed from raw agent/terminal output (no measured token/cost data).",
    session_id: `raw_${Date.now().toString(36)}`,
    task_summary: taskSummary ?? "Imported from raw output",
    steps,
    totals: {
      steps: steps.length,
      failed_commands: steps.filter((s) => (s.errors?.length ?? 0) > 0).length,
      retries: steps.reduce((a, s) => a + ((s as { retries?: number }).retries ?? 0), 0),
    },
  };

  const parts: string[] = [];
  if (nCommands) parts.push(`${nCommands} command${nCommands === 1 ? "" : "s"}`);
  if (nReads) parts.push(`${nReads} file read${nReads === 1 ? "" : "s"}`);
  if (nWrites) parts.push(`${nWrites} edit${nWrites === 1 ? "" : "s"}`);
  if (nErrors) parts.push(`${nErrors} error${nErrors === 1 ? "" : "s"}`);

  return {
    ok: true,
    trace,
    stepCount: steps.length,
    note: `Parsed ${steps.length} steps from raw output (${parts.join(", ")}). No token/cost data in raw text.`,
  };
}

/** Mark a step as a retry when it repeats an earlier step's failing command. */
function annotateRetries(steps: RawStep[]): void {
  const failedCommands = new Set<string>();
  for (const step of steps) {
    const failed = (step.errors?.length ?? 0) > 0;
    for (const cmd of step.shell_commands ?? []) {
      const key = cmd.trim().toLowerCase();
      if (failedCommands.has(key)) {
        (step as { retries?: number }).retries = ((step as { retries?: number }).retries ?? 0) + 1;
      }
      if (failed) failedCommands.add(key);
    }
  }
}
