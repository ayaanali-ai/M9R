import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";

// Mirrors local-store.ts's MAX_LOCAL_EVENT_HISTORY retention pattern (bound, don't grow forever),
// applied to append-only diagnostic log files instead of an in-memory array. broker.log and
// cursor-overlay-debug.log both grew unbounded before this -- the same missing pattern in two
// places, not two separate bugs.
export const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;

/**
 * Appends a line, then trims the file to its trailing maxBytes once it exceeds maxBytes + the
 * next write's worth of slack. Trimming lands on the next newline so a partial line is never
 * kept at the new start of the file. Errors are swallowed: diagnostic logging must never affect
 * caller behavior (same contract the two call sites already relied on individually).
 */
export function appendCappedLog(path: string, line: string, maxBytes: number = DEFAULT_MAX_LOG_BYTES): void {
  try {
    appendFileSync(path, line.endsWith("\n") ? line : `${line}\n`);
    trimLogFileIfOversized(path, maxBytes);
  } catch { /* diagnostic logging must never affect caller behavior */ }
}

/**
 * For logs written in many small, high-frequency chunks (e.g. a teed stdout/stderr stream) where
 * checking size on every single write would be wasteful: call this from an existing periodic timer
 * instead of after every write.
 */
export function trimLogFileIfOversized(path: string, maxBytes: number = DEFAULT_MAX_LOG_BYTES): void {
  try {
    const { size } = statSync(path);
    if (size <= maxBytes) return;
    const tail = readFileSync(path).subarray(size - maxBytes);
    const firstNewline = tail.indexOf(0x0a);
    const trimmed = firstNewline === -1 ? tail : tail.subarray(firstNewline + 1);
    writeFileSync(path, trimmed);
  } catch { /* diagnostic logging must never affect caller behavior */ }
}
