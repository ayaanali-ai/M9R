export const STREAM_HOST_IDLE_MS = 30_000;

/**
 * One native helper process per input stream, opened on first use. A stream exists for every agent session and for every app
 * window that agent touches, so a helper that has nothing to do closes itself; the next action opens a new one. It is never
 * closed during a request, nor while `held` says it must keep watching the owner's input.
 */
export function createStreamHosts<H extends { close(): void }>(open: (streamId: string) => H, held: (streamId: string) => boolean, idleMs = STREAM_HOST_IDLE_MS) {
  const hosts = new Map<string, { host: H; inFlight: number; idle?: NodeJS.Timeout }>();

  function close(streamId: string): void {
    const entry = hosts.get(streamId);
    if (!entry) return;
    clearTimeout(entry.idle);
    hosts.delete(streamId);
    entry.host.close();
  }

  return {
    async use<T>(streamId: string, request: (host: H) => Promise<T>): Promise<T> {
      const entry = hosts.get(streamId) ?? { host: open(streamId), inFlight: 0 };
      hosts.set(streamId, entry);
      clearTimeout(entry.idle);
      entry.inFlight++;
      try { return await request(entry.host); }
      finally {
        if (--entry.inFlight === 0 && hosts.get(streamId) === entry) {
          const whenIdle = () => {
            entry.idle = setTimeout(() => { if (held(streamId)) whenIdle(); else close(streamId); }, idleMs);
            entry.idle.unref();
          };
          whenIdle();
        }
      }
    },
    close,
    closeAll(): void { for (const streamId of [...hosts.keys()]) close(streamId); },
  };
}
