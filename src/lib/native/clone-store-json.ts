// Store snapshots are plain JSON. Copy mutable containers only. structuredClone
// serializes and reallocates even multi-megabyte immutable result strings.
export function cloneStoreJson<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(cloneStoreJson) as T;
  const copy = { ...value };
  for (const key of Object.keys(copy) as (keyof T)[]) copy[key] = cloneStoreJson(copy[key]);
  return copy;
}
