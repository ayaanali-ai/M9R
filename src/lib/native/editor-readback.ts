import type { NativeWindowStructureElement } from "./windows-desktop-stage";

// Retry only a proven no-op in a readable, stable, owner-visible editor.
export function editorReadback(field?:NativeWindowStructureElement){
  if(!field?.runtimeId?.length || !field.actions?.readValue || field.valueRedacted ||
    !["edit","document","combobox"].includes(field.role.toLowerCase()))return;
  return {path:field.path,action:"readValue" as const,expectedRole:field.role,expectedLabel:field.label,
    expectedClassName:field.className,expectedAutomationId:field.automationId,
    expectedRuntimeId:field.runtimeId,maxChars:4096};
}
