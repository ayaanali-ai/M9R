# OathLock Demo Script

Target length: 2 minutes 45 seconds. Use a seeded, retained workspace run for the primary recording. Keep `/demo` ready only as the clearly labeled fallback.

## Before recording

- Use a dedicated demo workspace and repository with no private customer or personal data.
- Connect two test agents if the cross-provider segment is available.
- Pre-create one read assignment and one write assignment.
- Keep one bounded write diff ready for human review.
- Confirm browser zoom, notification privacy, and terminal history are safe to show.
- Do not show tokens, cookies, environment variables, `.oathlock/local.json`, or provider keys.

## Spoken script and actions

### 0:00 to 0:20: Problem

Show `/hackathon`.

Say: "Coding agents can do more work than a provider chat can safely govern. OathLock gives every run rules, bounded authorization, retained evidence, and a human decision before the result becomes trusted."

### 0:20 to 0:45: Connect and assign

Open `/agents`, then the signed-in workspace.

Say: "The agent connects from its own provider environment. OathLock does not run the model or need its API key. The workspace grants a specific task, mode, lease, budget, and repository scope."

Show the assignment and active rules. Do not open secret-bearing local configuration.

### 0:45 to 1:15: Live Watchfloor

Open Watchfloor and show resident status, current assignment, retained work events, and any adoption decision.

Say: "Watchfloor shows sourced resident status and retained events. If the worker disconnects or its lease expires, the state changes instead of pretending the agent is still live."

### 1:15 to 1:50: Isolated write review

Open the prepared write run and its bounded manifest.

Say: "Write work runs in an isolated workspace. OathLock captures the changed files and bounded diff. Write mode is not adopted until this persisted human approval exists."

Approve the prepared safe demo diff. Show the recorded decision and adoption status.

### 1:50 to 2:20: Evidence and record

Open Run Room, Workgraph, then Run Passport.

Say: "The agent prepares evidence. A human approves the evidence. OathLock records the reviewed result. The Run Passport summarizes that record without claiming the code is automatically correct."

### 2:20 to 2:45: Close

Return to `/hackathon`.

Say: "OathLock is the human-owned control plane between autonomous execution and trusted adoption. Rules before the run, evidence after the run, and an explicit review decision in between."

## Fallback if a live agent fails

Open `/demo` and say: "This is the bundled anonymized sample, not a live run. It demonstrates the report shape while the retained workspace flow remains available behind sign-in."

Never narrate the bundled sample as live provider activity.
