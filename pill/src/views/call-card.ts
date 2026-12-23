import {h,svg} from "./dom";
import {callCharacters,portraits} from "./call-characters";
import {sizeNames,type Dock} from "./call-dock";
import type {Presentation} from "./call-controls";

const names:Record<string,string>={claude:"Claude",codex:"Codex",opencode:"OpenCode"};
const icon={
  speaker:"M3 9h3l5-4v14l-5-4H3z M14 9q2 3 0 6 M17 6q4 6 0 12 M20 3q5 9 0 18",
  quiet:"M3 9h3l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5",
  mic:"M8.5 6a3.5 3.5 0 1 1 7 0v5a3.5 3.5 0 0 1-7 0z M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6",
  muted:"M3 3l18 18 M9 4a3.5 3.5 0 0 1 6.5 2v5M8.5 9v2a3.5 3.5 0 0 0 5 3M5 10v1a7 7 0 0 0 11.5 5.4M19 10v1q0 1-.4 2M12 18v4m-3 0h6",
  end:"M1 15.6C1 10.3 4.8 8 12 8s11 2.3 11 7.6c0 1-.8 1.5-1.8 1.5h-3.7c-.9 0-1.5-.5-1.6-1.3l-.3-2.5c-.1-.8-1.6-1-3.6-1s-3.5.2-3.6 1l-.3 2.5c-.1.8-.7 1.3-1.6 1.3H2.8C1.8 17.1 1 16.6 1 15.6Z",
  compact:"M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M8 14h8",
  expand:"M4 10V4h6M14 4h6v6M4 14v6h6M20 14v6h-6",
  pin:"M15 3l6 6-3 1-4 5-.3 4L5 10.3l4-.3 5-4z M10 14l-6 6",
  grip:"M4 18 18 4M12 18l6-6"
};
function label(b:HTMLButtonElement,title:string,path?:string,size=18){
  if(b.title===title&&b.dataset.art===path&&b.dataset.size===String(size))return;
  b.title=title;b.setAttribute("aria-label",title);
  if(path){
    b.dataset.art=path;b.dataset.size=String(size);
    b.replaceChildren(svg(path,size,path===icon.end?{}:{stroke:1.8}));
  }
}
function button(kind:string,press:()=>void){
  const b=h("button",{type:"button",class:kind});
  b.onclick=press;
  return b;
}
const time=(s:number)=>[Math.floor(s/60),s%60].map(v=>String(v).padStart(2,"0")).join(":");
export function callCard(initial:Presentation,dock:Dock,send:(action:"mic"|"speaker"|"end")=>void){
  const {members}=initial;
  const motion:Presentation["motion"]={until:0};
  const view=portraits(members),cast=callCharacters(members,motion);
  const text=h("strong"),timer=h("span"),info=h("div",{class:"info"},text,timer);
  const hint=h("div",{class:"hint",role:"status"});
  const mic=button("microphone",()=>send("mic")),speaker=button("speaker",()=>send("speaker"));
  const end=button("end",()=>send("end"));
  const swap=button("swap",()=>run(dock.toggle()));
  const pin=button("pin",()=>choose(view.focus()));
  const faces=members.map(id=>button("face",()=>choose(id)));
  const states=faces.map((b,i)=>{
    const state=h("small");
    b.dataset.agent=members[i];
    b.append(h("strong",{text:names[members[i]]}),state);
    return state;
  });
  const rail=h("div",{class:"rail"},pin,swap);
  const actions=h("div",{class:"actions"},speaker,mic,end);
  let resized=false;
  const grip=button("grip",()=>{});
  grip.onclick=e=>{if(!e.detail||!resized)run(dock.resize());};
  const root=h("main",{class:"call-card","aria-label":"Voice call"},cast.canvas,...faces,info,rail,actions,grip,hint);
  let frame=initial,drag:ReturnType<typeof grab>|undefined,move=0,preview="";
  function run(p:Promise<void>){
    paint();
    void p.then(paint).catch(e=>{console.error(e);hint.textContent="Couldn’t position call";});
  }
  function choose(id:string){
    view.pin(id);
    if(dock.compact)run(dock.toggle());
    else paint();
  }
  function paint(){
    const compact=dock.compact,focus=view.focus(),right=dock.corner%2===1;
    root.classList.toggle("compact",compact);
    root.classList.toggle("huddle",!compact&&members.length>1);
    root.classList.toggle("right",right);
    root.style.borderRadius=(compact?22:dock.index?40:36)+"px";
    if(speaker.parentNode!==(compact?rail:actions)){
      if(compact)rail.prepend(speaker);else actions.prepend(speaker);
    }
    label(swap,compact?(members.length>1?"Show all teammates":"Switch to Focus"):"Switch to Compact",compact?icon.expand:icon.compact);
    label(grip,sizeNames[dock.index]+" · Drag to resize or click for "+sizeNames[(dock.index+1)%3],icon.grip,16);
    pin.hidden=compact||members.length<2;
    pin.setAttribute("aria-pressed",String(!!view.pinned));
    label(pin,(view.pinned?"Unpin ":"Pin ")+names[focus],icon.pin);
    const w=root.clientWidth,h=root.clientHeight;
    if(!w||!h)return;
    const slots=view.slots(w,h,compact);
    cast.arrange(w,h,slots);
    faces.forEach((b,i)=>{
      const id=members[i],s=slots[i];
      b.hidden=!compact&&members.length===1;
      b.style.cssText=`left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h+(compact?0:43)}px`;
      label(b,(view.pinned===id?"Unpin ":"Pin ")+names[id]);
      b.setAttribute("aria-pressed",String(view.pinned===id));
    });
    info.style.left=compact?(24+40*members.length)+"px":"";
    updateLabels();
  }
  function updateLabels(){
    const {speaker:talking,readyAt,origin,muted,quiet,retry}=frame;
    const now=performance.timeOrigin+performance.now();
    const elapsed=readyAt==null?"Calling…":time(Math.max(0,Math.floor((now-origin-readyAt)/1000)));
    const name=!dock.compact&&members.length>1?"Huddle":names[talking??""]??(members.length>1?"Huddle":names[members[0]]);
    if(text.textContent!==name)text.textContent=name;
    if(timer.textContent!==elapsed)timer.textContent=elapsed;
    const message=preview||(retry?"Please repeat":readyAt==null&&!dock.compact&&members.length===1?"Calling…":"");
    if(hint.textContent!==message)hint.textContent=message;
    label(mic,muted?"Unmute microphone":"Mute microphone",muted?icon.muted:icon.mic,dock.compact?23:20);
    label(speaker,quiet?"Unmute speaker":"Mute speaker",quiet?icon.quiet:icon.speaker,20);
    label(end,"End call",icon.end,dock.compact?26:21);
    faces.forEach((b,i)=>{
      const id=members[i],active=id===talking;
      const state=active?"SPEAKING":cast.people[i]?.working||motion.thinking===id?"WORKING":frame.listening&&!muted?"LISTENING":"IDLE";
      if(states[i].textContent!==state)states[i].textContent=state;
      b.classList.toggle("talking",active);
      label(b,(view.pinned===id?"Unpin ":"Pin ")+names[id]+", "+state);
    });
  }
  function update(next:Presentation){
    frame=next;
    const offset=next.origin-performance.timeOrigin;
    const {level,until,thinking,interrupted}=next.motion;
    Object.assign(motion,{thinking,interrupted,until:until+offset,level:level&&{...level,at:level.at+offset}});
    cast.activity(next.tasks,next.receipts,performance.now());
    const was=view.focus();
    view.speaking(next.speaker);
    if(was!==view.focus())paint();else updateLabels();
  }

  function grab(e:PointerEvent,resize:boolean){
    const r=root.getBoundingClientRect();
    return {id:e.pointerId,resize,x:e.screenX,y:e.screenY,offset:[e.clientX-r.left,e.clientY-r.top],delta:0,moved:false};
  }
  root.onpointerdown=e=>{
    const target=(e.target as Element).closest("button");
    if(!e.isPrimary||e.button!==0||target&&target!==grip)return;
    drag=grab(e,target===grip);
    resized=false;
    (target??root).setPointerCapture(e.pointerId);
  };
  root.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dx=(e.screenX-drag.x)*(dock.corner%2?-1:1),dy=(e.screenY-drag.y)*.58;
    if(!drag.moved&&Math.hypot(dx,dy)<4)return;
    drag.moved=true;
    if(drag.resize){
      drag.delta=Math.abs(dx)>Math.abs(dy)?dx:dy;
      hint.textContent=preview=sizeNames[dock.nearest(drag.delta)];
    }else if(!move)move=requestAnimationFrame(()=>{
      move=0;
      if(drag)void dock.place(drag.offset).catch(console.error);
    });
  };
  root.onlostpointercapture=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const d=drag;drag=undefined;preview="";
    cancelAnimationFrame(move);move=0;
    if(!d.moved)return;
    if(d.resize){
      resized=true;
      run(dock.resize(d.delta));
    }else run(dock.place(undefined,true));
  };
  root.onkeydown=e=>{
    if(!e.altKey)return;
    const arrows:Record<string,[number,number]>={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
    if(arrows[e.key]){e.preventDefault();run(dock.snap(...arrows[e.key]));}
  };
  const observer=new ResizeObserver(paint);observer.observe(root);
  update(initial);paint();
  return {root,update,place(){if(!drag)run(dock.place());},stop(){
    observer.disconnect();cancelAnimationFrame(move);cast.stop();root.remove();
  }};
}
