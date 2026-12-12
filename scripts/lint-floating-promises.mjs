// Usage: node scripts/lint-floating-promises.mjs [--scope=native|all] [--cache]
//   --scope=all     (default) every file the rule covers: the gate for CI, Guard 3B and check:full.
//   --scope=native  only src/lib/native and the broker/CLI entry scripts, linted against a narrow TypeScript program
//                   (eslint.native-floating.config.mjs): the fast inner loop for check:native.
//   --cache         reuse ESLint's content cache (.workcache/eslint-floating-cache); local feedback only, never CI/Guard 3B.
// Gate 2A: a type-aware `@typescript-eslint/no-floating-promises` run over product source and the broker/CLI entry
// scripts (the file set is declared in eslint.config.mjs). Only this one rule gates the run; the repo's other lint
// findings are reported by `npm run lint` and are not this gate's concern. Exit 0 only for 0 violations and a clean
// ESLint run (a crash, config error, or parse failure on a covered file also fails the gate).
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RULE = "@typescript-eslint/no-floating-promises";
const scope = (process.argv.find((arg) => arg.startsWith("--scope=")) ?? "--scope=all").slice("--scope=".length);
if (scope !== "all" && scope !== "native") { console.error(`FLOATING_PROMISES_ERROR unknown scope "${scope}" (use native or all).`); process.exit(2); }
const globs = scope === "native" ? ["src/lib/native/**/*.ts", "scripts/m9r-*.ts"] : ["src/**/*.ts", "src/**/*.tsx", "scripts/m9r-*.ts"];
const configArgs = scope === "native" ? ["--config", "eslint.native-floating.config.mjs"] : [];
const cacheArgs = process.argv.includes("--cache") ? ["--cache", "--cache-strategy", "content", "--cache-location", ".workcache/eslint-floating-cache"] : [];
const result = spawnSync(process.execPath, [join(root, "node_modules", "eslint", "bin", "eslint.js"),
  "--no-warn-ignored", "-f", "json", ...configArgs, ...cacheArgs, ...globs],
{ cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });

let report;
try { report = JSON.parse(result.stdout); } catch {
  console.error(`FLOATING_PROMISES_ERROR eslint did not produce a report (exit ${result.status}).\n${result.stderr}`);
  process.exit(2);
}
const violations = [];
const broken = [];
for (const file of report) {
  for (const message of file.messages) {
    const at = `${relative(root, file.filePath)}:${message.line}`;
    if (message.ruleId === RULE) violations.push(`${at}  ${message.message.split("\n")[0]}`);
    else if (message.fatal) broken.push(`${at}  ${message.message}`);
  }
}
for (const line of [...violations, ...broken]) console.error(line);
console.log(`FLOATING_PROMISES scope=${scope} files=${report.length} violations=${violations.length} unparsable=${broken.length}`);
process.exit(violations.length === 0 && broken.length === 0 ? 0 : 1);
