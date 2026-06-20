import type {
  TraceComparison,
  ComparisonDirection,
} from "@/lib/trace-comparison";

const DIRECTION_STYLE: Record<ComparisonDirection, string> = {
  improved: "text-lime border-lime/40",
  regressed: "text-red border-red/40",
  unchanged: "text-muted border-[#2a2a2a]",
  unknown: "text-muted border-[#2a2a2a]",
};

const DIRECTION_GLYPH: Record<ComparisonDirection, string> = {
  improved: "▲ improved",
  regressed: "▼ regressed",
  unchanged: "— unchanged",
  unknown: "? unknown",
};

function StatusPill({ value }: { value: boolean | null }) {
  const label = value === true ? "yes" : value === false ? "no" : "unknown";
  const style =
    value === true
      ? "text-lime border-lime/40"
      : value === false
        ? "text-red border-red/40"
        : "text-muted border-[#2a2a2a]";
  return (
    <span className={`text-[11px] font-mono uppercase tracking-wider border rounded px-2 py-0.5 ${style}`}>
      {label}
    </span>
  );
}

function fmt(v: string | number | null): string {
  if (v === null) return "null";
  return String(v);
}

export default function TraceComparisonReport({
  comparison,
}: {
  comparison: TraceComparison;
}) {
  return (
    <section className="space-y-6">
      <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
        <div className="flex items-center gap-2 text-sm font-semibold mb-1">
          <span className="w-2 h-2 rounded-full bg-lime" />
          Manual Normalized Comparison
        </div>
        <p className="text-xs text-muted mb-5 leading-relaxed">
          Baseline vs controlled normalized manual traces. Not a measured benchmark.
        </p>

        <div className="grid sm:grid-cols-2 gap-3 mb-5">
          <div className="bg-[#111] border border-[#222] rounded-lg p-4">
            <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
              Baseline
            </div>
            <div className="text-sm">{comparison.baselineRunName || "—"}</div>
            <div className="text-[11px] text-muted font-mono mt-1">
              {comparison.baselineFindings.length} findings
            </div>
          </div>
          <div className="bg-[#111] border border-[#222] rounded-lg p-4">
            <div className="text-[11px] font-mono text-lime uppercase tracking-wider mb-1">
              Controlled
            </div>
            <div className="text-sm">{comparison.controlledRunName || "—"}</div>
            <div className="text-[11px] text-muted font-mono mt-1">
              {comparison.controlledFindings.length} findings
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 mb-5 text-sm">
          <span className="flex items-center gap-2">
            Quality preserved <StatusPill value={comparison.qualityPreserved} />
          </span>
          <span className="flex items-center gap-2">
            Findings reduced <StatusPill value={comparison.findingsReduced} />
          </span>
        </div>

        <p className="text-sm text-muted leading-relaxed border-t border-[#1a1a1a] pt-4">
          {comparison.summary}
        </p>
      </div>

      {/* Metric table */}
      <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
        <div className="text-sm font-semibold mb-4">Metrics</div>
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="text-[11px] font-mono text-muted uppercase tracking-wider text-left">
                <th className="py-2 pr-4 font-medium">Metric</th>
                <th className="py-2 pr-4 font-medium">Baseline</th>
                <th className="py-2 pr-4 font-medium">Controlled</th>
                <th className="py-2 font-medium">Direction</th>
              </tr>
            </thead>
            <tbody>
              {comparison.metrics.map((m) => (
                <tr key={m.id} className="border-t border-[#1a1a1a]">
                  <td className="py-2 pr-4">{m.label}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{fmt(m.baselineValue)}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{fmt(m.controlledValue)}</td>
                  <td className="py-2">
                    <span
                      className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 ${DIRECTION_STYLE[m.direction]}`}
                    >
                      {DIRECTION_GLYPH[m.direction]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Limitations + caveat */}
      <div className="bg-[#111] border border-[#222] rounded-xl p-4">
        <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-2">
          Limitations
        </div>
        <ul className="text-xs text-muted space-y-1 list-disc list-inside leading-relaxed">
          {comparison.limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
        <p className="text-xs text-muted leading-relaxed border-t border-[#1a1a1a] mt-3 pt-3">
          This comparison uses normalized manual evidence. Token, cost, latency, model-call,
          energy, and heat comparisons remain unknown unless present in the source traces.
        </p>
      </div>
    </section>
  );
}
