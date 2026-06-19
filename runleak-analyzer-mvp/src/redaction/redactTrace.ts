import { SECRET_PATTERNS, SECRET_KEY_NAMES } from "./secretPatterns.js";

export interface RedactionSummary {
  total_redactions: number;
  by_type: Record<string, number>;
}

export interface RedactionResult {
  redacted: unknown;
  summary: RedactionSummary;
}

const PRESERVED_TOP_LEVEL_KEYS = new Set([
  "case_id",
  "label",
  "data_classification",
  "task",
  "run_type",
  "estimated_total_cost_usd",
  "total_input_tokens",
  "total_output_tokens",
  "model_calls",
  "tool_calls",
  "retries",
]);

const PRESERVED_STEP_KEYS = new Set([
  "id",
  "type",
  "model",
  "input_tokens",
  "output_tokens",
  "estimated_cost_usd",
  "latency_ms",
]);

function isSecretKeyName(key: string): boolean {
  const lower = key.toLowerCase();
  return SECRET_KEY_NAMES.some(n => lower === n || lower.endsWith("_" + n) || lower.endsWith("." + n));
}

function redactValue(value: unknown, key: string, summary: RedactionSummary): unknown {
  if (typeof value === "string") {
    let result = value;

    if (isSecretKeyName(key)) {
      result = "[REDACTED_SECRET]";
      summary.total_redactions++;
      summary.by_type["field_secret"] = (summary.by_type["field_secret"] || 0) + 1;
      return result;
    }

    for (const pattern of SECRET_PATTERNS) {
      const matches = result.match(pattern.regex);
      if (matches) {
        result = result.replace(pattern.regex, pattern.placeholder);
        summary.total_redactions += matches.length;
        summary.by_type[pattern.name] = (summary.by_type[pattern.name] || 0) + matches.length;
      }
    }

    return result;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, key, summary));
  }

  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = redactValue(v, k, summary);
    }
    return result;
  }

  return value;
}

function preserveSnapshot(original: unknown, redacted: unknown): void {
  if (typeof original !== "object" || original === null || typeof redacted !== "object" || redacted === null) return;
  if (Array.isArray(original) || Array.isArray(redacted)) return;

  const orig = original as Record<string, unknown>;
  const red = redacted as Record<string, unknown>;

  for (const key of PRESERVED_TOP_LEVEL_KEYS) {
    if (key in orig) {
      red[key] = orig[key];
    }
  }

  if (Array.isArray(orig.steps) && Array.isArray(red.steps)) {
    for (let i = 0; i < Math.min(orig.steps.length, red.steps.length); i++) {
      const origStep = orig.steps[i] as Record<string, unknown>;
      const redStep = red.steps[i] as Record<string, unknown>;
      if (origStep && redStep) {
        for (const key of PRESERVED_STEP_KEYS) {
          if (key in origStep) {
            redStep[key] = origStep[key];
          }
        }
      }
    }
  }
}

export function redactTrace(data: unknown): RedactionResult {
  const snapshot = typeof data === "object" && data !== null ? JSON.parse(JSON.stringify(data)) : undefined;
  const summary: RedactionSummary = { total_redactions: 0, by_type: {} };
  const redacted = redactValue(data, "", summary) as Record<string, unknown>;

  if (snapshot !== undefined) {
    preserveSnapshot(snapshot, redacted);
  }

  if (redacted && typeof redacted === "object" && !Array.isArray(redacted)) {
    (redacted as Record<string, unknown>).redaction_summary = summary;
  }

  return { redacted, summary };
}
