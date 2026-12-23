import type { voiceMotion } from "../core/live-call";
import {model,rest} from "./call-model";

type Motion = typeof voiceMotion;
export function expression(agent: string, motion: Motion, now: number) {
  if (agent === motion.interrupted && now < motion.until) return "interrupted";
  const f = motion.level;
  if (f?.agent === agent && now - f.at < 100 && f.rms > .004) return "speaking";
  return agent === motion.thinking ? "thinking" : "idle";
}

const colors=(...rgb:number[])=>new Float32Array(rgb.map(c=>c/255));
const pigments=new Map([
  ["claude",colors(249,154,79,246,60,78,219,247,17,236,222,14,244,152,60,255,225,53)],
  ["codex",colors(94,150,247,118,68,198,111,151,213,42,230,212,75,187,222,51,241,238)],
  ["opencode",colors(255,135,70,242,35,89,196,108,192,255,144,61,252,141,69,255,87,112)]
]);

export function createCast(members:string[]){
  const people=[...new Set(members)].filter(id=>pigments.has(id)).map(agent=>({
    agent,paint:pigments.get(agent)!,pose:rest(),working:false,task:"",done:-Infinity
  }));
  let last=-Infinity,lead=-1,since=0,heard=-Infinity,turn="";
  function activity(tasks:{name:string;activeTaskId?:string;runState:string}[],history:{from?:string;completedTaskId?:string}[],now:number){
    for(const p of people){
      const task=tasks.find(t=>t.name===p.agent);
      if(task?.activeTaskId&&task.activeTaskId!==p.task){p.task=task.activeTaskId;p.done=-Infinity;}
      if(p.task&&p.done===-Infinity&&history.some(m=>m.from===p.agent&&m.completedTaskId===p.task))p.done=now;
      p.working=p.done===-Infinity&&!!task?.activeTaskId&&task.runState==="working";
    }
  }
  function frame(motion:Motion,now:number,reduced:boolean){
    const dt=Math.max(0,Math.min(96,now-last)),f=motion.level;
    last=now;
    const index=f&&expression(f.agent,motion,now)==="speaking"?people.findIndex(p=>p.agent===f.agent):-1;
    if(index>=0){
      if(lead!==index||turn!==f!.id){lead=index;turn=f!.id;since=now;}
      heard=now;
    }else if(now-heard>210||now<motion.until)lead=-1;
    people.forEach(({agent,pose:p,working,done},i)=>{
      const state=expression(agent,motion,now),audio=index===i?f:undefined;
      const t=now*.001+i*1.73,thinking=state==="thinking",cut=state==="interrupted";
      const ease=1-Math.exp(-dt/162),sustain=now-since;
      const a=audio?.letter??" ",closed="mbp".includes(a),round="ouw".includes(a);
      const jaw=audio&&!closed?Math.min(1,4.3*audio.rms+5.3*audio.mid+audio.low):0;
      const spread=!audio?0:round?-.66:"ie".includes(a) ? .94 : Math.min(.87,audio.high*19);
      // Keep a consonant gap fluid, but release immediately on a cut, stale meter or handoff.
      const live=!cut&&f?.agent===agent&&f.id===turn&&now-f.at<100;
      p.jaw=live?p.jaw+(jaw-p.jaw)*(1-Math.exp(-dt/(closed?10:33))):0;
      p.width=live?p.width+(spread-p.width)*(1-Math.exp(-dt/38)):0;
      const pulse=Math.max(0,now-done),cheer=pulse<950?Math.sin(Math.PI*pulse/950)**2:0;
      p.smile+=((cut ? .04 : thinking ? .2 : audio ? .43 : cheer ? .98 : .72)-p.smile)*ease;
      if(reduced){
        p.blink=p.breath=p.lift=p.arm=p.yaw=p.nod=p.tilt=p.focus=0;
        return;
      }
      const glance=lead>=0 && lead!==i && sustain>370+i*108 && sustain<3400+i*160;
      const cycle=(t+.97+.24*Math.sin(.7*t))%(3.61+.38*i);
      const blink=Math.min(1,Math.max(0,1-Math.abs(cycle-.105)/.104));
      p.blink=blink*blink*(3-2*blink);
      p.focus+=((audio?1:0)-p.focus)*ease;
      p.breath=.015*Math.sin(t*1.88)+.005*Math.sin(t*3.47);
      p.lift=.077*cheer;
      p.arm+=((.032*Math.sin(t*1.89-.54)+.16*p.focus+.34*cheer+.09*p.jaw)-p.arm)*ease;
      const look=glance?Math.sign(lead-i)*.17:thinking ? .095 : working?-.075:.019*Math.sin(t*1.1);
      p.yaw+=(look-p.yaw)*ease;
      const tilt=cut?-.1:thinking ? .092 : glance ? .044*Math.sign(lead-i) : .021*Math.sin(t*1.31);
      p.tilt+=(tilt-p.tilt)*ease;
      const nod=working ? .099+.027*Math.sin(t*5) : thinking?-.067:glance ? .036 : cut?-.073:.016*Math.sin(t*1.63);
      p.nod+=(nod+.063*p.jaw+(cheer ? .106*cheer*Math.sin(pulse*.009) : 0)-p.nod)*ease;
    });
    return people;
  }
  return {frame,activity,people};
}

type Slot={x:number;y:number;w:number;h:number;crop:boolean};

export function portraits(members:string[]){
  let current=members[0],pinned:string|undefined;
  const focus=()=>pinned??current;
  return {focus,get pinned(){return pinned;},
    speaking(id?:string){if(id&&members.includes(id))current=id;},
    pin(id:string){if(members.includes(id))pinned=pinned===id?undefined:id;},
    slots(w:number,h:number,compact:boolean):Slot[]{
      return members.map((_,i)=>{
        if(compact)return {x:15+i*40,y:17,w:38,h:38,crop:true};
        if(members.length>1){
          const stride=(w-16)/members.length;
          return {x:12+i*stride,y:56,w:stride-8,h:Math.max(1,h-174),crop:false};
        }
        const y=Math.max(54,Math.round(h*.125));
        return {x:0,y,w,h:Math.floor(Math.min(h*.78,(h-71-y)/.95)),crop:false};
      });
    }
  };
}

export function callCharacters(members:string[],motion:Motion,{crop=false,height=106}={}){
  const cast=createCast(members);
  const canvas=document.createElement("canvas"),scale=Math.min(devicePixelRatio,2);
  const step=Math.round(height*(crop?1:.68)),w=Math.round(step*scale);
  canvas.width=w*cast.people.length;canvas.height=Math.round(height*scale);
  canvas.setAttribute("role","img");canvas.setAttribute("aria-label",cast.people.map(p=>p.agent).join(", "));
  canvas.style.cssText=`width:${step*cast.people.length}px;height:auto;min-width:0;pointer-events:none`;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let slots:Slot[]=[];
  function arrange(width:number,height:number,layout:Slot[]){
    const px=(v:number)=>Math.round(v*Math.min(devicePixelRatio,2));
    if(canvas.width!==px(width))canvas.width=px(width);
    if(canvas.height!==px(height))canvas.height=px(height);
    slots=layout.map(s=>({x:px(s.x),y:px(height-s.y-s.h),w:px(s.w),h:px(s.h),crop:s.crop}));
  }
  let frame=0,driver:ReturnType<typeof model>|undefined;
  const gl=canvas.getContext("webgl2",{antialias:true,alpha:true});
  function draw(now:number){
    if(!gl||!driver)return;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    cast.frame(motion,now,reduced.matches).forEach(({pose:p,paint},i)=>{
      const s=slots[i];
      if(s)driver!.draw(p,paint,s.x,s.w,s.h,s.crop,s.y);
      else driver!.draw(p,paint,i*w,w,canvas.height,crop);
    });
    frame=requestAnimationFrame(draw);
  }
  function start(){
    if(!gl)return;
    try{driver=model(gl);frame=requestAnimationFrame(draw);}
    catch(error){console.warn("Character rendering unavailable",error);}
  }
  function lost(event:Event){event.preventDefault();cancelAnimationFrame(frame);driver=undefined;}
  canvas.addEventListener("webglcontextlost",lost);
  canvas.addEventListener("webglcontextrestored",start);
  // Let call startup run before shader compilation.
  frame=requestAnimationFrame(start);
  return {canvas,activity:cast.activity,people:cast.people,arrange,stop(){
    cancelAnimationFrame(frame);driver?.dispose();driver=undefined;
    canvas.removeEventListener("webglcontextlost",lost);
    canvas.removeEventListener("webglcontextrestored",start);
  }};
}
