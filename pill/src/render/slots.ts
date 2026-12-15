import { agentMark } from "../agent-mark";
import type { Job } from "../../../src/lib/native/render-contract";

export function slots({session,editing}:Job) {
  const row=document.querySelector("#slots")!;
  row.replaceChildren(...(["scene","shader","timeline"] as const).map(key=>{
    const pill=document.createElement("span"), owner=session.authors[key];
    pill.title=owner?key+" · "+owner:key+" · unassigned";
    if(owner) pill.append(agentMark(owner));
    pill.append(key);
    pill.classList.toggle("cooking",key===editing);
    return pill;
  }));
  row.classList.toggle("busy",!!editing);
}
