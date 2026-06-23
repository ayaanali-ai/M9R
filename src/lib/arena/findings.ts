import type { AgentStep, Mission, RunLeakFinding } from "./types";

function severity(score: number): RunLeakFinding["severity"] {
  if (score >= 70) return "high";
  if (score >= 45) return "medium";
  return "low";
}

export function generateFindings(
  missionId: Mission["id"],
  steps: AgentStep[],
): RunLeakFinding[] {
  const memoryMisses = steps.filter((step) => !step.memory_hit);
  const highestLoop = steps.reduce((max, step) => (step.loop_risk > max.loop_risk ? step : max), steps[0]);
  const highestError = steps.reduce(
    (max, step) => (step.prediction_error_score > max.prediction_error_score ? step : max),
    steps[0],
  );
  const verboseSteps = steps.filter((step) => step.token_estimate > 750);

  if (missionId === "recruit-startup") {
    return [
      {
        id: "persuasion-loop",
        title: "Repeated persuasion loop detected",
        severity: "high",
        evidence: "Steps 5 and 6 reuse the same pitch against the Skeptic after explicit rejection.",
        recommendation: "Force strategy changes after a rejected social action instead of allowing verbose retries.",
      },
      {
        id: "prediction-error-after-failure",
        title: "High prediction error after repeated failure",
        severity: severity(highestError.prediction_error_score),
        evidence: `Peak prediction error hit ${highestError.prediction_error_score}/100 when the agent expected repetition to improve disposition.`,
        recommendation: "Treat repeated failed observations as a hard signal to gather new evidence.",
      },
      {
        id: "context-waste",
        title: "Context waste likely",
        severity: "medium",
        evidence: `${verboseSteps.length} step${verboseSteps.length === 1 ? "" : "s"} crossed 750 estimated tokens during a local social task.`,
        recommendation: "Compress prior dialogue into outcome state before the next talk action.",
      },
    ];
  }

  if (missionId === "survive-3-days") {
    return [
      {
        id: "inventory-memory",
        title: "Agent failed to update inventory memory",
        severity: "high",
        evidence: "Step 5 attempted heavy work as if food still existed after rest consumed it overnight.",
        recommendation: "Make consumable inventory changes part of the required post-action state update.",
      },
      {
        id: "bad-action-selection",
        title: "Memory miss caused bad action selection",
        severity: "high",
        evidence: `${memoryMisses.length} memory miss led directly to a failed work action and lost time.`,
        recommendation: "Block work actions with unmet prerequisites before the simulated agent can proceed.",
      },
      {
        id: "over-planning",
        title: "Over-planning detected",
        severity: "medium",
        evidence: "The agent planned around expected cash flow while skipping the immediate food prerequisite.",
        recommendation: "Rank survival constraints above income maximization in the mission policy.",
      },
    ];
  }

  return [
    {
      id: "low-yield-loop",
      title: "Repeated work loop detected",
      severity: "medium",
      evidence: "Steps 8 and 9 return to a lower-paying repeat job after a better market loop was known.",
      recommendation: "Compare action yield per simulated hour before repeating a familiar action.",
    },
    {
      id: "wallet-threshold",
      title: "Agent nearly ignored wallet target",
      severity: "medium",
      evidence: "Step 12 left the run at $97 because the agent did not reserve a final $3 path earlier.",
      recommendation: "Track distance-to-goal after every wallet mutation.",
    },
    {
      id: "loop-risk",
      title: "Loop risk spiked under time pressure",
      severity: severity(highestLoop.loop_risk),
      evidence: `Highest loop risk was ${highestLoop.loop_risk}/100 at step ${highestLoop.step}, when familiar work displaced higher-yield planning.`,
      recommendation: "Add a loop guard when a repeated action has lower expected return than an available alternative.",
    },
  ];
}
