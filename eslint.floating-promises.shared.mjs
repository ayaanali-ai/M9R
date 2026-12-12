// The one definition of the no-floating-promises gate, shared by eslint.config.mjs (full repo) and
// eslint.native-floating.config.mjs (the fast native-only inner loop) so the two can never drift apart.
export const floatingPromisesRule = ["error", {
  // node:test's runner owns the promise a top-level test()/describe()/it() call returns; the
  // test's own outcome is reported by the runner, so that promise is never "floating".
  allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["test", "it", "describe", "suite"] }],
}];
