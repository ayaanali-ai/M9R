import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { calculateRuntimeBuildId, createRuntimeBuildInfo, readManagedWebBrokerIdentity, readRuntimeBuildIdentity } from "../src/lib/native/runtime-build-identity";
import { writeRuntimeBuildManifest } from "./engine-build-transaction.mjs";

test("runtime identity verifies the running executable against the adjacent build manifest", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-runtime-identity-"));
  try {
    const executable = join(root, "m9r-engine.exe");
    const image = Buffer.from("current engine image");
    writeFileSync(executable, image);
    const digest = createHash("sha256").update(image).digest("hex");
    writeFileSync(join(root, "m9r-build-info.json"), JSON.stringify(createRuntimeBuildInfo({ "m9r-engine.exe": digest })));

    const identity = readRuntimeBuildIdentity(executable);
    assert.equal(identity.status, "verified");
    assert.equal(identity.artifact, "m9r-engine.exe");
    assert.equal(identity.actualSha256, digest);
    assert.match(identity.buildId ?? "", /^[a-f0-9]{64}$/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("runtime build identity is stable when SEA staging changes executable bytes", () => {
  const source = { sourceCommit: "a".repeat(40), sourceDirty: false };
  const first = calculateRuntimeBuildId({
    "m9r-engine.exe": "1".repeat(64),
    "m9r-web-broker.exe": "2".repeat(64),
    "m9r-overlay.exe": "3".repeat(64),
  }, source);
  const rebuilt = calculateRuntimeBuildId({
    "m9r-engine.exe": "4".repeat(64),
    "m9r-web-broker.exe": "5".repeat(64),
    "m9r-overlay.exe": "3".repeat(64),
  }, source);
  assert.equal(first, rebuilt);
});

test("runtime identity detects a stale or replaced executable without declaring the broker healthy", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-runtime-mismatch-"));
  try {
    const executable = join(root, "m9r-web-broker.exe");
    writeFileSync(executable, "stale executable");
    writeFileSync(join(root, "m9r-build-info.json"), JSON.stringify(createRuntimeBuildInfo({
      "m9r-web-broker.exe": createHash("sha256").update("expected executable").digest("hex"),
    })));

    const identity = readRuntimeBuildIdentity(executable);
    assert.equal(identity.status, "mismatch");
    assert.notEqual(identity.actualSha256, identity.expectedSha256);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("runtime identity refuses tampered manifests and labels development processes unmanaged", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-runtime-manifest-"));
  try {
    const executable = join(root, "m9r-engine.exe");
    writeFileSync(executable, "engine");
    const digest = createHash("sha256").update("engine").digest("hex");
    const manifest = createRuntimeBuildInfo({ "m9r-engine.exe": digest });
    writeFileSync(join(root, "m9r-build-info.json"), JSON.stringify({ ...manifest, buildId: "0".repeat(64) }));
    assert.equal(readRuntimeBuildIdentity(executable).status, "invalid_manifest");
    rmSync(join(root, "m9r-build-info.json"));
    assert.equal(readRuntimeBuildIdentity(join(root, "node.exe")).status, "unmanaged");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the engine packager manifest is accepted by the runtime identity verifier", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-runtime-packager-parity-"));
  try {
    const executable = join(root, "m9r-engine.exe");
    writeFileSync(executable, "packaged engine");
    const manifest = writeRuntimeBuildManifest(root, "2026-10-10T00:00:00.000Z");
    const identity = readRuntimeBuildIdentity(executable);
    assert.equal(identity.status, "verified");
    assert.equal(identity.buildId, manifest.buildId);
    assert.equal(identity.actualSha256, createHash("sha256").update("packaged engine").digest("hex"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a broker verified through its managed install record still reports the adjacent manifest's buildId (Section 5, live /health gap)", () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-managed-buildid-"));
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const executable = join(bin, "m9r-web-broker.exe");
    const image = Buffer.from("managed broker image");
    writeFileSync(executable, image);
    const digest = createHash("sha256").update(image).digest("hex");
    const info = createRuntimeBuildInfo({ "m9r-web-broker.exe": digest });
    writeFileSync(join(bin, "m9r-build-info.json"), JSON.stringify(info));
    writeFileSync(join(root, "web-broker-install.json"), JSON.stringify({ version: 1, path: executable, sha256: digest }));
    const identity = readManagedWebBrokerIdentity(executable);
    assert.equal(identity.status, "verified");
    assert.equal(identity.reason, "managed_broker_record");
    assert.equal(identity.buildId, readRuntimeBuildIdentity(executable).buildId);
    assert.match(identity.buildId ?? "", /^[a-f0-9]{64}$/);
    // Without a verifying adjacent manifest the record still verifies the exe but claims no buildId.
    rmSync(join(bin, "m9r-build-info.json"));
    assert.equal(readManagedWebBrokerIdentity(executable).buildId, undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
