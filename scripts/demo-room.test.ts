import {Foreground} from "../src/lib/native/live-foreground";
test("board revisions include a dozen live text boxes",()=>{
  const f=new Foreground();
  const marks=Array.from({length:14},(_,i)=>({id:String(i),text:"PAPER"+i,x:10,y:20,agent:"codex",expiresAt:999}));
  const view=JSON.parse(f.header(marks).split("data) ")[1]);
  assert.equal(view.at(-1).annotations.length,12);
  assert.equal(view.at(-1).annotations.at(-1).text,"PAPER13");
  assert.ok(JSON.parse(f.header([]).split("data) ")[1]).at(-1).worldVersion>view.at(-1).worldVersion);
});
import {workspaceAnnotations,spatialSchema} from "../src/lib/native/workspace-annotations";
test("safe right zone, uniform brand ink and two-minute lifetime",()=>{
  const ui=workspaceAnnotations(()=>1,()=>{},s=>s);
  ui.spatial("codex",spatialSchema.parse({action:"write",text:"paper",x:0,y:0,zone:"right",fontSize:48}),"x",[1,2,3]);
  const [cue]=ui.current();
  assert.ok(cue.x!>=960 && cue.y!>=129);
  assert.deepEqual([cue.fontSize,cue.color,cue.expiresAt],[19,"rgb(1,2,3)",120001]);
});
import test from "node:test";
import assert from "node:assert/strict";
import { CODEX_WEB_PREFACE } from "../src/lib/native/web-live-sessions";
test("Codex discovers desktop render tools before app launch",()=>{
  for(const name of ["render_control","render_snapshot","render","overlay"]) assert.ok(CODEX_WEB_PREFACE.includes("m9r_spatial_"+name),name);
});
