// Shared teardown for tests that open a LocalStore: an open SQLite handle makes its directory undeletable on Windows
// (EPERM/EBUSY), so rmSync must close every store opened under the path first. Use these two in place of the real
// createLocalStore and node:fs rmSync.
import { rmSync as removeTree, type RmOptions } from "node:fs";
import { resolve, sep } from "node:path";
import { createLocalStore as openLocalStore, type LocalStore } from "@/lib/native/local-store";

const open = new Set<{ root: string; store: LocalStore }>();

export function createLocalStore(root: string, deps?: Parameters<typeof openLocalStore>[1]): LocalStore {
  const store = openLocalStore(root, deps);
  open.add({ root: resolve(root), store });
  return store;
}

/** Close every tracked store under `path` (for tests that remove the directory by another means, e.g. fs/promises). */
export function closeTrackedStores(path: string): void {
  const target = resolve(path);
  for (const entry of [...open]) {
    if (entry.root === target || entry.root.startsWith(target + sep)) {
      try { entry.store.close(); } catch { /* already closed */ }
      open.delete(entry);
    }
  }
}

export function rmSync(path: string, options?: RmOptions): void {
  closeTrackedStores(path);
  removeTree(path, options);
}
