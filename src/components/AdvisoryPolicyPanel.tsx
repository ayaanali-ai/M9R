import type {
  AdvisoryPolicyReport,
  AdvisoryPolicyStatus,
} from "@/lib/advisory-policy-check";

const STATUS_STYLE: Record<AdvisoryPolicyStatus, string> = {
  pass: "border-lime/40 text-lime",
  warn: "border-orange-500/40 text-orange-400",
  fail: "border-red/40 text-red",
};

export default function AdvisoryPolicyPanel({
  report,
  title = "Advisory Policy Check",
}: {
  report: AdvisoryPolicyReport;
  title?: string;
}) {
  return (
    <section className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
      <div className="flex items-center justify-between gap-3 mb-1">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className="w-2 h-2 rounded-full bg-lime" />
          {title}
        </div>
        <span
          className={`text-[11px] font-mono uppercase tracking-wider border rounded px-2 py-0.5 ${STATUS_STYLE[report.overallStatus]}`}
        >
          {report.overallStatus}
        </span>
      </div>
      <p className="text-xs text-muted mb-4 leading-relaxed">
        Deterministic, <span className="text-white">non-blocking</span> advisory checks — not a CI
        gate, not enforcement. No cost or energy is estimated.
      </p>

      <div className="flex flex-wrap gap-3 mb-5 text-sm">
        <Count label="pass" value={report.summary.pass} status="pass" />
        <Count label="warn" value={report.summary.warn} status="warn" />
        <Count label="fail" value={report.summary.fail} status="fail" />
      </div>

      <div className="space-y-3">
        {report.checks.map((c) => (
          <div key={c.id} className="bg-[#111] border border-[#222] rounded-lg p-4">
            <div className="flex items-center justify-between gap-3 mb-2">
              <span className="text-sm font-semibold">{c.title}</span>
              <span className="flex items-center gap-2 shrink-0">
                <span
                  className={`text-[10px] font-mono uppercase tracking-wider border rounded px-1.5 py-0.5 ${STATUS_STYLE[c.status]}`}
                >
                  {c.status}
                </span>
                <span className="text-[10px] font-mono text-muted">{c.severity}</span>
              </span>
            </div>

            <p className="text-xs text-muted leading-relaxed mb-3">{c.reason}</p>

            <Block label="Evidence">
              <ul className="list-disc list-inside space-y-0.5">
                {c.evidence.map((e, i) => (
                  <li key={i} className="font-mono text-[11px]">
                    {e}
                  </li>
                ))}
              </ul>
            </Block>

            <Block label="Recommended action">
              <p>{c.recommendedAction}</p>
            </Block>

            {c.limitations.length > 0 && (
              <Block label="Limitations">
                <ul className="list-disc list-inside space-y-0.5">
                  {c.limitations.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </Block>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Count({
  label,
  value,
  status,
}: {
  label: string;
  value: number;
  status: AdvisoryPolicyStatus;
}) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-muted text-xs">{label}</span>
      <span
        className={`text-[11px] font-mono uppercase tracking-wider border rounded px-2 py-0.5 ${STATUS_STYLE[status]}`}
      >
        {value}
      </span>
    </span>
  );
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-2 first:mt-0">
      <div className="text-[11px] font-mono text-muted uppercase tracking-wider mb-1">
        {label}
      </div>
      <div className="text-xs text-muted leading-relaxed">{children}</div>
    </div>
  );
}
