"use client";

/**
 * RuleInstallPanel — "Use these rules in your next run"
 * ----------------------------------------------------------------------------
 * The guided-flow closer. After the report + rules are generated, this panel
 * asks which agent the user is heading into NEXT and shows the right export for
 * it, with a short, honest explanation. OathLock works beside Claude / Cursor /
 * Codex — this hands the active rules back to whichever one comes next.
 *
 * It only presents what the pure export layer (rules-file-generator) produces;
 * no analysis or claims happen here.
 */

import { useState } from "react";
import type { GeneratedRule } from "@/lib/generated-rules";
import { generateRulesFile, type RulesFileFormat } from "@/lib/rules-file-generator";
import { AGENTS, agentInfo, type AgentKind } from "@/lib/agent-targets";

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard blocked — preview is selectable as a fallback */
  }
}

function downloadText(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.split("/").pop() || filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function RuleInstallPanel({
  rules,
  meta,
  initialAgent,
}: {
  rules: GeneratedRule[];
  meta: { sessionName: string | null };
  initialAgent?: AgentKind | null;
}) {
  const [agent, setAgent] = useState<AgentKind>(initialAgent ?? "claude-code");
  const [copied, setCopied] = useState<string | null>(null);

  // Only export active rules — curation (retire/needs-review) is respected.
  const exportable = rules.filter((r) => r.status === "active");
  const info = agentInfo(agent);
  const formats = info.installFormats;

  async function copyFile(format: RulesFileFormat) {
    const file = generateRulesFile(format, exportable, meta);
    await copyText(file.content);
    setCopied(file.filename);
    window.setTimeout(() => setCopied(null), 1600);
  }

  function downloadFile(format: RulesFileFormat) {
    const file = generateRulesFile(format, exportable, meta);
    downloadText(file.filename, file.content);
  }

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#0d0d0d] p-5">
      <header className="mb-3">
        <h3 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">
          Use these rules in your next run
        </h3>
        <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">
          Which agent are you using next? OathLock works beside your agent — install the active rules
          so the next session starts with them.
        </p>
      </header>

      <div className="flex flex-wrap gap-1.5">
        {AGENTS.map((a) => {
          const label = a.kind === "other" ? "Generic copy block" : a.label;
          return (
            <button
              key={a.kind}
              type="button"
              onClick={() => setAgent(a.kind)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                agent === a.kind ? "bg-white/[0.09] text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-[12px] leading-relaxed text-zinc-400">{info.installExplanation}</p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {formats.map((format) => {
          const file = generateRulesFile(format, exportable, meta);
          return (
            <div key={format} className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => copyFile(format)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#8f1d2c] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#a62b3b]"
              >
                {copied === file.filename ? "Copied" : `Copy ${file.filename}`}
              </button>
              <button
                type="button"
                onClick={() => downloadFile(format)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
              >
                Download
              </button>
            </div>
          );
        })}
      </div>

      {exportable.length === 0 && (
        <p className="mt-3 text-[11px] text-zinc-500">
          No active rules to install yet. Keep at least one rule active above to export it.
        </p>
      )}
    </section>
  );
}
