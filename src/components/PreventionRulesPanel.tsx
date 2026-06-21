import type { PreventionRule } from "@/lib/prevention-rules";

const SEVERITY_STYLE: Record<PreventionRule["severity"], string> = {
  high: "border-red/40 text-red",
  medium: "border-orange-500/40 text-orange-400",
  low: "border-[#2a2a2a] text-muted",
};

export default function PreventionRulesPanel({
  rules,
  title = "Prevention Rules",
}: {
  rules: PreventionRule[];
  title?: string;
}) {
  return (
    <section className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
      <div className="flex items-center gap-2 text-sm font-semibold mb-1">
        <span className="w-2 h-2 rounded-full bg-lime" />
        {title}
      </div>
      <p className="text-xs text-muted mb-5 leading-relaxed">
        Deterministic rules mapped from detected findings:{" "}
        <span className="text-white">Leak → Cause → Fix → Prevention Rule</span>. Not
        LLM-generated. No measured cost or energy is implied.
      </p>

      {rules.length === 0 ? (
        <p className="text-sm text-muted">
          No prevention rules to show — no matching findings in this trace. Rules appear only when
          a finding maps to one (no invented rules).
        </p>
      ) : (
        <div className="space-y-3">
          {rules.map((r) => (
            <div key={r.id} className="bg-[#111] border border-[#222] rounded-lg p-4">
              <div className="flex items-center justify-between gap-3 mb-3">
                <span className="text-sm font-semibold">{r.title}</span>
                <span className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 ${SEVERITY_STYLE[r.severity]}`}
                  >
                    {r.severity}
                  </span>
                  <span className="text-[10px] font-mono text-muted">{r.leakType}</span>
                </span>
              </div>

              <Row label="Likely cause" value={r.cause} />
              <Row label="Fix now" value={r.fixNow} />
              <Row label="Prompt fix" value={r.promptFix} />
              <Row label="Policy rule" value={r.policyRule} />

              <Block label="Evidence needed">
                <ul className="list-disc list-inside space-y-0.5">
                  {r.evidenceNeeded.map((e, i) => (
                    <li key={i} className="font-mono text-[11px]">
                      {e}
                    </li>
                  ))}
                </ul>
              </Block>

              <Block label="Limitations">
                <ul className="list-disc list-inside space-y-0.5">
                  {r.limitations.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </Block>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-0.5">
        {label}
      </div>
      <p className="text-xs text-muted leading-relaxed">{value}</p>
    </div>
  );
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
        {label}
      </div>
      <div className="text-xs text-muted leading-relaxed">{children}</div>
    </div>
  );
}
