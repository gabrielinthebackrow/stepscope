// Changed values between two consecutive steps (F31).
import type { Frame, HeapObject, Oid, State, Value } from "@/trace/types";

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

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
  const k = JSON.stringify(key);
  const old = prev.find(([pk]) => JSON.stringify(pk) === k);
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
