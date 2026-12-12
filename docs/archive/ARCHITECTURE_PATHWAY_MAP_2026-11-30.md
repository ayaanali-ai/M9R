# Architecture pathway map (2026-11-30)

Research/mapping only, no code changes. Scope: every route an agent tool call can take from
model decision to OS effect, the foreground/background decision, the multiplayer
one-writer scheduler, and the T663 stall + overlay incident from today.

## 1. End-to-end route for the five tools

All five tools funnel through **one** broker client interface
(`WebBrokerClient` in `src/lib/native/web-broker-client.ts`) and **one** owner broker
process (`scripts/m9r-web-broker.ts`). There is no separate code path per tool below the
MCP layer — they differ only in which `WebBrokerClient` method they call and what
arguments they shape.

- `m9r_stage_app` — `src/lib/native/mcp-server.ts:837` → `deps.web.taskStageApp(...)`.
- `m9r_stage_action` — `mcp-server.ts:859` → `deps.web.taskStageAction(...)`.
- `m9r_computer_observe` / `m9r_computer_action` — `src/lib/native/computer-use-mcp.ts:1905`
  / `:2319` → `executeComputerAction()` (`computer-use-mcp.ts:1952`) → internally calls
  `deps.web.taskStageAction(...)` (e.g. `computer-use-mcp.ts:1739`, `:2594`).
- `m9r_background_buttons` — `computer-use-mcp.ts:2324` → loops over steps, and for each
  non-skipped step calls `executeComputerAction()` (same function as above, `:2418`) →
  same `deps.web.taskStageAction(...)` path.
- `m9r_result` is a bookkeeping/reporting tool (`mcp-server.ts` ~1497 area) and does not
  dispatch OS input at all; it closes out the task record in `LocalStore`.

So **m9r_background_buttons is not a separate pipeline** — it is a thin client-side loop
around the same `executeComputerAction` used by `m9r_computer_action`, with its own
pre/post evidence checks (`computer-use-mcp.ts:2337-2432`).

Downstream of `deps.web.taskStageAction`:

1. `web-broker-client.ts:138` `taskStageRequest()` — either an owner-pipe IPC call
   (`requestOwnerPipe`, used by restricted MCP child processes) or an HTTP POST to
   `127.0.0.1:<port>/web/stage/action` on the owner broker (`web-broker-client.ts:162-174`).
2. `web-broker-server.ts` — HTTP route handling, identity/key check, delegates to
   `createTaskDesktopStageService` (`task-desktop-stage.ts`), itself constructed in
   `scripts/m9r-web-broker.ts:186`.
3. `task-desktop-stage.ts` — resolves the target window/app, acquires a mutation-fence
   lease (`:1199-1288`, see §2/§3), decides actual delivery route, and calls into the
   native layer.
4. Native layer — `native-input-host` (Rust helper process, spawned by the broker, talked
   to over its own small RPC; shown in the incident log as `native-stage-helper-timing`
   events with its own `pid`) performs the actual UI Automation calls, `SendInput`,
   window capture, etc. `cua-stage-driver.ts` is the TypeScript-side adapter that talks to
   this helper and to the Windows UIA/overlay cursor renderer; `task-stage-apps.ts` is pure
   window-resolution logic (which HWND is "the app"), with no I/O of its own.

Browser-tab dispatch via the old CDP/extension route is **retired** (explicit comment,
`web-broker-server.ts:513-515`): `send: () => false`. All five tools now resolve to native
desktop/UIA dispatch only (`nativeDesktopRoute: true`, `m9r-web-broker.ts:192`).

## 2. The foreground/background decision

This is **explicit, caller-set policy — not automatic contention detection.**

- The MCP tool schemas expose `mode: "background" | "owner-preview"` directly
  (`mcp-server.ts:839` for `m9r_stage_app`, `:861` for `m9r_stage_action`). The caller
  (model) picks it per call; `m9r_background_buttons` requires the target to already be a
  `context.mode === "background"` record (`computer-use-mcp.ts:2372`) — it refuses rather
  than deciding this itself.
- That flag becomes `RequestedDelivery` (`"auto" | "background" | "visible" | "exclusive"`)
  via `requestedActionDelivery()` in `src/lib/native/multiplayer-action-policy.ts:12`.
- The actual decision function is `selectActionDelivery()`
  (`multiplayer-action-policy.ts:44-85`). It is a **pure function of**:
  - `requested` (the explicit flag above),
  - a fixed allow-list of capability strings the *target* advertises
    (`backgroundRoute`, lines 50-58 — screenshot/accessibility/click-element/text-insert/
    menu-invoke/clipboard/system-controls/etc.),
  - `requiresPhysicalInput` / `requiresForegroundTurn` (set by the action's own shape,
    e.g. a raw pixel click vs. a semantic UIA action),
  - `ownerLeaseValid` / `allowForegroundEscalation` (whether the owner has already granted
    a foreground turn through the approval UI).
  - **There is no check anywhere in this function for "is another process/agent currently
    holding the foreground window."** Contention with the real OS foreground is not an
    input to this decision at all.
- `computer-use-router.ts:88` `selectComputerUseRoute()` wraps this with route-catalog
  matching and an `OwnerAcknowledgedInputLease` check (`:33-47`, `:67-73`) — again a
  caller-presented lease object, not a live contention probe.

**Conclusion for the user's question:** background vs. foreground is something the model
explicitly opts into per call (`mode` param), gated only by whether the target exposes a
semantic/background-safe capability and whether a foreground action has owner approval.
It is not inferred from detecting that something else currently owns the foreground.

### Can two agents background-deliver to the same window at once?

**No — confirmed.** This is enforced by a *different* mechanism than the one above: the
**mutation fence** (`src/lib/native/multiplayer-dispatch-fence.ts`), not the delivery-mode
policy.

- One fence instance is shared process-wide by the broker
  (`createMultiplayerDispatchFence({ store })`, `m9r-web-broker.ts:175`, with the comment
  "this is the only place a shared lease can arbitrate same-target contention").
- A target window gets a deterministic `surfaceId` derived from `pid` + `windowId` (+
  process generation) — `desktopWindowMutationTarget()`, `multiplayer-dispatch-fence.ts:202`.
  Two agents naming "the same window" compute the **same** `surfaceId`.
- `fence.begin()` (`multiplayer-dispatch-fence.ts:394`) checks `unresolvedScopes` and
  `inFlightScopeByOperation` for that `surfaceId`/scope and refuses a second concurrent
  claim with `"lease-unavailable"` / `"surface-unresolved"` (`:416-423`) rather than letting
  it proceed. Only one in-flight mutation transaction per surface is allowed at a time;
  this is wired into every dispatch in `task-desktop-stage.ts:1199-1288`.
- There is also a cross-scope rule: a window-scoped action and a "whole physical desktop"
  action conflict with each other too (`scopesConflict`, `:166-169`), so one agent clicking
  inside a specific window and another agent doing a desktop-wide action (e.g. a taskbar
  click) are also serialized against each other.

So the user's suspicion is correct: concurrent background delivery to the same window by
two agents is blocked today — but by the dispatch fence's per-surface lease, not by the
foreground/background delivery policy, which has no concept of "another agent" at all.

## 3. The "one-writer-per-tab" scheduler

Two distinct things share the name "one writer" across the codebase's history:

1. **The original, doc-described mechanism** (`docs/m9r-quiet-agents-and-pill-plan.md`
   §1): `oneWriterPerTab` in `web-broker-core.ts:172-176` ("CDP input owns one
   pointer/focus per tab: serialize every writer through a tab lane"), implemented with
   `turnLanes` (`web-broker-core.ts:974-979, 1138`). This covers **browser tabs only** and
   is **currently disabled**: the production broker constructs it with
   `oneWriterPerTab: false` (`web-broker-server.ts:510`), right next to the comment
   "Browser command delivery is retired. The core remains as the local activity/approval
   ledger... but it has no socket or isolated-browser transport to send to"
   (`web-broker-server.ts:513-516`, `send: () => false`). It is dead code in the current
   build, not a mechanism anything relies on today.
2. **The mechanism that actually does this job today** is the mutation fence described in
   §2 — `multiplayer-dispatch-fence.ts`. It generalizes the same idea (one writer per
   surface at a time) to **both** browser tabs (`browserMutationTarget`) **and desktop
   windows** (`desktopWindowMutationTarget`) **and** the whole physical desktop
   (`desktopMutationTarget`), and it is live, shared by both the (retired) browser route
   and the desktop stage service (`m9r-web-broker.ts:172-175, 186`).

So: yes, a one-writer scheduler exists and is live, but it is not the same object the
10-02 plan doc described — that one was retired — and it now covers desktop windows, not
just tabs. It is a **separate mechanism** from the foreground/background delivery policy
in §2: the fence decides *whether an action may proceed at all right now* (serialization /
conflict), the delivery policy decides *how* an already-admitted action reaches the OS
(UIA/semantic vs. physical input). They compose but do not overlap.

## 4. T663's 30-second `m9r_background_buttons` stall, and today's overlay incident

### The stall

From `~/.m9r/mcp-calls.log` (line 122), the exact failing call:

```
callId mcp-b68a3560-0a15-4f75-9e63-f6fdeefe2b7b, tool m9r_background_buttons, taskId T663
receivedAt:         2026-11-30T19:14:23.496Z   (MCP server received the tool call)
firstBrokerRequestAt: 2026-11-30T19:14:53.702Z  (first HTTP request actually sent to the broker)
lastBrokerResponseAt: 2026-11-30T19:15:02.584Z
respondedAt:         2026-11-30T19:15:03.195Z
durationMs: 39694.34, outcome: "tool-error"
```

The 30.2s gap is entirely between `receivedAt` and `firstBrokerRequestAt` — i.e. it
happened **inside the MCP server process, before the broker ever saw the request**
(confirmed by the broker's own log: `broker.log:72322` shows its own `receivedAt` for this
same `callId` at `19:14:53.720Z`, matching `firstBrokerRequestAt` almost exactly, so the
broker side itself was not sitting on a backlog for this call).

`markMcpBrokerRequest()` (`computer-use-latency.ts:47-50`) is only called immediately
before the actual `fetch()` in `web-broker-client.ts:165-166` — there is no retry/backoff
loop around that fetch that could itself produce a 30s pre-request delay. Tracing
backwards through `m9r_background_buttons`'s handler (`computer-use-mcp.ts:2337` →
`executeComputerAction`), the only `await`s before any broker call are
`deps.requireIdentity(token)` and `deps.identityToken(identity, token)`
(`computer-use-mcp.ts:2338-2339`).

`requireIdentity()` (`mcp-server.ts:563`) contains an **unbounded await** on an in-flight
provider-connection reconciliation:

```
const result = reconciliation.inFlight ? await reconciliation.inFlight : reconciliation.result;
```
(`mcp-server.ts:529`)

This await has **no timeout**, unlike the bounded poll loop right after it
(`mcp-server.ts:552-559`, capped at `connectionWaitMs ≤ 10_000ms`, default 3s,
`mcp-server.ts:296`). If `deps.reconcileProviderConnection(...)` (the live-session health
check against the managed provider, kicked off at `mcp-server.ts:514`) is slow — e.g.
because the broker's own event loop was itself congested at that moment (see below) — this
await can block for however long that reconciliation takes, with nothing bounding it. This
is the most likely root cause of the 30s stall: not a broker-side queue/backlog,
but an unbounded wait inside the MCP server's identity-resolution path, one layer before
the broker is ever contacted.

Corroborating evidence that the broker's own event loop was under real pressure during
this exact window (which would slow any reconciliation health check riding on the same
broker process): `broker.log:72322`'s `broker-call` entry for the very next (successful)
step of the same sequence shows `"eventLoopDelay":{"maxMs":14847.84}` — a 14.8-second
single event-loop stall recorded in the broker during this task. Later entries in the same
session show `maxPollGapMs: 23048` and `maxTimerDelayMs: 19585` (incident.json,
`runtime-health` event at `19:16:38.451Z`). The broker was visibly struggling with event-loop
latency throughout this task, even though it wasn't the direct site of this particular 30s
gap.

### Today's overlay incident (19:25:59Z)

`~/.m9r/overlay-dumps/overlay-1796066758488-...-13624-...incident.json`:

- `reason: "renderer-frame-stale"`, `readiness`: heartbeat/uiPulse/rendererPulse all
  `"fresh"`, `framePulse: "stale"`, `ready: false`.
- In code, this classification is produced by `stalePulse()` in
  `src/lib/native/overlay-hang-capture.ts:26-38`. The check is a strict ladder: if the
  process heartbeat is stale, call it `heartbeat-stale`; else if the main/UI thread pulse
  is stale, `main-thread-stale`; else if the window isn't visible, no incident; else if the
  renderer thread's own pulse is stale, `renderer-stale`; **only if all of those are fresh
  and only the frame-draw/composite pulse specifically hasn't advanced** is it classified
  `renderer-frame-stale"` (`:37`). In plain terms: the overlay process is alive, its main
  thread is pumping messages, and its renderer thread is itself still signaling — but the
  stage that actually produces/composites a new frame has stopped advancing. This is a
  narrower, lower-severity symptom than a full renderer or main-thread hang.
- The incident's bundled `operationalEvents` (a rolling buffer, capped at
  `MAX_TIMING_EVENTS = 180`, `overlay-hang-capture.ts:12`) happens to be dominated by T663's
  `stage-timing`/`broker-call`/`native-stage-helper-timing` entries, because T663 was the
  most recently active task when the capture triggered. These entries run from
  `19:13:54Z` (T663's Calculator work, including the stalled `background_buttons` call)
  through later Notepad and Chrome steps, continuing well past `19:15:03Z` when the
  stalled call finally resolved.

**Is the incident the same thing as the 30s stall?** Not directly. The stall was a
pre-broker, MCP-server-side block (§ above) that resolved (with a `tool-error`) at
`19:15:03Z`; the overlay incident fired about **11 minutes later**, at `19:25:59Z`, and is
diagnosing a different component (the Rust/Tauri overlay renderer's own frame-draw pulse,
not the Node broker or the MCP server). The two are best read as **symptoms of the same
underlying session being under sustained resource/event-loop pressure** — the broker's
repeatedly large `eventLoopDelay`/`maxPollGapMs`/`maxTimerDelayMs` numbers recur throughout
this exact window across multiple unrelated `broker-call` entries — rather than one causing
the other. There is no code path connecting `m9r_background_buttons`'s identity-reconciliation
wait to the overlay process's frame-pulse heartbeat; they are different processes measuring
different things. The honest reading is: this was a generally strained session (CPU/event
loop contention visible in both the MCP-server-side stall and the broker's own health
samples), not one bug with two symptoms.

## 5. Pathway sanity check: proportionate, or overcomplicated?

**Hop count for a single action is reasonable given the constraints** (cross-process
Windows UIA automation, multiple concurrent agents, an owner who must stay in control):
MCP tool → `WebBrokerClient` → HTTP/IPC → broker HTTP route → `TaskDesktopStageService` →
native helper process → UI Automation/SendInput. That's about as few hops as a
multi-process, owner-supervised automation design can have.

**Where there is real, citable redundancy:**

- **Two differently-scoped "one writer" mechanisms coexist in the source tree** (§3): the
  retired `oneWriterPerTab`/`turnLanes` code in `web-broker-core.ts` is still fully present
  and wired up to a flag (`oneWriterPerTab: false`), even though production never turns it
  on and the transport it serialized (`send: () => false`) is gone. This is dead
  infrastructure that a future reader (or agent) can easily mistake for "the" multiplayer
  scheduler, when the live one is `multiplayer-dispatch-fence.ts`. It should either be
  deleted or clearly marked retired-but-kept-for-tests.
- **Two layers independently re-derive capability-based routing**: `multiplayer-action-policy.ts`'s
  `backgroundRoute` allow-list (lines 50-58) and `computer-use-router.ts`'s
  `computerUseActionRequirements`/`checkComputerUseAction` capability matching
  (`computer-use-contract.ts`, referenced at `computer-use-router.ts:93-99`) both encode
  "which capabilities make an action background-safe," from two different angles (a fixed
  string allow-list vs. a schema-driven capability/route table). They are reconciled at
  runtime by being called in the same request path, but a change to what's "background-safe"
  has to be made correctly in both places or they can silently disagree.
- **The identity-resolution path in `requireIdentity()` has an unbounded await sitting right
  next to a carefully bounded one** (`mcp-server.ts:529` vs. `:552-559`) — itself a sign that
  this function accreted logic across several connection-binding strategies (manual token,
  connection-mode binding, live reconciliation) without a single consistent timeout budget.
  This is very likely the direct cause of the T663 stall and is worth fixing on its own,
  independent of the broader pipeline question.

**Overall:** the number of *processes* is not excessive for what this system does, but the
*scheduling/serialization logic has accreted in at least two generations* (the tab-only
turn-lane scheduler, superseded by the surface-based mutation fence) without the older
generation being removed, and the "is this safe in the background" decision is encoded
twice in parallel instead of once. Those are the two findings worth cleaning up before
adding anything else to this layer.
