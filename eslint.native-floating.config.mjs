// Fast, native-only variant of the floating-promise gate (check:native / lint:native). Only this one rule runs, and the
// TypeScript program is limited to the native/broker/CLI surface (scripts/tsconfig.native-lint.json) instead of the
// whole repository, because building that program -- not linting 179 files -- is what dominates the time.
import tsParser from "@typescript-eslint/parser";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import { floatingPromisesRule } from "./eslint.floating-promises.shared.mjs";

export default [{
  files: ["src/lib/native/**/*.ts", "scripts/m9r-*.ts"],
  languageOptions: { parser: tsParser, parserOptions: { project: ["./scripts/tsconfig.native-lint.json"], tsconfigRootDir: import.meta.dirname } },
  plugins: { "@typescript-eslint": tsPlugin },
  rules: { "@typescript-eslint/no-floating-promises": floatingPromisesRule },
}];
