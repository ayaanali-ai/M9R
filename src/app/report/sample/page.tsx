import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import MassEnergyLedger from "@/components/MassEnergyLedger";
import RootCauseDiagnosis from "@/components/RootCauseDiagnosis";
import PreventionPlan from "@/components/PreventionPlan";
import PreventionRulesPanel from "@/components/PreventionRulesPanel";
import AdvisoryPolicyPanel from "@/components/AdvisoryPolicyPanel";
import { getPreventionRulesForFindings } from "@/lib/prevention-rules";
import { createAdvisoryPolicyReport } from "@/lib/advisory-policy-check";
import { REQUIRED_LEDGER_CAVEAT } from "@/lib/resource-ledger";
import { SAMPLE_REPORT, SAMPLE_TOTAL_DELTA_USD, SAMPLE_FINDINGS } from "@/lib/sample-report";
import {
  SAMPLE_CHAIN,
  PROOF_LEVELS,
  MISSING_EVIDENCE,
  OATHLOCK_CONTROLS,
  COST,
  summarizeChain,
  getBlackboxFindings,
} from "@/lib/chain-of-custody";
import {
  ReportHeader,
  MetricTile,
  ChainTimeline,
  ProofLevelBadge,
  FindingCard,
  MissingEvidencePanel,
  PreventionPlanList,
} from "@/components/Blackbox";
import CleanVsMessyProof from "@/components/CleanVsMessyProof";

const usd = (n: number) => `$${n.toFixed(2)}`;

export default function SampleReport() {
  const chain = summarizeChain(SAMPLE_CHAIN);
  const findings = getBlackboxFindings(SAMPLE_FINDINGS);

  return (
    <div className="min-h-screen bg-black text-white">
      <Nav />
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">
        <ReportHeader
          status="Partial chain reconstructed"
          evidenceLabel="Evidence: correlated trace metadata (L2)"
        />

        <section className="mt-6 border border-lime/25 bg-lime/5 p-5">
          <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <div className="mb-1 font-mono text-[11px] uppercase tracking-wider text-lime">
                Forensic audit
              </div>
              <p className="text-sm leading-relaxed text-muted">
                Want this for your trace? Request a forensic audit.
              </p>
            </div>
            <Link
              href="/trace-audit"
              className="inline-flex justify-center rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
            >
              Request a forensic audit
            </Link>
          </div>
        </section>

        {/* 1. Executive Summary */}
        <Section index="01" title="Executive summary">
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryRow label="Chain status" value="Partial chain reconstructed" tone="accent" />
            <SummaryRow label="Evidence level" value="Correlated trace metadata (Level 2)" />
            <SummaryRow label="Primary finding" value="Cost / context leak detected" tone="accent" />
            <SummaryRow label="Links reconstructed" value={`${chain.reconstructed} of ${chain.total} (confirmed or inferred)`} />
          </div>
          <div className="mt-3 border border-[#222] bg-[#111] p-4 text-sm leading-relaxed text-muted">
            <span className="font-semibold text-white">Secondary gaps. </span>
            Model proof incomplete, identity metadata missing, policy layer not yet
            connected.
          </div>
          <div className="mt-3 border border-[#222] bg-[#111] p-4 text-sm leading-relaxed text-muted">
            <span className="font-semibold text-white">Outcome. </span>
            Repeated context and retry/tool behaviour caused measurable waste. This
            report distinguishes what is claimed, observed, correlated, missing, or
            cryptographically proven — and never upgrades a field the source trace
            does not contain.
          </div>
        </Section>

        {/* 2. Chain of Custody Timeline */}
        <Section index="02" title="Evidence chain" subtitle="Confirmed, inferred, missing, and unproven fields from the provided trace">
          <ChainTimeline nodes={SAMPLE_CHAIN} />
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] text-muted">
            <Legend swatch="border-lime/50 bg-lime/5" label="Confirmed" />
            <Legend swatch="border-white/25 bg-white/5" label="Inferred" />
            <Legend swatch="border-zinc-700 bg-zinc-900/60" label="Missing / planned / not present" />
          </div>
        </Section>

        {/* 3. Findings */}
        <Section index="03" title="Findings" subtitle="Only findings with detector output or sample evidence are shown. Roadmap detectors are labelled planned.">
          <div className="grid gap-3 md:grid-cols-2">
            {findings.map((f) => (
              <FindingCard key={f.id} finding={f} />
            ))}
          </div>
        </Section>

        {/* 4. Evidence Levels */}
        <Section index="04" title="Evidence levels" subtitle="This report reaches Level 2. It does not claim signed receipts or runtime attestation.">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {PROOF_LEVELS.map((lvl) => (
              <ProofLevelBadge key={lvl.level} level={lvl} />
            ))}
          </div>
        </Section>

        {/* 5. Cost + Context Leak Summary */}
        <Section index="05" title="Cost + context leak summary">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <MetricTile label="Run cost" value={usd(COST.runCostUsd)} />
            <MetricTile label="Fixed run cost" value={usd(COST.fixedCostUsd)} />
            <MetricTile label="Total cost delta" value={usd(SAMPLE_TOTAL_DELTA_USD)} />
            <MetricTile label="Detected repeated-context waste" value={usd(COST.detectedWasteUsd)} tone="accent" sub="attributed by live detector" />
            <MetricTile label="Unattributed delta" value={usd(COST.unattributedDeltaUsd)} tone="muted" sub="not attributed to any detector" />
            <MetricTile label="Token waste" value={`${COST.wastedTokens.toLocaleString()} tok`} mono sub={`of ${COST.totalTokens.toLocaleString()} total`} />
          </div>
          <div className="mt-3 border border-[#222] bg-[#111] p-4 text-xs leading-relaxed text-muted">
            <span className="font-semibold text-white">Cost attribution caveat. </span>
            OathLock&apos;s live detector explains {usd(COST.detectedWasteUsd)} of the
            cost difference in this synthetic trace. The remaining{" "}
            {usd(COST.unattributedDeltaUsd)} comes from broader changes in the fixed
            run (fewer model calls, fewer tool calls, lower input tokens) and is
            labelled unattributed. This report does not claim repeated context caused
            the full {usd(SAMPLE_TOTAL_DELTA_USD)} reduction, and claims no guaranteed
            savings.
          </div>
        </Section>

        {/* Clean vs messy trace proof */}
        <div className="mt-10">
          <CleanVsMessyProof />
        </div>

        {/* 6. Missing Chain Data */}
        <div className="mt-10">
          <MissingEvidencePanel items={MISSING_EVIDENCE} />
        </div>

        {/* 7. Prevention Plan */}
        <Section index="06" title="Prevention plan" subtitle="Cost/context fixes are advisory and motivated by live detectors. Broader chain-of-custody controls are roadmap modules.">
          <PreventionPlanList controls={OATHLOCK_CONTROLS} />
          <div className="mt-3 border border-[#222] bg-[#111] p-3 text-xs text-muted">
            This plan is advisory. OathLock does not automatically modify production
            agents yet.
          </div>
        </Section>

        {/* Preserved detector-driven analysis from the legacy engine */}
        <div className="mt-10 space-y-6">
          <RootCauseDiagnosis findings={SAMPLE_FINDINGS} />
          <PreventionPlan findings={SAMPLE_FINDINGS} />
          <PreventionRulesPanel rules={getPreventionRulesForFindings({ findings: SAMPLE_FINDINGS })} />
          <AdvisoryPolicyPanel
            report={createAdvisoryPolicyReport({
              normalizedTrace: {
                run_name: "Sample Blackbox Report (synthetic)",
                exact_model_calls: null,
                exact_token_count: null,
                exact_cost_usd: null,
                exact_energy_wh: null,
                build_result: null,
                lint_result: null,
                limitations: [
                  "Synthetic benchmark trace; no customer savings claimed.",
                  "exact_energy_wh stays null; energy/heat are not measured.",
                  "exact_cost_usd is null unless explicitly supplied.",
                ],
                source: { synthetic: true },
              },
              findings: SAMPLE_FINDINGS,
              preventionRules: getPreventionRulesForFindings({ findings: SAMPLE_FINDINGS }),
            })}
          />
          <MassEnergyLedger
            totalTokens={SAMPLE_REPORT.totalTokens}
            wastedTokens={SAMPLE_REPORT.wastedTokens}
            totalCostUsd={SAMPLE_REPORT.totalCostUsd}
            wastedCostUsd={SAMPLE_REPORT.wastedCostUsd}
          />
        </div>

        {/* Caveats */}
        <section className="mt-10 border border-[#1a1a1a] bg-[#0d0d0d] p-6">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <span className="inline-block h-2 w-2 bg-muted" />
            Caveats
          </div>
          <ul className="list-inside list-disc space-y-2 text-xs leading-relaxed text-muted">
            <li>This is a synthetic benchmark trace, not customer data. No customer savings are claimed.</li>
            <li>Only the repeated-context detector is live; it explains {usd(COST.detectedWasteUsd)} of the cost difference. The remaining delta is labelled unattributed.</li>
            <li>Chain links shown as missing, planned, or not present are not proven by this trace.</li>
            <li>{REQUIRED_LEDGER_CAVEAT}</li>
          </ul>
        </section>

        {/* 8. Audit CTA */}
        <section className="mt-10 border border-lime/25 bg-lime/5 p-6">
          <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
            <div>
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-lime">
                Audit offer
              </div>
              <h2 className="text-2xl font-bold">Want this for your trace?</h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                Request a forensic audit. Send one anonymized AI-agent trace/log; OathLock returns
                a Blackbox Report showing cost leaks, retry loops, model overkill, missing
                metadata, and what cannot be proven.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Link
                href="/trace-audit"
                className="inline-flex items-center justify-center gap-2 rounded-md bg-lime px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
              >
                Request a forensic audit
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <path d="M6 3L11 8L6 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
              <Link
                href="/trace-audit"
                className="inline-flex items-center justify-center rounded-md border border-[#333] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#111]"
              >
                Upload trace/log
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

function Section({
  index,
  title,
  subtitle,
  children,
}: {
  index: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10">
      <div className="mb-4 border-b border-[#1a1a1a] pb-3">
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-[11px] text-lime">{index}</span>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        </div>
        {subtitle ? (
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted">{subtitle}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function SummaryRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "accent";
}) {
  return (
    <div className="flex items-center justify-between gap-3 border border-[#222] bg-[#111] px-4 py-3">
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted">{label}</span>
      <span className={`text-sm font-semibold ${tone === "accent" ? "text-lime" : "text-white"}`}>
        {value}
      </span>
    </div>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`inline-block h-2.5 w-2.5 border ${swatch}`} />
      {label}
    </span>
  );
}

