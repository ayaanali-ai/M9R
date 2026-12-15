/**
 * The ONE authority on whether a provider connection may start a turn (Section 4-2, audit #7).
 *
 * Four dispatch sources used to race on the same idle connection (the owner prompt queue, deliver(), the
 * workflow pump and the peer bridge). Each checked `active` and then awaited before setting it, so the loser
 * of the race failed permanently. Now every source takes a SYNCHRONOUS reservation before its first await;
 * contention returns undefined ("busy": retry later, never a failure), and the reservation is released in a
 * finally once the turn is running (or startup aborted).
 *
 * State per connection: idle | reserving | running | pausing | paused. `running`, `pausing` and `paused`
 * expose Map/Set-shaped views so existing turn bookkeeping keeps one source of truth instead of three.
 */
export type ConnectionDispatchState = "idle" | "reserving" | "running" | "pausing" | "paused";

export interface ConnectionReservation {
  readonly connectionId: string;
  readonly source: string;
  release(): void;
}

export interface ConnectionDispatcher<TRunning> {
  /** Synchronous. Undefined when the connection is reserved, running or pausing. */
  reserve(connectionId: string, source: string): ConnectionReservation | undefined;
  /** reserving, running or pausing: another dispatch must not start now. */
  busy(connectionId: string): boolean;
  interrupt(connectionId: string, turn: TRunning, stop: () => Promise<void>): Promise<void>;
  state(connectionId: string): ConnectionDispatchState;
  readonly running: Map<string, TRunning>;
  readonly pausing: Map<string, Promise<boolean>>;
  readonly paused: Set<string>;
}

export function createConnectionDispatcher<TRunning>(options: {
  /** Called when a reservation is released and the connection is neither running nor pausing. */
  onIdle?: (connectionId: string) => void;
} = {}): ConnectionDispatcher<TRunning> {
  const reservations = new Map<string, ConnectionReservation>();
  const running = new Map<string, TRunning>();
  const pausing = new Map<string, Promise<boolean>>();
  const paused = new Set<string>();
  const busy = (connectionId: string) => reservations.has(connectionId) || running.has(connectionId) || pausing.has(connectionId);
  return {
    running, pausing, paused,
    busy,
    async interrupt(connectionId, turn, stop) {
      await stop();
      // An acknowledged interrupt may precede the stream's final event indefinitely.
      if (running.get(connectionId) !== turn) return;
      running.delete(connectionId);
      if (!busy(connectionId)) options.onIdle?.(connectionId);
    },
    state(connectionId) {
      if (pausing.has(connectionId)) return "pausing";
      if (running.has(connectionId)) return "running";
      if (reservations.has(connectionId)) return "reserving";
      return paused.has(connectionId) ? "paused" : "idle";
    },
    reserve(connectionId, source) {
      if (busy(connectionId)) return undefined;
      const reservation: ConnectionReservation = {
        connectionId, source,
        release() {
          if (reservations.get(connectionId) !== reservation) return;
          reservations.delete(connectionId);
          if (!running.has(connectionId) && !pausing.has(connectionId)) options.onIdle?.(connectionId);
        },
      };
      reservations.set(connectionId, reservation);
      return reservation;
    },
  };
}
