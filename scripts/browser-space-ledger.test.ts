import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createBrowserSpaceLedger } from "../src/lib/native/browser-space-ledger";

test("full ledger recovers a confirmed closed window even while the stage remains registered",async()=>{
  const parent=resolve(".test-tmp");mkdirSync(parent,{recursive:true});
  const root=mkdtempSync(join(parent,"space-full-"));
  try {
    const names=new Set(Array.from({length:70},(_,i)=>"stage"+i));
    const ledger=createBrowserSpaceLedger(root,()=>names);
    const entry=(i:number)=>({spaceId:"space-stage"+i,stageName:"stage"+i,browser:"chrome" as const,pid:42,windowId:String(100+i)});
    for(let i=0;i<64;i++)ledger.bind(entry(i));
    await ledger.bindVerified(entry(64),async r=>r.windowId==="103");
    const reopened=createBrowserSpaceLedger(root,()=>names);
    assert.equal(reopened.list().length,64);
    assert.equal(reopened.get(entry(3).spaceId),undefined);
    assert.equal(reopened.get(entry(64).spaceId)?.windowId,"164");
    await assert.rejects(reopened.bindVerified(entry(65),async()=>false),/ledger is full/);
    await assert.rejects(reopened.bindVerified(entry(65),async r=>{
      if(r.windowId!=="104")return false;
      reopened.bind({...entry(4),windowId:"777"});
      return true;
    }),/ledger is full/);
    assert.equal(reopened.get(entry(4).spaceId)?.windowId,"777");
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("browser spaces persist the exact owner-profile window identity", () => {
  const parent = resolve(".test-tmp"); mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "m9r-space-"));
  try {
    const first = createBrowserSpaceLedger(root);
    const bound = first.bind({ spaceId: "space-codex", stageName: "preview-agent-a123456789abcdef01234567", browser: "chrome", pid: 42, windowId: "0x123" });
    assert.equal(bound.windowId, "0x123");
    assert.deepEqual(createBrowserSpaceLedger(root).get("space-codex"), bound);
    first.remove("space-codex");
    assert.equal(createBrowserSpaceLedger(root).get("space-codex"), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("browser spaces reject malformed identities instead of guessing", () => {
  const parent = resolve(".test-tmp"); mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "m9r-space-invalid-"));
  try {
    const ledger = createBrowserSpaceLedger(root);
    assert.throws(() => ledger.bind({ spaceId: "../escape", stageName: "stage", browser: "chrome", pid: 42, windowId: "0x123" }), /space id/i);
    assert.throws(() => ledger.bind({ spaceId: "space", stageName: "stage", browser: "chrome", pid: 0, windowId: "0x123" }), /PID/i);
    assert.throws(() => ledger.bind({ spaceId: "space", stageName: "stage", browser: "chrome", pid: 42, windowId: "0" }), /window identity/i);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("full browser ledger reclaims only stages absent from the live inventory", () => {
  const parent = resolve(".test-tmp"); mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "ledger-"));
  try {
    const ledger = createBrowserSpaceLedger(root, () => new Set(["stage0"]));
    const bind = (i: number) => ledger.bind({ spaceId: "space-stage"+i, stageName: "stage"+i, browser: "chrome", pid: 42, windowId: "456" });
    for (let i = 0; i <= 64; i++) bind(i);
    const reopened = createBrowserSpaceLedger(root);
    assert.equal(reopened.get("space-stage0")?.windowId, "456");
    assert.equal(reopened.get("space-stage64")?.windowId, "456");
    assert.equal(reopened.list().length, 64);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
