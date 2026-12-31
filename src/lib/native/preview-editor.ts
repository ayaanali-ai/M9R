import type { Foreground } from "./live-foreground";

// Snapshot identity stays local. Never serialize UIA runtime IDs in provider evidence.
const keys=new WeakMap<object,string>();
export function indexPreviewControl<T extends object>(control:T,node:{
  role?:string;runtimeId?:number[]|null;valueRedacted?:boolean;className?:string
}):T {
  if(node.role==="edit" && node.runtimeId?.length && !node.valueRedacted &&
    node.className!=="Chrome_OmniboxView" && node.className!=="OmniboxViewViews")
    keys.set(control,JSON.stringify(node.runtimeId));
  return control;
}

export function previewEditor(control:object,window:{pid:number;windowId:string},foreground:Foreground){
  const key=keys.get(control);
  if(!key)return;
  const {window:front,controls}=foreground.snapshot();
  if(!front || front.pid!==window.pid || front.windowId!==window.windowId)return;
  return controls.find(c=>c.role==="edit" && foreground.control(c.id,window).key===key)?.id;
}
