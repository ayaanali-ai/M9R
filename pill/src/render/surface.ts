import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { connect, openStage, type Client, type Picture } from "./client";
import { exportVideo } from "./export";
import { slots } from "./slots";
import { clock, seek } from "./playhead";
import { contactSheet } from "./contact";
import type { Job, Session } from "../../../src/lib/native/render-contract";

const win=getCurrentWindow(), main=document.querySelector("main")!, canvas=document.querySelector("canvas")!;
const ctx=canvas.getContext("2d")!, note=document.querySelector("aside")!, output=document.querySelector("output")!;
const button=(id:string)=>document.querySelector<HTMLButtonElement>("#"+id)!;
type Stage=Awaited<ReturnType<typeof openStage>>;
type Live={stage:Stage;session:Session;client:Client};
let live:Live|undefined, docked=false, paused=false, elapsed=0, start=0, hide=0;
const scrub=document.querySelector("input")!, label=document.querySelector("time")!, cost=document.querySelector("small")!;
let lastCost=-Infinity;
function timeline(t:number,duration:number,ms:number) {
  scrub.max=String(duration);
  scrub.value=String(t);
  scrub.style.setProperty("--played",100*t/duration+"%");
  label.textContent=clock(t)+" / "+clock(duration);
  const now=performance.now();
  if(paused||now-lastCost>250) {
    cost.textContent=ms.toFixed(1)+"ms · "+Math.round(ms*6)+"%";
    lastCost=now;
  }
}
const controls={yaw:0,pitch:0,zoom:1};
function toast(text:string) {
  output.textContent=text;
  clearTimeout(hide);
  hide=window.setTimeout(()=>output.textContent="",3500);
}
const error=(e:unknown)=>toast(String(e));
const time=()=>paused?elapsed:(performance.now()-start)/1000;
function display(pic:Picture) {
  const {bitmap}=pic;
  if(canvas.width!==bitmap.width||canvas.height!==bitmap.height) {
    canvas.width=bitmap.width;canvas.height=bitmap.height;
  }
  ctx.drawImage(bitmap,0,0);
  bitmap.close();
  note.textContent=pic.callout;
}
function surface(dock?:boolean) {
  return invoke("render_window",{mode:live?(live.session.mode==="interactive"?2:1):0,dock});
}
function playing(play:boolean){
  if(!play) elapsed=time(); else start=performance.now()-elapsed*1000;
  paused=!play;
  button("play").textContent=paused?"▶":"Ⅱ";
  button("play").ariaLabel=paused?"Play":"Pause";
}
let dirty=false;
async function tick() {
  const current=live;
  if(!current)return;
  try {
    if(!paused||dirty) {
      dirty=false;
      const width=Math.max(2,Math.min(1920,Math.round(innerWidth*devicePixelRatio)));
      const height=Math.max(2,Math.min(1080,Math.round(innerHeight*devicePixelRatio)));
      const duration=current.session.duration??6, at=performance.now(), t=seek(time()%duration,duration);
      const pic=await current.stage.frame(t,width,height,controls);
      if(current===live) {
        display(pic);
        if(!dirty) timeline(t,duration,performance.now()-at);
      } else pic.bitmap.close();
    }
  } catch(e) {
    if(current!==live)return;
    playing(false);
    if(String(e).includes("webglcontextlost")) {
      toast("Restoring graphics…");
      void current.client.api("open?id="+current.session.sessionId,"").catch(error);
    } else error(e);
  }
  if(current===live) requestAnimationFrame(()=>void tick().catch(error));
}
async function exportCurrent(){
  if(!live||button("export").disabled)return;
  button("export").disabled=true;
  try {
    await exportVideo(live.client,live.session,n=>toast("Encoding  "+n+"%"));
    toast("Saved · Videos / M9R");
  } finally { button("export").disabled=false; }
}
async function processJob(client:Client,job:Job & {id:string}) {
  const {session,id,times}=job;
  let candidate:Stage|undefined,first:Picture|undefined;
  try {
    if(job.editing) {
      slots(job);
      main.classList.add("pending");
    }
    const stage=candidate=await openStage(client,session);
    const thumb=document.createElement("canvas");
    const w=320,h=180;
    thumb.width=times?Math.ceil(times.length/2)*w:w;
    thumb.height=times?2*h:h;
    const paint=thumb.getContext("2d")!;
    if(times) {
      await contactSheet(times,async t=>(await stage.frame(t,w,h)).bitmap,(bitmap,x,y)=>paint.drawImage(bitmap,x*w,y*h));
    } else {
      first=await stage.frame(0,960,540);
      paint.drawImage(first.bitmap,0,0,w,h);
    }
    const image=thumb.toDataURL("image/jpeg",.85);
    if(!await client.api<boolean>("result",JSON.stringify({id,image}))||!first)return;
    const previous=live;
    live={stage,session,client}; candidate=undefined;
    previous?.stage.close();
    Object.assign(controls,{yaw:0,pitch:0,zoom:1});
    elapsed=0;lastCost=-Infinity;playing(true);
    display(first);first=undefined;
    document.querySelector("strong")!.textContent=session.sessionId;
    await surface(previous?undefined:docked);
    main.classList.add("live");
    void tick().catch(error);
    if(job.export) void exportCurrent().catch(error);
  } catch(e) {
    await client.api("result",JSON.stringify({id,error:e instanceof Error?e.message:String(e)}));
  } finally {
    candidate?.close();first?.bitmap.close();
    main.classList.remove("pending");
    if(live) slots({session:live.session});
  }
}

scrub.oninput=()=>{
  if(!live)return;
  playing(false);
  elapsed=seek(scrub.valueAsNumber,live.session.duration??6);
  dirty=true;
};
button("folder").onclick=()=>{
  if(live)void invoke("render_folder",{sessionId:live.session.sessionId}).catch(error);
};
button("play").onclick=()=>playing(paused);
button("export").onclick=()=>void exportCurrent().catch(error);
button("close").onclick=()=>{
  live?.stage.close();live=undefined;main.classList.remove("live");
  void surface().catch(error);
};
function dock(value:boolean){
  docked=value;button("dock").textContent=value?"Detach":"Dock";
  void surface(value).catch(error);
}
button("dock").onclick=()=>dock(!docked);
button("drag").onpointerdown=()=>void win.startDragging().catch(error);
for(const dir of ["North","South","East","West","NorthWest","NorthEast","SouthWest","SouthEast"] as const){
  const edge=document.createElement("div");
  edge.className="edge "+dir;
  edge.onpointerdown=e=>{if(e.button===0)void win.startResizeDragging(dir).catch(error);};
  main.append(edge);
}
window.addEventListener("resize",()=>{dirty=true;});
void win.listen("notch-bounds",()=>{
  if(live&&docked)void invoke("render_snap",{force:true}).catch(error);
}).catch(error);
let movement=0;
void win.onMoved(()=>{
  clearTimeout(movement);
  movement=window.setTimeout(()=>{
    if(!live)return;
    void invoke<boolean>("render_snap",{force:false}).then(near=>{
      if(near&&!docked)dock(true);
      if(!near){docked=false;button("dock").textContent="Dock";}
    }).catch(error);
  },180);
}).catch(error);
canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
canvas.onpointermove=e=>{
  if(e.buttons && live?.session.mode==="interactive"){
    controls.yaw+=e.movementX*.01;controls.pitch+=e.movementY*.01;dirty=true;
  }
};
canvas.onwheel=e=>{
  if(live?.session.mode==="interactive"){
    controls.zoom=Math.max(.25,Math.min(5,controls.zoom*Math.exp(-e.deltaY*.001)));dirty=true;
  }
};
async function run(){
  for(;;) {
    try {
      const client=await connect();
      for(;;) {
        const job=await client.api<(Job & {id:string})|null>("next");
        if(job)await processJob(client,job);
      }
    } catch { await new Promise(r=>setTimeout(r,1500)); }
  }
}
void run().catch(error);
