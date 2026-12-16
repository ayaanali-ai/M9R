import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { renderFields, update, shot, control, type Session, type Job, type RenderInput } from "./render-contract";
const sessionId=renderFields.sessionId;
export type Preview = { image: string; commit: (ok: boolean) => void };

export function renderStore(root: string, preview: (job: Job) => Promise<Preview>) {
  const path = (id: string) => join(root, sessionId.parse(id), "session.json");
  async function load(id: string): Promise<Session> {
    return JSON.parse(await readFile(path(id), "utf8"));
  }
  async function list() {
    await mkdir(root, {recursive:true});
    const rows = [];
    for (const id of await readdir(root)) {
      try {
        const {prompt,thumbnail,updated,mode} = await load(id);
        rows.push({sessionId:id,prompt,thumbnail,updated,mode});
      } catch { /* incomplete or unrelated directory */ }
    }
    return rows.sort((a,b) => b.updated-a.updated);
  }
  const pending = new Map<string, Promise<unknown>>();
  async function apply(v: RenderInput, agent: string) {
    const id = v.sessionId;
    if ("control" in v) {
      const saved=await load(id);
      const job=await preview({session:{...saved,mode:"desktop"},control:v.control});
      job.commit(true);
      return "";
    }
    if ("times" in v) {
      const p = await preview({session:await load(id), times:v.times});
      p.commit(false);
      return p.image;
    }
    const {slot,code,...options} = v;
    const base: Session = await load(id).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return { sessionId:id, scene:"", shader:"", timeline:"", mode:v.dimension==="3d" ? "desktop" as const : "reel" as const, duration:6, bpm:120,
        seed:1, authors:{}, updated:0, thumbnail:"" };
    });
    const session = { ...base, ...options, [slot]:code, updated:Date.now(), authors:{...base.authors,[slot]:agent} };
    const dir = join(root,id);
    await mkdir(join(dir,"assets"),{recursive:true});
    const staged = await preview({session,editing:slot});
    const temp = join(dir, randomUUID()+".tmp");
    try {
      session.thumbnail = staged.image;
      await writeFile(temp,JSON.stringify(session),{flag:"wx"});
      await rename(temp,path(id));
      staged.commit(true);
    } catch (e) {
      staged.commit(false);
      await rm(temp,{force:true}).catch(()=>undefined);
      throw e;
    }
    return "";
  }
  async function run(input: unknown, agent: string) {
    const v = z.union([update,shot,control]).parse(input);
    const id = v.sessionId;
    const next = (pending.get(id) ?? Promise.resolve()).catch(()=>undefined).then(()=>apply(v,agent));
    pending.set(id,next);
    try { return await next; } finally { if (pending.get(id) === next) pending.delete(id); }
  }
  return {run,list,load};
}
