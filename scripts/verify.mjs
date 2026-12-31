// Local feedback only. Push, candidate and install gates never depend on this selector.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, mkdirSync, openSync, closeSync, existsSync } from "node:fs";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { testSummary, skippedTestNames, unexpectedSkippedTests } from "./test-suite-runner-core.mjs";

const git = (...args) => execFileSync("git", args, { encoding:"utf8", maxBuffer:32*1024*1024 }).split("\0").filter(Boolean);
const inventory = () => git("ls-files","-z","--cached","--others","--exclude-standard","--","src","scripts");
// Use the same allowlist as run-test-suite all, including for edited tests.
const approved = new Set(JSON.parse(readFileSync(new URL("./test-files.json",import.meta.url),"utf8")).map(name=>"scripts/"+name));
const isTest = name => approved.has(name);

// Exact library cases only. The same Rust module also contains interactive probes.
export function trackingCases(files) {
  if(!files.some(f=>/^native-input-host\/src\/(eyes_capture|marker_frame|moving_marker|marker_scale)\.rs$/.test(f)))return [];
  const marker="eyes::browser::runner::marker::";
  return [
    "eyes::capture::tracking_readback_only_copies_dirty_playfield_rows",
    "eyes::capture::pre_input_frames_cannot_supply_a_new_target_or_leave_dirty_pixels_behind",
    "eyes::capture::readback_age_uses_microseconds_and_ignores_unavailable_clocks",
    marker+"frame::outer_window_request_tracks_only_visible_pixels",
    marker+"frame::capture_points_exclude_invisible_resize_borders",
    marker+"scale::new_antialiased_outline_on_clear_field_matches_before_full_scale",
    marker+"transition_frames_never_dispatch_or_replace_the_original_marker",
    marker+"animated_outline_keeps_identity_across_scale_and_subpixel_shifts",
  ];
}

function quickTracking(files){
  const names=trackingCases(files);
  if(!names.length)return;
  if(process.platform!=="win32")throw Error("Native capture feedback requires Windows");
  const result=spawnSync("cargo",["test","--offline","--locked","--manifest-path","native-input-host/Cargo.toml",
    "--lib","--","--exact","--test-threads=1",...names],{encoding:"utf8",windowsHide:true});
  const output=result.stdout??"";
  const lines=new Set(output.split(/\r?\n/));
  if(result.status!==0 || !names.every(n=>lines.has("test "+n+" ... ok"))){
    console.error(result.error?.message??result.stderr,output);
    throw Error("Native tracking feedback failed or a required case did not run");
  }
  console.log(output);
}

// Independent Chrome score and one isolated renderer trace, never task self-report.
export function assessRound(score, events) {
  const m=/^30 hits 0 misses (\d+)ms (\d+)$/.exec(score);
  if (!m) return {pass:false,reason:"missing perfect score"};
  const ms=Number(m[1]), start=Number(m[2]);
  const clicks=events.filter(e=>e.action==="click" && e.phase==="waypoint");
  const last=clicks.at(-1);
  const rendered=events.filter(e=>e.action==="click" && e.phase==="rendered").at(-1);
  if (clicks.length!==31 || !rendered || !clicks.every(e=>e.agentId===rendered.agentId)
      || last.x!==rendered.x || last.y!==rendered.y || rendered.at<last.at
      || Math.abs(clicks[0].at-start)>500 || Math.abs(last.at-start-ms)>500)
    return {pass:false,reason:"incomplete or unmatched click trace"};
  const tailMs=rendered.at-start-ms;
  return {ms,tailMs,pass:ms>0 && ms<2000 && tailMs<100 && rendered.at-last.at<100};
}

export function plan(changed) {
  if (!changed.length || changed.some(f=>!existsSync(f) || !(isTest(f) || /^src\/lib\/native\/[\w-]+\.ts$/.test(f)))) return null;
  if (changed.every(isTest)) return [...new Set(changed)].sort();
  const files = new Set(inventory().filter(f=>/\.[cm]?[jt]sx?$/.test(f) && existsSync(f)));
  const reverse = new Map();
  for (const file of files) {
    for (const {fileName:name} of ts.preProcessFile(readFileSync(file,"utf8"),true,true).importedFiles) {
      if (!name.startsWith(".") && !name.startsWith("@/")) continue;
      const path = name.startsWith("@/") ? "src/"+name.slice(2) : posix.join(posix.dirname(file),name);
      const stem = path.replace(/\.js$/,"");
      const target = [path,stem+".ts",stem+".tsx",stem+".js",stem+".mjs",stem+"/index.ts",stem+"/index.tsx"].find(p=>files.has(p));
      if (!target) continue;
      if (!reverse.has(target)) reverse.set(target,[]);
      reverse.get(target).push(file);
    }
  }
  const tests = new Set();
  for (const root of changed) {
    const seen = new Set([root]);
    for (const file of seen) for (const parent of reverse.get(file)??[]) seen.add(parent);
    const affected = [...seen].filter(isTest);
    if (!affected.length) return null;
    for (const file of affected) tests.add(file);
  }
  return [...tests].sort();
}

function run(label, args, checkTests=false) {
  const start = performance.now();
  const path = ".workcache/verify/"+label+"-"+process.pid+"-"+Date.now()+".log";
  const fd = openSync(path,"w");
  let result;
  try { result=spawnSync(process.execPath,args,{stdio:["ignore",fd,fd],windowsHide:true}); }
  finally { closeSync(fd); }
  const log = readFileSync(path,"utf8");
  const counts = checkTests ? testSummary(log) : null;
  const invalid = counts && (!counts.pass || counts.fail || counts.cancelled || counts.todo ||
    counts.skipped !== skippedTestNames(log).length || unexpectedSkippedTests(skippedTestNames(log)).length);
  const ok = result.status===0 && !invalid;
  console.log(ok?"PASS":"FAIL",label,Math.round(performance.now()-start)+"ms",counts??"",path);
  if (!ok) {
    console.error(result.error?.message ?? log.slice(-2400));
    process.exit(1);
  }
}

if (resolve(process.argv[1]??"")===fileURLToPath(import.meta.url)) {
  mkdirSync(".workcache/verify",{recursive:true});
  const changed = [...git("diff","--no-renames","--name-only","-z","HEAD"),...git("ls-files","--others","--exclude-standard","-z")];
  const quick = process.argv[2]==="--quick";
  if (process.argv.length !== (quick?3:2)) throw Error("Usage: npm run verify [-- --quick]");
  run("guardrails",["scripts/check-guardrails.mjs"]);
  const code = changed.filter(f=>!["AGENTS.md","CLAUDE.md","HANDOFF.md","docs/handoff-history.md"].includes(f) && !/^[^/]+\.(png|gif)$/i.test(f));
  const tests = plan(code);
  if (!code.length) console.log("No pending code changes against HEAD. Guardrails only.");
  else if (!tests && quick) {
    const edited = code.filter(f=>isTest(f) && existsSync(f));
    console.log("Broad change. Quick feedback only. Run npm run verify for full development checks.");
    quickTracking(code);
    if (edited.length) run("tests",["--import","./scripts/register-alias.mjs","--test","--test-concurrency=1",...edited],true);
  }
  else if (!tests) {
    console.log("Broad or unknown scope. Running existing full development checks.");
    run("full",["scripts/check-code.mjs","full","--serial"]);
    if (code.some(f=>f.startsWith("pill/"))) run("pill",["pill/node_modules/typescript/bin/tsc","--noEmit","-p","pill"]);
    if (code.some(f=>f.startsWith("native-input-host/"))) {
      const cargo=spawnSync("cargo",["test","--manifest-path","native-input-host/Cargo.toml"],{stdio:"inherit"});
      if(cargo.status!==0)process.exit(1);
    }
  } else {
    console.log("Selected",tests.length,"test files from static imports. Local feedback only.");
    run("tests",["--import","./scripts/register-alias.mjs","--test","--test-concurrency=1",...tests],true);
    if(!quick) {
      run("types",["node_modules/typescript/bin/tsc","--noEmit","-p","."]);
      run("lint",["node_modules/eslint/bin/eslint.js",...new Set([...code,...tests])]);
    }
  }
}
