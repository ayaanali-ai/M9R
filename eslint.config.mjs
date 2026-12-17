import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { floatingPromisesRule } from "./eslint.floating-promises.shared.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // This test is plain CommonJS by design (package.json has no "type":
  // "module", and it runs directly with `node`) and exercises the public demo
  // overlay with node:vm. Converting it to import would change its execution.
  {
    files: ["scripts/try-presence-cursor-slots.test.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Gate 2A: floating promises are a hard error in product source and broker/CLI entry scripts.
  // Type-aware (projectService) because no-floating-promises needs the checker. Never silence
  // this with eslint-disable: await the promise, or attach an explicit .catch and void it.
  {
    files: ["src/**/*.ts", "src/**/*.tsx", "scripts/m9r-*.ts"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/no-floating-promises": floatingPromisesRule },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "overlay/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The CLI analyzer ships its own tsconfig/eslint setup; do not lint it
    // from the website root.
    "runleak-analyzer-mvp/**",
    // Standalone pitch-deck build helper (plain Node script, not app source).
    "oathlock-deck/**",
    // Generated CLI distributable (compiled from src by scripts/build-cli.mjs).
    "cli/dist/**",
    // Claude worktrees are separate generated checkouts, not this repository's
    // source tree. Linting them duplicates failures and makes the root result
    // depend on another agent's temporary workspace.
    ".claude/**",
    "docs/archive/**",
    "launch-site/**",
    "engine/**",
    ".workcache/**",
    // Local runtime state, generated bundles and temporary workspaces outside CI.
    ".oathlock/**", ".playwright-mcp/**", ".vercel/**", "scratchpad_local/**",
    ".agents/**", ".grok/**", ".gstack/**", ".hermes/**",
    ".m9r/**", ".m9r-coordinator-worker-*/**", ".test-tmp/**",
    "diagnostics/**", "**/.wrangler/**", ".open-next/**", "dist/**", "pill/dist/**",
    ".artifact-scratch/**", ".release-excluded/**", ".worktrees/**",
  ]),
]);

export default eslintConfig;
