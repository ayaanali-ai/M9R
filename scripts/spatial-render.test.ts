import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderStore } from "../src/lib/native/render-store";
import { contactSheet } from "../pill/src/render/contact";

test("concurrent scene/shader commits preserve other slots and a failed revision never replaces shelf or live frame", async () => {
  const root = await mkdtemp(join(tmpdir(), "render-"));
  const live: string[] = [];
  const editing: string[] = [];
  const store = renderStore(root, async job => {
    if (job.editing) editing.push(job.editing+":"+job.session.authors[job.editing]);
    if (job.session.shader === "broken") throw Error("ERROR: 0:7: syntax");
    return { image: "data:image/jpeg;base64,QQ==", commit: () => live.push(job.session.shader) };
  });
  try {
    const sessionId = "loop";
    await Promise.all([store.run({sessionId,slot:"scene",dimension:"2d",code:"scene one",prompt:"Orbit"}, "codex"),
      store.run({sessionId,slot:"shader",code:"shader two"}, "claude")]);
    await store.run({sessionId,slot:"timeline",code:"beat"}, "opencode");
    await assert.rejects(store.run({sessionId,slot:"shader",code:"broken"}, "claude"), /0:7/);
    const reopened = renderStore(root, async () => {throw Error("unexpected render");});
    const saved = await reopened.load(sessionId);
    assert.equal(saved.dimension, "2d");
    assert.deepEqual(saved.authors, {scene:"codex",shader:"claude",timeline:"opencode"});
    assert.deepEqual([saved.scene,saved.shader,saved.timeline,saved.prompt], ["scene one","shader two","beat","Orbit"]);
    assert.equal((await reopened.list())[0].thumbnail, "data:image/jpeg;base64,QQ==");
    assert.deepEqual(editing,["scene:codex","shader:claude","timeline:opencode","shader:claude"]);
    assert.deepEqual(live, ["","shader two","shader two"]);
    await assert.rejects(store.run({sessionId:"../escape",slot:"shader",code:"x"}, "claude"));
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("video playhead seeks to frame boundaries and labels time consistently", async ()=>{
  const {clock,seek}=await import("../pill/src/render/playhead");
  assert.equal(clock(6),"00:06.0");
  assert.equal(clock(60),"01:00.0");
  assert.equal(seek(1.008,6),1);
  assert.equal(seek(6,6),359/60);
  assert.equal(seek(-1,6),0);
});

test("contact sheet steps exact requested times in row order, releasing each frame", async () => {
  const drawn: number[][] = [], closed: number[] = [];
  const times = [0,.5,1,2,3,4];
  await contactSheet(times, async t => ({t,close:()=>closed.push(t)}), (f,x,y)=>drawn.push([f.t,x,y]));
  assert.deepEqual(drawn, [[0,0,0],[.5,1,0],[1,2,0],[2,0,1],[3,1,1],[4,2,1]]);
  assert.deepEqual(closed,times);
});
test("desktop show, switch and hide leave saved slots intact",async()=>{
  const root=await mkdtemp(join(tmpdir(),"render-layer-"));
  const history:string[]=[];
  const store=renderStore(root,async job=>({image:"data:image/jpeg;base64,QQ==",
    commit:()=>history.push([job.session.sessionId,job.session.mode,job.control].join("/"))}));
  try{
    for(const sessionId of ["one","two"])await store.run({sessionId,mode:"desktop",slot:"scene",code:"demo"},"claude");
    for(const [sessionId,control] of [["one","show"],["two","switch"],["two","hide"]])
      await store.run({sessionId,control},"codex");
    assert.deepEqual(history.slice(-3),["one/desktop/show","two/desktop/switch","two/desktop/hide"]);
    assert.equal((await store.load("two")).scene,"demo");
  }finally{await rm(root,{recursive:true,force:true});}
});
