import { appendFileSync, openSync, closeSync, readSync, statSync, writeFileSync } from "node:fs";
import { appendFile, open, stat, writeFile } from "node:fs/promises";
import { Writable } from "node:stream";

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
    const file = openSync(path, "r");
    const tail = Buffer.allocUnsafe(maxBytes);
    try {
      if (readSync(file, tail, 0, maxBytes, size - maxBytes) !== maxBytes) return;
    } finally { closeSync(file); }
    writeFileSync(path, completeLines(tail));
  } catch { /* diagnostic logging must never affect caller behavior */ }
}

function completeLines(tail: Buffer) {
  const newline = tail.indexOf(0x0a);
  return newline === -1 ? tail : tail.subarray(newline + 1);
}

// Keep rotation in the same asynchronous write queue as the tee. The next
// batch cannot append until the bounded tail has been written back.
export function createCappedLogStream(path: string, maxBytes = DEFAULT_MAX_LOG_BYTES, checkEveryBytes = 1024 * 1024) {
  let queuedBytes = 0;
  async function flush(chunk: Buffer) {
    await appendFile(path, chunk);
    queuedBytes += chunk.length;
    if (queuedBytes < checkEveryBytes) return;
    queuedBytes = 0;
    const { size } = await stat(path);
    if (size <= maxBytes) return;
    const file = await open(path, "r");
    const tail = Buffer.allocUnsafe(maxBytes);
    try {
      const { bytesRead } = await file.read(tail, 0, maxBytes, size - maxBytes);
      if (bytesRead !== maxBytes) return;
    } finally { await file.close(); }
    await writeFile(path, completeLines(tail));
  }
  const write = (chunk: Buffer, done: () => void) => {
    void flush(chunk).catch(() => undefined).then(done);
  };
  return new Writable({
    write(chunk, _, done) { write(chunk, done); },
    writev(chunks, done) { write(Buffer.concat(chunks.map(item => item.chunk)), done); },
  });
}
