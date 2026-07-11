# OathLock Design Constitution — The Watchfloor

Every dashboard surface obeys this document. If a change conflicts with it,
change the change, not the constitution (or amend this file deliberately).

## Identity: cinematic custody-defense

Cold steel monochrome with defense-grade precision (hairline rules, uppercase
mono microlabels, coordinate-style metadata, one aligned grid), lit like a
film UI (one anchored radial glow, 2–5% grain, no dead flat black), carrying
custody artifacts (stamps, custody lines, a paper record). Structure proves
the product: Agents work under rules. Humans approve the record. OathLock
preserves it.

## Type roles (never mixed)

| Voice | Face | Used for |
| --- | --- | --- |
| Display | Space Grotesk (`--wf-display`) | Masthead, hero state labels (25px+), document titles |
| Instrument | JetBrains Mono (`--wf-mono`) | ids, custody lines, microlabels, timestamps, tables |
| Body | Geist Sans | Sentences and helper copy |
| Stamp | Saira Stencil (`--font-stencil`) | Stamps and classification chrome only — never reading text |

Minimum body size 13px. Microlabels (`.wf-micro`) are 10px uppercase mono with
0.16em tracking — the only text allowed below 11px.

## Color roles

- **Maroon is the seal** (`--wf-seal`): stamps, classification marks, and the
  single primary CTA. Never decoration, never backgrounds at scale.
- **Amber is the decision signal** (`--wf-signal`): exactly one amber focal
  point per screen — the thing needing a human. If two things are amber, one
  is wrong.
- **Green is live/reviewed** (`--wf-live`). **Red is failed/revoked**
  (`--wf-alarm`). Everything else is steel (`--wf-steel-*`) and hairlines.
- History is quiet: past runs render neutral unless genuinely failed.

## Materials

- **Floor**: near-black with the `.wf-atmosphere` lighting layer (glow + grain).
- **Hero slab**: elevated (edge light + depth shadow) — the one raised object.
- **Run Passport**: light paper (`--wf-paper`) with dark ink — the one light
  object in the dark world. Ruled rows, stencil stamp, print-worthy.
- **Tables (Run Ledger)**: borderless, directly on the floor, hairline rules,
  tabular numerals, perfect column alignment.
- Rounded 1px-bordered cards are rationed: if two adjacent zones use the same
  card material, one of them is wrong.

## Motion (purposeful only)

Pipeline stage-advance, stamp-in on review decisions, live pulse on working
agents, and the connect ceremony (steps lighting in sequence). No ambient
drift. All animations respect `prefers-reduced-motion`.

## Structure

- One centered measure (~1400px) on the floor; every right edge aligns.
- Zones read in this order: Agent Activity → Human Decision → Review Record →
  History. The tagline is embodied by the pipeline, not explained in labels.
- Agent selection is URL state (`?agent=`) so the sidebar, floor, and links
  are one system.
- No layout preferences, no bulk review, no dead buttons, no `confirm()`.

## Language

Use: Agent Evidence · Run Passport · Approval Center · Review Record ·
Run Ledger · Rules loaded · Disconnect / revoke · Audit history preserved.
Never: proof of correctness, guaranteed, remote control, forced compliance,
submit your evidence, generic dashboard stats.
