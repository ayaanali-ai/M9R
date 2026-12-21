import { AsyncLocalStorage } from "node:async_hooks";
import type { createWindowsDesktopStageManager, NativePointControl } from "./windows-desktop-stage";

type Point = { x: number; y: number };
export type OwnerPointer = { get(): Promise<Point>; restore(x: number, y: number, injected: Point): Promise<void> };
type Manager = ReturnType<typeof createWindowsDesktopStageManager>;

/** Whether UI Automation can click this control itself. One offering both toggle and select is ambiguous, so it is not. */
export function hasSemanticClick(control: NativePointControl): boolean {
  return control.supportsInvoke !== false || (control.supportsToggle === true) !== (control.supportsSelect === true);
}

/**
 * Keeps the owner's hand in charge of the mouse (T837). Only an action that physically injects pointer input samples the
 * owner's position, at its first injection. Keyboard input never reads or sets the pointer. Afterwards the position is
 * handed back together with the point M9R left the pointer at; Windows restores it only if it is still there.
 */
export function createOwnerPointerGuard(manager: Manager, pointer: OwnerPointer) {
  const turns = new AsyncLocalStorage<{ owner?: Point; sampled?: true; injected?: Point }>();
  async function inject<T>(end: Point, send: () => Promise<T>): Promise<T> {
    const turn = turns.getStore();
    if (!turn) return (await preserve(() => inject(end, send))).value;
    if (!turn.sampled) {
      turn.sampled = true;
      turn.owner = await pointer.get().catch(() => undefined);
    }
    turn.injected = end;
    return send();
  }
  const guarded: Manager = { ...manager,
    sendClick: (...args: Parameters<Manager["sendClick"]>) => inject({ x: args[2], y: args[3] }, () => manager.sendClick(...args)),
    sendScroll: (...args: Parameters<Manager["sendScroll"]>) => inject({ x: args[2], y: args[3] }, () => manager.sendScroll(...args)),
    sendDrag: (...args: Parameters<Manager["sendDrag"]>) => inject({ x: args[4], y: args[5] }, () => manager.sendDrag(...args)),
  };
  /** Runs one foreground dispatch, then gives the pointer back. A failed restore never fails the delivered action. */
  async function preserve<T>(dispatch: () => Promise<T>): Promise<{ value: T; restoreFailed: boolean }> {
    const turn: { owner?: Point; sampled?: true; injected?: Point } = {};
    let restoreFailed = false;
    const giveBack = async () => {
      if (turn.owner && turn.injected) await pointer.restore(turn.owner.x, turn.owner.y, turn.injected).catch(() => { restoreFailed = true; });
    };
    let value: T;
    try { value = await turns.run(turn, dispatch); } finally { await giveBack(); }
    return { value, restoreFailed };
  }
  return { manager: guarded, preserve };
}
