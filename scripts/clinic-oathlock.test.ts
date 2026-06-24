// Tests for the /clinic analyzer's OathLock trace v0 support, alongside the
// preserved legacy prompt-block path. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isOathlockTraceV0,
  analyzeOathlockTraceV0,
  buildOathlockCleanSample,
  buildOathlockMessySample,
  buildSampleTrace,
  analyzeRepeatedContext,
  TraceFormatError,
  OATHLOCK_TRACE_CAVEAT,
} from "@/lib/clinicAnalyzer";

test("detects OathLock trace v0 by schema and by structural fields", () => {
  assert.equal(isOathlockTraceV0(buildOathlockCleanSample()), true);
  assert.equal(isOathlockTraceV0(buildOathlockMessySample()), true);
  // structural-only: no schema, but OathLock-style step fields present
  const structural = {
    steps: [
      {
        actor: "agent",
        tool_name: "read_file",
        tool_input_summary: "x",
        files_read: ["a.ts"],
        shell_commands: [],
        missing_metadata: [],
      },
    ],
  };
  assert.equal(isOathlockTraceV0(structural), true);
  // legacy prompt-block trace must NOT be detected as OathLock v0
  assert.equal(isOathlockTraceV0(buildSampleTrace()), false);
});

test("OathLock clean trace parses and returns 2 findings", () => {
  const r = analyzeOathlockTraceV0(buildOathlockCleanSample());
  assert.equal(r.kind, "oathlock_v0");
  assert.equal(r.variant, "clean");
  assert.equal(r.stepCount, 7);
  assert.equal(r.findingCount, 2);
  assert.ok(r.caveats.includes(OATHLOCK_TRACE_CAVEAT));
});

test("OathLock messy trace parses and returns 6 findings", () => {
  const r = analyzeOathlockTraceV0(buildOathlockMessySample());
  assert.equal(r.variant, "messy");
  assert.equal(r.stepCount, 10);
  assert.equal(r.findingCount, 6);
  const types = r.findings.map((f) => f.type);
  for (const t of ["redundant_file_read", "bloated_tool_output", "retry_spiral", "missing_usage_metadata"]) {
    assert.ok(types.includes(t as (typeof types)[number]), `expected ${t} to fire`);
  }
  // model_overkill must not be claimed unless it actually fires
  assert.equal(types.includes("model_overkill"), false);
  assert.match(r.missingMetadataNote, /missing/i);
});

test("legacy prompt-block sample still works unchanged", () => {
  const r = analyzeRepeatedContext(buildSampleTrace());
  assert.equal(r.findingCount, 1);
  assert.equal(r.findings[0].type, "repeated_context");
});

test("unsupported shape: not OathLock v0 and legacy path throws TraceFormatError", () => {
  const junk = { foo: "bar", numbers: [1, 2, 3] };
  assert.equal(isOathlockTraceV0(junk), false);
  assert.throws(() => analyzeRepeatedContext(junk), TraceFormatError);
});
