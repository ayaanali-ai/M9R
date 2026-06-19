import type { AgentTrace } from "../types.js";
import { importLangSmithLike } from "./langsmithLikeAdapter.js";
import { importOtelGenAI } from "./otelGenAIAdapter.js";
import { importGenericJson } from "./genericJsonAdapter.js";

export function listAdapters(): string[] {
  return ["langsmith-like", "otel-genai-like", "generic-json"];
}

export function importTrace(
  adapterName: "langsmith-like" | "otel-genai-like" | "generic-json",
  filePath: string
): { trace: AgentTrace; adapter: string } {
  switch (adapterName) {
    case "langsmith-like":
      return { trace: importLangSmithLike(filePath), adapter: "langsmith-like" };
    case "otel-genai-like":
      return { trace: importOtelGenAI(filePath), adapter: "otel-genai-like" };
    case "generic-json":
      return { trace: importGenericJson(filePath), adapter: "generic-json" };
  }
}
