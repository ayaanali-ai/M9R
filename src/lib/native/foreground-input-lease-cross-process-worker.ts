/**
 * Real-process helper for foreground-input-lease.test.ts's cross-process regression coverage.
 * Spawned as a separate OS process (not an in-process mock) so lock acquisition, staleness
 * reclamation, and release races are exercised against real Windows filesystem semantics
 * (real file handles, real EPERM/EBUSY timing) instead of simulated failures.
 *
 * Protocol: argv[2] is the lock directory path, argv[3] is this process's owner label.
 * Prints exactly one line, "ACQUIRED", to stdout once the lease is held, then holds it until
 * killed (so the parent test can measure a second process waiting, and can simulate a crashed
 * holder with child.kill() rather than a clean release).
 */
import { createForegroundInputLease } from "./foreground-input-lease";

const lockPath = process.argv[2];
const owner = process.argv[3] ?? "worker";

void createForegroundInputLease({ lockPath, pollMs: 25, staleMs: 60_000 }).run(owner, undefined, async () => {
  process.stdout.write("ACQUIRED\n");
  // An unresolved Promise alone does not keep Node's event loop alive -- with no other
  // pending handle, this process would exit normally within milliseconds of printing
  // "ACQUIRED", making the real holder look dead to the waiting test almost immediately.
  // A recurring timer is a genuine pending handle, so the process (and the real OS PID the
  // test is checking) stays alive until explicitly killed, same as an actual long-running
  // foreground-input holder would.
  await new Promise(() => setInterval(() => undefined, 1000));
});
