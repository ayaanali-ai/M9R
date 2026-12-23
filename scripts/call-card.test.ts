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
  const slots=view.slots(378,340,false);
  assert.deepEqual(slots.map(p=>p.crop),[false,false,false]);
  assert.ok(slots[1]!.x+slots[1]!.w<=slots[2]!.x);
  const compact=view.slots(377,138,true);
  assert.ok(compact.every(p=>p.crop&&p.y+p.h<76));
  assert.equal(view.focus(),"claude");
  view.pin("claude");assert.equal(view.focus(),"opencode");
  view.speaking("you");assert.equal(view.focus(),"opencode");
  assert.deepEqual(members,["claude","codex","opencode"]);
});

test("8I polish three live portraits clear the controls at every size even while pinned",async()=>{
  const {cardDock}=await import("../pill/src/views/call-dock.ts");
  const view=cast.portraits(members),sizes:number[][]=[];
  const dock=cardDock("",()=>{},async r=>{sizes.push(r.size);return ["monitor",r.corner];},members.length);
  view.pin("codex");
  for(const speaker of members){
    view.speaking(speaker);await dock.resize();
    const [w,h]=sizes.at(-1)!;
    const slots=view.slots(w!,h!,false);
    assert.equal(slots.length,3);
    assert.ok(slots.every((s,i)=>!s.crop&&s.w>=92&&s.h>=117&&s.x>=0&&s.x+s.w<=w!&&
      s.y>=48&&s.y+s.h+43<=h!-70&&(!i||slots[i-1]!.x+slots[i-1]!.w<s.x)));
  }
  assert.equal(new Set(sizes.map(s=>s[0])).size,3);
});

test("8F solo portrait feet clear the fixed control capsule at all three sizes",()=>{
  for(const [w,h] of [[188,320],[272,470],[412,708]] as const){
    for(const focus of members){
      const view=cast.portraits([focus]);
      view.speaking(focus);
      const slots=view.slots(w,h,false);
      const hero=slots.find(p=>!p.crop)!;
      assert.equal(slots.length,1);
      assert.equal(slots[0],hero);
      assert.ok(hero.y>52&&hero.y+hero.h*.95<=h-71,"leave 6px above the controls for idle breathing");
      for(const p of slots)assert.ok(p.x>=0&&p.x+p.w<=w&&p.y+p.h<=h);
    }
  }
});
