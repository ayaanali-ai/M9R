import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve, extname } from "node:path";
import { homedir } from "node:os";
import type { Job } from "./render-contract";
import { renderStore, type Preview } from "./render-store";

declare const __renderWorker: string;

// No user code in the document. The opaque frame forwards a private channel to a
// disposable worker, whose blob inherits the frame's network-denying CSP.
function stage(res: ServerResponse) {
  if (typeof __renderWorker !== "string") throw Error("Render payload unavailable in this broker");
  const nonce = randomUUID();
  res.setHeader("Content-Type","text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors http://tauri.localhost https://tauri.localhost; worker-src blob:; script-src 'nonce-"+nonce+"' 'unsafe-eval'; connect-src 'none'; base-uri 'none'");
  res.end(`<!doctype html><script nonce="${nonce}">
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob("${__renderWorker}"), c=>c.charCodeAt(0))],{type:"text/javascript"}));
  const worker = new Worker(url);
  onmessage = e => {
    if(e.source!==parent || !e.ports[0]) return;
    const port=e.ports[0];
    worker.onerror=err=>port.postMessage({error:err.message+" at "+err.lineno+":"+err.colno});
    worker.postMessage({},[port]);
    onmessage=null;
  };
  </script>`);
}

async function bytes(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    if ((total += chunk.length) > limit) throw Error("Payload too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createRenderHost(root: string) {
  const token = randomUUID();
  const queue = new Map<string, { job:Job; sent:boolean; done:ReturnType<typeof Promise.withResolvers<Preview>> }>();
  let wake: (()=>void) | undefined;
  async function preview(job: Job) {
    if (queue.size >= 12) throw Error("Render queue full");
    const id = randomUUID(), done = Promise.withResolvers<Preview>();
    queue.set(id,{job,sent:false,done});
    wake?.();
    const timer = setTimeout(()=>done.reject(Error("Render host timeout. Last scene retained.")),11000);
    try { return await done.promise; }
    finally { clearTimeout(timer); queue.delete(id); }
  }
  const store = renderStore(root, preview);
  async function handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    const key = url.pathname.slice("/render-stage/".length);
    const origin = req.headers.origin;
    if (req.method === "GET" && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(key)) return stage(res);
    if (!origin || !["http://tauri.localhost","https://tauri.localhost"].includes(origin)) { res.writeHead(403).end(); return; }
    res.setHeader("Access-Control-Allow-Origin",origin);
    res.setHeader("Access-Control-Allow-Headers","authorization,content-type");
    res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
    res.setHeader("Cache-Control","no-store");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    if (req.headers.authorization !== "Bearer "+token) { res.writeHead(403).end(); return; }
    const json = (value: unknown) => { res.setHeader("Content-Type","application/json"); res.end(JSON.stringify(value)); };
    if (key === "ui/next") {
      const next = () => [...queue].find(([,v])=>!v.sent);
      if (!next()) await new Promise<void>(finish=>{
        wake?.();
        const release = () => { clearTimeout(timer); if (wake === release) wake=undefined; finish(); };
        const timer = setTimeout(release,15000);
        wake = release;
        res.once("close",release);
      });
      const row = next();
      if (!row || res.destroyed) return json(null);
      row[1].sent=true;
      return json({id:row[0], ...row[1].job});
    }
    if (key === "ui/result" && req.method==="POST") {
      const {id,image,error} = JSON.parse((await bytes(req,2000000)).toString());
      const row = queue.get(id);
      if (!row) return json(false);
      if(row.job.control==="hide" && !error){row.done.resolve({image:"",commit:json});return;}
      if (typeof error === "string" || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(image)) {
        row.done.reject(Error(String(error ?? "Invalid frame").slice(0,8000)));
        return json(false);
      }
      row.done.resolve({image,commit:json});
      return;
    }
    if (key==="ui/list") return json(await store.list());
    const id = url.searchParams.get("id") ?? "";
    if (key==="ui/open" && req.method==="POST") {
      const p = await preview({session:await store.load(id), export:url.searchParams.has("export")});
      p.commit(true);
      return json(true);
    }
    if (key==="ui/assets") {
      const name=url.searchParams.get("name") ?? "";
      const session = await store.load(id);
      const path=resolve(root,id,"assets",name);
      if (!session.assets?.includes(name) || !/^[\w-]+\.(png|jpe?g|webp|mp3|wav)$/i.test(name)
        || await realpath(path)!==path || (await stat(path)).size>12000000) throw Error("Unavailable asset");
      const mime: Record<string,string> = {png:"image/png",jpeg:"image/jpeg",jpg:"image/jpeg",webp:"image/webp",mp3:"audio/mpeg",wav:"audio/wav"};
      res.setHeader("Content-Type",mime[extname(name).slice(1).toLowerCase()]);
      res.end(await readFile(path));
      return;
    }
    if (key==="ui/mp4" && req.method==="POST") {
      await store.load(id);
      const data = await bytes(req,96000000);
      if (data.toString("ascii",4,8)!=="ftyp") throw Error("Invalid MP4");
      const dir=join(homedir(),"Videos","M9R");
      await mkdir(dir,{recursive:true});
      const path=join(dir,id+"-"+Date.now()+".mp4");
      await writeFile(path,data,{flag:"wx"});
      return json(path);
    }
    res.writeHead(404).end();
  }
  return {token,handle,run:store.run};
}
