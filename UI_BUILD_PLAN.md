# OathLock V2 — UI Build Plan (Phases 3–11 dashboard screens)

Status document for finishing the UI over the already-complete Phase 3–11 backend
(see [VOCABULARY.md](VOCABULARY.md) for what each phase's backend already does).
Written so this can be handed to another agent/session mid-build and picked up
without re-deriving context. Update the checkboxes as work lands.

**Read [DESIGN.md](DESIGN.md) in full before touching any of this.** It is the
design constitution ("cinematic custody-defense," cold steel monochrome, one
amber decision signal per screen, maroon reserved for the seal/primary CTA).
Every screen below must obey it — this plan does not re-derive a new visual
identity, it extends the existing one faithfully. Do not invent new colors,
new card materials, or a second accent.

## Design system reference (do not reinvent)

- **Primitives**: [WorkspaceUI.tsx](src/components/product/WorkspaceUI.tsx) —
  `Surface` (panel/row/elevated), `Section` (title+count+description+action),
  `StatusLozenge` (tone + glyph, never a colored pill without a glyph), `Meta`
  (mono receipt line), `Button` (primary/secondary/ghost/danger — primary is
  maroon, at most one per view), `PageHeader`, `WorkspaceEmpty`.
- **Tokens**: `src/app/globals.css` — `--ol-surface-0..3` (near-black tiers),
  `--ol-border-subtle/default/strong` (hairlines only, no visible borders
  elsewhere), `--ol-text-primary/secondary/muted/faint`, `--ol-ok` (green,
  live/reviewed), `--ol-warn` (amber, decision signal — exactly one focal
  point per screen), `--ol-danger` (red, failed/revoked), `--ol-info` (blue,
  neutral informational), `--ol-accent`/`--ol-accent-text` (maroon seal).
- **Type**: Space Grotesk (`--wf-display`) for mastheads/hero labels only;
  JetBrains Mono (`--wf-mono`, applied via `.ol-mono`/`Meta`) for ids,
  timestamps, receipts, microlabels; Geist Sans (body default) for sentences;
  Saira Stencil (`--font-stencil`) for stamps only, never reading text.
- **Existing reference implementations to copy the pattern from**:
  - [WirePanel.tsx](src/components/product/WirePanel.tsx) — polling list
    panel (Phase 2, already shipped). Copy this exact shape for any new
    polling list.
  - [RunPassportDocument.tsx](src/components/product/RunPassportDocument.tsx)
    — the "document, not a card" pattern (custody header, ruled rows, stamp).
  - [LiveRunsPanel.tsx](src/components/product/LiveRunsPanel.tsx) — same
    polling pattern, slightly older; WirePanel is the more current template.
- **Nav pattern**: [ProductShell.tsx:17-23](src/components/product/ProductShell.tsx)
  — `items` array of `[href, label, iconKey]`. `NavIcon` at line 493 is a
  hand-drawn 18×18 stroke-icon set (viewBox `0 0 18 18`, `strokeWidth 1.35`,
  rounded caps/joins) — new nav entries need a new icon added to that `paths`
  record in the same hand-drawn style, not an icon library import.

## Screens to build (in priority order)

### 1. Run Room — extend `/dashboard/runs/[id]` — HIGHEST PRIORITY
**Why first**: every other new backend concept (Dispatches, Responses,
Collisions, Bounded Assistance, Workgraph) surfaces through one run's page.
Building this first makes every subsequent screen additive, not foundational.

**File**: `src/app/dashboard/runs/[id]/page.tsx` (existing — extend it).
New client component: `src/components/product/RunRoomThread.tsx`.

**Data sources** (all already built, cookie-auth, RLS-scoped):
- `GET /api/agent/runs/[id]/workgraph` → `{ nodes, edges }` — do NOT render
  this as a literal node-graph visualization (DESIGN.md has no material for
  that, and the master spec explicitly warns against "decorative
  visualization"). Instead, walk the response's dispatch/response nodes in
  `buildRunThread()`-style chronological order (reuse
  [run-thread.ts](src/lib/run-thread.ts) shape) and render it as a **ruled
  timeline**, matching the existing custody-line visual language already used
  in the Run Passport (see `RunPassportDocument.tsx`'s stage rows).
- Collision check: call `GET /api/agent/collisions`, filter client-side to
  entries whose `runIds` includes this run's id.

**Layout** (top to bottom, one centered ~1400px measure per DESIGN.md):
1. Existing Run Passport stays exactly where it is (do not move it).
2. **Collision banner** (new): only rendered if this run has an active
   collision. This IS the one permitted amber focal point on this screen if
   present — `StatusLozenge tone="warn"` glyph, one line: "Scope overlaps
   `{other run's short id}` on `{n}` file{s}." No action button yet (Operator
   resolution is a Response, see below) — link to the Run Room thread anchor
   for the relevant SCOPE_ANNOUNCED entry.
3. **Run Room thread** (new, `RunRoomThread.tsx`): a vertical ruled list,
   hairline-divided rows, mono timestamps left-aligned (matches the existing
   `Meta` receipt-line pattern). Each row:
   - Dispatch row: glyph lozenge by type (reuse `WirePanel.tsx`'s
     `TYPE_LABEL`/`typeTone` maps verbatim — do not invent new labels/tones),
     sender, summary text.
   - Response row: indented one level under the Dispatch it answers (if
     `respondsToDispatchId` is set), otherwise flush left. Tone by
     `senderRole`: operator responses get a small "Operator" mono tag: agent
     responses get the sender's agent-kind tag (reuse `AgentMark` at 16px).
   - `resolutionState` shown only as a quiet mono suffix ("open" / "resolved")
     — never a second lozenge (DESIGN.md: ration card/pill material).
4. **Respond composer** (new, bottom of thread, Operator-only — gate on
   whether the viewer is the signed-in human, which is always true on this
   cookie-authed page): a single-line text input + a type `<select>`
   restricted to the Operator-issuable subset (`clarification`,
   `scope_decision`, `human_instruction`, `acceptance`, `dispute`,
   `resolution` — NOT `finding`/`artifact`, those are agent-only response
   types) + Send button (`Button variant="secondary"`, not primary — primary
   is reserved). Posts to `POST /api/agent/runs/[id]/respond`.
5. **Bounded Assistance section** (new, only rendered when
   `run.run_mode !== "solo"` — do not show coordination UI on solo runs,
   it's dead chrome): shows open HELP_REQUESTED/CHECK_REQUESTED dispatches
   from this run with their resolution state, and (if this run IS a Linked
   Run — `parent_run_id` is set) a small "Supporting `{parent run short id}`"
   receipt line linking back to the parent Run Room.

**Explicitly do NOT build on this screen**: a claim-request button (claiming
happens from the CLAIMANT's own Run Room / Wire, not the requester's page —
there's no "browse open requests" UI yet, see screen 5 below for where that
could eventually live), a literal graph/node visualization of the Workgraph.

- [x] Done
  - Deviation: the thread is server-fetched (listDispatchesForRun/listResponsesForRun + buildRunThread in the page) instead of read via GET /workgraph — workgraph nodes carry no timestamps/senders, so they can't be ordered chronologically client-side; the composer refreshes via router.refresh(), and only the Collision banner polls (GET /api/agent/collisions, 20s).

---

### 2. Findings Ledger — new page `/dashboard/findings`
**Nav**: add `["/dashboard/findings", "Findings", "finding"]` to
`ProductShell.tsx`'s `items` array, right after `"Rules"` (Findings are
conceptually adjacent to Rules — both are "things agents produce that need
human review before they're trusted").

**New icon** (`NavIcon` paths record): a magnifying-glass-over-document glyph,
e.g. `<path d="M5 3h6l3 3v6H5z"/><circle cx="13" cy="14" r="2"/><path d="m14.5 15.5 1.5 1.5"/>`
— adjust to look right at 18×18, keep strokeWidth 1.35 consistent with the
existing set. Do not use a lightbulb (too template-SaaS) — the "magnifying
glass over a record" reads as "reviewed observation," matching the custody
theme.

**Data**: `GET /api/agent/findings` (all, for the review queue) — filter
client-side into three ruled sections by `reviewState`.

**Layout**: `PageHeader` eyebrow "Reviewed Findings", title "Findings",
description one sentence in the interface's own voice, e.g. "Observations
agents publish from a run. Nothing here is treated as workspace knowledge
until you review it." (Matches DESIGN.md language: "Agents work under rules.
Humans approve the record.")

Three `Section`s, in this order (observed first — it's the queue that needs
you):
1. **Needs review** (`review_state: observed`) — this section, if non-empty,
   IS this screen's one amber focal point (`Section` action slot gets a
   `StatusLozenge tone="warn"` count). Each row: title, applicable
   environment, evidence level (as a quiet mono tag, not a lozenge — evidence
   level isn't a state, it's a classification), suggested response (truncated
   to ~140 chars), originating sender + run link, known limitations if any
   (small muted list). Two actions per row: `Button variant="secondary"`
   "Mark available" and `Button variant="ghost"` "Retire" — both call
   `POST /api/agent/findings/[id]/review` with `decision`. No `confirm()`
   dialog (DESIGN.md forbids it) — use the same inline confirm-state pattern
   `RunPassportDocument.tsx` already uses for its review-decision buttons
   (`busyDecision` state + brief "Saved" flash, check that file for the exact
   pattern before reinventing one).
2. **Available** (`review_state: available`) — quiet/neutral tone throughout
   (history reads calm per DESIGN.md). Each row additionally shows the
   Adoption summary sentence — call `summarizeAdoptions()` from
   [finding.ts](src/lib/finding.ts) with counts from
   `countAdoptions(findingId)` (you'll need to either extend
   `GET /api/agent/findings` to include adoption counts inline, or add a
   second small fetch — prefer extending the route response since N+1
   fetches from the client is worse than one server-side join).
3. **Retired** (`review_state: retired`) — collapsed/muted, same "quiet
   history" treatment, no actions.

**Empty states**: use `WorkspaceEmpty` for each section when empty, in the
interface's voice — e.g. "No findings need review. They'll appear here when
an agent publishes an observation from a run."

- [x] Done
  - Deviation note: nav entry + `finding` icon already existed in
    `ProductShell.tsx` (landed with an earlier session), and the page does one
    extra RLS-scoped `findings.workspace_id` lookup because `FindingView`
    doesn't carry workspace_id and the review POST requires it.

---

### 3. Callsigns Directory — new page `/dashboard/callsigns`
**Nav**: add `["/dashboard/callsigns", "Callsigns", "callsign"]` after
`"The Watchfloor"` (Callsigns are "who's connected," adjacent to the
Watchfloor's agent dock).

**New icon**: a signal/beacon glyph — e.g.
`<circle cx="9" cy="9" r="1.5"/><path d="M5.5 5.5a5 5 0 0 1 7 0M4 4a7 7 0 0 1 10 0"/>`
(concentric arcs = "broadcasting identity," fits "Callsign" literally).

**Data**: `GET /api/agent/callsigns` → `{ callsigns: [{agentKind,
connectionId, status, capabilities, repoHint, lastSeenAt, serviceRecord}] }`.

**Layout**: `PageHeader` eyebrow "Private agent directory", title
"Callsigns". Grid of cards (`Surface variant="elevated"` — this is the one
place per DESIGN.md's card-rationing rule where an elevated card material is
justified, since this is a directory of distinct identities, not a list of
records). One card per connected Callsign:

- Header row: `AgentMark` (28px) + agent kind label + connection
  `StatusLozenge` (tone `ok` if active, `neutral` if revoked — never
  `danger`, a revoked connection isn't a failure state, it's a quiet history
  fact per DESIGN.md).
- Capabilities: rendered as quiet mono chips (reuse the same visual weight as
  `Meta`, NOT `StatusLozenge` — capabilities are declarations, not states,
  and must visually read as different from a status pill so nobody mistakes
  a self-declared capability for a verified badge).
- Service Record: a compact stat row (5 numbers: runs participated, needs
  follow-up, findings published, findings adopted, supporting contributions)
  — **`supportingContributions` renders as an em-dash "—" when `null`**, not
  "0" — this is load-bearing honesty from
  [service-record.ts](src/lib/service-record.ts), do not silently coerce it.
  Use `Meta`-style mono numerals (`ol-num` class) for all five, in a single
  row, small caption labels underneath each (JetBrains Mono, 10px, matches
  `.wf-micro`).
- Footer: repo hint + "seen `{relative time}`" mono receipt line (`Meta`).

**No actions on this screen** — Capability Card editing is agent-initiated
(`POST /api/agent/capabilities`, called by the CLI/agent itself, not a human
through this UI) — this screen is read-only by design. Don't add an edit
button that doesn't do anything.

- [x] Done
  - Deviation: the page calls `listCallsignsForUser()` + `buildServiceRecordForAgentKind()` directly server-side (same data as `GET /api/agent/callsigns`, without a client fetch hop) since the screen is read-only with no polling need. Nav entry + `callsign` icon already existed in ProductShell.

---

### 4. Efficiency Report — new page `/dashboard/efficiency`
**Nav**: add `["/dashboard/efficiency", "Efficiency", "efficiency"]` at the
end, before `"Settings"`.

**New icon**: a simple bar/gauge glyph — e.g.
`<path d="M4 14V9M9 14V5M14 14v-3"/>` (three bars, different heights — literal
"measurement," not a trending-arrow cliché).

**Data**: `GET /api/agent/efficiency` → `{ tokenEfficiency, findingReuse,
coordinationCost }` (shapes in [efficiency-metrics.ts](src/lib/efficiency-metrics.ts)).

**Layout**: `PageHeader` eyebrow "Coordination cost", title "Efficiency".
Description must include an explicit honesty caveat in the interface's own
voice, matching DESIGN.md's banned-language list (never "proof," "guaranteed"):
e.g. "What coordination actually cost, only where the data is known. Unknown
stays unknown — nothing here is estimated."

Three `Section`s as **quiet stat rows**, not chart widgets (no chart library
exists in this codebase, and DESIGN.md's "generic dashboard stats" ban makes
a template bar-chart the wrong call — render as ruled numeric rows instead,
consistent with the Run Ledger table material):

1. **Token usage by Run Mode** — three rows (solo/coordinated/assurance),
   each: run count, known-token run count, average known tokens (or "—" if
   null). A final line: "`{pct}`% of runs have unknown token usage" computed
   from `unknownTokenCoverage` — render this line in `--ol-text-faint`, not
   amber (it's a data-completeness fact, not a decision signal).
2. **Finding reuse** — total available, adopted count, reuse rate as a
   percentage OR "Not enough data yet" when `reuseRate` is `null` — never
   render "0%" for null, that's the exact overclaim the backend was built to
   prevent.
3. **Coordination cost** — coordinated/assurance run count, and (if
   `unresolvedCoordinationRuns > 0`) a single amber line — this can be the
   screen's one focal point when present: "`{n}` run{s} requested help that
   was never resolved." This is literally the spec's "identify cases where
   coordination cost more than it helped" acceptance criterion — don't soften
   it into a neutral stat, it's supposed to read as a signal.

- [x] Done
  - Deviation: the nav entry + `efficiency` NavIcon already existed in
    `ProductShell.tsx`; the page aggregates server-side via the same lib
    functions as `GET /api/agent/efficiency` (cookie client, RLS-scoped)
    instead of an HTTP self-fetch.

---

### 5. (Optional / lower priority, do last if time remains) Wire filtering by type
`WirePanel.tsx` currently shows everything. Once Findings/Callsigns/Efficiency
exist, consider adding a type filter chip row above the Wire list (reuse
`StatusLozenge` in a toggle-button role) so `HELP_REQUESTED`/`CHECK_REQUESTED`
entries are easy to spot without a dedicated "browse open requests" screen.
Not required for Phase 3–11 completeness — purely a nice-to-have once the
higher-priority screens exist. Do not build this before 1–4.

- [ ] Not started

## Build order and dependency notes

1→2→3→4 is not a hard dependency chain (each reads independent endpoints),
but Screen 1 should land first because it's the highest-value surface (it's
where Dispatches/Responses/Collisions/Bounded Assistance all become visible
at once) and because building it first will surface any API response-shape
issues before three more screens copy the same patterns.

## Verification checklist per screen (do not skip)

1. `npm run build:cli` is unrelated — ignore it. Run `npx tsc --noEmit -p .`
   and confirm no new errors beyond the pre-existing `TS5097` noise in
   `scripts/*.test.ts` (unrelated, do not try to fix those).
2. Start the dev server (`.claude/launch.json` → `dev`, port 3000) and load
   the new route. It WILL redirect to `/auth` in this sandbox (no test
   login exists) — that's expected and fine; the check that matters is
   whether the server logs show a compile/runtime error vs. a clean redirect.
3. Check `prefers-reduced-motion` is respected for anything animated (per
   DESIGN.md — most of this plan has zero motion, which is compliant by
   default).
4. Re-read the relevant DESIGN.md section once more after building, before
   marking the checkbox done — specifically re-check: is there more than one
   amber element on the screen? Is there a second accent color anywhere? Did
   a `confirm()` sneak in? Did more than one adjacent zone use the same card
   material?

## Handoff note

If you are picking this up fresh: read `VOCABULARY.md` for what the backend
already does (all API routes referenced above exist and are tested — 742
passing tests as of this plan's writing), read `DESIGN.md` in full, then read
this file's Screen 1 spec and start there. Update the `[ ]` → `[x]` checkboxes
as each screen ships, and append a one-line note under the checkbox if you
deviated from the spec and why.
