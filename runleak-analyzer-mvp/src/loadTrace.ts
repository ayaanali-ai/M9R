import { readFileSync, existsSync } from "fs";
import type { AgentTrace } from "./types.js";

export function loadTrace(path: string): AgentTrace {
  if (!existsSync(path)) {
    throw new Error(`Trace file not found: ${path}`);
  }
  const raw = readFileSync(path, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON in trace file: ${path}`);
  }
  const trace = parsed as AgentTrace;
  if (!trace.case_id || !trace.steps || !Array.isArray(trace.steps)) {
    throw new Error(`Trace file missing required fields (case_id, steps): ${path}`);
  }
  return trace;
}
