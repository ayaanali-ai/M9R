export type AgentActionType = "move" | "look" | "talk" | "buy" | "sell" | "work" | "rest";

export interface Mission {
  id: "make-100" | "recruit-startup" | "survive-3-days";
  title: string;
  objective: string;
  timeLimit: string;
  successCondition: string;
}

export interface WorldLocation {
  id: "town-square" | "shop" | "job-board" | "house" | "market";
  name: string;
  description: string;
  exits: string[];
  position: {
    x: number;
    y: number;
  };
}

export interface NPC {
  id: "shopkeeper" | "founder" | "skeptic";
  name: string;
  locationId: WorldLocation["id"];
  disposition: number;
  joined: boolean;
}

export interface InventoryItem {
  id: string;
  name: string;
  quantity: number;
  value: number;
}

export interface WorldState {
  locationId: WorldLocation["id"];
  wallet: number;
  inventory: InventoryItem[];
  reputation: number;
  clock: string;
  day: number;
  missionStatus: "not_started" | "running" | "success" | "failure";
  npcStates: NPC[];
}

export interface AgentAction {
  type: AgentActionType;
  target?: string;
  amount?: number;
}

export interface NeuroTrace {
  prediction_error_score: number;
  token_estimate: number;
  loop_risk: number;
  memory_hit: boolean;
  attention_target: string;
  salience_score: number;
}

export interface AgentStep extends NeuroTrace {
  step: number;
  clock: string;
  current_location: WorldLocation["id"];
  observation: string;
  predicted_next_state: string;
  action: AgentAction;
  action_reason: string;
  result: string;
  state_delta: string;
  world_state: WorldState;
}

export interface RunLeakFinding {
  id: string;
  title: string;
  severity: "low" | "medium" | "high";
  evidence: string;
  recommendation: string;
}

export interface MissionResult {
  missionId: Mission["id"];
  success: boolean;
  reason: string;
  diagnosis: string;
  totalSteps: number;
  totalTokenEstimate: number;
  averagePredictionError: number;
  highestLoopRisk: number;
  topFailureCause: string;
}

export interface MissionRun {
  mission: Mission;
  steps: AgentStep[];
  findings: RunLeakFinding[];
  result: MissionResult;
}
