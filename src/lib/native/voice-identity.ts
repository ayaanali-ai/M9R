/** Shared by the broker and the playback boundary. Never default to another speaker. */
export function voiceFor(agentId: unknown) {
  switch (agentId) {
    case "claude": return "zira";
    case "codex": return "david";
    case "opencode": return "bm_george";
    default: return undefined;
  }
}

// The rolling voice feed accepts speech only. Keep tool records and pixels in their evidence channels.
export function spoken(text:string,sentences=2){
  text=text.split(/(?:\bm9r_[a-z_]+\b|\bmcp__\w+|<\/?(?:tool_call|function_call|invoke)\b|\{\s*"|\[\s*["{]|\bfloor\.(?:pass|preempt)\b|(?:^|\n)\s*(?:powershell|cmd\.exe|curl|npm|npx|git|node|python)\s)/i,1)[0]!;
  const payload=text.search(/(?:^|\n)\s*(?:\{|\[\s*\{)|\{\s*"(?:observation|elements|screenshot|uiaTree|controls)"\s*:/);
  return (payload<0?text:text.slice(0,payload))
    .replace(/data:image\/[\w+.-]+;base64,[\w+/=]+/gi,"")
    .replace(/```[^]*?```|`[^`]+`|(?:https?:\/\/|[A-Za-z]:[\\/]|[./~]+\/|\b\w+[\\/])\S+/g,"")
    .replace(/^[\s>*#•-]+/gm,"").replace(/[*_#`]/g,"").split(/(?<=[.!?])\s+/).slice(0,sentences).join(" ").trim().slice(0,500);
}

export type Turn={id:string;agent:string;text:string};
export type Queued=Turn & {voiceId:NonNullable<ReturnType<typeof voiceFor>>;taskId?:string;utteranceId?:string;streaming?:boolean};

export function streamingIndex(queue:Queued[],taskId?:string){
  return queue.findIndex(item=>item.streaming && item.taskId===taskId);
}
export function takeStreaming(queue:Queued[],taskId?:string){
  const index=streamingIndex(queue,taskId);
  if(index>=0)queue.splice(index,1);
  return index;
}

export function reviewPlayback(queue:Queued[],start:number,room?:{roster():string[];current(id:string):boolean}){
  if(!room)return;
  const roster=room.roster();
  for(let i=queue.length-1;i>=start;i--){
    const t=queue[i]!;
    if(!roster.includes(t.agent)||!room.current(t.id))queue.splice(i,1);
  }
}

export function publishPlayback(queue:Queued[],report:Queued,log:(event:string,data:Record<string,unknown>)=>void,watch:()=>void){
  queue.push(report);
  log("turn_queued",{...report,agentId:report.agent});
  if(queue.length===1)watch();
}
