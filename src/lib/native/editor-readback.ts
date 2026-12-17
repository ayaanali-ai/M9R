import type { NativeWindowStructureElement } from "./windows-desktop-stage";

// Retry only a proven no-op in a readable, stable, owner-visible editor.
export function editorReadback(field?:NativeWindowStructureElement){
  if(!field?.runtimeId?.length || !field.actions?.readValue || field.valueRedacted ||
    !["edit","document","combobox"].includes(field.role.toLowerCase()))return;
  return {path:field.path,action:"readValue" as const,expectedRole:field.role,expectedLabel:field.label,
    expectedClassName:field.className,expectedAutomationId:field.automationId,
    expectedRuntimeId:field.runtimeId,maxChars:4096};
}

export function unchangedEditor(observed:string|undefined, text:string, previous?:string){
  return observed!==undefined && observed!==text && (observed==="" || observed===previous);
}

export async function confirmSubmission(
  text:string, previous:string|undefined,
  read:()=>Promise<{read?:boolean;focused?:boolean;redacted?:boolean;truncated?:boolean;value?:string}>,
  replace:()=>Promise<void>,
){
  const current = async ()=>{
    const result = await read().catch(()=>undefined);
    return result?.read && result.focused && !result.redacted && !result.truncated ? result.value : undefined;
  };
  const observed = await current();
  if (!unchangedEditor(observed,text,previous)) return observed===text;
  await replace();
  for (const delay of [0, 32, 64, 96]) {
    if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
    const value=await current();
    if (value===text) return true;
    if (!unchangedEditor(value,text,previous)) return false;
  }
  return false;
}
