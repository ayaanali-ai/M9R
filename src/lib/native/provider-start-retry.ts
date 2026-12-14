import { classifyProviderFailure } from "./provider-health";

/**
 * A provider's own background service can need longer than its built-in start limit, typically right after the laptop wakes
 * (OpenCode gives up at about 30 seconds and is ready moments later). Wait for that, a bounded number of times.
 */
export const PROVIDER_START_RETRY_DELAYS_MS: readonly number[] = [5_000, 20_000, 60_000];

export interface ProviderStartRetry {
  handle: string;
  firstError: string;
  delaysMs?: readonly number[];
  /** Starts the provider; a concurrent start for a new message is joined by the supervisor, not duplicated. */
  attempt: () => Promise<void>;
  /** False once the provider is up, stopped or paused by the owner, or M9R is closing. */
  wanted: () => boolean;
  log: (line: string) => void;
}

/** Each wait is one unreferenced timer. Sign-in, quota and model problems are never retried: waiting cannot fix them. */
export async function retryProviderStart(input: ProviderStartRetry): Promise<void> {
  let error = input.firstError;
  for (const [index, delay] of (input.delaysMs ?? PROVIDER_START_RETRY_DELAYS_MS).entries()) {
    if (!classifyProviderFailure(input.handle, error).retryable) return;
    await new Promise<void>((resolve) => { setTimeout(resolve, delay).unref?.(); });
    if (!input.wanted()) return;
    try {
      await input.attempt();
      input.log(`M9R managed provider @${input.handle} started on retry ${index + 1}`);
      return;
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
      input.log(`M9R managed provider @${input.handle} did not start on retry ${index + 1}: ${error}`);
    }
  }
}
