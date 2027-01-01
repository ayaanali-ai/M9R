import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { computerUseActionWireSchema, registerComputerUseTools } from "../src/lib/native/computer-use-mcp";
import { createLocalStore } from "../src/lib/native/local-store";
import { buildNumberedList, createWindowNumbering, isNumberedRef } from "../src/lib/native/observation-numbered-list";
import type { WebBrokerClient } from "../src/lib/native/web-broker-client";
import type { StageTimingEvent } from "../src/lib/native/inbox-core";

// Section 6-4A. The real computer-use MCP handlers run against a fake native broker that answers the way T804-T806's broker did.
type Json = Record<string, unknown>;
type Reply = { structuredContent: Json; content: Array<{ type: string; text?: string }>; isError?: boolean };
const appWindowHandle = "10c9f8a7-b654-4321-89ab-000000000001";
const PNG = "data:image/png;base64,eA==";

async function harness(state: { chrome?:Json; browserWindow?:boolean; elements: Json[]; postStatus?: "complete" | "partial"; postImage?: boolean; outcome?: Json; missingDispatch?: boolean; capture?: Json; batch?: Json; lockWaitMs?: number; onAction?: (action: Json, root: string) => void }) {
  const temp = resolve(".test-tmp"); mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, "execution-accuracy-"));
  const store = createLocalStore(root, { lockWaitMs: state.lockWaitMs });
  const token = (await store.issueIdentity("codex", "codex", "execution-accuracy")).token;
  const identity = store.verifyIdentity(token)!;
  const handlers = new Map<string, (input: Json) => Promise<Reply>>();
  const sent: Json[] = [];
  const timings: StageTimingEvent[] = [];
  let generation = 0;
  const structure = (status: string) => { generation += 1; return { status, chrome:state.chrome, browserWindow:state.browserWindow, selectedTabRef:state.browserWindow?"b".repeat(24):undefined, appName: "fixture", windowRef: "fixture-window", capturedAt: new Date().toISOString(),
    screenRect: { x: 0, y: 0, width: 800, height: 600 }, elements: state.elements.map((element) => ({ ...element, ref: `${String(element.ref)}-g${generation}` })) }; };
  const web = {
    prepareTaskStage: async () => ({ ok: true }),
    async taskStageAction(_token: string, _task: string, input: unknown) {
      const action = input as Json;
      sent.push(action);
      if (action.kind === "read_structure") return { ok: true, result: structure("complete") };
      if(action.kind==="capture")return {ok:true,result:{capture:{dataUrl:PNG,width:800,height:600,capturedAt:new Date().toISOString(),structure:structure("complete")}}};
      state.onAction?.(action, root);
      const status = state.postStatus ?? "complete";
      const pixels = state.postImage ?? status === "partial";
      return { ok: true, result: { capture: state.capture ?? { dataUrl: pixels ? PNG : "", width: pixels ? 800 : 0, height: pixels ? 600 : 0, capturedAt: new Date().toISOString(), structure: structure(status) },
        outcome: state.outcome ?? { status: "unverified" }, ...(!state.missingDispatch && { operationReceipt: { status: "applied" }, actionExecuted: true }), ...(state.batch ? { batchOutcome: state.batch } : {}) } };
    },
  };
  registerComputerUseTools({ registerTool(name: string, _d: unknown, handler: (input: Json) => Promise<Reply>) { handlers.set(name, handler); } } as never,
    { numberedObservations: true, store, web: web as unknown as WebBrokerClient, requireIdentity: async () => identity, identityToken: async () => token,
      resolveTaskId: () => "T1", recordStageTiming: (_id, event) => { timings.push(event); return true; } });
  const call = async (name: string, input: Json) => handlers.get(name)!(input);
  const observe = async () => { const reply = (await call("m9r_computer_observe", { target: "app-window", appWindowHandle, mode: "owner-preview" })).structuredContent;
    const target = reply.target as { targetId: string; revision: string };
    return { ...target, tree: String((reply.observation as Json).numberedTree).split("\n") }; };
  const act = (action: Json) => call("m9r_computer_action", { action });
  return { sent, timings, observe, act, call, close: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}
const numberOf = (tree: string[], pattern: RegExp) => { const line = tree.find((item) => pattern.test(item)); assert.ok(line, `${pattern} in ${tree.join(" | ")}`); return line.split(".")[0]!; };
const result = (reply: Reply) => reply.structuredContent.result as Json & { error?: { code: string; message: string }; observation?: { revision: string } };
const field = (over: Json = {}): Json => ({ ref: "uia:field", stableIdentity: "a".repeat(64), label: "File name:", role: "Edit", enabled: true, actions: ["set_value"], canReplaceValue: true, depth: 2, rect: { x: 10, y: 10, width: 300, height: 24 }, ...over });
const list: Json = { ref: "uia:list", stableIdentity: "b".repeat(64), label: "Items View", role: "List", enabled: true, actions: ["scroll"], depth: 2, rect: { x: 10, y: 50, width: 300, height: 400 },
  scroll: { horizontal: { scrollable: false, percent: null, viewSize: null }, vertical: { scrollable: true, percent: 0, viewSize: 40 } } };
const button = (label: string, id: string): Json => ({ ref: `uia:${label}`, stableIdentity: id.repeat(64), label, role: "Button", enabled: true, actions: ["invoke"], depth: 2, rect: { x: 10, y: 100, width: 40, height: 24 } });

test("T1125 Chrome DOM links survive numbered MCP observation without images",async()=>{
  const chrome={controls:[{role:"hyperlink",label:"Live music",value:"https://www.youtube.com/watch?v=1"}]};
  const f=await harness({chrome,browserWindow:true,elements:[]});
  try{
    const r=await f.call("m9r_computer_observe",{target:"app-window",appWindowHandle});
    assert.deepEqual(((r.structuredContent.observation as Json).structure as Json).chrome,chrome);
    assert.equal(r.content.some(c=>c.type==="image"),false);
  }finally{f.close();}
});

test("T1124 navigate with missing omnibox uses one broker batch on a browser only",async()=>{
  for(const browserWindow of [true,false]){
    const f=await harness({browserWindow,elements:[field({label:"Search"}),list,button("Back","3"),button("Home","4")]});
    try{
      const seen=await f.observe();
      const url="https://www.youtube.com/";
      const input={kind:"navigate",url,operationId:"t1124",targetId:seen.targetId,targetRevision:seen.revision};
      const response=result(await f.act(input));
      if(browserWindow){
        assert.equal(response.dispatchStatus,"dispatched",JSON.stringify(response.error));
        await f.act(input);
      }
      assert.deepEqual(f.sent.filter(a=>a.kind!=="read_structure" && a.kind!=="capture").map(a=>[a.kind,a.browserNavigate,a.text]),
        browserWindow?[["type_then_enter",true,url]]:[]);
    }finally{f.close();}
  }
});

test("ambiguous modifier sequences and activation shortcuts never dispatch",async()=>{
  for(const keys of [["Control","T","W"],["Control","Ctrl","T"],["Ctrl","Enter"],["Alt","Shift"]]){
    const f=await harness({elements:[field()]});
    try{
      const seen=await f.observe();
      await f.act({kind:"keys",keys,operationId:"invalid",targetId:seen.targetId,targetRevision:seen.revision});
      assert.equal(f.sent.some(s=>["press_keys","hotkey","press_key"].includes(String(s.kind))),false);
    }finally{f.close();}
  }
});

test("split keyboard modifiers produce one chord, never unrelated keypresses",async()=>{
  for(const [keys,expected] of [[["Ctrl","T"],[["Control","T"]]],[["Control","Shift","p"],[["Control","Shift","p"]]],[["Ctrl+A","Delete"],[["Control","A"],["Delete"]]]] as const){
    const f=await harness({elements:[field()]});
    try{
      const seen=await f.observe();
      await f.act({kind:"keys",keys,operationId:"chord",targetId:seen.targetId,targetRevision:seen.revision});
      assert.deepEqual(f.sent.find(s=>s.kind==="press_keys")?.keys,expected);
    }finally{f.close();}
  }
});

test("partial browser tree after a new tab shortcut supplies current visual evidence even with a toolbar",async()=>{
  for(const postImage of [true,false]){
    const f=await harness({browserWindow:true,elements:[button("Back","3")],postStatus:"partial",postImage});
    try{
      const seen=await f.observe();
      const reply=await f.act({kind:"key",key:"t",modifiers:["Control"],operationId:"tab",targetId:seen.targetId,targetRevision:seen.revision});
      assert.equal(result(reply).dispatchStatus,"dispatched");
      assert.deepEqual(f.sent.find(s=>s.kind==="hotkey")?.keys,["Control","t"]);
      assert.equal(reply.content.filter(c=>c.type==="image").length,1);
    }finally{f.close();}
  }
});

test("T1131 dense non-CDP browser observe includes pixels, subsequent actions do not",async()=>{
  const f=await harness({browserWindow:true,elements:[field(),list,button("Back","3"),button("Home","4")],postImage:true});
  try{
    const seen=await f.call("m9r_computer_observe",{target:"app-window",appWindowHandle});
    assert.equal(seen.content.filter(c=>c.type==="image").length,1);
    assert.equal(((seen.structuredContent.observation as Json).structure as Json).selectedTabRef,"b".repeat(24));
    const {targetId,revision}=seen.structuredContent.target as Json;
    const reply=await f.act({kind:"key",key:"Escape",operationId:"esc",targetId,targetRevision:revision});
    assert.equal(result(reply).dispatchStatus,"dispatched");
    assert.equal(reply.content.filter(c=>c.type==="image").length,0);
  }finally{f.close();}
});

test("T1119 browser viewport scroll accepts pixel distance without a screenshot",async()=>{
  const f=await harness({elements:[{...list,role:"Document",actions:[],scroll:undefined}]});
  try{
    const seen=await f.observe();
    const reply=await f.act({kind:"scroll",unit:"pixel",deltaX:0,deltaY:480,operationId:"wheel",targetId:seen.targetId,targetRevision:seen.revision});
    assert.equal(result(reply).dispatchStatus,"dispatched",JSON.stringify(result(reply).error));
    assert.equal(f.sent.at(-1)?.kind,"scroll_delta");
  }finally{f.close();}
});

test("Error A: a dispatched edit whose truncated post-action read carries pixels and a scrollable control still returns a fresh observation", async () => {
  const f = await harness({ elements: [field(), list], postStatus: "partial" });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "text", mode: "replace", text: "m9r-live-test01.txt", operationId: "error-a", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision } });
    assert.equal(result(reply).error, undefined, JSON.stringify(result(reply)));
    assert.equal(result(reply).dispatchStatus, "dispatched");
    assert.ok(result(reply).observation?.revision, "the next action has a fresh revision to bind to");
    const capabilities = (reply.structuredContent.target as { capabilities: string[] }).capabilities;
    assert.equal(new Set(capabilities).size, capabilities.length);
  } finally { f.close(); }
});

test("a successful action whose window has a complete tree returns zero images: element click, key, point click, and text plus Enter", async () => {
  const popup = { popupCaptureStatus: "complete", ownedPopups: [{ popupRef: "suggestions", dataUrl: PNG, width: 80, height: 60 }] };
  const elements = [field(), button("Two", "2")];
  const complete = (extra: Json = {}): Json => ({ dataUrl: PNG, width: 800, height: 600, capturedAt: new Date().toISOString(), captureId: "00000000-0000-4000-8000-000000000001",
    structure: { status: "complete", appName: "fixture", windowRef: "fixture-window", capturedAt: new Date().toISOString(), elements }, ...extra });
  const images = (reply: Reply) => reply.content.filter((block) => block.type === "image").length;
  const state: Parameters<typeof harness>[0] = { elements, capture: complete() };
  const f = await harness(state);
  try {
    const seen = await f.observe();
    let revision = seen.revision; let step = 0;
    const act = async (action: Json) => {
      const reply = await f.act({ ...action, operationId: `images-${++step}`, targetId: seen.targetId, targetRevision: revision });
      assert.equal(result(reply).dispatchStatus, "dispatched", JSON.stringify(result(reply).error));
      assert.equal(result(reply).error, undefined);
      revision = result(reply).observation!.revision;
      return reply;
    };
    assert.equal(images(await act({ kind: "click", locator: { kind: "element", ref: numberOf(seen.tree, /\] Two$/), snapshotId: revision } })), 0, "element click");
    assert.equal(images(await act({ kind: "key", key: "Escape" })), 0, "key");
    assert.equal(images(await act({ kind: "key", key: "Escape", includeScreenshot: true })), 1, "an explicit request is honored");
    assert.equal(images(await act({ kind: "click", locator: { kind: "point", x: 20, y: 20, coordinateSpace: "target-local" } })), 0, "point click");
    state.capture = { ...complete(), structure: { ...(complete().structure as Json), status: "partial" } };
    assert.equal(images(await act({ kind: "key", key: "Down" })), 0, "a usable partial tree does not need pixels");
    state.capture = complete(popup);
    assert.equal(images(await act({ kind: "key", key: "Down" })), 2, "a popup has no tree of its own, so the window and popup pixels are its only evidence");
    state.capture = complete();
    assert.equal(images(await act({ kind: "text_then_enter", text: "hello", locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: revision } })), 0, "text plus Enter");
  } finally { f.close(); }
});

test("a post-action refresh that really fails names its cause in the tool error and in stage timing instead of vanishing in an empty catch", async () => {
  const f = await harness({ elements: [field()], capture: { dataUrl: PNG, width: 0, height: 0, capturedAt: new Date().toISOString(),
    structure: { status: "partial", capturedAt: new Date().toISOString(), elements: [field()] } } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "key", key: "Escape", operationId: "refresh-fails", targetId: seen.targetId, targetRevision: seen.revision });
    assert.equal(result(reply).error?.code, "post-action-observation-failed");
    assert.match(result(reply).error!.message, /invalid capture dimensions/);
    assert.ok(f.timings.some((event) => event.status === "error" && /invalid capture dimensions/.test(event.detail ?? "")), JSON.stringify(f.timings));
  } finally { f.close(); }
});

test("a database lock that outlasts one write cannot leave a finished computer action's own receipt running", async () => {
  // The computer-use bridge keeps a second receipt for each action, and it blocks the task's result the same way (live T865).
  let competing: DatabaseSync | undefined; let unlocked: Promise<void> | undefined;
  const f = await harness({ elements: [field()], lockWaitMs: 20, onAction: (_action, root) => {
    competing = new DatabaseSync(join(root, "state.db")); competing.exec("BEGIN IMMEDIATE");
    unlocked = new Promise((done) => setTimeout(() => { competing!.exec("ROLLBACK"); done(); }, 300));
  } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "key", key: "Escape", operationId: "locked-receipt", targetId: seen.targetId, targetRevision: seen.revision });
    await unlocked;
    assert.equal(result(reply).dispatchStatus, "dispatched", JSON.stringify(result(reply).error));
    const saved = competing!.prepare("SELECT json_extract(value,'$.state') AS state FROM operation_receipts WHERE kind='computerOperations'").all();
    assert.deepEqual(saved.map(row => row.state), ["applied"]);
  } finally { await unlocked; competing?.close(); f.close(); }
});

test("an exact native read-back cannot verify an edit with unknown dispatch", async () => {
  const f = await harness({ elements: [field(), list, button("Save","3")], missingDispatch: true, outcome: { status: "confirmed", valueConfirmed: true } });
  try {
    const seen = await f.observe();
    const reply = result(await f.act({ kind: "text", mode: "replace", text: "draft.txt", operationId: "lost-receipt", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision } }));
    assert.equal(reply.dispatchStatus, "unknown");
    assert.ok(reply.observation);
    assert.deepEqual(reply.deliveryReceipt, { delivery: "uncertain", verification: "unverified", retry: "same-operation-id" });
    assert.equal(reply.effectStatus, "unknown");
  } finally { f.close(); }
});

test("a set-value the native host read back as exact is reported verified, not unverified", async () => {
  const f = await harness({ elements: [field()], outcome: { status: "confirmed", valueConfirmed: true } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "text", mode: "replace", text: "m9r-live-test01.txt", operationId: "confirmed", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision } });
    assert.equal(result(reply).effectStatus, "verified");
    assert.equal((result(reply).deliveryReceipt as Json).verification, "verified");
  } finally { f.close(); }
});

test("field contents reach the numbered list, a changed value is reported as a change, and a password never leaks", async () => {
  const name = field(); const secret = field({ ref: "uia:pw", stableIdentity: "c".repeat(64), label: "Password", valueRedacted: true, value: "hunter2" });
  const f = await harness({ elements: [name, secret] });
  try {
    const before = await f.observe();
    assert.ok(before.tree.some((line) => /\[edit\] File name: \(editable\)$/.test(line)), "no value reported means no value shown");
    name.value = "m9r-live-test01.txt";
    const seen = await f.observe();
    assert.ok(seen.tree.some((line) => /\[edit\] File name: "m9r-live-test01\.txt" \(editable\)$/.test(line)), seen.tree.join(" | "));
    assert.ok(seen.tree.some((line) => /\[edit\] Password \(editable, value hidden\)$/.test(line)), seen.tree.join(" | "));
    assert.equal(seen.tree.join("\n").includes("hunter2"), false);
  } finally { f.close(); }
});

test("numbered list: values are bounded to one quoted line, and an empty field is shown as empty", () => {
  const { text } = buildNumberedList([{ ref: "a", role: "Edit", label: "Notes", canReplaceValue: true, value: `line one\nline "two" ${"x".repeat(500)}` },
    { ref: "b", role: "Edit", label: "Empty", canReplaceValue: true, value: "" }, { ref: "c", role: "Edit", label: "Pin", canReplaceValue: true, value: "1234", valueRedacted: true }]);
  const [long, empty, pin] = text.split("\n");
  assert.match(long!, /^1\. \[edit\] Notes "line one line 'two' x+…" \(editable\)$/);
  assert.ok(long!.length < 180);
  assert.equal(empty, '2. [edit] Empty "" (editable)');
  assert.equal(pin, "3. [edit] Pin (editable, value hidden)");
});

test("T804 revision crash: a click loop over numbers from one list keeps working as revisions advance, reading result.observation.revision each time", async () => {
  const f = await harness({ elements: [button("Two", "2"), button("Five", "5")] });
  try {
    const seen = await f.observe();
    let revision = seen.revision;
    for (const [label, operationId] of [["Two", "loop-1"], ["Five", "loop-2"], ["Two", "loop-3"]] as const) {
      const reply = await f.act({ kind: "click", operationId, targetId: seen.targetId, targetRevision: revision,
        locator: { kind: "element", ref: numberOf(seen.tree, new RegExp(`\\] ${label}$`)), snapshotId: revision } });
      revision = result(reply).observation!.revision;
      assert.equal(result(reply).error, undefined, JSON.stringify(result(reply).error));
    }
    const clicks = f.sent.filter((action) => action.kind === "click_element").map((action) => String(action.ref).replace(/-g\d+$/, ""));
    assert.deepEqual(clicks, ["uia:Two", "uia:Five", "uia:Two"], "each number still names the same control");
  } finally { f.close(); }
});

test("an old number whose control is gone, replaced, or ambiguous is refused with no input, and the refusal carries the current revision", async () => {
  const two = button("Two", "2"); const elements = [two, button("Five", "5")];
  const f = await harness({ elements });
  try {
    const seen = await f.observe();
    const number = numberOf(seen.tree, /\] Two$/);
    two.stableIdentity = "d".repeat(64);
    const now = await f.observe();
    const reply = await f.act({ kind: "click", operationId: "replaced-control", targetId: now.targetId, targetRevision: now.revision, locator: { kind: "element", ref: number, snapshotId: now.revision } });
    assert.equal(result(reply).error?.code, "stale-target");
    assert.equal(result(reply).observation?.revision, now.revision);
    assert.equal(f.sent.some((action) => action.kind === "click_element"), false);
  } finally { f.close(); }
});

test("Section 6-5B, T810: an unchanged control keeps its number across explicit and post-action observations", async () => {
  const f = await harness({ elements: [button("Two", "2"), button("Five", "5")] });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "click", operationId: "count-1", targetId: seen.targetId, targetRevision: seen.revision, locator: { kind: "element", ref: numberOf(seen.tree, /\] Two$/), snapshotId: seen.revision } });
    const afterAction = String((reply.structuredContent.observation as Json).numberedTree).split("\n");
    const again = await f.observe();
    const numbers = (tree: string[]) => ["Two", "Five"].map((label) => numberOf(tree, new RegExp(`\\] ${label}$`)));
    assert.deepEqual(numbers(afterAction), numbers(seen.tree));
    assert.deepEqual(numbers(again.tree), numbers(seen.tree));
  } finally { f.close(); }
});

test("Section 6-5B: new controls get fresh numbers, and a retired number is refused instead of naming another control", async () => {
  const [two, five, six] = [button("Two", "2"), button("Five", "5"), button("Six", "6")];
  const state = { elements: [two, five] };
  const f = await harness(state);
  const press = (target: { targetId: string; revision: string }, number: string, operationId: string) => f.act({ kind: "click", operationId,
    targetId: target.targetId, targetRevision: target.revision, locator: { kind: "element", ref: number, snapshotId: target.revision } });
  try {
    const first = await f.observe();
    const [numberTwo, numberFive] = [numberOf(first.tree, /\] Two$/), numberOf(first.tree, /\] Five$/)];
    state.elements = [six, five];
    const second = await f.observe();
    assert.equal(numberOf(second.tree, /\] Five$/), numberFive, "still present, same number, even though its position changed");
    const numberSix = numberOf(second.tree, /\] Six$/);
    assert.equal(Number(numberSix) > Math.max(Number(numberTwo), Number(numberFive)), true, "a new control never takes over an issued number");
    assert.equal(result(await press(second, numberTwo, "retired")).error?.code, "stale-target");
    assert.equal(f.sent.some((action) => action.kind === "click_element"), false);
    // The native identity stays but the control now means something else, as in a recycled list row.
    five.label = "Delete";
    const third = await f.observe();
    assert.notEqual(numberOf(third.tree, /\] Delete$/), numberFive);
    assert.equal(result(await press(third, numberFive, "recycled")).error?.code, "stale-target");
    five.label = "Five"; state.elements = [two, five, six];
    const back = await f.observe();
    assert.deepEqual([/\] Two$/, /\] Five$/, /\] Six$/].map((label) => numberOf(back.tree, label)), [numberTwo, numberFive, numberSix], "the same control coming back keeps its number");
    const reply = await press(back, numberFive, "five-again");
    assert.equal(result(reply).error, undefined);
    assert.match(String(f.sent.find((action) => action.kind === "click_element")?.ref), /^uia:Five/);
  } finally { f.close(); }
});

test("Section 6-5B: controls that cannot be told apart are never given a remembered number", () => {
  const numbering = createWindowNumbering();
  const twins = [{ ref: "a", role: "Button", label: "Close", actions: ["invoke"], stableIdentity: "t" }, { ref: "b", role: "Button", label: "Close", actions: ["invoke"], stableIdentity: "t" }];
  assert.deepEqual([...buildNumberedList(twins, { numbering }).byNumber.keys()], ["1", "2"]);
  assert.deepEqual([...buildNumberedList(twins, { numbering }).byNumber.keys()], ["3", "4"]);
  assert.deepEqual([...buildNumberedList([{ ref: "c", role: "Button", label: "Close", actions: ["invoke"] }], { numbering }).byNumber.keys()], ["5"], "no native identity, no reuse");
});

test("Section 6-5B: numbering never wraps back onto an issued number in a long-lived window", () => {
  const numbering = createWindowNumbering();
  const seen = new Set<string>();
  for (let page = 0; page < 40; page++) {
    const controls = Array.from({ length: 300 }, (_, index) => ({ ref: `r${page}-${index}`, role: "Button", label: `Row ${index}`, actions: ["invoke"], stableIdentity: `${page}-${index}` }));
    for (const number of buildNumberedList(controls, { numbering }).byNumber.keys()) { assert.equal(seen.has(number), false, number); assert.equal(isNumberedRef(number), true, number); seen.add(number); }
  }
  assert.equal(seen.size, 12_000);
});

test("text_then_enter accepts a numbered field and reaches the broker as one atomic action on that exact control", async () => {
  const f = await harness({ elements: [field({ label: "Address and search bar" })], outcome: { status: "confirmed", valueConfirmed: true } });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "text_then_enter", text: "https://example.test/", operationId: "atomic", targetId: seen.targetId, targetRevision: seen.revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /Address/), snapshotId: seen.revision } });
    assert.equal(result(reply).dispatchStatus, "dispatched", JSON.stringify(result(reply)));
    const inputs = f.sent.filter((action) => action.kind !== "read_structure");
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0]!.kind, "type_then_enter");
    assert.match(String(inputs[0]!.ref), /^uia:field/);
  } finally { f.close(); }
});

test("T804 focus bleed: Enter right after an edit is refused when a different text field holds focus, and shortcuts or a focused field are not", async () => {
  const address = field({ label: "Address and search bar" });
  const gemini = field({ ref: "uia:gemini", stableIdentity: "e".repeat(64), label: "Ask Gemini", focused: true });
  const f = await harness({ elements: [address, gemini] });
  try {
    const seen = await f.observe();
    const edit = async (operationId: string, revision: string) => result(await f.act({ kind: "text", mode: "replace", text: "https://example.test/", operationId, targetId: seen.targetId, targetRevision: revision,
      locator: { kind: "element", ref: numberOf(seen.tree, /Address/), snapshotId: revision } })).observation!.revision;
    const press = (operationId: string, revision: string, extra: Json = {}) => f.act({ kind: "key", key: "Enter", operationId, targetId: seen.targetId, targetRevision: revision, ...extra });
    const keys = () => f.sent.filter((action) => action.kind === "press_key" || action.kind === "hotkey").length;
    let revision = await edit("edit-1", seen.revision);
    const refused = await press("enter-1", revision);
    assert.equal(result(refused).dispatchStatus, "not-dispatched");
    assert.match(result(refused).error!.message, /Ask Gemini.*Address and search bar/);
    assert.equal(keys(), 0, "no key reached the broker");
    const shortcut = await press("enter-2", result(refused).observation!.revision, { modifiers: ["Control"] });
    assert.equal(result(shortcut).dispatchStatus, "dispatched", "a shortcut is not a bare Enter");
    revision = await edit("edit-2", result(shortcut).observation!.revision);
    gemini.focused = false; address.focused = true;
    revision = await edit("edit-3", revision);
    assert.equal(result(await press("enter-3", revision)).dispatchStatus, "dispatched", "Enter into the field just edited is normal");
  } finally { f.close(); }
});

test("a bounded key sequence is one broker action, and every key in it still passes the single-key gates", async () => {
  const f = await harness({ elements: [field()] });
  try {
    const seen = await f.observe();
    let revision = seen.revision; let step = 0;
    const press = async (keys: string[], extra: Json = {}) => {
      const reply = await f.act({ kind: "keys", keys, operationId: `keys-${++step}`, targetId: seen.targetId, targetRevision: revision, ...extra });
      revision = result(reply)?.observation?.revision ?? revision;
      return reply;
    };
    assert.equal(result(await press(["1", "2", "*", "3", "="])).dispatchStatus, "dispatched");
    assert.equal(result(await press(["ctrl+a", "Delete"])).dispatchStatus, "dispatched");
    const inputs = () => f.sent.filter((action) => action.kind !== "read_structure");
    assert.deepEqual(inputs().map((action) => [action.kind, action.keys]), [["press_keys", [["1"], ["2"], ["*"], ["3"], ["="]]], ["press_keys", [["Control", "a"], ["Delete"]]]]);
    for (const keys of [["Tab", "Enter"], ["Tab", "return"], ["Tab", "Space"], ["Ctrl+Enter"], ["1", "2", "3", "4", "5", "6", "7", "8", "9"], []]) {
      const refused = await press(keys);
      assert.notEqual(result(refused)?.dispatchStatus, "dispatched", keys.join(","));
    }
    assert.equal(inputs().length, 2, "an activation key or an unbounded list sends nothing at all");
  } finally { f.close(); }
});

test("T827/T834: plus, the operator names and shifted symbols reach the broker as keys", async () => {
  const f = await harness({ elements: [field()] });
  try {
    const seen = await f.observe();
    let revision = seen.revision; let step = 0;
    const press = async (action: Json) => {
      const reply = await f.act({ ...action, operationId: `operator-${++step}`, targetId: seen.targetId, targetRevision: revision });
      assert.equal(result(reply)?.dispatchStatus, "dispatched", JSON.stringify(reply.structuredContent).slice(0, 400));
      revision = result(reply).observation!.revision;
    };
    await press({ kind: "keys", keys: ["Escape", "2", "5", "3", "+", "1", "Plus", "3"] });
    await press({ kind: "keys", keys: ["Ctrl++", "?", "Shift+Tab"] });
    await press({ kind: "key", key: "+" });
    await press({ kind: "key", key: "/" });
    assert.deepEqual(f.sent.filter((action) => action.kind !== "read_structure").map((action) => action.keys ?? action.key),
      [[["Escape"], ["2"], ["5"], ["3"], ["+"], ["1"], ["Plus"], ["3"]], [["Control", "+"], ["?"], ["Shift", "Tab"]], "+", "/"]);
    for (const keys of [["1+2"], ["Ctrl+"], ["Plus", "Enter"], ["nonsense"]]) {
      assert.notEqual(result(await f.act({ kind: "keys", keys, operationId: `bad-${++step}`, targetId: seen.targetId, targetRevision: revision }))?.dispatchStatus, "dispatched", keys.join());
    }
  } finally { f.close(); }
});

test("T826/T831/T832: a completed text-and-Enter with a fresh observation is a success and does not block the next action", async () => {
  const f = await harness({ elements: [field()] });
  try {
    const seen = await f.observe();
    const locator = { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision };
    const submitted = await f.act({ kind: "text", mode: "replace", text: "https://example.com", submit: true, locator,
      operationId: "submit-1", targetId: seen.targetId, targetRevision: seen.revision });
    assert.equal(result(submitted).dispatchStatus, "dispatched");
    assert.equal(result(submitted).effectStatus, "observed", "observed is never upgraded to verified");
    assert.equal(result(submitted).error, undefined, JSON.stringify(result(submitted).error));
    const next = await f.act({ kind: "key", key: "Escape", operationId: "submit-next", targetId: seen.targetId, targetRevision: result(submitted).observation!.revision });
    assert.equal(result(next).dispatchStatus, "dispatched", JSON.stringify(result(next).error));
  } finally { f.close(); }
});

test("Unified rebinds a stale search submission once on the same enabled field",async()=>{
 const f=await harness({elements:[field({label:"Search"})]});
 try{
  const seen=await f.observe();
  await f.observe();
  const reply=await f.act({kind:"text_then_enter",text:"hello",operationId:"fresh-search",targetId:seen.targetId,targetRevision:seen.revision,
    locator:{kind:"element",ref:numberOf(seen.tree,/Search/),snapshotId:seen.revision}});
  assert.equal(result(reply).dispatchStatus,"dispatched",JSON.stringify(result(reply).error));
 }finally{f.close();}
});

test("T1101 partial search accepts Escape using the refreshed same-window observation",async()=>{
  const f=await harness({elements:[field({label:"Search"})],batch:{status:"partial",completedSteps:1,totalSteps:2,stoppedAt:"enter",message:"Enter was not sent."}});
  try{
    const seen=await f.observe();
    const reply=await f.act({kind:"text_then_enter",text:"hello",operationId:"search1",targetId:seen.targetId,targetRevision:seen.revision,
      locator:{kind:"element",ref:numberOf(seen.tree,/Search/),snapshotId:seen.revision}});
    assert.equal(result(reply).error?.code,"input-batch-partial");
    assert.equal((Reflect.get(result(reply),"batchOutcome") as Json)?.status,"partial");
    assert.equal(f.sent.filter(s=>s.kind==="type_then_enter").length,1);
    const next=await f.act({kind:"key",key:"Escape",operationId:"search2",targetId:seen.targetId,targetRevision:seen.revision});
    assert.equal(result(next).dispatchStatus,"dispatched",JSON.stringify([result(next).error,result(reply).observation?.revision]));
  }finally{f.close();}
});

test("a text-and-Enter that misses its stated effect, or never sent Enter, is still an error without blocking the next action", async () => {
  for (const [postcondition, batch, code] of [
    [{ kind: "accessible-control-selected", label: "File name:", selected: true }, undefined, "postcondition-mismatch"],
    [undefined, { status: "partial", completedSteps: 1, totalSteps: 2, stoppedAt: "enter", message: "Enter was not sent." }, "input-batch-partial"],
  ] as const) {
    const f = await harness({ elements: [field({ selected: false })], ...(batch ? { batch } : {}) });
    try {
      const seen = await f.observe();
      const reply = await f.act({ kind: "text_then_enter", text: "hello", operationId: "held-1", targetId: seen.targetId, targetRevision: seen.revision,
        locator: { kind: "element", ref: numberOf(seen.tree, /File name/), snapshotId: seen.revision }, ...(postcondition ? { postcondition } : {}) });
      assert.equal(result(reply).error?.code, code);
      const next = await f.act({ kind: "key", key: "Escape", operationId: "held-2", targetId: seen.targetId, targetRevision: result(reply).observation!.revision });
      assert.equal(result(next).dispatchStatus, "dispatched");
    } finally { f.close(); }
  }
});

test("unambiguous spellings from T804-T806 are accepted at the tool boundary, and the rest are still refused", () => {
  const base = { operationId: "spelling", targetId: "target", targetRevision: "r1" };
  const parse = (action: Json) => computerUseActionWireSchema.safeParse(action);
  const key = parse({ ...base, kind: "key", key: "Ctrl+Shift+S" });
  assert.ok(key.success, JSON.stringify(key.error?.issues));
  assert.deepEqual([(key.data as Json).key, (key.data as Json).modifiers], ["S", ["Control", "Shift"]]);
  const upper = parse({ ...base, kind: "key", key: "S", modifiers: ["CTRL", "SHIFT"] });
  assert.deepEqual((upper.data as Json).modifiers, ["Control", "Shift"]);
  const typed = parse({ ...base, kind: "click", locator: { type: "element", ref: "4", snapshotId: "r1" } });
  assert.deepEqual((typed.data as Json).locator, { kind: "element", ref: "4", snapshotId: "r1" });
  assert.ok(parse(JSON.stringify({ ...base, kind: "key", key: "Escape" }) as never).success, "a bridge-serialized action still works");
  assert.equal(parse({ ...base, kind: "clipboard", mode: "write", text: "x" }).success, false, "the shared clipboard still needs explicit confirmation");
  assert.equal(parse({ ...base, kind: "key", key: "Hyper+S" }).success, false);
  assert.equal(parse({ ...base, kind: "click", locator: { type: "element", kind: "point", ref: "4", snapshotId: "r1" } }).success, false, "a contradictory locator is not guessed");
  assert.deepEqual(z.toJSONSchema(z.object({ action: computerUseActionWireSchema }), { io: "input" }).required, ["action"]);
});

// Section 6-5. The exact payload shapes T807-T809 bounced off as -32602, replayed against the real schema and handlers.
test("T808: a locator named after the control's role, or under `element`, or as a bare ref reaches the same exact control", async () => {
  const f = await harness({ elements: [field(), button("Save", "c")] });
  try {
    const seen = await f.observe(); let revision = seen.revision; let step = 0;
    const ref = numberOf(seen.tree, /File name/);
    const send = async (extra: Json) => {
      const parsed = computerUseActionWireSchema.safeParse({ targetId: seen.targetId, targetRevision: revision, operationId: `t808-${++step}`, ...extra });
      assert.ok(parsed.success, `${JSON.stringify(extra)} -> ${JSON.stringify(parsed.error?.issues)}`);
      const reply = await f.act(parsed.data as Json);
      assert.equal(result(reply).dispatchStatus, "dispatched", JSON.stringify(result(reply)));
      revision = result(reply).observation!.revision;
      return f.sent.filter((action) => action.kind !== "read_structure").at(-1)!;
    };
    const name = { kind: "text", mode: "replace", text: "m9r-live-test01.txt" };
    for (const extra of [
      { ...name, locator: { kind: "text", ref, snapshotId: revision } },
      { ...name, element: { kind: "text", ref, snapshotId: revision } },
      { ...name, locator: { kind: "edit", ref } },
      { ...name, locator: ref },
      { ...name, ref },
    ]) {
      if ("locator" in extra && typeof extra.locator === "object" && "snapshotId" in extra.locator) extra.locator.snapshotId = revision;
      if ("element" in extra && extra.element) extra.element.snapshotId = revision;
      const sent = await send(extra);
      assert.equal(sent.kind, "replace_element"); assert.match(String(sent.ref), /^uia:field/);
    }
    const clicked = await send({ kind: "click", locator: { kind: "button", ref: numberOf(seen.tree, /Save/), snapshotId: revision } });
    assert.equal(clicked.kind, "click_element"); assert.match(String(clicked.ref), /^uia:Save/);
  } finally { f.close(); }
});

test("locator aliases never guess: points, contradictions, unknown kinds, two locators, and stale refs are still refused", async () => {
  const base = { operationId: "alias", targetId: "target", targetRevision: "r1" };
  const ok = (action: Json) => computerUseActionWireSchema.safeParse({ ...base, ...action }).success;
  for (const kind of ["edit", "text", "button", "link", "combobox", "menuitem", "tab", "Edit", "MenuItem"])
    assert.ok(ok({ kind: "click", locator: { kind, ref: "4", snapshotId: "r1" } }), kind);
  assert.equal(ok({ kind: "click", locator: { kind: "point", ref: "4", snapshotId: "r1" } }), false);
  assert.equal(ok({ kind: "click", locator: { kind: "button", x: 4, y: 5, coordinateSpace: "target-local" } }), false);
  assert.equal(ok({ kind: "click", locator: { kind: "banana", ref: "4", snapshotId: "r1" } }), false);
  assert.equal(ok({ kind: "click", ref: "4", locator: { kind: "element", ref: "5", snapshotId: "r1" } }), false);
  assert.equal(ok({ kind: "key", key: "Tab", ref: "4" }), false, "a ref on an action without a locator is not dropped silently");
  const f = await harness({ elements: [field()] });
  try {
    const seen = await f.observe();
    const reply = await f.act({ kind: "click", locator: { kind: "edit", ref: "999" }, operationId: "missing", targetId: seen.targetId, targetRevision: seen.revision });
    assert.notEqual(result(reply)?.dispatchStatus, "dispatched");
    assert.equal(f.sent.filter((action) => action.kind !== "read_structure").length, 0);
  } finally { f.close(); }
});

test("submit:true on a field replacement is the one atomic set-verify-Enter action, with every Enter gate intact", async () => {
  const f = await harness({ elements: [field({ label: "Address and search bar" })], outcome: { status: "confirmed", valueConfirmed: true } });
  try {
    const seen = await f.observe();
    const locator = { kind: "edit", ref: numberOf(seen.tree, /Address/) };
    const submit = { kind: "text", mode: "replace", text: "https://example.test/", submit: true, locator, targetId: seen.targetId, targetRevision: seen.revision };
    const inputs = () => f.sent.filter((action) => action.kind !== "read_structure");
    const refused = await f.act({ ...submit, operationId: "submit-refused", intent: { mode: "prepare", allowAdvance: false, allowSubmit: false } });
    assert.notEqual(result(refused)?.dispatchStatus, "dispatched", "an owner intent that forbids submitting still stops Enter");
    assert.equal(inputs().length, 0);
    const again = await f.observe();
    const sent = await f.act({ ...submit, operationId: "submit-ok", targetRevision: again.revision });
    assert.equal(result(sent).dispatchStatus, "dispatched", JSON.stringify(result(sent)));
    assert.deepEqual(inputs().map((action) => action.kind), ["type_then_enter"], "one broker action, no separate Enter");
    assert.match(String(inputs()[0]!.ref), /^uia:field/);
  } finally { f.close(); }
  const parse = (action: Json) => computerUseActionWireSchema.safeParse({ operationId: "s", targetId: "t", targetRevision: "r1", kind: "text", text: "x", ...action });
  const at = { locator: { kind: "element", ref: "4", snapshotId: "r1" } };
  assert.equal((parse({ mode: "replace", submit: false, ...at }).data as Json).kind, "text");
  for (const bad of [{ mode: "insert", submit: true, ...at }, { mode: "replace", submit: true }, { mode: "replace", submit: true, text: "x".repeat(501), ...at },
    { mode: "insert", submit: true, targetPopup: true }, { mode: "replace", submit: "yes", ...at }]) assert.equal(parse(bad).success, false, JSON.stringify(bad).slice(0, 80));
  assert.match(JSON.stringify(parse({ mode: "replace", submit: true, text: "x".repeat(501), ...at }).error?.issues), /submit/);
});

test("T807: a key list ending in Enter is refused with the exact fix, and the schema says so before the call", () => {
  const refused = computerUseActionWireSchema.safeParse({ operationId: "k", targetId: "t", targetRevision: "r1", kind: "keys", keys: ["1", "2", "5", "*", "4", "Enter"] });
  assert.equal(refused.success, false);
  assert.match(JSON.stringify(refused.error!.issues), /Nothing was sent.*Send the same list without it.*kind:'key'/);
  const schema = JSON.stringify(z.toJSONSchema(z.object({ action: computerUseActionWireSchema }), { io: "input" }));
  assert.match(schema, /Never put Enter, Return or Space in this list/);
  assert.match(schema, /"submit"/);
});
