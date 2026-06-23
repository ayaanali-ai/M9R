"use client";

import { useEffect, useState } from "react";
import { missions } from "@/lib/arena/missions";
import { runMission } from "@/lib/arena/runner";
import {
  createInitialWorldState,
  getLocationName,
  getLocationPosition,
  itemLabel,
  locations,
} from "@/lib/arena/world";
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
    <main className="min-h-screen overflow-x-hidden bg-[#050607] text-white">
      <SimulationTopBar run={run} stepIndex={stepIndex} />
      <div className="grid min-h-[calc(100vh-56px)] gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-3">
          <WorldPanel
            state={currentState}
            step={currentStep}
            mission={selectedMission}
            selectedMissionId={selectedMissionId}
            onSelectMission={(missionId) => {
              setSelectedMissionId(missionId);
              setRun(null);
              setStepIndex(0);
              setIsReplaying(false);
            }}
            onRunMission={runSelectedMission}
          />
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
          <StepTimeline run={run} stepIndex={stepIndex} onSelectStep={setStepIndex} />
        </div>

        <aside className="space-y-3 xl:max-h-[calc(100vh-80px)] xl:overflow-y-auto xl:pr-1 scrollbar-thin">
          <AgentStatePanel state={currentState} />
          <NeuroTracePanel step={currentStep} run={run} />
          <MissionResultCard run={run} />
          <OathLockFindingsPanel findings={currentFindings} hasRun={Boolean(run)} />
          <ShareableRunSummary run={run} />
          <SafetyBoundaryCard />
        </aside>
      </div>
    </main>
  );
}

function SimulationTopBar({ run, stepIndex }: { run: MissionRun | null; stepIndex: number }) {
  return (
    <div className="flex h-14 items-center justify-between border-b border-[#20242c] bg-[#090b0f] px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded border border-lime/40 bg-lime/10 font-mono text-[11px] font-bold text-lime">
          RL
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">OathLock Arena</div>
          <div className="truncate text-[10px] font-mono text-muted">
            Demo mode: deterministic local trace. No external model calls.
          </div>
        </div>
      </div>
      <div className="hidden items-center gap-2 font-mono text-[10px] text-muted sm:flex">
        <span className="rounded border border-[#20242c] px-2 py-1">
          {run ? `step ${stepIndex + 1}/${run.steps.length}` : "idle"}
        </span>
        <span className="rounded border border-[#20242c] px-2 py-1">local simulation</span>
      </div>
    </div>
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
      <PanelHeader eyebrow="Mission control" title="3 local missions" />
      <div className="grid gap-2 p-3 lg:grid-cols-[1fr_1fr_1fr_auto]">
        {missions.map((mission) => {
          const selected = mission.id === selectedMissionId;
          return (
            <button
              key={mission.id}
              onClick={() => onSelect(mission.id)}
              className={`min-h-24 rounded-md border p-3 text-left transition-colors ${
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
          className="min-h-24 rounded-md bg-lime px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#64131f]"
        >
          Run mission
        </button>
      </div>
    </Panel>
  );
}

function WorldPanel({
  state,
  step,
  mission,
  selectedMissionId,
  onSelectMission,
  onRunMission,
}: {
  state: WorldState;
  step: AgentStep | null;
  mission: Mission;
  selectedMissionId: Mission["id"];
  onSelectMission: (missionId: Mission["id"]) => void;
  onRunMission: () => void;
}) {
  const activeLocation = locations.find((location) => location.id === state.locationId) ?? locations[0];
  return (
    <Panel className="overflow-hidden border-[#263042] bg-[#07090d]">
      <div className="border-b border-[#20242c] bg-[#0b0e14]">
        <div className="flex flex-col gap-3 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-lime">Top-down simulation lab</div>
              <h1 className="text-lg font-bold">2D Agent World</h1>
            </div>
            <div className="rounded border border-[#263042] bg-black/40 px-3 py-2 text-[10px] font-mono text-muted">
              A local world for testing where AI agents break.
            </div>
          </div>
          <MissionSelector
            selectedMissionId={selectedMissionId}
            onSelect={onSelectMission}
            onRun={onRunMission}
          />
        </div>
      </div>
      <div className="p-4">
        <ArenaWorldMap state={state} step={step} />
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

function ArenaWorldMap({ state, step }: { state: WorldState; step: AgentStep | null }) {
  const agentPosition = getLocationPosition(state.locationId);
  const activeLocation = locations.find((location) => location.id === state.locationId) ?? locations[0];
  const movementLabel = step
    ? `${step.action.type}${step.action.target ? ` -> ${step.action.target}` : ""}`
    : "agent idle";

  return (
    <div className="relative min-h-[34rem] overflow-hidden rounded-lg border border-[#20242c] bg-[radial-gradient(circle_at_50%_42%,rgba(30,91,255,0.14),transparent_34%),linear-gradient(135deg,#07090d,#111827)] lg:min-h-[42rem]">
      <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:36px_36px]" />
      <div className="absolute inset-0 opacity-30">
        <div className="absolute left-[18%] top-[22%] h-px w-[64%] rotate-[2deg] bg-[#2a2a2a]" />
        <div className="absolute left-[24%] top-[72%] h-px w-[54%] -rotate-[3deg] bg-[#2a2a2a]" />
        <div className="absolute left-[50%] top-[42%] h-[36%] w-px rotate-[55deg] bg-[#2a2a2a]" />
        <div className="absolute left-[50%] top-[42%] h-[38%] w-px -rotate-[58deg] bg-[#2a2a2a]" />
      </div>

      {locations.map((location) => {
        const active = location.id === state.locationId;
        return (
          <div
            key={location.id}
            className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-md border px-3 py-2 shadow-lg transition-colors duration-300 ${
              active
                ? "border-lime/60 bg-lime/[0.16] text-white"
                : "border-[#2a2a2a] bg-black/70 text-white/75"
            }`}
            style={{ left: `${location.position.x}%`, top: `${location.position.y}%` }}
          >
            <div className="text-[10px] font-mono text-muted">{location.id}</div>
            <div className="text-xs font-semibold">{location.name}</div>
          </div>
        );
      })}

      {state.npcStates.map((npc, index) => {
        const position = getLocationPosition(npc.locationId);
        const joinedOffset = npc.joined ? 7 + index * 2 : 0;
        return (
          <div
            key={npc.id}
            className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 transition-all duration-700 ease-out ${
              npc.joined ? "scale-105" : "scale-100"
            }`}
            style={{
              left: `${Math.min(92, position.x + 6 + joinedOffset)}%`,
              top: `${Math.max(8, position.y - 7 + index * 3)}%`,
            }}
          >
            <div
              className={`grid h-9 w-9 place-items-center rounded-full border text-[10px] font-bold shadow-[0_0_18px_rgba(0,0,0,0.65)] ${
                npc.joined
                  ? "border-green/70 bg-green/20 text-green"
                  : "border-white/20 bg-[#171717] text-white/80"
              }`}
              title={`${npc.name} at ${getLocationName(npc.locationId)}`}
            >
              {npc.name.slice(0, 1)}
            </div>
            <div className="mt-1 whitespace-nowrap rounded border border-[#202020] bg-black/80 px-1.5 py-0.5 text-[10px] font-mono text-muted">
              {npc.name}
            </div>
          </div>
        );
      })}

      <div
        className="absolute z-30 -translate-x-1/2 -translate-y-1/2 transition-all duration-700 ease-out"
        style={{ left: `${agentPosition.x}%`, top: `${agentPosition.y}%` }}
      >
        <div className="relative grid h-12 w-12 place-items-center rounded-full border border-lime bg-lime text-white shadow-[0_0_32px_rgba(143,29,44,0.45)]">
          <div className="absolute inset-[-8px] rounded-full border border-lime/25 animate-pulse" />
          <span className="font-mono text-xs font-bold">AI</span>
        </div>
        <div className="mt-2 whitespace-nowrap rounded border border-lime/30 bg-black/85 px-2 py-1 text-[10px] font-mono text-lime">
          {movementLabel}
        </div>
      </div>

      <div className="absolute bottom-3 left-3 right-3 rounded-md border border-[#202020] bg-black/70 p-3 backdrop-blur">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-muted">Agent location</div>
            <div className="text-sm font-semibold">{activeLocation.name}</div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-[10px] font-mono text-muted">
            <span className="rounded border border-[#202020] px-2 py-1">wallet ${state.wallet}</span>
            <span className="rounded border border-[#202020] px-2 py-1">rep {state.reputation}</span>
            <span className="rounded border border-[#202020] px-2 py-1">{state.clock}</span>
          </div>
        </div>
      </div>
    </div>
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

function OathLockFindingsPanel({
  findings,
  hasRun,
}: {
  findings: MissionRun["findings"];
  hasRun: boolean;
}) {
  return (
    <Panel>
      <PanelHeader eyebrow="OathLock findings" title="Failure signals from the run" />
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
            <TraceLine label="OathLock diagnosis" value={result.diagnosis} />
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
            <h2 className="mt-1 text-xl font-bold">OathLock Arena trace receipt</h2>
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
            <SummaryCell label="OathLock finding" value={topFinding?.title ?? "No finding"} className="md:col-span-3" />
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
