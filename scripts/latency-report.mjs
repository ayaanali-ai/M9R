// Read-only per-task latency breakdown from ~/.m9r logs. Usage: node scripts/latency-report.mjs [taskId ...]
// With no ids it reports every task created in the last 6 hours. Prints numbers only; never task text.
import { readFileSync, mkdtempSync, copyFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = process.env.M9R_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", ".m9r");
const copy = mkdtempSync(join(tmpdir(), "m9r-latency-"));
for (const name of ["state.db", "state.db-wal", "state.db-shm"]) if (existsSync(join(home, name))) copyFileSync(join(home, name), join(copy, name));
const state = JSON.parse(new DatabaseSync(join(copy, "state.db"), { readOnly: true }).prepare("SELECT value FROM kv WHERE id=1").get().value);
const tasks = new Map(state.tasks.map((task) => [task.id, task]));
const jsonLines = (file, prefix) => !existsSync(file) ? [] : readFileSync(file, "utf8").split("\n")
  .filter((line) => line.startsWith(prefix)).flatMap((line) => { try { return [JSON.parse(line.slice(line.indexOf("{")))]; } catch { return []; } });
const calls = jsonLines(join(home, "mcp-calls.log"), "[mcp-call] ");
const brokerLog = join(home, "broker.log");
const stage = jsonLines(brokerLog, "[stage-timing] ");
const brokerCalls = jsonLines(brokerLog, "[broker-call] ");
const synth = jsonLines(brokerLog, "[owner-synthesis] ");
const ms = Date.parse;
const wanted = process.argv.slice(2);
const ids = wanted.length ? wanted : state.tasks.filter((task) => ms(task.createdAt) > Date.now() - 6 * 3_600_000).map((task) => task.id);
for (const id of ids) {
  const task = tasks.get(id);
  if (!task) { console.log(`${id}: not found`); continue; }
  const mine = calls.filter((call) => call.taskId === id).sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  if (!mine.length) { console.log(`${id}: no MCP calls recorded`); continue; }
  const created = ms(task.createdAt), delivered = ms(task.deliveredAt ?? task.createdAt);
  const first = ms(mine[0].receivedAt), last = ms(mine.at(-1).respondedAt);
  const sum = (key) => mine.reduce((total, call) => total + (call[key] ?? 0), 0);
  const gaps = mine.slice(1).reduce((total, call, i) => total + Math.max(0, ms(call.receivedAt) - ms(mine[i].respondedAt)), 0);
  const from = new Date(first).toISOString(), to = new Date(last).toISOString();
  const phases = {};
  for (const e of stage) if (e.startedAt >= from && e.startedAt <= to) { phases[e.phase] ??= { n: 0, ms: 0 }; phases[e.phase].n++; phases[e.phase].ms += e.durationMs; }
  const tools = {};
  for (const call of mine) { tools[call.tool] ??= { n: 0, ms: 0, bytes: 0 }; tools[call.tool].n++; tools[call.tool].ms += call.durationMs; tools[call.tool].bytes += call.responseTextBytes; }
  const splitCalls = mine.filter((call) => call.preBrokerMs !== undefined);
  console.log(`\n== ${id} @${task.to} wall=${((last - created) / 1000).toFixed(1)}s calls=${mine.length}`);
  console.log(`  queueMs(created->delivered)=${delivered - created}  providerStartAndThinkMs(delivered->first call)=${first - delivered}  interCallGapMs(LLM)=${gaps.toFixed(0)}`);
  console.log(`  toolMs=${sum("durationMs").toFixed(0)}  payloadBytes=${sum("responseTextBytes")}  screenshots=${sum("imageBlocks")}  screenshotBase64Bytes=${sum("imageBase64Bytes")}`);
  if (splitCalls.length) console.log(`  preBrokerMs=${splitCalls.reduce((s, c) => s + c.preBrokerMs, 0).toFixed(0)}  brokerMs=${splitCalls.reduce((s, c) => s + c.brokerMs, 0).toFixed(0)}  postBrokerMs=${splitCalls.reduce((s, c) => s + c.postBrokerMs, 0).toFixed(0)}  (calls with split: ${splitCalls.length})`);
  console.log("  tools: " + Object.entries(tools).map(([k, v]) => `${k} x${v.n}=${v.ms.toFixed(0)}ms/${v.bytes}B`).join("  "));
  console.log("  native phases: " + (Object.entries(phases).sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => `${k} x${v.n}=${v.ms.toFixed(0)}ms`).join("  ") || "none"));
  const routeMs = brokerCalls.filter((call) => call.receivedAt >= from && call.receivedAt <= to && call.taskId === id).reduce((s, c) => s + (c.durationMs ?? 0), 0);
  console.log(`  brokerRouteMs=${routeMs.toFixed(0)}  accessibilityReads=${phases["accessibility-read"]?.n ?? 0} (readMs=${(phases["accessibility-read"]?.ms ?? 0).toFixed(0)})  dispatchMs=${(phases["input-dispatch"]?.ms ?? 0).toFixed(0)}  verifyMs=${(phases["post-action-observation"]?.ms ?? 0).toFixed(0)}`);
}
if (synth.length) console.log(`\nowner synthesis (all, numbers only): ` + synth.slice(-10).map((s) => `${s.synthesisMs}ms/${s.outcome}`).join("  "));
