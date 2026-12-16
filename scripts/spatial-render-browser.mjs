// Explicit local smoke only. No installed broker, user browser profile, screenshots or saved media.
import { buildSync } from "esbuild";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createRenderHost } from "../src/lib/native/render-host.ts";

const bundle = options=>buildSync({...options,platform:"browser",format:"iife",target:"chrome110",bundle:true,minify:true,write:false}).outputFiles[0].contents;
globalThis.__renderWorker=Buffer.from(bundle({entryPoints:["pill/src/render/worker.ts"]})).toString("base64");
const layout=readFileSync("pill/render.html","utf8").replace('<link rel="stylesheet" href="./src/render/surface.css">',"<style>"+readFileSync("pill/src/render/surface.css","utf8")+"</style>").replace("./src/render/surface.ts","/slots.js");
const slots=bundle({loader:{".svg":"dataurl"},stdin:{resolveDir:process.cwd(),contents:`
import {slots} from "./pill/src/render/slots";
document.querySelector("main").className="live";
document.querySelector("strong").textContent="a-long-render-session";
document.querySelector("#dock").textContent="Detach";
document.querySelector("small").textContent="23.3ms · 140%";
slots({session:{authors:{scene:"codex",shader:"claude",timeline:"opencode"}},editing:"shader"});
`}});
const alphaOnly=process.argv.includes("--alpha-only");
const annotationsOnly=process.argv.includes("--annotations-only");
const page=bundle({loader:{".svg":"dataurl"},stdin:{resolveDir:process.cwd(),contents:`
import {handwriting} from "./pill/src/handwriting";
import {openStage} from "./pill/src/render/client";
import {exportVideo} from "./pill/src/render/export";
import {contactSheet} from "./pill/src/render/contact";
async function test(){
  for(const width of [320,364,561,640]){
    const frame=document.createElement("iframe");
    frame.width=width;frame.height=180;frame.src="/layout";
    await new Promise(resolve=>{frame.onload=resolve;document.body.append(frame);});
    const doc=frame.contentDocument;
    if(doc.querySelectorAll("#slots img").length!==3 || doc.querySelector(".cooking")?.textContent!=="shader")throw Error("Missing live slot");
    for(const el of doc.querySelectorAll("nav,footer,button,#slots,input")){
      const r=el.getBoundingClientRect();
      if(r.right>width || r.left<0 || el.scrollWidth>el.clientWidth+1)throw Error("Clipping "+el.tagName+" at "+width);
    }
    frame.remove();
  }
  const ink=handwriting("Hello, Codex!", "marker",42,0);
  document.body.append(ink);
  const strokes=[...ink.querySelectorAll("path")];
  if(strokes.length<10 || strokes.some(path=>!path.getTotalLength()||!path.getAnimations().length))throw Error("Missing pen strokes");
  ink.remove();
  const tips={};
  const sample=agent=>(x,y)=>tips[agent]={x,y};
  function noDuplicate(){if(document.querySelector("[data-nib],svg circle"))throw Error("Duplicate SVG cursor");}
  const wrapped=handwriting("aaaaaaaaaa hello...", "pen",42,0,sample("claude"));
  document.body.append(wrapped);
  const rows=[...wrapped.querySelectorAll("path")].map(p=>Math.round(p.transform.baseVal[0].matrix.f/19));
  noDuplicate();
  if(rows[9]===rows[10] || rows.at(-1)!==rows[10])throw Error("Split word or ellipsis");
  const {stroke}=await import("./pill/src/workspace-annotations");
  const box=stroke({points:[{x:0,y:0},{x:500,y:0}],shape:"freehand",agent:"codex",startedAt:Date.now()},1,sample("codex"));
  document.body.append(box);
  for (const [root,agent] of [[wrapped,"claude"],[box,"codex"]]) {
    const path=root.querySelector("path"), anim=path.getAnimations()[0];
    if(!anim)throw Error("Missing draw animation");
    anim.pause();
    for(const fraction of [.25,.5,.75]){
    anim.currentTime=anim.effect.getTiming().duration*fraction;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    noDuplicate();
    const visible=1-parseFloat(getComputedStyle(path).strokeDashoffset);
    const pt=path.getPointAtLength(path.getTotalLength()*visible).matrixTransform(path.getScreenCTM());
    const r=tips[agent];
    if(!r || Math.hypot(r.x-pt.x,r.y-pt.y)>1)throw Error("Wrong tip "+agent);
    }
    root.remove();
  }
  const {startAnnotations}=await import("./pill/src/workspace-annotations");
  const events={}, samples=[];
  window.__TAURI_INTERNALS__={
    transformCallback:fn=>fn,
    invoke:async(cmd,args)=>{
      if(cmd==="spatial_cursor")samples.push(args);
      if(cmd==="plugin:event|listen")events[args.event]=args.handler;
      return {cursorSpeed:"normal"};
    }
  };
  const style=document.createElement("style");
  style.textContent=${JSON.stringify(readFileSync("pill/src/screen-glow.css","utf8"))};
  document.head.append(style);
  const realNow=Date.now;
  let now=1000;
  Date.now=()=>now;
  await startAnnotations();
  const show=annotations=>events["pill-state"]({payload:JSON.stringify({annotations})});
  const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const cue={cursorColor:[230,60,60],agent:"claude",id:"a",spatialId:"main",text:"Hello",expiresAt:31000,x:120,y:120};
  show([cue]);
  await paint();
  const line=()=>document.querySelector(".cue-line");
  const tip=()=>samples.findLast(p=>p.id==="a");
  if(getComputedStyle(line()).fontSize!=="28px" || getComputedStyle(line().querySelector(".cue-caret")).backgroundColor!=="rgb(230, 60, 60)")throw Error("Default size or caret color");
  noDuplicate();
  if(line().textContent || !tip()?.start)throw Error("Missing glide");
  const origin=tip().x;
  now+=280;
  await paint();
  const caret=line().querySelector(".cue-caret").getBoundingClientRect();
  if(line().textContent!=="He" || Math.abs(tip().x/devicePixelRatio-caret.left)>1 || origin>=tip().x || tip().start)
    throw Error("Typing cursor detached");
  show([cue,{id:"b",spatialId:"main",agent:"codex",shape:"circle",rect:{x:80,y:70,width:120,height:70},expiresAt:31000}]);
  await paint();
  if(!samples.some(p=>p.id==="b") || line().textContent!=="He")throw Error("Peer interrupted typing");
  now=2840;
  await paint();
  if(!tip() || line().textContent!=="Hello")throw Error("Cursor did not hold");
  const count=samples.filter(p=>p.id==="a").length;
  now+=250;
  await paint();
  if(samples.filter(p=>p.id==="a").length!==count)throw Error("Completed text kept moving cursor");
  for(const shape of ["rect","highlight","underline","circle","arrow","freehand"]){
    const geometry=["arrow","freehand"].includes(shape)?{points:[{x:80,y:120},{x:270,y:220}]}:{rect:{x:80,y:120,width:190,height:100}};
    show([{id:shape,spatialId:"main",agent:"codex",shape,...geometry,expiresAt:31000}]);
    await paint();
    noDuplicate();
    if(!samples.some(p=>p.id===shape && p.start))throw Error("No cursor for "+shape);
  }
  show([{id:"pen",spatialId:"sketch",agent:"codex",shape:"path",path:"M0 0 Q50 100 100 0 M0 100 C50 50 75 25 100 100",
    rect:{x:50,y:80,width:180,height:180},expiresAt:31000}]);
  await new Promise(resolve=>setTimeout(resolve,2100));
  const trace=samples.filter(s=>s.id==="pen");
  if(trace.filter(s=>s.start).length<2 || Math.abs(trace.at(-1).x/devicePixelRatio-230)>1 ||
     document.querySelectorAll(".target-ring path").length<4)throw Error("Missing sketch or pen lift "+JSON.stringify(trace.slice(-2)));
  noDuplicate();
  show([]);
  Date.now=realNow;
  if(${annotationsOnly})return {annotations:true};
  let bytes=0,videoSize=[];
  const client={url:location.origin+"/render-stage/",api:async(_,buf)=>{
    if(new TextDecoder().decode(buf.slice(4,8))!=="ftyp")throw Error("missing MP4 header");
    bytes=buf.byteLength;
    const movie=document.createElement("video");
    const url=URL.createObjectURL(new Blob([buf],{type:"video/mp4"}));
    try {
      await new Promise((resolve,reject)=>{
        movie.onloadedmetadata=resolve;
        movie.onerror=()=>reject(Error("Undecodable MP4"));
        movie.src=url;
      });
      videoSize=[movie.videoWidth,movie.videoHeight,Math.round(movie.duration*60)];
    } finally { URL.revokeObjectURL(url); }
  }};
  const s={sessionId:"smoke",duration:1,shader:"void main(){color=vec4(crt(texture(image,uv).rgb)+.05*ascii(uv,8.)+.05*kana(uv,8.),1.);}"};
  if(${alphaOnly}){
    const probe=document.createElement("canvas");
    probe.width=320;probe.height=180;
    const paint=probe.getContext("2d",{willReadFrequently:true});
    const baseline=document.querySelectorAll("iframe").length;
    let frames=0;
    const started=performance.now();
    for(const shader of ["",s.shader]){
      const layer=await openStage(client,{...s,mode:"desktop",shader,scene:\`
        if(renderer.getClearAlpha()!==0 || !renderer.getContext().getContextAttributes().premultipliedAlpha)throw Error("nontransparent WebGL context");
        scene.background=new THREE.Color(0);
        const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshNormalMaterial());
        scene.add(mesh);
        function renderFrame(t){mesh.position.x=t*2-1;}
      \`});
      try{
        for(let i=0;i<12;i++){
          const pic=await layer.frame(i/11,320,180);
          paint.globalCompositeOperation="copy";
          paint.drawImage(pic.bitmap,0,0);pic.bitmap.close();
          const pixels=paint.getImageData(0,0,320,180).data;
          if(pixels[3]!==0 || pixels.at(-1)!==0 || !pixels.some((v,i)=>i%4===3&&v>200))throw Error("Alpha coverage lost");
          frames++;
        }
      }finally{layer.close();}
      if(document.querySelectorAll("iframe").length!==baseline)throw Error("Leaked stage");
    }
    const retro=await openStage(client,{...s,mode:"desktop",scene:"",shader:""});
    const timings=[];
    try {
      for(let i=0;i<34;i++){
        const t=performance.now();
        const {bitmap}=await retro.frame(i/60,320,180);
        paint.drawImage(bitmap,0,0);bitmap.close();
        if(i>=4)timings.push(performance.now()-t);
      }
      const image=paint.getImageData(0,0,320,180).data;
      if(image[3]!==0 || image[(90*320+160)*4+3]<240)throw Error("Retro layer coverage lost");
    }finally{retro.close();}
    if(document.querySelectorAll("iframe").length!==baseline)throw Error("Leaked demo");
    timings.sort((a,b)=>a-b);
    return {clearAlpha:0,frames,retroFrames:34,medianMs:timings[15],p95Ms:timings[28],elapsedMs:performance.now()-started};
  }
  const stage=await openStage(client,s);
  const canvas=document.createElement("canvas");
  canvas.width=320;canvas.height=180;
  const ctx=canvas.getContext("2d");
  await contactSheet([0,.25,.5,.75],async t=>(await stage.frame(t,160,90)).bitmap,(b,x,y)=>ctx.drawImage(b,160*x,90*y));
  const bright=ctx.getImageData(0,0,320,180).data.filter((v,i)=>i%4!==3&&v>50).length;
  const errors=[];
  for(const bad of [{shader:"void main(){\\nBROKEN;\\n}"},{scene:"function renderFrame(){throw Error('scene-fault')}"},{scene:"renderer.forceContextLoss();function renderFrame(){}"}]){
    const retry=await openStage(client,{...s,...bad});
    try {await retry.frame(0,160,90);}
    catch(e){errors.push(String(e));}
    finally{retry.close();}
  }
  const retained=await stage.frame(0,160,90);
  retained.bitmap.close();
  stage.close();
  await exportVideo(client,s,()=>{});
  const flat={sessionId:"flat",dimension:"2d",duration:1,timeline:"function timeline(t){return {x:t*100}}",
    scene:"function renderFrame(t,w,h,state){ctx.fillStyle='#ff6611';ctx.translate(state.x,0);ctx.fill(new Path2D('M0 0H80V80H0Z'));}"};
  const two=await openStage(client,flat);
  try {
    for(const t of [.5,0,.5]){
      const {bitmap}=await two.frame(t,160,90);
      ctx.clearRect(0,0,160,90);ctx.drawImage(bitmap,0,0);bitmap.close();
      if(ctx.getImageData(t*100+2,5,1,1).data[0]!==255 || ctx.getImageData(t*100+85,5,1,1).data[3]) throw Error("Canvas seek mismatch");
    }
  } finally {two.close();}
  const vector=await openStage(client,{...flat,scene:'function renderFrame(){return \\'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="lime"/></svg>\\'}'});
  const svg=await vector.frame(0,160,90);
  ctx.drawImage(svg.bitmap,0,0);svg.bitmap.close();vector.close();
  if(ctx.getImageData(4,4,1,1).data[1]!==255)throw Error("Missing SVG image");
  const threeSize=videoSize;
  await exportVideo(client,flat,()=>{});
  return {bytes,bright,errors,videoSize,threeSize};
}
test().catch(e=>({failure:String(e)})).then(out=>fetch("/result",{method:"POST",body:JSON.stringify(out)}));` }});
const dir=await mkdtemp(join(tmpdir(),"m9r-smoke-"));
const host=createRenderHost(dir);
const done=Promise.withResolvers();
const server=createServer((req,res)=>{
  if(req.url==="/"){res.setHeader("content-type","text/html");res.end('<body><script src="/test.js"></script>');return;}
  if(req.url==="/layout"){res.setHeader("content-type","text/html");res.end(layout);return;}
  if(req.url==="/slots.js"){res.setHeader("content-type","application/javascript");res.end(slots);return;}
  if(req.url==="/test.js"){res.setHeader("content-type","application/javascript");res.end(page);return;}
  if(req.url==="/result"){
    let data="";req.on("data",x=>data+=x);req.on("end",()=>{res.end();done.resolve(JSON.parse(data));});return;
  }
  if(req.url==="/render-stage/smoke"||req.url==="/render-stage/flat"){
    // In this test the embedding page is the ephemeral loopback origin instead of Tauri.
    const header=res.setHeader.bind(res);
    res.setHeader=(key,value)=>header(key,String(value).replace("frame-ancestors http://tauri.localhost https://tauri.localhost","frame-ancestors "+origin));
    void host.handle(req,res,new URL(req.url,origin)).catch(done.reject);
    return;
  }
  res.writeHead(404).end();
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
const chrome=spawn(join(process.env.ProgramFiles,"Google/Chrome/Application/chrome.exe"),["--headless=new","--no-first-run","--disable-background-networking","--user-data-dir="+dir,"--enable-logging=stderr",origin],{windowsHide:true});
const consoleErrors=[];
chrome.stderr.on("data",b=>{if(alphaOnly&&/CONSOLE.*(?:Uncaught|ERROR|Shader Error)/i.test(String(b)))consoleErrors.push(String(b).slice(0,300));if(String(b).includes("CONSOLE")) console.error(String(b).slice(0,500));});
chrome.on("error",done.reject);
const timer=setTimeout(()=>done.reject(Error("Browser timeout")),90000);
try {
  const result=await done.promise;
  console.log(result);
  if(alphaOnly){assert.equal(result.clearAlpha,0,result.failure);assert.equal(result.frames,24);assert.deepEqual(consoleErrors,[]);}
  else if(annotationsOnly)assert.equal(result.annotations,true,result.failure);
  else {
  assert.ok(result.bright>1000 && result.bytes>1000);
  assert.match(result.errors[0],/0:2/);
  assert.match(result.errors[1],/scene-fault/);
  assert.match(result.errors[2],/webglcontextlost/);
  assert.deepEqual(result.threeSize,[1920,1080,60]);
  assert.deepEqual(result.videoSize,[1920,1080,60]);
  }
} finally {
  clearTimeout(timer);server.close();server.closeAllConnections();
  chrome.kill();
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:300});
}
