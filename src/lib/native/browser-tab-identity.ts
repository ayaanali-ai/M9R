import type { createWindowsDesktopStageManager, NativeWindowStructure, NativeWindowStructureElement } from "./windows-desktop-stage";

type Manager = ReturnType<typeof createWindowsDesktopStageManager>;
export type BrowserTabIdentity = { identity: string; path: number[]; runtimeId: number[] };

export function observedBrowserTab(elements: Iterable<NativeWindowStructureElement>): BrowserTabIdentity | undefined {
  const tree = [...elements];
  const documents = tree.filter((element) => element.role === "document").map((element) => element.path);
  const selected = tree.filter((element) => element.role === "tab item" && element.selected === true
    && !documents.some((path) => path.length < element.path.length && path.every((part, index) => part === element.path[index])));
  const shallowest = Math.min(...selected.map((element) => element.depth));
  const candidates = selected.filter((element) => element.depth === shallowest);
  const tab = candidates.length === 1 ? candidates[0] : undefined;
  return tab?.runtimeId?.length ? { identity: JSON.stringify(tab.runtimeId), path: [...tab.path], runtimeId: [...tab.runtimeId] } : undefined;
}

/** Names the selected tab of a window read that stopped before it reached the browser's tab strip (T836, T838). */
export function createBrowserTabStrips(manager: Pick<Manager, "windowStructure">) {
  const strips = new Map<string, { path: number[]; runtimeId: number[] }>();
  const readTabs = new WeakMap<object, BrowserTabIdentity>();

  async function selectedTab(key: string, pid: number, windowId: string): Promise<BrowserTabIdentity | undefined> {
    const root = strips.get(key);
    if (!root) return undefined;
    const strip = await manager.windowStructure(pid, windowId, { maxElements: 100, maxDepth: 1, root, fresh: true }).catch(() => undefined);
    return strip ? observedBrowserTab(strip.elements) : undefined;
  }

  async function attribute(key: string, pid: number, windowId: string, bounded: boolean, read: () => Promise<NativeWindowStructure>): Promise<NativeWindowStructure> {
      const structure = await read();
      const tab = observedBrowserTab(structure.elements);
      if (tab) {
        const parent = structure.elements.find((element) => element.path.length === tab.path.length - 1
          && element.path.every((part, index) => part === tab.path[index]));
        strips.delete(key);
        if (parent?.runtimeId?.length) strips.set(key, { path: [...parent.path], runtimeId: [...parent.runtimeId] });
        while (strips.size > 64) strips.delete(strips.keys().next().value!);
        return structure;
      }
    if(bounded){
      const current=await selectedTab(key,pid,windowId);
      if(current)readTabs.set(structure,current);
    }
    return structure;
  }

  return { attribute, tabOf: (structure: NativeWindowStructure) => observedBrowserTab(structure.elements) ?? readTabs.get(structure) };
}
