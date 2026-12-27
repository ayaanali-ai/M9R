import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("ordinary CI is manual only and engine releases remain tag-triggered", () => {
  const workflow = name => readFileSync(`.github/workflows/${name}.yml`, "utf8").replaceAll("\r\n", "\n");
  assert.match(workflow("ci"), /^on:\n  workflow_dispatch:\n+(?=\S)/m);
  assert.match(workflow("m9r-engine-release"), /^on:\n  push:\n    tags:\n      - 'm9r-engine-v\*'/m);
});

test("pre-push mirrors every CI run gate and dev install rejects a foreign working directory", () => {
  const scripts = JSON.parse(readFileSync("package.json")).scripts;
  const gates = scripts["verify:push"].split(" && ");
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(ci, /- run: npm run test:huddle\s/);
  assert.match(scripts["test:huddle"], /scripts\/voice\.test\.ts/);
  for (const [, command] of ci.matchAll(/- run: (npm .*run \S+)/g))
    assert.ok(gates.includes(command), command);
  assert.ok(gates.includes("cargo check --manifest-path native-input-host/Cargo.toml"));
  assert.match(readFileSync(".githooks/pre-push", "utf8"), /^npm run verify:push/m);
  const child = spawnSync(process.execPath, [resolve("scripts/install-dev.mjs")], { cwd: tmpdir(), encoding: "utf8" });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /designated folder/);
});

test("guardrails reject growth, unsafe LastError, root notes and cross-renderer imports even during update", () => {
  const cwd = mkdtempSync(join(tmpdir(), "m9r-rules-"));
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  const run = (...args) => spawnSync(process.execPath, [resolve("scripts/check-guardrails.mjs"), ...args], { cwd, encoding: "utf8" });
  const rules = "scripts/bloat-ratchet.json", main = "src/lib/native/a.ts";
  try {
    for (const dir of ["scripts", "src/lib/native", "native-input-host/src"]) mkdirSync(join(cwd, dir), { recursive: true });
    write(rules, JSON.stringify({ ceilings: { [main]: 2 }, legacy: [], rootDocs: ["README.md"] }));
    write("README.md", "Allowed");
    write(main, "a\nb\nc\n");
    write("src/lib/native/new.ts", "\n".repeat(401));
    write("native-input-host/src/local.rs", "if width == 0 { return Err(Error::from_thread()); }");
    write("random.md", "note");
    write("src/lib/native/lib.ts", 'export * from "@/components/ui"; import("../../../pill/src/view"); require("../../app/a");');
    for (const args of [[], ["--update-ratchet"]]) {
      const result = run(...args);
      assert.equal(result.status, 1);
      for (const word of ["ceiling", "400", "LastError", ".workcache/", "@/components/ui", "../../../pill", "../../app"]) assert.ok(result.stderr.includes(word), result.stderr);
      assert.equal(JSON.parse(readFileSync(join(cwd, rules))).ceilings[main], 2);
    }
    write(main, "a");
    write("src/lib/native/new.ts", "\n".repeat(400));
    write("native-input-host/src/local.rs", "// SAFETY: Win32 LastError set\nreturn Err(Error::from_thread());");
    write("src/lib/native/lib.ts", 'import "./a"; // import "@/app/ignored"');
    rmSync(join(cwd, "random.md"));
    const lowered = run("--update-ratchet");
    assert.equal(lowered.status, 0, lowered.stderr);
    assert.equal(JSON.parse(readFileSync(join(cwd, rules))).ceilings[main], 1);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
