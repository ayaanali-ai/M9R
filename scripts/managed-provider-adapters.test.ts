import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {channel} from "node:diagnostics_channel";
import { voiceAsides } from "../src/lib/native/voice-aside";
import { AcpStdioProviderAdapter } from "../src/lib/bridge/acp-stdio-adapter";
import type { InteractiveProviderEvent } from "../src/lib/bridge/interactive-provider-adapter";
import test from "node:test";
import {
  createClaudeManagedProviderConnection,
  createCodexAppServerManagedProviderConnection,
  createCodexManagedProviderConnection,
  createOpenCodeManagedProviderConnection,
  type CodexWorkerProcess,
} from "../src/lib/native/managed-provider-adapters";

/** A fake Claude stream-json process that answers control requests the way Claude Code 2.1.283 does. */
function fakeClaude(knownModels: string[]) {
  const stdout = new EventEmitter();
  const proc = new EventEmitter();
  const written: Array<Record<string, unknown>> = [];
  const reply = (line: unknown) => setImmediate(() => stdout.emit("data", `${JSON.stringify(line)}\n`));
  const child = Object.assign(proc, {
    stdin: {
      write(chunk: string) {
        for (const line of chunk.split("\n").filter(Boolean)) {
          const message = JSON.parse(line) as { type: string; request_id: string; request: { subtype: string; model?: string } };
          written.push(message as unknown as Record<string, unknown>);
          if (message.type !== "control_request") continue;
          if (message.request.subtype === "initialize") {
            reply({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {
              models: knownModels.map((value) => ({ value, displayName: value.toUpperCase(), supportedEffortLevels: ["low", "high", "xhigh"] })),
            } } });
          } else if(message.request.subtype==="mcp_status"){
            reply({type:"control_response",response:{subtype:"success",request_id:message.request_id,response:{mcpServers:[{name:"m9r",status:"connected"}]}}});
          } else if (message.request.subtype === "set_model") {
            reply(knownModels.includes(message.request.model ?? "")
              ? { type: "control_response", response: { subtype: "success", request_id: message.request_id } }
              : { type: "control_response", response: { subtype: "error", request_id: message.request_id, error: `Model '${message.request.model}' not found` } });
          }
        }
        return true;
      },
      end() { return undefined; },
    },
    stdout,
    stderr: new EventEmitter(),
    kill() { proc.emit("exit", 0); return true; },
  });
  return { child, written };
}

test("Claude does not advertise a missing model as warm even when MCP connected",async t=>{
  const fake=fakeClaude(["default"]);
  const connection=createClaudeManagedProviderConnection({
    profile:{connectionId:"m9r:claude:test",handle:"claude",provider:"claude-code",model:"absent",cwd:process.cwd()},
    mcpConfigPath:"test.json",environment:{M9R_SESSION_ID:"m9r-owner-claude-fixture"},spawn:()=>fake.child as never});
  const trace=channel("m9r.turn"),observed:unknown[]=[];
  const listen=(row:unknown)=>{if((row as {phase:string}).phase==="claude-mcp-warm")observed.push((row as {ready:boolean}).ready);};
  trace.subscribe(listen);
  t.after(async()=>{trace.unsubscribe(listen);await connection.stop();});
  await connection.start();
  for(let n=0;n<10&&!observed.length;n++)await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(observed,[false]);
});
test("Claude desktop selects Haiku low and switches to Sonnet when missing",async t=>{
  const fake=fakeClaude(["default","sonnet"]);
  let args:string[]=[];
  const connection=createClaudeManagedProviderConnection({desktop:true,
    profile:{connectionId:"m9r:claude:test",handle:"claude",provider:"claude-code",cwd:process.cwd()},
    mcpConfigPath:"test.json",environment:{},spawn:(_command,a)=>{args=[...a];return fake.child as never;}});
  t.after(()=>connection.stop());
  await connection.start();
  for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(args[args.indexOf("--model")+1],"haiku");
  assert.equal(args[args.indexOf("--effort")+1],"low");
  assert.equal(connection.capabilities().currentModel,"sonnet");
});
test("Claude warms MCP before any synthetic or real user prompt",async t=>{
  const fake=fakeClaude(["default"]);
  const connection=createClaudeManagedProviderConnection({
    profile:{connectionId:"m9r:claude:test",handle:"claude",provider:"claude-code",cwd:process.cwd()},
    mcpConfigPath:"test.json",environment:{M9R_SESSION_ID:"m9r-owner-claude-fixture"},spawn:()=>fake.child as never});
  t.after(()=>connection.stop());
  await connection.start();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(fake.written.map(row=>(row.request as {subtype:string})?.subtype),["initialize","mcp_status"]);
});
test("T1159 steering holds Claude until its old terminal event and reuses one live process", async t => {
  const fake=fakeClaude(["default"]);
  let launches=0;
  const connection=createClaudeManagedProviderConnection({
    profile:{connectionId:"m9r:claude:test",handle:"claude",provider:"claude-code",cwd:process.cwd()},
    mcpConfigPath:"test.json",environment:{},spawn:()=>{launches++;return fake.child as never;}
  });
  t.after(()=>connection.stop());
  const {generation}=await connection.start();
  const turn=(taskId:string)=>connection.send({...connection.profile,generation,taskId,prompt:"test "+taskId})[Symbol.asyncIterator]();
  const old=turn("T1159");
  await old.next();
  let acknowledged=false;
  assert.ok(connection.interrupt);
  const pause=connection.interrupt("T1159").then(()=>{acknowledged=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(acknowledged,false,"writing interrupt is not a terminal receipt");
  const done=(text:string)=>fake.child.stdout.emit("data",JSON.stringify({type:"result",subtype:"success",result:text,is_error:false})+"\n");
  done("old");await pause;
  const next=turn("T1160");await next.next();
  done("corrected");
  const answers=[];
  for(let item=await next.next();!item.done;item=await next.next())if(item.value.kind==="result")answers.push(item.value.text);
  assert.deepEqual(answers,["corrected"]);
  assert.equal(launches,1);
  await old.return?.();
});

test("Claude reports its own live model catalog and switches models on the running process", async () => {
  const fake = fakeClaude(["default", "opus", "sonnet"]);
  const connection = createClaudeManagedProviderConnection({
    profile: { connectionId: "m9r:claude:test", handle: "claude", provider: "claude-code", cwd: "C:/RunLeak/runleak" },
    mcpConfigPath: "C:/RunLeak/runleak/.mcp.json",
    environment: {},
    spawn: () => fake.child as never,
  });
  await connection.start();
  for (let attempt = 0; attempt < 100 && !connection.capabilities().models; attempt++) await new Promise(resolve => setImmediate(resolve));
  const capabilities = connection.capabilities();
  assert.deepEqual(capabilities.models?.map((model) => model.id), ["default", "opus", "sonnet"]);
  assert.equal(capabilities.currentModel, "default");
  assert.deepEqual(capabilities.models?.[1].efforts?.map((effort) => effort.label), ["Low", "High", "Extra high"]);

  assert.deepEqual(await connection.applyModelSelection({ model: "sonnet" }), { ok: true, applies: "next-turn" });
  assert.equal(connection.capabilities().currentModel, "sonnet");
  assert.ok(fake.written.some((line) => (line.request as { subtype?: string; model?: string } | undefined)?.model === "sonnet"));

  const refused = await connection.applyModelSelection({ model: "not-in-catalog" });
  assert.equal(refused.ok, false, "a model outside the reported catalog is refused before reaching Claude");
  assert.equal(connection.capabilities().currentModel, "sonnet");
  await connection.stop();
});

test("8I Claude streams only conversational text deltas before the terminal result",async()=>{
  const fake=fakeClaude(["default"]);
  let flags:string[]=[];
  const connection=createClaudeManagedProviderConnection({profile:{...profile(),handle:"claude",provider:"claude-code"},
    mcpConfigPath:"fixture",environment:{},spawn:(_,args)=>{flags=args;return fake.child as never;}});
  try{
    const ready=await connection.start();
    const stream=connection.send({...connection.profile,taskId:"conversation-check",generation:ready.generation,prompt:"How?"})[Symbol.asyncIterator]();
    await stream.next();await stream.next();
    for(const type of ["thinking_delta","text_delta"])fake.child.stdout.emit("data",JSON.stringify({
      type:"stream_event",event:{type:"content_block_delta",delta:{type,text:type==="text_delta"?"Ready.":"Private."}}})+"\n");
    fake.child.stdout.emit("data",JSON.stringify({type:"result",result:"Ready."})+"\n");
    assert.deepEqual((await stream.next()).value,{kind:"text",delta:true,text:"Ready."});
    assert.ok(flags.includes("--include-partial-messages"));
  }finally{await connection.stop();}
});

test("Claude keeps its owned process alive after completed messages", async () => {
  const fake = fakeClaude(["default"]);
  let launches = 0;
  const originalWrite = fake.child.stdin.write;
  fake.child.stdin.write = (chunk: string) => {
    originalWrite(chunk);
    if (JSON.parse(chunk).type === "user") {
      setImmediate(() => fake.child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "ok", is_error: false, session_id: "owned-live-conversation" })}\n`));
    }
    return true;
  };
  const connection = createClaudeManagedProviderConnection({
    profile: { connectionId: "m9r:claude:test", handle: "claude", provider: "claude-code", cwd: "C:/RunLeak/runleak" },
    mcpConfigPath: "C:/RunLeak/runleak/.mcp.json", environment: {},
    spawn: () => { launches += 1; return fake.child as never; },
  });
  await connection.start();
  const generation = connection.status().generation;
  for (const taskId of ["T-one", "T-two"]) {
    for await (const _event of connection.send({ taskId, ...connection.profile, generation, prompt: "hello" })) { /* complete */ }
  }
  assert.equal(launches, 1);
  assert.equal(connection.readiness().healthy, true);
  assert.equal(connection.status().generation, generation);
  await connection.stop();
});

function profile() {
  return { connectionId: "m9r:codex:test", handle: "codex", provider: "codex", cwd: "C:/RunLeak/runleak" } as const;
}

test("Claude managed results retain reported usage and distinguish explicit zero cost from missing cost", async () => {
  const fake = fakeClaude(["default"]);
  const write = fake.child.stdin.write.bind(fake.child.stdin);
  let turn = 0;
  fake.child.stdin.write = (chunk: string) => {
    write(chunk);
    if (chunk.includes('"type":"user"')) {
      turn++;
      setImmediate(() => fake.child.stdout.emit("data", `${JSON.stringify({ type: "result", result: "ok", is_error: false,
        usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 100 }, ...(turn === 1 ? { total_cost_usd: 0 } : {}) })}\n`));
    }
    return true;
  };
  const connection = createClaudeManagedProviderConnection({ profile: { ...profile(), provider: "claude-code", handle: "claude" },
    mcpConfigPath: "fixture", environment: {}, spawn: () => fake.child as never });
  try {
    await connection.start();
    for (const index of [1, 2]) {
      const events = [];
      for await (const event of connection.send({ ...connection.profile, generation: connection.status().generation, taskId: `T${index}`, prompt: "test" })) events.push(event);
      const result = events.find(event => event.kind === "result");
      assert.ok(result?.kind === "result");
      assert.equal(result.usage?.cachedInputTokens, 100);
      assert.equal(result.providerReportedCostUsd, index === 1 ? 0 : null);
    }
  } finally { await connection.stop(); }
});

test("Codex worker failure retains bounded redacted stderr in the provider error", async () => {
  const workers: Array<EventEmitter & CodexWorkerProcess> = [];
  const connection = createCodexManagedProviderConnection({
    profile: profile(),
    command: "node",
    environment: {},
    buildArgs: () => [],
    spawnWorker: () => {
      const worker = new EventEmitter() as EventEmitter & CodexWorkerProcess;
      worker.stdout = new EventEmitter() as never;
      worker.stderr = new EventEmitter() as never;
      worker.kill = () => undefined;
      workers.push(worker);
      return worker;
    },
  });

  await connection.start();
  const iterator = connection.send({
    taskId: "T-diagnostic",
    connectionId: profile().connectionId,
    handle: profile().handle,
    provider: profile().provider,
    cwd: profile().cwd,
    generation: connection.status().generation,
    prompt: "diagnose the provider",
  })[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.kind, "status");
  const worker = workers[0]!;
  (worker.stderr as unknown as EventEmitter).emit("data", Buffer.from("thread/start: the Codex app-server is not running\n"));
  worker.emit("exit", 1);

  const events: Array<{ kind: string; error?: string }> = [];
  for (;;) {
    const next = await iterator.next();
    if (next.done) break;
    events.push(next.value as { kind: string; error?: string });
  }
  const failure = events.find((event) => event.kind === "error");
  assert.match(failure?.error ?? "", /Codex worker exited with code 1/);
  assert.match(failure?.error ?? "", /thread\/start: the Codex app-server is not running/);
});

test("Codex desktop first tool excludes reasoning and message starts", async () => {
  const adapter = {
    warmed:false,
    async warmMcp(){this.warmed=true;return 8;},
    async launchServer() { return { serverId: "timing", adapterId: "codex-app-server" }; },
    getServerHealth() { return { state: "alive" }; },
    async initialize() { return {}; },
    async createSession() { return { sessionId: "timing", providerSessionRef: "timing" }; },
    async *prompt() {
      for (const kind of ["reasoning", "agentMessage", "mcpToolCall"])
        yield { type: "provider.activity", payload: { activityKind: kind + ".started", summary: kind === "mcpToolCall" ? "m9r_stage_app" : kind } };
      yield { type: "provider.reply_text", payload: { text: "Ready" } };
      yield { type: "provider.completed", payload: { stopReason: "end_turn" } };
    },
    async shutdown() {},
  };
  const managed = createCodexAppServerManagedProviderConnection({
    profile: profile(), command: "codex", environment: {M9R_SESSION_ID:"m9r-owner-codex-fixture"}, missionId: "timing", promptPrefix: "M9R",
    adapterFactory: () => adapter as never,
  });
  await managed.start();
  try {
    assert.ok(adapter.warmed);
    const events = [];
    for await (const event of managed.send({ ...managed.profile, generation: managed.status().generation, taskId: "T42", prompt: "Inspect window" })) events.push(event);
    assert.deepEqual(events.flatMap(e => e.kind === "tool" ? [e.name] : []), ["m9r_stage_app"]);
    assert.ok(events.some(e => e.kind === "text" && e.text === "Ready"));
  } finally { await managed.stop(); }
});

test("8I Codex message starts do not abort the tool-free aside but MCP tools still do",async()=>{
  let tool=false;
  const adapter={
    async launchServer(){return {serverId:"aside",adapterId:"codex-app-server"};},
    getServerHealth(){return {state:"alive"};},
    async initialize(){return {};},
    async createSession(){return {sessionId:"aside",providerSessionRef:"aside-test"};},
    async *prompt(){
      for(const item of tool?["mcpToolCall"]:["reasoning","agentMessage"])
        yield {type:"provider.activity",payload:{activityKind:item+".started",summary:item}};
      yield {type:"provider.reply_text",payload:{text:"It limits exposure."}};
      yield {type:"provider.completed",payload:{stopReason:"end_turn"}};
    },
    async shutdown(){},
  };
  const asides=voiceAsides(async (base,id)=>createCodexAppServerManagedProviderConnection({
    profile:{...base,connectionId:id},command:"codex",environment:{},missionId:"aside",promptPrefix:"Reply only.",adapterFactory:()=>adapter as never,
  }));
  const heard:string[]=[];
  const ask=()=>new Promise<string>(resolve=>asides.start(profile(),"conversation-"+String(tool),"ask",[],()=>"What is a canary rollout?",
    async s=>resolve(s),()=>{},()=>"[]",(_,text)=>heard.push(text)));
  try{
    assert.equal(await ask(),"completed");
    tool=true;assert.equal(await ask(),"uncertain");
    assert.deepEqual(heard,["It limits exposure."]);
  }finally{await asides.close();}
});

test("the managed Codex app-server preserves its live connection across turns", async () => {
  let launches = 0;
  let sessions = 0;
  let prompts = 0;
  const promptTexts: string[] = [];
  const fake = {
    async launchServer() { launches += 1; return { serverId: "server-1", adapterId: "codex-app-server" }; },
    getServerHealth() { return { state: "alive" as const, detail: "alive" }; },
    async initialize() { return { protocolVersion: "codex-app-server", agentName: "codex", capabilities: {} }; },
    async createSession() { sessions += 1; return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async resumeSession() { sessions += 1; return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async *prompt(input: { text: string }) { prompts += 1; promptTexts.push(input.text); yield { type: "provider.reply_text", sessionId: "session-1", occurredAt: new Date().toISOString(), payload: { text: "ok" } }; yield { type: "provider.completed", sessionId: "session-1", occurredAt: new Date().toISOString(), payload: { stopReason: "end_turn" } }; },
    async cancelTurn() {},
    async shutdown() {},
  };
  const managed = createCodexAppServerManagedProviderConnection({
    profile: profile(), command: "codex", environment: {}, missionId: "room-1", promptPrefix: "M9R",
    adapterFactory: options => { assert.equal(options.developerInstructions,"M9R"); return fake as never; },
  });
  await managed.start();
  const task = (id: string) => ({ taskId: id, connectionId: profile().connectionId, handle: profile().handle, provider: profile().provider, cwd: profile().cwd, generation: managed.status().generation, prompt: "say ok" });
  const collect = async (id: string) => { const events = []; for await (const event of managed.send(task(id))) events.push(event); return events; };
  assert.equal((await collect("T-app-1")).at(-1)?.kind, "status");
  assert.equal((await collect("T-app-2")).at(-1)?.kind, "status");
  assert.equal(launches, 1);
  assert.equal(sessions, 1);
  assert.equal(prompts, 2);
  assert.deepEqual(promptTexts,["say ok","say ok"]);
  await managed.stop();
});

test("Codex pause interrupts a turn and continues on the same live connection", async () => {
  let launches = 0;
  let shutdowns = 0;
  let release!: () => void;
  const fake = {
    async launchServer() { launches += 1; return { serverId: "server-1", adapterId: "codex-app-server" }; },
    getServerHealth() { return { state: "alive" as const }; },
    async initialize() { return {}; },
    async createSession() { return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async *prompt() {
      await new Promise<void>((resolve) => { release = resolve; });
      yield { type: "provider.completed", sessionId: "session-1", payload: {} };
    },
    async cancelTurn() { release(); },
    async shutdown() { shutdowns += 1; },
  };
  const managed = createCodexAppServerManagedProviderConnection({
    profile: profile(), command: "codex", environment: {}, missionId: "room-1", promptPrefix: "M9R",
    adapterFactory: () => fake as never,
  });
  await managed.start();
  const generation = managed.status().generation;
  const iterator = managed.send({ taskId: "T-pause", ...profile(), generation, prompt: "work" })[Symbol.asyncIterator]();
  await iterator.next();
  await iterator.next();
  assert.ok(managed.interrupt);
  await managed.interrupt("T-pause");
  while (!(await iterator.next()).done) { /* drain the interrupted turn */ }
  await managed.pause();
  await managed.resume();
  assert.equal(managed.readiness().healthy, true);
  assert.equal(managed.status().generation, generation);
  assert.equal(launches, 1);
  assert.equal(shutdowns, 0);
  await managed.stop();
});

test("OpenCode retains one runtime through messages and interruption", async () => {
  let launches = 0;
  let closes = 0;
  let release: (() => void) | undefined;
  const managed = createOpenCodeManagedProviderConnection({
    profile: { connectionId: "m9r:opencode:test", handle: "opencode", provider: "opencode", cwd: "C:/RunLeak/runleak" },
    exe: "opencode", environment: {}, missionId: "room-1",
    runtimeFactory: () => {
      launches += 1;
      return {
        async ready() { return { sessionId: "session-1" }; },
        alive() { return true; },
        async *prompt(text: string, options: { onRequestSubmitted?: () => void }) {
          options.onRequestSubmitted?.();
          if (text === "pause me") await new Promise<void>((resolve) => { release = resolve; });
          yield { type: "provider.completed", sessionId: "session-1", occurredAt: new Date().toISOString(), payload: {} };
        },
        async cancelTurn() { release?.(); },
        close() { closes += 1; },
      } as never;
    },
  });
  await managed.start();
  const generation = managed.status().generation;
  const task = (id: string, prompt: string) => ({ taskId: id, ...managed.profile, generation, prompt });
  for await (const _event of managed.send(task("T-one", "hello"))) { /* complete */ }
  const iterator = managed.send(task("T-two", "pause me"))[Symbol.asyncIterator]();
  await iterator.next();
  const pending = iterator.next();
  assert.ok(managed.interrupt);
  await managed.interrupt("T-two");
  await pending;
  while (!(await iterator.next()).done) { /* drain */ }
  for await (const _event of managed.send(task("T-three", "continue"))) { /* complete */ }
  assert.equal(launches, 1);
  assert.equal(closes, 0);
  assert.equal(managed.readiness().healthy, true);
  await managed.stop();
  assert.equal(closes, 1);
});

const stripProfile = { connectionId:"opencode-demo", handle:"opencode", provider:"opencode", cwd:"C:/RunLeak/runleak" } as const;
test("T1193 ACP discovery without a shell command confirms delivery before final text", async () => {
  const adapter=new AcpStdioProviderAdapter({id:"opencode-acp",command:"unused",args:[]} as never);
  const managed=createOpenCodeManagedProviderConnection({profile:stripProfile,exe:"unused",environment:{},missionId:"room",
    runtimeFactory:()=>({async ready(){return {sessionId:"ses_1"};},async cancelTurn(){},close(){},
      async *prompt(_text:string, opts?:{onRequestSubmitted?:()=>void}){
        opts?.onRequestSubmitted?.();
        const events:InteractiveProviderEvent[]=[];
        const session={handle:{sessionId:"one"},rawSessionId:"one",queue:events};
        await (adapter as unknown as {sessionUpdate(s:unknown,p:unknown):Promise<void>}).sessionUpdate(
          {sessions:new Map([["one",session]])},{sessionId:"one",update:{sessionUpdate:"tool_call",kind:"execute",toolCallId:"t",rawInput:{code:"private"}}});
        yield* events;
        yield {type:"provider.failed",sessionId:"one",occurredAt:"",payload:{reason:"Free usage limit reached"}};
      }})});
  const {generation}=await managed.start(), events=[];
  try{
    for await(const event of managed.send({...stripProfile,taskId:"T1193",generation,prompt:"stage Notepad"}))events.push(event);
    assert.ok(events.some(event=>event.kind==="accepted"));
    assert.doesNotMatch(JSON.stringify(events),/private/);
    assert.equal(events.at(-1)?.kind,"error");
  }finally{await managed.stop();}
});

for(const startup of [true,false])test("T1193 aside preserves "+(startup?"ACP startup detail":"provider quota failure"),async()=>{
  const bus=voiceAsides(async profile=>createOpenCodeManagedProviderConnection({profile,exe:"unused",environment:{},missionId:"room",
    runtimeFactory:()=>({async ready(){
      if(startup)throw Object.assign(new Error("Internal error"),{name:"RequestError",code:-32603,data:{message:"Unknown model"}});
      return {sessionId:"ses_1"};
    },async *prompt(){yield {type:"provider.failed",sessionId:"one",occurredAt:"",payload:{reason:"Free usage limit reached"}};},
    async cancelTurn(){},close(){}})}));
  const messages:string[]=[];
  const state=await new Promise<string>(resolve=>bus.start(stripProfile,"T1193","ask",[],()=>"Status?",async value=>resolve(value),
    (text,isError)=>messages.push(isError?text:""),()=>""));
  await bus.close();
  assert.equal(state,"uncertain");
  assert.match(messages.join(" "),startup?/Unknown model/:/Free usage limit reached/);
});

test("OpenCode exposes quota and model failures without relabeling them as transport errors", async () => {
  const managed = createOpenCodeManagedProviderConnection({
    profile: { connectionId: "m9r:opencode:health", handle: "opencode", provider: "opencode", cwd: "C:/RunLeak/runleak" },
    exe: "opencode", environment: {}, missionId: "room-health",
    runtimeFactory: () => ({
      async ready() { return { sessionId: "session-health" }; },
      alive() { return true; },
      async *prompt() {
        yield { type: "provider.failed", sessionId: "session-health", occurredAt: new Date().toISOString(), payload: { reason: "Free usage limit reached" } };
      },
      async cancelTurn() {},
      close() {},
    } as never),
  });
  await managed.start();
  const events = [];
  for await (const event of managed.send({ taskId: "T-health", connectionId: managed.profile.connectionId, handle: managed.profile.handle, provider: managed.profile.provider, cwd: managed.profile.cwd, generation: managed.status().generation, prompt: "health" })) events.push(event);
  const failure = events.find((event) => event.kind === "error");
  assert.equal(failure?.retryable, false);
  assert.match(failure?.error ?? "", /OpenCode usage-limit: Free usage limit reached/);
  await managed.stop();
});

test("the managed Codex app-server restarts cold without resuming a provider thread", async () => {
  let launches = 0;
  let creates = 0;
  let resumes = 0;
  const fake = {
    async launchServer() { launches += 1; return { serverId: `server-${launches}`, adapterId: "codex-app-server" }; },
    getServerHealth() { return { state: "alive" as const, detail: "alive" }; },
    async initialize() { return { protocolVersion: "codex-app-server", agentName: "codex", capabilities: {} }; },
    async createSession() { creates += 1; return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async resumeSession(input: { providerSessionRef: string }) { resumes += 1; assert.equal(input.providerSessionRef, "thread-1"); return { sessionId: "session-2", providerSessionRef: "thread-1" }; },
    async *prompt() { yield { type: "provider.completed", sessionId: "session-2", occurredAt: new Date().toISOString(), payload: { stopReason: "end_turn" } }; },
    async cancelTurn() {},
    async shutdown() {},
  };
  const managed = createCodexAppServerManagedProviderConnection({
    profile: profile(), command: "codex", environment: {}, missionId: "room-1", promptPrefix: "M9R",
    adapterFactory: () => fake as never,
  });
  await managed.start();
  assert.equal(creates, 1);
  await managed.stop();
  await managed.start({ providerSessionRef: "thread-1" });
  assert.equal(launches, 2);
  assert.equal(creates, 2);
  assert.equal(resumes, 0);
  await managed.stop();
});

test("an idle Codex app-server exit becomes failed so the next dispatch can recover it", async () => {
  let alive = true;
  let launches = 0;
  let resumes = 0;
  const fake = {
    async launchServer() { launches += 1; return { serverId: `server-${launches}`, adapterId: "codex-app-server" }; },
    getServerHealth() { return alive ? { state: "alive" as const, detail: "alive" } : { state: "dead" as const, detail: "Codex app-server not running" }; },
    async initialize() { return { protocolVersion: "codex-app-server", agentName: "codex", capabilities: {} }; },
    async createSession() { return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async resumeSession() { resumes += 1; return { sessionId: "session-2", providerSessionRef: "thread-1" }; },
    async *prompt() { yield { type: "provider.completed", sessionId: "session-2", occurredAt: new Date().toISOString(), payload: { stopReason: "end_turn" } }; },
    async cancelTurn() {},
    async shutdown() {},
  };
  const managed = createCodexAppServerManagedProviderConnection({
    profile: profile(), command: "codex", environment: {}, missionId: "room-1", promptPrefix: "M9R",
    adapterFactory: () => fake as never,
  });
  await managed.start();
  alive = false;
  const task = { taskId: "T-idle-crash", connectionId: profile().connectionId, handle: profile().handle, provider: profile().provider, cwd: profile().cwd, generation: managed.status().generation, prompt: "recover" };
  await assert.rejects(async () => { for await (const _event of managed.send(task)) { /* the health gate throws before a turn starts */ } }, /Codex app-server not running/);
  assert.equal(managed.status().status, "failed");
  alive = true;
  await managed.start({ providerSessionRef: "thread-1" });
  assert.equal(launches, 2);
  assert.equal(resumes, 0);
  await managed.stop();
});

test("managed Codex app-server failures retain an explicit failure class", async () => {
  const fake = {
    async launchServer() { return { serverId: "server-1", adapterId: "codex-app-server" }; },
    getServerHealth() { return { state: "alive" as const, detail: "alive" }; },
    async initialize() { return { protocolVersion: "codex-app-server", agentName: "codex", capabilities: {} }; },
    async createSession() { return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async resumeSession() { return { sessionId: "session-1", providerSessionRef: "thread-1" }; },
    async *prompt() { yield { type: "provider.failed", sessionId: "session-1", occurredAt: new Date().toISOString(), payload: { reason: "thread/resume already has an active writer" } }; },
    async cancelTurn() {},
    async shutdown() {},
  };
  const managed = createCodexAppServerManagedProviderConnection({
    profile: profile(), command: "codex", environment: {}, missionId: "room-1", promptPrefix: "M9R",
    adapterFactory: () => fake as never,
  });
  await managed.start();
  const events = [];
  for await (const event of managed.send({ taskId: "T-app-fail", connectionId: profile().connectionId, handle: profile().handle, provider: profile().provider, cwd: profile().cwd, generation: managed.status().generation, prompt: "fail" })) events.push(event);
  const failure = events.find((event) => event.kind === "error");
  assert.match(failure?.error ?? "", /active-writer/);
  await managed.stop();
});
