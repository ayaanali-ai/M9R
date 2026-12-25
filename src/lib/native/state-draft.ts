/**
 * Copy-on-write view of a deeply frozen store snapshot. A mutator edits the draft as plain data; only the
 * objects it reads are shallow-copied, and finishDraft returns every untouched object by identity. A write
 * can then find its changed rows by comparing references instead of cloning and re-encoding all history.
 */
interface Draft { base: object; target: object; children: object[]; edited: boolean; final?: object }
const drafts = new WeakMap<object, Draft>();

export function draftOf<T extends object>(base: T): T {
  const target = (Array.isArray(base) ? base.slice() : { ...base }) as T;
  const state: Draft = { base, target, children: [], edited: false };
  const draft = new Proxy(target, {
    get(copy, key) {
      const value: unknown = Reflect.get(copy, key);
      // Frozen means committed. Everything a mutator adds is still mutable and needs no draft.
      if (value === null || typeof value !== "object" || !Object.isFrozen(value)) return value;
      const child = draftOf(value);
      state.children.push(child);
      Reflect.set(copy, key, child);
      return child;
    },
    // Plain assignment and array methods both reach defineProperty.
    defineProperty(copy, key, descriptor) {
      state.edited = true;
      return Reflect.defineProperty(copy, key, descriptor);
    },
    deleteProperty(copy, key) {
      state.edited = true;
      return Reflect.deleteProperty(copy, key);
    },
  });
  drafts.set(draft, state);
  return draft;
}

/** The committed data behind a draft nobody has changed yet, for read-only scans over a whole list. Never edit through it. */
export function committedView<T extends object>(value: T): Readonly<T> {
  const draft = drafts.get(value);
  return draft && !draft.edited && draft.children.every((child) => finishable(child)) ? draft.base as T : value;
}
const finishable = (value: object): boolean => {
  const draft = drafts.get(value)!;
  return !draft.edited && draft.children.every(finishable);
};

/** Filters or reorders a list by its committed data, and leaves an unchanged list untouched. */
export function retainIn<T extends object>(list: T[], keep: (items: readonly T[]) => T[]): T[] {
  const view = committedView(list) as readonly T[];
  const kept = keep(view);
  if (kept.length === view.length && kept.every((item, index) => item === view[index])) return list;
  const positions = new Map(view.map((item, index) => [item, index]));
  return kept.map((item) => list[positions.get(item)!]!);
}

function copyPlain(source: object): object {
  if (Array.isArray(source)) return source.map(finishDraft);
  const prototype: unknown = Object.getPrototypeOf(source);
  if (prototype !== Object.prototype && prototype !== null) return source;
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, finishDraft(value)]));
}

function sameFields(left: object, right: object): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && (!Array.isArray(left) || left.length === (right as unknown[]).length)
    && keys.every((key) => Object.hasOwn(right, key) && (left as Record<string, unknown>)[key] === (right as Record<string, unknown>)[key]);
}

/** Plain data for a draft or for new values that may contain drafts. New values are copied, so a caller's input is never frozen. */
export function finishDraft<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  const draft = drafts.get(value);
  if (!draft) return Object.isFrozen(value) ? value : copyPlain(value) as T;
  if (draft.final) return draft.final as T;
  let result = draft.base;
  if (draft.edited || draft.children.some((child) => finishDraft(child) !== drafts.get(child)!.base)) {
    const copy = copyPlain(draft.target);
    if (!sameFields(copy, draft.base)) result = copy;
  }
  draft.final = result;
  return result as T;
}
