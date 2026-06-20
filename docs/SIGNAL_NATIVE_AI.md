# Signal-Native AI Layer — Future Strategy Memo

> **Execution note:** Signal-native AI is a future expansion path for RunLeak after the
> AI-agent/coding-agent trace layer is proven. Do not implement SignalLeak until Manual
> Trace Normalizer, Coding-Agent Waste Detectors, and Baseline-vs-Controlled Comparison
> are working.

This document is a **future expansion memo, not current product scope**. Nothing here is
built, routed, or claimed today. There are no SignalLeak routes, no SignalLeak detectors,
and no change to homepage positioning. RunLeak's current product remains: detect AI-agent
trace waste and translate it into tokens, dollars, latency, and clearly-labeled estimated
energy/heat/infrastructure burden.

## Why write this down now

The current layers (manual trace normalization → coding-agent detectors →
baseline-vs-controlled comparison → benchmark wiring) all work over **structured evidence**
without hardware telemetry. The natural long-term question is: what happens when RunLeak
can read closer to the metal — the actual signals a workload emits — instead of only the
trace summary? This memo parks that idea so it is not lost and not prematurely built.

## The idea (one paragraph)

A "signal-native" layer would treat lower-level execution signals — real token/call usage
from an SDK recorder, then later device/runtime counters where they are genuinely available
(utilization, power draw, thermal readings exposed by the platform) — as additional,
optional trace inputs. The same RunLeak pipeline (normalize → detect → compare) would
consume them, letting the `exact_*` fields that are `unknown` today become measured, and
letting energy/heat move from modeled estimate toward measured **only where real telemetry
exists**.

## Staged path (strictly after the trace layer is proven)

1. **Prerequisite (current work, must be working first):** Manual Trace Normalizer,
   Coding-Agent Waste Detectors, Baseline-vs-Controlled Comparison.
2. **Import adapters:** Claude / Codex / OpenCode logs → `NormalizedManualTrace`, carrying
   whatever real usage already exists in those logs.
3. **Trace recorder:** a lightweight recorder emits RunLeak JSON during a run with real
   tokens, model calls, and latency. This alone fills most `exact_*` fields.
4. **Signal adapters (the actual "signal-native" step):** ingest platform-exposed runtime
   counters where they are real and available, as optional inputs to the same schema.
5. **Measured enrichment:** the existing Mass & Energy Ledger uses real inputs where present
   and configurable assumptions elsewhere — always labeled which is which.

## Claims discipline (binding)

- **No real hardware validation is claimed.** This layer does not exist and is not measured.
- Energy, heat, cooling, mass, and infrastructure-burden remain **modeled estimates based
  on configurable assumptions** until direct telemetry is connected; the standard caveat
  continues to apply wherever those values appear.
- No guaranteed savings, no production-proven results, no customer savings, no exact
  energy/heat/mass figures, no orbital/space/Mars validation claims.
- "Signal-native" must never be marketed as live, measured, or hardware-validated until a
  real telemetry source is connected and labeled as such.
- This memo does not alter homepage positioning or any current page.

## Explicit non-goals for now

- No `SignalLeak` routes, pages, or navigation entries.
- No `SignalLeak` detectors or schemas.
- No automation of trace capture (that is the separately-staged recorder work above).
- No change to current RunLeak positioning, claims, or scope.

## Status

Parked. Revisit only after the AI-agent/coding-agent trace layer is proven and a real
telemetry source is available to validate any signal-level claim.
