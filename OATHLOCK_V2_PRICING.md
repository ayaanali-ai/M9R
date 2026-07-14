# OathLock V2 Pricing

Status: Founder pricing hypothesis for the first paid pilots. This is not validated pricing and must not be presented as established willingness to pay.

## The first paid pilot

### Who pays

The buyer is the engineering owner who bears the cost of agent coordination failures: normally the founder, CTO, VP of Engineering, or Head of Engineering at an AI-native software agency, product studio, or small software company.

The first pilot customer should already have:

- 6–20 engineers;
- at least two coding-agent providers in regular use, initially Codex and Claude Code;
- one active repository where agents perform real implementation work; and
- an identifiable coordination or accountability problem worth evaluating.

Individual developers are users, but they are not the intended buyer for the first pilot.

### Price

The recommended first-pilot price is **$1,500 USD, paid upfront**, for a **14-day evaluation** beginning after technical activation.

Included scope:

- one company workspace;
- one governed repository;
- up to 10 human operators;
- up to two supported coding-agent provider connections;
- up to 50 Controlled Runs during the evaluation;
- founder-led setup and one workflow-design session;
- one midpoint review and one final results review; and
- a written pilot outcome report based only on captured OathLock records.

The activation commitment is narrow: if OathLock cannot connect the agreed supported providers and capture one complete Controlled Run into a reviewable Run Passport, the customer receives a refund. OathLock does not guarantee that a collision, policy violation, or cost saving will occur during the pilot.

### What the price is tied to

The pilot fee buys a bounded deployment and evaluation of OathLock on **one repository**, not a promised business result.

The commercial unit is the governed repository because that is where rules, agent identity, work signals, evidence, decisions, and retained memory compound. The fee is not tied to:

- tokens consumed;
- raw event or signal count;
- number of findings generated;
- a percentage of claimed savings;
- an unverified promise that OathLock prevented a failure; or
- every developer who merely views the workspace.

Those units either punish useful observability, conflict with OathLock's cost-control positioning, or require causal claims the product cannot honestly make yet.

## Pilot success criteria

The buyer and OathLock agree on success criteria before activation. The recommended baseline is:

1. Both supported providers produce accurately attributed activity in the same repository workspace.
2. At least 10 real Controlled Runs are captured end to end; synthetic demo runs do not count.
3. Run state, agent state, Work Signals, evidence, and Run Passports match source activity without fabricated live status.
4. At least one multi-agent handoff, overlap, verification request, or human-decision event is captured and resolved through the product. If no such event naturally occurs, the team runs one clearly labeled test scenario; it is not represented as production evidence.
5. OathLock produces at least one buyer-confirmed intervention that changes an engineering action before merge or task closure—for example, stopping overlapping work, requiring stale verification to be rerun, applying a reviewed finding that prevents a repeated mistake, or escalating a material decision with missing evidence.
6. The engineering owner elects to keep OathLock connected after the evaluation and names the repository or workflow they will govern next.

These criteria evaluate adoption, fidelity, and workflow value. They are not contractual guarantees of productivity or savings.

## Renewal trigger

The recommended renewal threshold is:

> During the 14-day pilot, OathLock must cause at least one buyer-confirmed change to an engineering action before merge or task closure, supported by a timestamped signal, the original risk or conflict, the human or agent response, and the resulting changed action. The intervention—not a retrospective hours claim—is the renewal trigger.

The record must show:

1. what would have proceeded without the intervention;
2. what OathLock surfaced and when;
3. who changed which action in response;
4. the observable work that was avoided or corrected; and
5. the observable work unit affected, such as a duplicate task stopped, a verification rerun, a repeated edit avoided, or a review decision changed.

### Verifying economic value without invented savings

OathLock cannot directly prove that an unperformed future would have consumed three hours. A retrospective statement that “this probably saved three hours” is not sufficient evidence and must not be presented as verified savings.

Before the pilot begins, the buyer selects one or more measurable work-unit proxies and a comparison method:

- **Duplicate implementation stopped:** compare against the buyer's median elapsed engineering time for at least three completed tasks of similar scope, or use a task estimate recorded before OathLock raises the signal.
- **Stale verification detected:** record the rerun duration and whether its result changes the decision; do not claim the entire defect cost was avoided.
- **Repeated mistake interrupted:** compare the changed files or remediation steps with a prior occurrence whose actual remediation time is already recorded.
- **Review latency reduced:** compare median evidence-ready-to-decision time across at least 10 comparable reviews before and during the pilot.

Every qualifying value record must contain:

1. an immutable timestamped pre-intervention artifact showing the original plan, active work, verification state, or repeated pattern;
2. the OathLock signal and its source references;
3. an acknowledgement from the responsible human or agent;
4. the observable changed action;
5. the comparison cohort or estimate that existed before the outcome; and
6. the calculation, including excluded time and uncertainty.

If there is no comparable history or pre-recorded estimate, OathLock reports **“changed action observed; time value unverified.”** It may support renewal as qualitative evidence, but it may not be converted into an hours-saved claim.

The three-engineer-hour figure is therefore an economic qualification target, not a product-verified fact. It is satisfied only when the pre-agreed proxy produces a conservative lower-bound estimate of at least three hours. Otherwise, the buyer must renew based on the verified intervention and continued workflow value without an hours-saved claim.

Examples that qualify:

- an overlap signal causes one agent to stop duplicate implementation before it continues;
- stale or scope-mismatched verification is detected, rerun, and changes the merge or review decision;
- a reviewed repository finding is delivered on a later run and changes the implementation before the same mistake is completed;
- missing evidence or a rule conflict is escalated and causes the task scope, approval, or execution path to change.

Activity alone does not qualify. More runs, more signals, a populated Workfeed, a successful setup, or a Passport being generated are product usage—not renewal value. A synthetic test scenario can validate functionality but cannot satisfy the commercial renewal trigger.

Review-time reduction remains a useful secondary measure. It should become the primary renewal metric only when the pilot contains at least 10 comparable reviews and shows a buyer-accepted reduction of at least 25% in median time from evidence-ready to human decision, without a worse reopen or escaped-error rate.

## What OathLock measures during the pilot

OathLock should report, but not initially bill on:

- connected providers and active agent identities;
- real Controlled Runs started and completed;
- run completion and evidence-review latency;
- overlaps, blocked work, verification requests, and human decisions;
- accepted, rejected, and retired findings;
- duplicate work identified with supporting references;
- coordination token and model-call overhead when the provider exposes it;
- false-positive, missed-event, attribution, and synchronization failures; and
- weekly active operators and voluntary return usage.

Unknown or unavailable values must remain unknown. OathLock must never manufacture a percentage, savings estimate, live state, or causal conclusion.

## Conversion after the pilot

The initial post-pilot hypothesis is **$499 per governed repository per month**, including one workspace, up to 10 operators, two supported provider connections, and 250 Controlled Runs per month. The $1,500 pilot fee may be credited against the first three monthly invoices if the customer converts immediately.

This conversion price is a hypothesis to test, not a public commitment. Limits and overage pricing should not be finalized until pilot telemetry shows the real cost distribution. Additional repositories, enterprise identity controls, private deployment, compliance commitments, custom integrations, and OathLock-hosted agent compute require separate pricing.

## Why this model

- **Repository-based:** aligns the price with the durable governed record and retained repository memory.
- **Fixed pilot fee:** gives the buyer a predictable evaluation cost and tests real willingness to pay.
- **Not per seat:** observers and reviewers increase accountability without proportionally increasing core product cost.
- **Not per signal:** deterministic Work Signals should be abundant enough to create an accurate history.
- **Not per token:** providers already meter execution, and OathLock should minimize rather than monetize coordination overhead.
- **Not outcome-based yet:** avoided failures and productivity improvements require credible counterfactual measurement that OathLock does not yet possess.

## Pricing gates

Do not publicly launch this offer until:

1. two provider connections work end to end on a real repository;
2. live status is sourced, timestamped, and visibly distinguishes connected, active, stale, sleeping, and disconnected states;
3. the Run Passport records actual evidence and human review without self-approval;
4. failed ingestion and delayed events are explicit rather than silently presented as current;
5. usage and coordination overhead can be measured without exposing secrets; and
6. the pilot agreement states supported providers, repository scope, retention, security boundaries, refunds, and excluded functionality.

## Founder pricing experiment

For each qualified buyer, record:

- whether they accept $1,500 without a discount;
- who controls the budget and which budget line funds it;
- the cost and frequency of their last coordination failure;
- objections to repository-based pricing;
- whether they prefer repository, workspace, run, or seat pricing and why;
- whether $499 per repository per month is an easy, considered, or impossible renewal; and
- the exact evidence required to renew.

Revisit the price after five qualified offers or three completed paid pilots, whichever comes first. Do not infer willingness to pay from compliments, waitlist signups, or unpaid design partnerships.
