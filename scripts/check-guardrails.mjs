import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";

const config = "scripts/bloat-ratchet.json";
const rules = JSON.parse(readFileSync(config, "utf8"));
const update = process.argv.includes("--update-ratchet");
const pending = new Set(Object.keys(rules.ceilings));
function fail(message) {
  console.error(message);
  process.exitCode = 1;
}
for (const name of readdirSync(".").sort()) {
  if (/\.md$/i.test(name) && !rules.rootDocs.includes(name))
    fail("[root Markdown] " + name + " is not a canonical document. Move temporary notes to .workcache/.");
}

function checkRust(file, source) {
  const lines = source.split("\n");
  const code = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"/g, s => s.replace(/[^\n]/g, " "));
  for (const match of code.matchAll(/\bError\s*::\s*from_thread\s*\(\s*\)/g)) {
    const i = code.slice(0, match.index).split("\n").length - 1;
    const before = (lines[i - 1] ?? "").trim();
    if (/^\/\/ SAFETY: Win32 LastError set\b/.test(before)) continue;
    const prefix = code.slice(0, match.index).replace(/(?:return\s+Err\s*\(|let\s+\w+\s*=\s*)?(?:windows::core::)?$/, "");
    // Recognize direct GDI handle checks and immediate BOOL failures. Other APIs need the annotation.
    const handle = /(?:if\s+SelectObject\([^;{}]+\)|let\s+(\w+)\s*=\s*CreateCompatibleDC\([^;{}]+\);\s*if\s+\1)\.is_invalid\(\)\s*\{\s*$/;
    const bool = /if\s+!(?:GetWindowRect|GetClientRect|GetCursorPos|SetCursorPos|BitBlt|PrintWindow)\([^;{}]+\)(?:\.as_bool\(\))?\s*\{\s*$/;
    if (handle.test(prefix) || bool.test(prefix)) continue;
    fail("[Win32 LastError] " + file + ":" + (i + 1) + " reads Error::from_thread() without a checked API failure. Local validation does not set LastError. Return an explicit error or document the preceding API with // SAFETY: Win32 LastError set.");
  }
}

function checkImports(file, source) {
  for (const { fileName: spec, pos } of ts.preProcessFile(source, true, true).importedFiles) {
    const name = spec.replaceAll("\\", "/").replace(/^@\//, "src/");
    const path = posix.normalize(name.startsWith(".") ? posix.join(posix.dirname(file), name) : name).replace(/^\/+/, "");
    if (/^(?:src\/(?:app|components)|(?:src\/)?(?:overlay|pill))(?:\/|$)/i.test(path))
      fail("[native boundary] " + file + ":" + source.slice(0, pos).split("\n").length + " imports " + spec + ". Move shared contracts to a renderer-independent module.");
  }
}

function scan(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name, "en"))) {
    const file = dir + "/" + entry.name;
    if (entry.isSymbolicLink()) { fail("[native source] Replace redirected path " + file + " with a regular file or directory."); continue; }
    if (entry.isDirectory()) { scan(file); continue; }
    if (!/\.(?:[cm]?[jt]sx?|rs)$/i.test(file)) continue;
    if (!entry.isFile()) { fail("[native source] Replace redirected file " + file + " with a regular file."); continue; }
    const source = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
    const count = source ? source.split("\n").length - Number(source.endsWith("\n")) : 0;
    const tracked = pending.delete(file);
    const limit = tracked ? rules.ceilings[file] : 400;
    if (count > limit && (tracked || !rules.legacy.includes(file)))
      fail("[size ceiling] " + file + " has " + count + " lines, limit " + limit + ". Delete duplicate code or extract a focused module.");
    if (tracked && update && count < limit) rules.ceilings[file] = count;
    if (file.endsWith(".rs")) checkRust(file, source);
    else if (file.startsWith("src/lib/native/")) checkImports(file, source);
  }
}
for (const dir of ["src/lib/native", "native-input-host/src"]) {
  try { scan(dir); }
  catch (error) { fail("[native scan] Restore readable sources under " + dir + ". " + error.message); }
}
for (const file of pending) fail("[size ceiling] Missing " + file + ". Restore it or explicitly review retirement of its ceiling.");
if (!process.exitCode) {
  if (update) writeFileSync(config, JSON.stringify(rules, null, 2) + "\n");
  console.log("Guardrails passed.");
}
