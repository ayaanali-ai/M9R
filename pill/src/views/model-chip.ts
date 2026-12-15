import { h, svg, clear } from "./dom";
import { ICONS } from "./icons";
import { State, type PillModelAgent } from "../core/state";
import { providerLogo } from "./provider";
import { pickerProvider, PROVIDER_NAMES, effortLabel } from "./views";
import type { ViewActions } from "./views";

export interface ModelChipHost {
  el: HTMLElement;
  sync(): void;
}

/** Short trigger text: "GPT-5.2" not "GPT-5.2 Thinking (extra high effort)". */
function shortLabel(label: string): string {
  return label.length > 16 ? `${label.slice(0, 15)}…` : label;
}

export function buildModelChip(actions: ViewActions): ModelChipHost {
  const trigger = h("button", { class: "model-chip", type: "button", title: "Model and reasoning effort" });
  const triggerLogo = h("span", { class: "mc-trigger-logo" });
  const triggerText = h("span", { class: "mc-trigger-text" });
  const triggerEffort = h("span", { class: "mc-trigger-effort" });
  trigger.append(triggerLogo, triggerText, triggerEffort, svg(ICONS.chevronDown, 11));

  const list = h("div", { class: "mc-list", role: "listbox", "aria-label": "Models" });
  const controls = h("div", { class: "mc-controls" });
  const pop = h("div", { class: "model-chip-pop" }, list, controls);
  pop.inert = true;
  const el = h("div", { class: "model-chip-root" }, trigger, pop);

  let open = false;
  let key = "";

  function agent(): PillModelAgent | undefined {
    const handle = State.focusTask?.name;
    return State.models?.agents.find((a) => a.handle === handle);
  }

  function currentModelId(a: PillModelAgent): string {
    return a.selectedModel ?? a.currentModel ?? a.models[0]?.id ?? "";
  }
  function currentEffortId(a: PillModelAgent): string | null {
    return a.selectedEffort ?? a.currentEffort ?? null;
  }

  function setOpen(next: boolean) {
    open = next;
    pop.inert = !open;
    pop.classList.toggle("on", open);
    trigger.classList.toggle("on", open);
    if (open) { renderList(); renderControls(); }
  }

  trigger.addEventListener("click", () => setOpen(!open));
  document.addEventListener("pointerdown", (e) => {
    if (open && !el.contains(e.target as Node)) setOpen(false);
  });

  function renderList() {
    clear(list);
    const a = agent();
    if (!a || a.availability !== "available" || !a.models.length) {
      list.append(h("div", { class: "mc-empty", text: a ? "No model catalog yet." : "No connected agent." }));
      return;
    }
    const current = currentModelId(a);
    for (const model of a.models) {
      const on = model.id === current;
      const row = h("button", {
        class: "mc-row" + (on ? " on" : ""), role: "option", "aria-selected": on ? "true" : "false", type: "button",
        onclick: () => { if (!on) void pick(a, model.id, null); },
      },
        providerLogo(pickerProvider(a.provider), 16),
        h("span", { class: "mc-row-text" },
          h("span", { class: "mc-row-label", text: model.label }),
          h("span", { class: "mc-row-provider", text: PROVIDER_NAMES[pickerProvider(a.provider)] })),
        on ? svg(ICONS.check, 12) : null,
      );
      list.append(row);
    }
  }

  function activeModel(a: PillModelAgent) {
    return a.models.find((m) => m.id === currentModelId(a));
  }

  function renderControls() {
    clear(controls);
    function group(title: string, buttons: HTMLButtonElement[]) {
      controls.append(h("div", { class: "mc-control" }, h("span", { text: title }),
        h("div", { class: "mc-segments", role: "group", "aria-label": title }, ...buttons)));
    }
    const a = agent();
    const model = a && activeModel(a);
    if (a && model?.efforts?.length) {
      group("Effort", ["Low", "Med", "High"].map((label, i) => {
        const effort = model.efforts?.find(e => [["low","light"],["medium","med"],["high"]][i].includes(e.id.toLowerCase()));
        return h("button", { type: "button", text: label, disabled: !effort,
          "aria-pressed": String(!!effort && effort.id === currentEffortId(a)),
          onclick: () => { if (effort) void pick(a, model.id, effort.id); } });
      }));
    }
    group("Cursor Speed", (["slow", "normal", "fast"] as const).map(cursorSpeed =>
      h("button", { type: "button", text: effortLabel(cursorSpeed),
        "aria-pressed": String(cursorSpeed === State.settings.cursorSpeed),
        onclick: () => { actions.updateSettings({ cursorSpeed }); renderControls(); } })));
  }

  async function pick(a: PillModelAgent, modelId: string, effortId: string | null) {
    if (!actions.selectModel) return;
    try {
      await actions.selectModel(a.handle, modelId, effortId);
    } catch { /* the trigger just keeps showing the last-known state */ }
    key = "";
    sync();
  }

  function sync() {
    const a = agent();
    const next = JSON.stringify(a ? [State.settings.cursorSpeed, a.handle, a.provider, a.currentModel, a.currentEffort, a.selectedModel, a.selectedEffort, a.models] : null);
    if (next === key) return;
    key = next;
    if (!a || a.availability !== "available" || !a.models.length) {
      trigger.hidden = true;
      if (open) setOpen(false);
      return;
    }
    trigger.hidden = false;
    triggerLogo.replaceChildren(providerLogo(pickerProvider(a.provider), 13));
    const model = activeModel(a);
    triggerText.textContent = model ? shortLabel(model.label) : "";
    const effort = currentEffortId(a);
    const effortTag = model?.efforts?.find((e) => e.id === effort)?.label;
    triggerEffort.textContent = effortTag ? effortLabel(effortTag).slice(0, 1).toUpperCase() : "";
    triggerEffort.hidden = !effortTag;
    if (open) { renderList(); renderControls(); }
  }

  sync();
  return { el, sync };
}
