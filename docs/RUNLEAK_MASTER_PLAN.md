# RunLeak Master Plan

## From AI Token Leak Detector to the Black Box for Autonomous Agents

Internal vision document. Not current product claims.

Current product remains repeated-context detection for agentic software traces.

## 0\. Brutal Premortem

Assume RunLeak fails in 12 months. The three biggest reasons:

### 1\. The product becomes too broad too early.

If RunLeak tries to be an AI agent auditor, drone safety platform, Mars robotics simulator, RF anomaly detector, photonic AI thesis, and space autonomy company at the same time, it collapses under its own narrative. The parent thesis is powerful, but the first product must stay narrow.

### 2\. The company sounds bigger than the proof.

“Black box for autonomous agents” is a strong vision. But unless the demo proves a concrete leak with measurable resources, the pitch sounds like sci-fi. Every claim must be tied to a trace, detector, comparison, and report.

### 3\. The market does not buy “future autonomy.” It buys immediate pain.

Space, Mars, robotics, and physical AI are huge long-term markets, but the near-term buyer has a simpler pain: AI agents waste tokens, money, time, tool calls, context, and engineering effort. RunLeak must start with today’s AI agent waste, then expand into mission/resource waste once the core engine is credible.

\---

# 1\. Core Thesis

RunLeak started as an AI agent cost/waste detector.

That is the wedge.

The larger thesis:

**Every autonomous system leaves a trace. RunLeak finds where the system leaked resources before the leak becomes expensive, dangerous, or mission-ending.**

Today, agents leak tokens and dollars.

Tomorrow, agents will leak:

* time
* battery
* bandwidth
* compute
* sensor budget
* thermal margin
* safety margin
* comm windows
* mission resources
* human supervision time
* operational trust

RunLeak is not just a dashboard. It is a trace autopsy engine.

The long-term category:

**Trace intelligence for autonomous execution.**

The simplest phrase:

**RunLeak is the black box for AI agents.**

\---

# 2\. Strategic Positioning

## Current Narrow Positioning

**RunLeak detects where AI agent runs waste tokens, money, and context.**

Current wedge:

* repeated context
* tool overuse
* bloated outputs
* planning loops
* retries
* model overkill
* raw file dumps
* cache misses

This remains the immediate product.

## Expanded Parent Positioning

**RunLeak audits autonomous agents across software and physical systems.**

Expansion path:

1. LLM agents leak tokens.
2. Coding agents leak time, tools, context, and compute.
3. Physical agents leak battery, sensor time, route efficiency, and safety margin.
4. Space agents leak comm windows, power, compute, and mission success probability.

The parent does not replace the current product. It gives the current product a bigger destiny.

\---

# 3\. Product Hierarchy

## RunLeak Core

The shared engine.

Responsibilities:

* ingest traces
* normalize events
* track resource usage
* run detectors
* compare bad vs fixed runs
* produce autopsy reports
* generate prevention plans

Core abstraction:

An autonomous system produces events.

Each event consumes resources.

Each resource can leak.

Each leak needs evidence.

Each finding needs a prevention plan.

## RunLeak for LLM Agents

Current product.

Detects:

* repeated context
* bloated prompts
* excessive tool output
* unnecessary retries
* model overkill
* redundant planning
* raw file/context dumping

Resources:

* input tokens
* output tokens
* cost
* calls
* latency
* context size

## RunLeak for Coding Agents

Near-term highest-value expansion.

Detects:

* rereading the same files repeatedly
* broad searches instead of targeted searches
* repeated failed builds
* editing unrelated files
* losing task context
* tool-call loops
* patch churn
* dead-end debugging

Resources:

* wall-clock time
* tool calls
* files read
* files edited
* tokens
* test runs
* failed commands
* human review burden

## RunLeak for Mission Agents

Prototype expansion.

Detects:

* route inefficiency
* planning loops
* sensor spam
* battery burn
* comms waste
* unsafe autonomy near constraints
* failed recovery loops

Resources:

* battery
* time
* distance
* bandwidth
* sensor frames
* risk score
* compute
* mission margin

## RunLeak for Space Agents

Long-term frontier positioning.

Detects:

* wasted comm windows
* excessive onboard compute
* battery/power leaks
* thermal-risk behavior
* radiation-risk behavior
* delayed-command inefficiency
* repeated failed recovery actions
* mission plan drift

Resources:

* power
* compute
* bandwidth
* latency
* signal quality
* safety margin
* mission probability
* thermal margin

\---

# 4\. What RunLeak Is Not

RunLeak is not a Mars robot company right now.

RunLeak is not a drone hardware company right now.

RunLeak is not a photonic chip company right now.

RunLeak is not claiming NASA, SpaceX, defense, aerospace, or production validation.

RunLeak is not claiming guaranteed savings.

RunLeak is not claiming real physical autonomy deployment.

RunLeak is not claiming it can prevent all failures.

RunLeak is building the software layer that audits autonomous traces.

The correct move is to build proof first.

\---

# 5\. The Immediate Build

The next build should be:

## MissionLeak Demo 001

A simulated mission trace inside RunLeak showing how the same trace-autopsy engine can detect mission-resource leaks.

The demo should be clearly labeled:

**Simulated mission trace. Prototype detector. Not real rover, drone, NASA, SpaceX, or production validation.**

## Demo Story

Objective:

A simulated Mars rover must inspect a damaged solar array and return before battery drops below the safety reserve.

Bad run:

* rover replans repeatedly
* captures redundant sensor frames
* sends too much raw data during limited comm windows
* takes inefficient route
* burns excess battery
* ends below safe reserve

Fixed run:

* fewer replans
* compressed summaries instead of raw data
* shorter route
* fewer redundant sensor captures
* better battery reserve
* safer mission outcome

RunLeak report:

* detected planning loop
* detected sensor spam
* detected comms waste
* detected battery/route leak
* compared bad vs fixed run
* produced mission autopsy
* generated prevention plan

This demo proves the parent thesis without needing real robots.

\---

# 6\. Core Schema

RunLeak needs a generic trace schema that can support LLM, coding, rover, drone, satellite, robot, and RF domains.

Proposed TypeScript shape:

```ts
export type ResourceLedger = {
  tokens?: number;
  usd?: number;
  timeMs?: number;
  batteryWh?: number;
  bandwidthMb?: number;
  distanceM?: number;
  riskScore?: number;
  sensorFrames?: number;
  computeMs?: number;
  latencyMs?: number;
  energyJoules?: number;
};

export type AgentEventType =
  | "plan"
  | "tool"
  | "move"
  | "sense"
  | "communicate"
  | "decision"
  | "error"
  | "recover"
  | "compute";

export type AgentDomain =
  | "llm"
  | "coding"
  | "drone"
  | "rover"
  | "satellite"
  | "robot"
  | "rf";

export type AgentEvent = {
  id: string;
  ts: string;
  actor: string;
  type: AgentEventType;
  summary: string;
  resources: ResourceLedger;
  metadata?: Record<string, unknown>;
};

export type AgentTrace = {
  traceId: string;
  domain: AgentDomain;
  objective: string;
  constraints: Record<string, unknown>;
  events: AgentEvent\[];
  outcome: {
    status: "success" | "failed" | "partial";
    summary: string;
  };
};
```

This schema should not break the current LLM analyzer. It should sit beside the existing analyzer first.

\---

# 7\. Detector Design

Every detector should return:

```ts
export type MissionFinding = {
  id: string;
  title: string;
  severity: "low" | "medium" | "high" | "critical";
  summary: string;
  evidenceEventIds: string\[];
  wastedResources: ResourceLedger;
  preventionPlan: string\[];
};
```

## Detector 1: Planning Loop Leak

Flags repeated planning events with similar summaries or repeated mission replanning without meaningful execution progress.

Example finding:

“Rover replanned 14 times before executing the next mission step, consuming 9 minutes and 4.2 Wh without advancing objective completion.”

## Detector 2: Sensor Spam Leak

Flags redundant sensing events where multiple frames/scans are captured from similar position, target, or objective without new mission value.

Example finding:

“Rover captured 86 redundant terrain frames during a low-risk route segment, consuming bandwidth and sensor time.”

## Detector 3: Comms Waste Leak

Flags excessive bandwidth usage, raw-data dumps, or unnecessary transmissions during limited comm windows.

Example finding:

“Rover sent raw sensor frames during constrained comm window instead of compressed summaries, consuming 410 MB.”

## Detector 4: Battery/Route Leak

Flags missions where route distance, time, or energy consumption exceeds fixed run baseline or violates reserve constraints.

Example finding:

“Bad run returned below battery reserve after inefficient route selection. Fixed run preserved safety margin.”

\---

# 8\. Required Pages

## `/report/mission-sample`

Purpose:

Show the parent thesis visually without overclaiming.

Sections:

1. Header
“Simulated Mission Trace Autopsy”
2. Disclaimer
“Prototype using simulated rover traces. No real rover, aerospace, NASA, SpaceX, or production validation claimed.”
3. Objective
“Inspect damaged solar array and return above reserve.”
4. Bad vs Fixed Comparison
Show resource deltas:

   * battery used
   * mission time
   * distance
   * bandwidth
   * sensor frames
   * risk score
5. Detected Mission Leaks
Cards for:

   * planning loop
   * sensor spam
   * comms waste
   * route/battery leak
6. Evidence
Show event IDs and trace snippets.
7. Prevention Plan
Concrete fixes:

   * cap replanning cycles
   * batch sensor summaries
   * compress comms payloads
   * enforce route/battery reserve guardrail
   * require fallback route after repeated recovery failure
8. Close
“RunLeak started with token leaks. The same trace-autopsy model can audit any autonomous system that consumes scarce resources.”

## `/leaks`

Add section:

### Mission Leaks

Prototype/simulated only.

Potential leak types:

* Planning Loop Leak
* Sensor Spam Leak
* Comms Waste Leak
* Battery/Route Leak
* Recovery Loop Leak
* Constraint Boundary Leak

## Homepage Section

Add a small section, not a full pivot:

Title:

**From token leaks to mission leaks**

Copy:

“RunLeak currently detects waste in AI agent traces. The same trace-autopsy model generalizes to autonomous systems that consume scarce resources: time, compute, battery, bandwidth, and safety margin. Mission-leak demos are simulated prototypes, not production robotics claims.”

\---

# 9\. Claims Policy

Allowed claims:

* “RunLeak detects repeated context in AI agent traces.”
* “RunLeak compares bad and fixed traces.”
* “RunLeak can estimate detected waste from provided trace data.”
* “MissionLeak demo uses simulated mission traces.”
* “Prototype detectors identify planning loops, sensor spam, comms waste, and battery/route inefficiency in simulated traces.”
* “The broader thesis is trace intelligence for autonomous agents.”

Forbidden claims:

* “NASA uses RunLeak.”
* “SpaceX uses RunLeak.”
* “RunLeak prevents mission failure.”
* “RunLeak is production-ready for drones/rovers/satellites.”
* “RunLeak guarantees savings.”
* “RunLeak controls robots.”
* “RunLeak is validated on real Mars rover data.”
* “RunLeak replaces flight software.”
* “RunLeak is certified for aerospace or drone safety.”

Required caveats:

* Simulated mission traces must be labeled simulated.
* Prototype detectors must be labeled prototype.
* Any savings/deltas must be derived from input trace data.
* Do not imply real-world safety validation.

\---

# 10\. Why This Is Possible From One Laptop

The user currently has:

* RunLeak analyzer foundation
* TypeScript repo
* Next.js site
* sample report pages
* proof-methodology mindset
* claims discipline
* coding agents
* local dev environment
* Vercel deploy path

This is enough to build:

* generic trace schema
* simulated mission traces
* mission leak detectors
* comparison reports
* polished web report
* terminal demo
* public proof package

This does not require:

* drone hardware
* Mars data
* NASA relationship
* RF lab
* photonic chips
* robotics team
* aerospace certification

The right move is to simulate the trace first and prove the abstraction.

\---

# 11\. 5-Day Build Plan

## Day 1: Generic Trace Schema

Create:

* `src/lib/generic-trace.ts`

Define:

* `ResourceLedger`
* `AgentEvent`
* `AgentTrace`
* `MissionFinding`
* helper functions to total resource usage

Do not break current analyzer.

## Day 2: Mission Samples

Create:

* `src/lib/mission-sample.ts`

Include:

* `BAD\_MARS\_ROVER\_TRACE`
* `FIXED\_MARS\_ROVER\_TRACE`

Bad trace must include:

* repeated planning
* redundant sensing
* high-bandwidth comms
* inefficient route
* battery overuse
* failed/partial outcome

Fixed trace must include:

* fewer plans
* compressed comms
* cleaner route
* fewer redundant sensor events
* safer outcome

Totals must be derived from event data.

## Day 3: Mission Detectors

Create:

* `src/lib/mission-detectors.ts`

Implement:

* planning loop detector
* sensor spam detector
* comms waste detector
* battery/route leak detector

Each detector returns evidence and prevention plan.

## Day 4: Report Page

Create:

* `src/app/report/mission-sample/page.tsx`

Report should be investor-readable.

Design should be aligned with current RunLeak style.

Must clearly label simulation.

## Day 5: Proof and Polish

Add tests.

Run:

```bash
npm run lint
npm run build
```

Create terminal proof:

```bash
runleak analyze examples/mission-rover-bad.json
runleak compare examples/mission-rover-bad.json examples/mission-rover-fixed.json
```

If CLI support is not ready, create a web-only report first and add CLI later.

\---

# 12\. First Coding Agent Prompt

Use this prompt after saving this master document.

```text
You are working in the RunLeak repo.

First, read docs/RUNLEAK\_MASTER\_PLAN.md if it exists.

Goal:
Expand RunLeak from LLM token/cost leak detection into a generic autonomous-agent trace autopsy engine while preserving the current LLM analyzer.

This is not a full pivot. Keep the existing LLM product intact. Add a simulated mission-leak prototype as proof of the larger thesis.

Implement:

1. src/lib/generic-trace.ts
   - Define ResourceLedger, AgentEvent, AgentTrace, AgentOutcome, MissionFinding.
   - Support resources: tokens, usd, timeMs, batteryWh, bandwidthMb, distanceM, riskScore, sensorFrames, computeMs, latencyMs, energyJoules.
   - Add helper functions to total resources across a trace and compare two traces.

2. src/lib/mission-sample.ts
   - Create BAD\_MARS\_ROVER\_TRACE and FIXED\_MARS\_ROVER\_TRACE.
   - Bad trace should include planning loops, redundant sensor captures, comms waste, route inefficiency, and battery overuse.
   - Fixed trace should reduce those resources.
   - Derive total deltas from trace data. Do not hardcode totals.

3. src/lib/mission-detectors.ts
   - Implement planningLoopDetector.
   - Implement sensorSpamDetector.
   - Implement commsWasteDetector.
   - Implement batteryRouteLeakDetector.
   - Each detector should return findings with title, severity, summary, evidence event ids, wasted resource estimate, and prevention plan.

4. src/app/report/mission-sample/page.tsx
   - Create a polished report page similar to the existing sample report.
   - Show objective, bad vs fixed outcome, resource deltas, detected leaks, evidence, and prevention plan.
   - Clearly label this as a simulated mission trace and prototype detector.
   - Do not claim real rover, drone, NASA, SpaceX, aerospace, or production validation.

5. src/app/leaks/page.tsx
   - Add a new “Mission leaks” section.
   - Mark it as simulated/prototype.
   - Add the four leak types.
   - Keep claims conservative.

6. Homepage
   - Add a small section called “From token leaks to mission leaks.”
   - Explain that RunLeak currently detects AI agent waste and is prototyping generalized resource-leak detection for autonomous traces.
   - Keep this short. Do not make the homepage look like a robotics company.

7. Tests
   - Add unit tests for mission detectors.
   - Bad trace should trigger findings.
   - Fixed trace should reduce or avoid findings.
   - Existing tests must still pass.

Constraints:
- Do not break existing RunLeak LLM analyzer.
- Do not remove current claims discipline.
- Do not add fake customer claims.
- Do not mention NASA/SpaceX affiliation.
- Do not claim production robotics validation.
- Do not use guaranteed savings language.
- Use derived totals only.
- Keep UI aligned and not vibe-coded.
- Run lint and build before final report.

Final response must include:
- Files changed
- What was added
- What tests/build commands passed or failed
- Any conservative caveats still shown in UI
```

\---

# 13\. Public Narrative After Build

Once MissionLeak Demo 001 exists, the public post should not say “we are building Mars robots.”

Say:

“RunLeak started by finding token leaks in AI agent traces.

But agents will not stay in browsers.

They are moving into coding tools, drones, robots, satellites, and eventually off-world systems.

So I built the first simulated mission-leak report:

bad rover run vs fixed rover run
planning loop
sensor spam
comms waste
battery/route leak

Same idea: every agent leaves a trace. The trace shows where it failed.”

This is credible because it ties the huge vision back to a small proof.

\---

# 14\. Investor Narrative

The investor-level narrative:

AI agents are becoming operators, not just chatbots.

When agents operate software, they waste tokens and tool calls.

When agents operate machines, they waste power, bandwidth, sensor budget, route efficiency, and safety margin.

Current observability tools show logs.

RunLeak explains failure.

The first beachhead is AI agent cost/waste debugging.

The expansion is trace intelligence for autonomous systems.

The long-term company is the black box for machine autonomy.

\---

# 15\. Naming System

Keep the company/product simple:

Parent:

**RunLeak**

Core technology:

**RunLeak Autopsy Engine**

Current product:

**RunLeak Agent Trace Analyzer**

Prototype verticals:

* MissionLeak
* SignalLeak
* FlightLeak
* SpaceLeak

Do not create separate brands yet. Use them as internal/demo names only.

\---

# 16\. Near-Term Priority Ranking

## Build Now

1. Generic trace schema
2. Mission sample traces
3. Mission detectors
4. Mission sample report
5. Detector tests
6. Conservative homepage expansion
7. Terminal/web proof

## Build Next

1. Coding-agent trace analyzer
2. Real coding-agent trace import
3. Claude/Codex/OpenCode run autopsy
4. Tool-call waste report
5. File-reread detector
6. Failed-build loop detector

## Build Later

1. Drone mission simulator
2. RF signal anomaly demo
3. Sensor/vibration data demo
4. Robotics edge agent prototype
5. Space autonomy partnerships

## Do Not Build Yet

1. Real drone control
2. Self-modifying drone code
3. Photonic AI hardware
4. Quantum communication claims
5. Mars robot telepresence hardware
6. Any physical safety-critical system

\---

# 17\. The One-Sentence Direction

**RunLeak is becoming the trace intelligence layer for autonomous agents, starting with token leaks and expanding into mission leaks.**

# 18\. The Immediate Next Step

Save this document as:

`docs/RUNLEAK\_MASTER\_PLAN.md`

Then run the coding-agent prompt from Section 12.

Do not let the coding agent over-pivot the product. The existing RunLeak product must remain intact. The mission-leak demo is a prototype proof layer, not the new homepage identity.

