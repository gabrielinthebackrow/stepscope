// Changed values between two consecutive steps (F31).
import type { Frame, HeapObject, Oid, State, Value } from "@/trace/types";

/** Structural equality of decoded JSON. Numbers compare with `Object.is`: 0.0 and -0.0 differ, which JSON.stringify would hide. */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && same(x[k], y[k]));
}

export function valueChanged(prev: Value | undefined, cur: Value): boolean {
  return prev !== undefined && !same(prev, cur);
}

/** A list or tuple item (by index) or a set element (by membership) that is new or differs. No previous object: not a change. */
export function itemChanged(prev: Value[] | undefined, i: number, v: Value, indexed: boolean): boolean {
  if (prev === undefined) return false;
  return indexed ? i >= prev.length || !same(prev[i], v) : !prev.some((p) => same(p, v));
}

/** A dict entry matched by its key (the JSON of the key Value), so deleting an entry does not flash the later ones. */
export function entryChanged(prev: [Value, Value][] | undefined, key: Value, v: Value): boolean {
  if (prev === undefined) return false;
  const old = prev.find(([pk]) => same(pk, key));
  return old === undefined || !same(old[1], v);
}

/** An attribute that is new or differs. */
export function attrChanged(prev: Record<string, Value> | undefined, name: string, v: Value): boolean {
  if (prev === undefined) return false;
  return !(name in prev) || !same(prev[name], v);
}

/** An object is changed when it is new or its content differs. */
export function objectChanged(prev: HeapObject | undefined, cur: HeapObject): boolean {
  return prev !== cur && !same(prev, cur);
}

export interface Changes {
  /** Keys `"<fid>:<name>"` of variables whose value differs, or that were added to a frame. */
  vars: Set<string>;
  objects: Set<Oid>;
}

export const varKey = (fid: number, name: string): string => `${fid}:${name}`;

export function diffStates(prev: State | null, cur: State): Changes {
  const changes: Changes = { vars: new Set(), objects: new Set() };
  if (!prev) return changes;
  const before = new Map<number, Frame>(prev.frames.map((f) => [f.fid, f]));
  for (const f of cur.frames) {
    const old = before.get(f.fid);
    if (!old) continue; // a new frame: all its variables are new, highlighting them is noise
    for (const [name, v] of Object.entries(f.vars)) {
      const o = old.vars[name];
      if (o === undefined || valueChanged(o, v)) changes.vars.add(varKey(f.fid, name));
    }
  }
  for (const [oid, obj] of Object.entries(cur.heap)) {
    if (objectChanged(prev.heap[oid], obj)) changes.objects.add(Number(oid));
  }
  return changes;
}
