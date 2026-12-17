import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs, { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { appendCappedLog, createCappedLogStream, trimLogFileIfOversized } from "@/lib/native/capped-log";

test("capped diagnostic logs remain bounded during sustained appends and retain complete tail lines", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-capped-log-"));
  const path = join(root, "broker.log");
  try {
    for (let index = 0; index < 200; index += 1) {
      appendCappedLog(path, `${String(index).padStart(4, "0")}: ${"x".repeat(96)}`, 2_048);
      assert.ok(statSync(path).size <= 2_048, `log exceeded cap after append ${index}`);
    }
    trimLogFileIfOversized(path, 2_048);
    const lines = readFileSync(path, "utf8").trimEnd().split("\n");
    assert.ok(lines.length > 1);
    assert.equal(lines.at(-1), `0199: ${"x".repeat(96)}`);
    assert.ok(lines.every((line) => /^\d{4}: x+$/.test(line)), "trimming must not leave a partial first line");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the broker stream tee trims queued writes after its flush fence under sustained output", async t => {
  const read = t.mock.method(fs, "readFileSync");
  const write = t.mock.method(fs, "writeFileSync");
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const root = mkdtempSync(join(tmpdir(), "m9r-broker-log-stream-"));
  const path = join(root, "broker.log");
  const stream = createCappedLogStream(path, 32_768, 8_192);
  try {
    for (let index = 0; index < 500; index += 1) stream.write(`${String(index).padStart(4, "0")}: ${"x".repeat(248)}\n`);
    await new Promise<void>((resolve, reject) => { stream.end(resolve); stream.once("error", reject); });
    assert.equal(read.mock.callCount() + write.mock.callCount(), 0, "blocking log rotation");
    assert.ok(statSync(path).size <= 32_768, "broker tee should remain within the configured cap after queued writes flush");
    const lines = readFileSync(path, "utf8").trimEnd().split("\n");
    assert.equal(lines.at(-1), `0499: ${"x".repeat(248)}`);
    assert.ok(lines.every((line) => /^\d{4}: x+$/.test(line)), "stream trimming should preserve complete tail lines");
  } finally {
    stream.destroy();
    rmSync(root, { recursive: true, force: true });
  }
});

test("cursor diagnostics use the asynchronous capped stream", () => {
  const driver = readFileSync("src/lib/native/cua-stage-driver.ts","utf8");
  assert.match(driver.match(/.{0,100}cursor-dispatch-diagnostic\.log.*/)?.[0] ?? "", /createCappedLogStream/);
});
