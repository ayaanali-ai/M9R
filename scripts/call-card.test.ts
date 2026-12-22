import test from "node:test";
import assert from "node:assert/strict";
import * as cast from "../pill/src/views/call-characters.ts";
const members=["claude","codex","opencode"];

test("8F the window move notification during a drop cannot restore the previous corner",async()=>{
  const {cardDock}=await import("../pill/src/views/call-dock.ts");
  const dock=cardDock("",()=>{},async r=>["monitor",r.drop?3:r.corner]);
  const drop=dock.place(undefined,true);
  const refresh=dock.place();
  await Promise.all([drop,refresh]);
  assert.equal(dock.corner,3);
});

test("8F resize snaps and one-click Compact returns to the saved portrait after reload",async()=>{
  const {cardDock}=await import("../pill/src/views/call-dock.ts");
  let saved="";
  const moves:number[][]=[];
  const open=()=>cardDock(saved,s=>{saved=s;},async r=>{moves.push(r.size);return ["side",r.drop?2:r.corner];});
  const dock=open();
  await dock.place();await dock.resize(-95);await dock.resize(218);
  await dock.place(undefined,true);
  assert.equal(dock.corner,2);
  await dock.toggle();
  const next=open();assert.ok(next.compact);assert.equal(next.corner,2);
  await next.toggle();
  assert.deepEqual(moves,[[272,470],[188,320],[412,708],[412,708],[377,138],[412,708]]);
});

test("8F Focus follows playback until pinned and Compact keeps the same cast, pin and size",()=>{
  const view=cast.portraits(members);
  assert.equal(view.focus(),"claude");
  view.speaking("codex");assert.equal(view.focus(),"codex");
  view.pin("claude");view.speaking("opencode");
  assert.equal(view.focus(),"claude");
  const slots=view.slots(272,470,false);
  assert.deepEqual(slots.map(p=>p.crop),[false,true,true]);
  assert.ok(slots[1]!.x+slots[1]!.w<=slots[2]!.x);
  const compact=view.slots(377,138,true);
  assert.ok(compact.every(p=>p.crop&&p.y+p.h<76));
  assert.equal(view.focus(),"claude");
  view.pin("claude");assert.equal(view.focus(),"opencode");
  view.speaking("you");assert.equal(view.focus(),"opencode");
  assert.deepEqual(members,["claude","codex","opencode"]);
});

test("8F portrait feet and peer buttons clear the fixed control capsule at all three sizes",()=>{
  for(const [w,h] of [[188,320],[272,470],[412,708]] as const){
    const view=cast.portraits(members);
    for(const focus of members){
      view.speaking(focus);
      const slots=view.slots(w,h,false);
      const hero=slots.find(p=>!p.crop)!;
      assert.equal(slots.length,3);
      assert.equal(slots[members.indexOf(focus)],hero);
      assert.ok(hero.y>52&&hero.y+hero.h*.95<=h-71,"leave 6px above the controls for idle breathing");
      for(const p of slots)assert.ok(p.x>=0&&p.x+p.w<=w&&p.y+p.h<=h);
      assert.ok(slots.filter(p=>p.crop).every(p=>p.y+p.h<=hero.y&&p.x+p.w<w-66));
    }
  }
});
