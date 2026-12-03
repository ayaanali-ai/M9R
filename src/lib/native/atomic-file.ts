import { rename as renameCallback } from "node:fs";
import { promisify } from "node:util";

const WINDOWS_RENAME_RETRY_DELAYS_MS = [10, 30, 70] as const;
const renameAsync = promisify(renameCallback);

interface AtomicRenameDependencies {
  platform?: NodeJS.Platform;
  rename?: (source: string, destination: string) => void | Promise<void>;
  wait?: (milliseconds: number) => void | Promise<void>;
}

/**
 * Atomically replaces a state file, retrying only short-lived Windows
 * replacement failures. Permanent ACL/path failures still surface after this
 * bounded window.
 */
export async function renameStateFile(source: string, destination: string, dependencies: AtomicRenameDependencies = {}): Promise<void> {
  const platform = dependencies.platform ?? process.platform;
  const rename = dependencies.rename ?? renameAsync;
  const wait = dependencies.wait ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  let retry = 0;

  while (true) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const delay = WINDOWS_RENAME_RETRY_DELAYS_MS[retry];
      if (platform !== "win32" || delay === undefined || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) {
        throw error;
      }
      retry += 1;
      await wait(delay);
    }
  }
}
