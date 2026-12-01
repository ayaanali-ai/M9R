# B3 UI Automation, batching, and intent audit

This note records the source-level B3 changes and the limits of what the automated gates prove.

## UI Automation calls

- `desktop_structure` and `window_structure` create one `IUIAutomationCacheRequest` and enumerate with `*BuildCache` tree-walker calls. Their bulk serializers (`walk_desktop_elements` and `walk_window_element`) use `Cached*` properties and cached patterns.
- The two depth-limit child checks now call `GetFirstChildElementBuildCache`, so even the truncation check uses the same cache request.
- `cached_scroll_state` reads scroll values through a cached pattern. The `uia-cache-contract.test.ts` test guards these bulk paths against `Current*` property reads.
- Remaining `Current*` calls are confined to live target/action paths: point hit-testing (`control_at_point`), fresh value/activation/scroll operations (`invoke_window_element`, `scroll_pattern_state`), and caret/appended-text geometry (`editor_caret_point`, `appended_text_point`, `text_range_point`). Those reads need to reflect the live target immediately around an action; converting them to an older cache would weaken dispatch and verification checks.

## Coordinates and batched actions

- The desktop-stage suite already exercises capture-size to target-window reprojection, cross-window drag identity, and stale-HWND refusal. B3 does not relax those guards.
- The exact named-button background sequence is bounded to 1–16 steps. It still requires one fresh exact target revision per dispatched action, stops on uncertainty, and now returns each step's revision and AX change summary.
- Existing semantic action responses omit screenshots by default. They retain pixels for explicit requests, point actions, errors, or incomplete-structure recovery evidence.

## Intent and trust boundary

- `universal-intent-resolver.ts` no longer infers a channel or action from task wording and no longer supplies a route plan. It only extracts narrow safety constraints and echoes a supplied observed-target hint; the model chooses the computer-use channel.
- Computer observations mark their structure, controls, titles, OCR-visible text, and pixels as untrusted data with no instruction authority. Page text is also separately labeled in the web-UI prompt path.
- Before a semantic click on a commit-like control, the broker checks the human owner's assigned task text. A model-supplied `allowSubmit: true` cannot override that independent check. Prompt-injection fixtures cover submit, send, publish, purchase, payment, deletion, and transfer labels, plus explicit owner authorization.

## `selectionPath` finding

The only identifier named `selectionPath` in this checkout is a pure helper in `provider-model-selection-store.ts`. It derives the on-disk filename for the user's provider model/effort preference from a connection ID; it is not mutable task or window-selection state. The runtime uses it only for preference load/save, outside the UI Automation/action hot path. The spec's “move selectionPath to in-memory state” does not identify a task/window selection variable in this checkout. Replacing the user's persisted model preference with process-only state would silently reset their chosen provider model after restart, so this preference store was preserved. If the phrase refers to a different selection, it needs an identifier or owning subsystem before changing semantics.

## Exit-gate evidence still required

Automated tests can establish the source contracts above, but cannot establish on-machine UIA p95, Calculator/Notepad/Chrome latency/token reduction, or a native prompt-injection rate across provider runs. Those require task receipts from the installed runtime. No numeric improvement is claimed without those measurements.
