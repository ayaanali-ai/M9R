import type { CodingAgentFinding } from "@/lib/coding-agent-detectors";

const SEVERITY_STYLE: Record<CodingAgentFinding["severity"], string> = {
  high: "border-red/40 text-red",
  medium: "border-orange-500/40 text-orange-400",
  low: "border-[#2a2a2a] text-muted",
};

export default function CodingAgentFindings({
  findings,
}: {
  findings: CodingAgentFinding[];
}) {
  return (
    <section className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
      <div className="flex items-center gap-2 text-sm font-semibold mb-1">
        <span className="w-2 h-2 rounded-full bg-lime" />
        Detected Coding-Agent Waste
      </div>
      <p className="text-xs text-muted mb-5 leading-relaxed">
        Detector findings from manual normalized evidence. Qualitative only — no measured
        tokens, cost, latency, energy, or heat.
      </p>

      {findings.length === 0 ? (
        <p className="text-sm text-muted">
          No coding-agent waste patterns detected in this normalized trace. This does not
          mean the run was waste-free — detection is limited to the structured evidence
          provided.
        </p>
      ) : (
        <div className="space-y-3">
          {findings.map((f) => (
            <div key={f.id} className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="flex items-center justify-between gap-3 mb-2">
                <span className="text-sm font-semibold">{f.title}</span>
                <span className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 ${SEVERITY_STYLE[f.severity]}`}
                  >
                    {f.severity}
                  </span>
                  <span className="text-[10px] font-mono text-muted">{f.type}</span>
                </span>
              </div>

              <p className="text-sm text-muted leading-relaxed mb-3">{f.summary}</p>

              <Block label="Evidence">
                {f.evidence.length > 0 ? (
                  <ul className="list-disc list-inside space-y-0.5">
                    {f.evidence.map((e, i) => (
                      <li key={i} className="font-mono text-[11px]">
                        {e}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </Block>

              <Block label="Prevention plan">
                <ul className="list-disc list-inside space-y-0.5">
                  {f.preventionPlan.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </Block>

              <div className="text-[11px] font-mono text-muted mt-2">
                confidence: {f.confidence} · affected: {f.affectedFields.join(", ")}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-2 last:mb-0">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
        {label}
      </div>
      <div className="text-xs text-muted leading-relaxed">{children}</div>
    </div>
  );
}
