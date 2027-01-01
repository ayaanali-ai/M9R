import { execFileSync, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { relative, resolve, isAbsolute } from "node:path";

const tests = [...new Set(process.argv.slice(2).map(file => {
  const path = relative(realpathSync("."), realpathSync(file));
  if (isAbsolute(path) || path.startsWith("..") || !/\.test\.[cm]?[jt]s$/.test(path))
    throw Error("Specify repository test files only");
  return resolve(path);
}))];
if (!tests.length) throw Error("Usage: npm run verify:fast -- scripts/example.test.ts");
const git = (...args) => execFileSync("git", args, {encoding:"utf8",maxBuffer:16<<20}).split("\0");
const lint = [...new Set([...git("diff","HEAD","--name-only","--diff-filter=ACMRT","-z"),
  ...git("ls-files","--others","--exclude-standard","-z")])]
  .filter(f => /\.[cm]?[jt]sx?$/.test(f) && existsSync(f));
function run(name,args) {
  const start=performance.now();
  return new Promise((done,reject)=>{
    const child=spawn(process.execPath,args,{stdio:"inherit",windowsHide:true});
    child.on("error",reject);
    child.on("close",code=>{
      console.log(name,Math.round(performance.now()-start),"ms",code===0?"PASS":"FAIL");
      if(code!==0)process.exitCode=1;
      done();
    });
  });
}
console.log("Changed lint inputs:",lint.length,"Selected tests:",tests.length);
await Promise.all([
  run("types",["node_modules/typescript/bin/tsc","--noEmit","-p","."]),
  ...(lint.length?[run("lint",["node_modules/eslint/bin/eslint.js","--",...lint])]:[]),
  run("tests",["--import","./scripts/register-alias.mjs","--test",...tests])
]);
