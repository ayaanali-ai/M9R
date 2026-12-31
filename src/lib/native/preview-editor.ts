import type { Foreground } from "./live-foreground";

// Snapshot identity stays local. Never serialize UIA runtime IDs in provider evidence.
const keys=new WeakMap<object,string|null>();
export function editablePreviewField(c:{role?:string}){
  return c.role==="edit" && keys.get(c)!==null;
}
export function indexPreviewControl<T extends object>(control:T,node:{
  role?:string;runtimeId?:number[]|null;valueRedacted?:boolean;className?:string;automationId?:string
}):T {
  if(node.role!=="edit")return control;
  if(node.className==="Chrome_OmniboxView" || node.className==="OmniboxViewViews" ||
    node.automationId==="urlbar-input" || node.valueRedacted)keys.set(control,null);
  else if(node.runtimeId?.length)keys.set(control,JSON.stringify(node.runtimeId));
  return control;
}

export function previewEditor(control:object,window:{pid:number;windowId:string},foreground:Foreground){
  const key=keys.get(control);
  if(!key)return;
  const {window:front,controls}=foreground.snapshot();
  if(!front || front.pid!==window.pid || front.windowId!==window.windowId)return;
  return controls.find(c=>c.role==="edit" && foreground.control(c.id,window).key===key)?.id;
}
