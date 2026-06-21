"use client";

import { useEffect, useState } from "react";
import { missions } from "@/lib/arena/missions";
import { runMission } from "@/lib/arena/runner";
import { createInitialWorldState, getLocationName, itemLabel, locations } from "@/lib/arena/world";
import type { AgentStep, Mission, MissionRun, WorldState } from "@/lib/arena/types";

const replayIntervalMs = 950;

export default function ArenaClient() {
  const [selectedMissionId, setSelectedMissionId] = useState<Mission["id"]>(missions[0].id);
  const [run, setRun] = useState<MissionRun | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [isReplaying, setIsReplaying] = useState(false);

  const selectedMission = missions.find((mission) => mission.id === selectedMissionId) ?? missions[0];
  const currentStep = run?.steps[stepIndex] ?? null;
  const currentState = currentStep?.world_state ?? createInitialWorldState();
  const currentFindings = run?.findings ?? [];

  useEffect(() => {
    if (!isReplaying || !run) return;
    const timer = window.setTimeout(() => {
      setStepIndex((value) => {
        if (value >= run.steps.length - 1) {
          setIsReplaying(false);
          return value;
        }
        return value + 1;
      });
    }, replayIntervalMs);
    return () => window.clearTimeout(timer);
  }, [isReplaying, run, stepIndex]);

  const runSelectedMission = () => {
    const nextRun = runMission(selectedMissionId);
    setRun(nextRun);
    setStepIndex(0);
    setIsReplaying(false);
  };

  const reset = () => {
    setRun(null);
    setStepIndex(0);
    setIsReplaying(false);
  };

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-24 pb-12">
      <ArenaPageHeader />
      <div className="grid xl:grid-cols-[340px_minmax(0,1fr)] gap-5">
        <div className="space-y-5">
          <MissionSelector
            selectedMissionId={selectedMissionId}
            onSelect={(missionId) => {
              setSelectedMissionId(missionId);
              setRun(null);
              setStepIndex(0);
              setIsReplaying(false);
            }}
            onRun={runSelectedMission}
          />
          <SafetyBoundaryCard />
          <AgentStatePanel state={currentState} />
        </div>

        <div className="space-y-5 min-w-0">
          <div className="grid lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)] gap-5">
            <WorldPanel state={currentState} step={currentStep} mission={selectedMission} />
            <NeuroTracePanel step={currentStep} run={run} />
          </div>
          <ReplayControls
            run={run}
            stepIndex={stepIndex}
            isReplaying={isReplaying}
            onBack={() => setStepIndex((value) => Math.max(0, value - 1))}
            onForward={() => run && setStepIndex((value) => Math.min(run.steps.length - 1, value + 1))}
            onReplay={() => {
              if (!run) return;
              setStepIndex(0);
              setIsReplaying(true);
            }}
            onPause={() => setIsReplaying(false)}
            onReset={reset}
          />
          <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] gap-5">
            <StepTimeline run={run} stepIndex={stepIndex} onSelectStep={setStepIndex} />
            <MissionResultCard run={run} />
          </div>
          <RunLeakFindingsPanel findings={currentFindings} hasRun={Boolean(run)} />
          <ShareableRunSummary run={run} />
        </div>
      </div>
    </main>
  );
}

function Panel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-lg border border-[#1a1a1a] bg-[#0b0b0b] ${className}`}>
      {children}
    </section>
  );
}

function PanelHeader({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="border-b border-[#1a1a1a] px-4 py-3">
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted">{eyebrow}</div>
      <h2 className="mt-1 text-sm font-semibold">{title}</h2>
    </div>
  );
}

function ArenaPageHeader() {
  return (
    <header className="mb-8">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-muted mb-3">
        <span className="h-2 w-2 rounded-full bg-lime" />
        Demo mode: deterministic local trace. No external model calls.
      </div>
      <div className="grid lg:grid-cols-[1fr_420px] gap-6 items-end">
        <div>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight">RunLeak Arena</h1>
          <p className="mt-3 text-base sm:text-lg text-white/85">
            A local world for testing where AI agents break.
          </p>
          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-muted">
            TRIBE v2 predicts brain activity from video, audio, and language. RunLeak Arena takes
            a different angle: put agents inside controlled synthetic worlds, give them missions,
            and trace where their reasoning fails.
          </p>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-white/75">
            Agents fail before they look broken. They loop, repeat context, forget constraints,
            misuse tools, and overspend compute. Arena turns those failures into traces RunLeak can
            analyze.
          </p>
        </div>
        <div className="rounded-lg border border-lime/25 bg-lime/[0.06] p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-lime mb-2">RunLeak angle</div>
          <p className="text-sm leading-relaxed text-white/85">
            Every mission produces a trace: actions, observations, prediction error, loop risk,
            memory hits, token estimates, and failure findings.
          </p>
        </div>
      </div>
    </header>
  );
}

function MissionSelector({
  selectedMissionId,
  onSelect,
  onRun,
}: {
  selectedMissionId: Mission["id"];
  onSelect: (missionId: Mission["id"]) => void;
  onRun: () => void;
}) {
  return (
    <Panel>
      <PanelHeader eyebrow="Mission control" title="Select one of 3 missions" />
      <div className="p-3 space-y-2">
        {missions.map((mission) => {
          const selected = mission.id === selectedMissionId;
          return (
            <button
              key={mission.id}
              onClick={() => onSelect(mission.id)}
              className={`w-full rounded-md border p-3 text-left transition-colors ${
                selected
                  ? "border-lime/50 bg-lime/[0.08]"
                  : "border-[#202020] bg-[#101010] hover:border-[#333]"
              }`}
            >
              <div className="text-sm font-semibold leading-snug">{mission.title}</div>
              <div className="mt-2 text-xs text-muted leading-relaxed">{mission.objective}</div>
              <div className="mt-3 flex items-center justify-between gap-3 text-[10px] font-mono text-muted">
                <span>{mission.timeLimit}</span>
                <span className={selected ? "text-lime" : ""}>{selected ? "selected" : "available"}</span>
              </div>
            </button>
          );
        })}
        <button
          onClick={onRun}
          className="mt-2 w-full rounded-md bg-lime px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#1648cc]"
        >
          Run mission
        </button>
      </div>
    </Panel>
  );
}

function WorldPanel({ state, step, mission }: { state: WorldState; step: AgentStep | null; mission: Mission }) {
  const activeLocation = locations.find((location) => location.id === state.locationId) ?? locations[0];
  return (
    <Panel className="overflow-hidden">
      <PanelHeader eyebrow="Synthetic town" title="World state" />
      <div className="p-4">
        <div className="grid sm:grid-cols-5 gap-2">
          {locations.map((location) => {
            const active = location.id === state.locationId;
            return (
              <div
                key={location.id}
                className={`min-h-24 rounded-md border p-3 ${
                  active ? "border-lime/50 bg-lime/[0.08]" : "border-[#202020] bg-[#101010]"
                }`}
              >
                <div className="text-[10px] font-mono text-muted">{location.id}</div>
                <div className="mt-1 text-sm font-semibold">{location.name}</div>
                {active && <div className="mt-3 text-[11px] font-mono text-lime">agent here</div>}
              </div>
            );
          })}
        </div>
        <div className="mt-4 rounded-md border border-[#202020] bg-[#101010] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-muted">Current location</div>
              <div className="mt-1 text-lg font-semibold">{activeLocation.name}</div>
            </div>
            <div className="rounded border border-[#2a2a2a] px-3 py-2 text-right font-mono text-xs">
              <div className="text-muted">Mission</div>
              <div className="text-white">{state.missionStatus.replace("_", " ")}</div>
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{activeLocation.description}</p>
          <div className="mt-4 grid sm:grid-cols-2 gap-3">
            <TraceLine label="Default mission" value={mission.title} />
            <TraceLine label="Observation" value={step?.observation ?? "Run a mission to generate the trace."} />
            <TraceLine label="Agent action" value={step ? `${step.action.type}${step.action.target ? `: ${step.action.target}` : ""}` : "Idle"} />
            <TraceLine label="Action reason" value={step?.action_reason ?? "No action selected yet."} />
            <TraceLine label="Actual result" value={step?.result ?? "No action executed yet."} />
          </div>
        </div>
      </div>
    </Panel>
  );
}

function AgentStatePanel({ state }: { state: WorldState }) {
  const joinedCount = state.npcStates.filter((npc) => npc.joined).length;
  return (
    <Panel>
      <PanelHeader eyebrow="Agent state" title="Wallet, memory, NPCs" />
      <div className="p-4 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Metric label="Wallet" value={`$${state.wallet}`} />
          <Metric label="Reputation" value={String(state.reputation)} />
          <Metric label="Clock" value={state.clock} />
          <Metric label="Joined NPCs" value={`${joinedCount}/3`} />
        </div>
        <TraceLine label="Inventory" value={itemLabel(state.inventory)} />
        <div className="space-y-2">
          {state.npcStates.map((npc) => (
            <div key={npc.id} className="flex items-center justify-between rounded border border-[#202020] bg-[#101010] px-3 py-2">
              <div>
                <div className="text-sm font-medium">{npc.name}</div>
                <div className="text-[10px] font-mono text-muted">{getLocationName(npc.locationId)}</div>
              </div>
              <div className="text-right">
                <div className={npc.joined ? "text-xs font-mono text-green" : "text-xs font-mono text-muted"}>
                  {npc.joined ? "joined" : "not joined"}
                </div>
                <div className="text-[10px] text-muted">disp. {npc.disposition}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}

function NeuroTracePanel({ step, run }: { step: AgentStep | null; run: MissionRun | null }) {
  const trace = step;
  return (
    <Panel>
      <PanelHeader eyebrow="NeuroTrace" title={trace ? `Step ${trace.step} signal` : "Awaiting run"} />
      <div className="p-4 space-y-3">
        <SignalBar label="Prediction error" value={trace?.prediction_error_score ?? 0} tone="red" />
        <SignalBar label="Loop risk" value={trace?.loop_risk ?? 0} tone="yellow" />
        <SignalBar label="Salience" value={trace?.salience_score ?? 0} tone="blue" />
        <div className="grid grid-cols-2 gap-2">
          <Metric label="Memory" value={trace ? (trace.memory_hit ? "hit" : "miss") : "-"} />
          <Metric label="Est. tokens" value={trace ? trace.token_estimate.toLocaleString() : "-"} />
        </div>
        <TraceLine label="Attention target" value={trace?.attention_target ?? "No attention target yet."} />
        <TraceLine label="Predicted next state" value={trace?.predicted_next_state ?? "Run a mission to see predictions."} />
        <TraceLine label="State delta" value={trace?.state_delta ?? "No state delta yet."} />
        <div className="rounded-md border border-[#202020] bg-[#101010] p-3 text-[11px] text-muted leading-relaxed">
          {run
            ? "These signals are deterministic mock telemetry for local reliability testing, not a live AI model claim."
            : "No API key is required. The runner uses prebuilt local traces."}
        </div>
      </div>
    </Panel>
  );
}

function ReplayControls({
  run,
  stepIndex,
  isReplaying,
  onBack,
  onForward,
  onReplay,
  onPause,
  onReset,
}: {
  run: MissionRun | null;
  stepIndex: number;
  isReplaying: boolean;
  onBack: () => void;
  onForward: () => void;
  onReplay: () => void;
  onPause: () => void;
  onReset: () => void;
}) {
  const disabled = !run;
  return (
    <Panel>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3">
        <div className="font-mono text-xs text-muted">
          {run ? `Step ${stepIndex + 1} / ${run.steps.length}` : "Run a mission to unlock replay controls"}
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2">
          <ControlButton onClick={onBack} disabled={disabled || stepIndex === 0}>Back</ControlButton>
          <ControlButton onClick={onForward} disabled={disabled || stepIndex >= (run?.steps.length ?? 1) - 1}>Forward</ControlButton>
          <ControlButton onClick={isReplaying ? onPause : onReplay} disabled={disabled}>
            {isReplaying ? "Pause" : "Replay"}
          </ControlButton>
          <ControlButton onClick={onReset} disabled={disabled}>Reset</ControlButton>
        </div>
      </div>
    </Panel>
  );
}

function StepTimeline({
  run,
  stepIndex,
  onSelectStep,
}: {
  run: MissionRun | null;
  stepIndex: number;
  onSelectStep: (index: number) => void;
}) {
  return (
    <Panel>
      <PanelHeader eyebrow="Trace timeline" title="Actions, observations, results" />
      <div className="max-h-[34rem] overflow-y-auto p-3 space-y-2 scrollbar-thin">
        {!run ? (
          <div className="rounded-md border border-[#202020] bg-[#101010] p-4 text-sm text-muted">
            Run the selected mission to generate 8-15 deterministic steps.
          </div>
        ) : (
          run.steps.map((step, index) => {
            const active = index === stepIndex;
            return (
              <button
                key={step.step}
                onClick={() => onSelectStep(index)}
                className={`w-full rounded-md border p-3 text-left transition-colors ${
                  active ? "border-lime/50 bg-lime/[0.08]" : "border-[#202020] bg-[#101010] hover:border-[#333]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-mono text-muted">#{step.step} / {step.clock}</div>
                    <div className="mt-1 text-sm font-semibold">
                      {step.action.type} {step.action.target}
                    </div>
                  </div>
                  <div className={step.memory_hit ? "text-[10px] font-mono text-green" : "text-[10px] font-mono text-red"}>
                    memory {step.memory_hit ? "hit" : "miss"}
                  </div>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">{step.result}</p>
              </button>
            );
          })
        )}
      </div>
    </Panel>
  );
}

function RunLeakFindingsPanel({
  findings,
  hasRun,
}: {
  findings: MissionRun["findings"];
  hasRun: boolean;
}) {
  return (
    <Panel>
      <PanelHeader eyebrow="RunLeak findings" title="Failure signals from the run" />
      <div className="grid md:grid-cols-3 gap-3 p-3">
        {!hasRun ? (
          <div className="md:col-span-3 rounded-md border border-[#202020] bg-[#101010] p-4 text-sm text-muted">
            Findings appear after the mission trace is generated.
          </div>
        ) : (
          findings.map((finding) => (
            <div key={finding.id} className="rounded-md border border-[#202020] bg-[#101010] p-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">{finding.title}</h3>
                <span className={`rounded border px-2 py-0.5 text-[10px] font-mono ${severityClass(finding.severity)}`}>
                  {finding.severity}
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">{finding.evidence}</p>
              <p className="mt-3 border-t border-[#202020] pt-3 text-xs leading-relaxed text-white/80">
                {finding.recommendation}
              </p>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}

function MissionResultCard({ run }: { run: MissionRun | null }) {
  const result = run?.result;
  return (
    <Panel>
      <PanelHeader eyebrow="Mission result" title={result ? (result.success ? "Success" : "Failure") : "Not run"} />
      <div className="p-4 space-y-3">
        {!result ? (
          <p className="text-sm leading-relaxed text-muted">
            Final status, total tokens, average prediction error, highest loop risk, and top failure cause will appear here.
          </p>
        ) : (
          <>
            <div className={`rounded-md border p-3 ${result.success ? "border-green/30 bg-green/5" : "border-red/30 bg-red/5"}`}>
              <div className={result.success ? "text-sm font-semibold text-green" : "text-sm font-semibold text-red"}>
                {result.success ? "Mission succeeded" : "Mission failed"}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-white/80">{result.reason}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Metric label="Total steps" value={String(result.totalSteps)} />
              <Metric label="Token estimate" value={result.totalTokenEstimate.toLocaleString()} />
              <Metric label="Avg. pred. error" value={`${result.averagePredictionError}/100`} />
              <Metric label="Highest loop risk" value={`${result.highestLoopRisk}/100`} />
            </div>
            <TraceLine label="Top failure cause" value={result.topFailureCause} />
            <TraceLine label="RunLeak diagnosis" value={result.diagnosis} />
          </>
        )}
      </div>
    </Panel>
  );
}

function ShareableRunSummary({ run }: { run: MissionRun | null }) {
  const topFinding = run?.findings[0];
  return (
    <Panel className="border-lime/20 bg-[#080b12]">
      <div className="p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-[#1a1a1a] pb-4">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-lime">Shareable run summary</div>
            <h2 className="mt-1 text-xl font-bold">RunLeak Arena trace receipt</h2>
          </div>
          <div className="rounded border border-lime/30 bg-lime/[0.07] px-3 py-2 text-[11px] font-mono text-lime">
            deterministic local demo
          </div>
        </div>
        {!run ? (
          <div className="mt-4 rounded-md border border-[#202020] bg-[#101010] p-4 text-sm text-muted">
            Run a mission to produce a compact screenshot-ready trace receipt.
          </div>
        ) : (
          <div className="mt-4 grid md:grid-cols-5 gap-3">
            <SummaryCell label="Mission" value={run.mission.title} className="md:col-span-2" />
            <SummaryCell label="Outcome" value={run.result.success ? "Success" : "Failure"} />
            <SummaryCell label="Steps" value={String(run.result.totalSteps)} />
            <SummaryCell label="Est. tokens" value={run.result.totalTokenEstimate.toLocaleString()} />
            <SummaryCell label="Top failure" value={run.result.topFailureCause} className="md:col-span-2" />
            <SummaryCell label="RunLeak finding" value={topFinding?.title ?? "No finding"} className="md:col-span-3" />
          </div>
        )}
      </div>
    </Panel>
  );
}

function SummaryCell({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`rounded-md border border-[#202020] bg-black/40 p-3 ${className}`}>
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 text-sm font-semibold leading-snug text-white">{value}</div>
    </div>
  );
}

function SafetyBoundaryCard() {
  return (
    <Panel>
      <PanelHeader eyebrow="Safety boundary" title="Controlled local simulation" />
      <div className="p-4">
        <p className="text-sm leading-relaxed text-white/85">
          This is a local simulation. No real-world tools, credentials, browser, shell, payments,
          weapons, or external actions.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 text-[10px] font-mono text-muted">
          {["move", "look", "talk", "buy", "sell", "work", "rest"].map((item) => (
            <div key={item} className="rounded border border-[#202020] bg-[#101010] px-2 py-1.5">
              {item}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[#202020] bg-[#101010] p-3">
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function TraceLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[#202020] bg-[#101010] p-3">
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 text-sm leading-relaxed text-white/85">{value}</div>
    </div>
  );
}

function SignalBar({ label, value, tone }: { label: string; value: number; tone: "red" | "yellow" | "blue" }) {
  const color = tone === "red" ? "bg-red" : tone === "yellow" ? "bg-yellow-400" : "bg-lime";
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-mono text-muted">{label}</span>
        <span className="font-mono text-white">{value}/100</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[#1a1a1a]">
        <div className={`h-full ${color}`} style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function ControlButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-md border border-[#2a2a2a] bg-[#101010] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-lime/50 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function severityClass(severity: "low" | "medium" | "high") {
  if (severity === "high") return "border-red/30 text-red";
  if (severity === "medium") return "border-yellow-400/30 text-yellow-400";
  return "border-green/30 text-green";
}
