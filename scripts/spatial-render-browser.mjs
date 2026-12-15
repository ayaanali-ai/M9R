// Explicit local smoke only. No installed broker, user browser profile, screenshots or saved media.
import { buildSync } from "esbuild";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createRenderHost } from "../src/lib/native/render-host.ts";

const bundle = options=>buildSync({...options,platform:"browser",format:"iife",target:"chrome110",bundle:true,minify:true,write:false}).outputFiles[0].contents;
globalThis.__renderWorker=Buffer.from(bundle({entryPoints:["pill/src/render/worker.ts"]})).toString("base64");
const page=bundle({stdin:{resolveDir:process.cwd(),contents:`
import {openStage} from "./pill/src/render/client";
import {exportVideo} from "./pill/src/render/export";
import {contactSheet} from "./pill/src/render/contact";
async function test(){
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
  return {bytes,bright,errors,videoSize};
}
test().catch(e=>({failure:String(e)})).then(out=>fetch("/result",{method:"POST",body:JSON.stringify(out)}));` }});
const dir=await mkdtemp(join(tmpdir(),"m9r-smoke-"));
const host=createRenderHost(dir);
const done=Promise.withResolvers();
const server=createServer((req,res)=>{
  if(req.url==="/"){res.setHeader("content-type","text/html");res.end('<body><script src="/test.js"></script>');return;}
  if(req.url==="/test.js"){res.setHeader("content-type","application/javascript");res.end(page);return;}
  if(req.url==="/result"){
    let data="";req.on("data",x=>data+=x);req.on("end",()=>{res.end();done.resolve(JSON.parse(data));});return;
  }
  if(req.url==="/render-stage/smoke"){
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
chrome.stderr.on("data",b=>{if(String(b).includes("CONSOLE")) console.error(String(b).slice(0,500));});
chrome.on("error",done.reject);
const timer=setTimeout(()=>done.reject(Error("Browser timeout")),90000);
try {
  const result=await done.promise;
  console.log(result);
  assert.ok(result.bright>1000 && result.bytes>1000);
  assert.match(result.errors[0],/0:2/);
  assert.match(result.errors[1],/scene-fault/);
  assert.match(result.errors[2],/webglcontextlost/);
  assert.deepEqual(result.videoSize,[1920,1080,60]);
} finally {
  clearTimeout(timer);server.close();server.closeAllConnections();
  chrome.kill();
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:300});
}
