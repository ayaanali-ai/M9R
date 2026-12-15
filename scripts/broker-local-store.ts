import { createLocalStore, type LocalStore } from "@/lib/native/local-store";
import { createWorkerLocalStore, type WorkerLocalStore } from "@/lib/native/local-store-worker";

// The single-executable runtime ships only the broker entry. No sibling JS files are available.
declare const __m9rStoreWorker: string;

export async function createBrokerLocalStore(root: string): Promise<WorkerLocalStore | LocalStore> {
  if (typeof __m9rStoreWorker === "string") {
    return createWorkerLocalStore(root, { workerSource: __m9rStoreWorker, lockWaitMs: 400 });
  }
  // Source checkouts can run without the CLI bundler. Keep the direct-store fallback local to development.
  try {
    const { bundleLocalStoreWorker } = await import("./local-store-worker-bundle.mjs");
    return await createWorkerLocalStore(root, { workerSource: bundleLocalStoreWorker(), lockWaitMs: 400 });
  } catch (error) {
    console.error("[m9r-web-broker] Development store worker unavailable, using direct store", error);
    return createLocalStore(root, { lockWaitMs: 400 });
  }
}
