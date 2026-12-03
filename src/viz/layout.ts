// Layout of the object area (TDD 6.2). Pure: positions are logical grid slots (row, col), kept
// per oid for the whole trace in a `Memory`, so an object stays where it is while it exists.
import type { HeapObject, Oid, State, Value } from "@/trace/types";

export interface Slot {
  row: number;
  col: number;
}
/** Slot of every oid ever placed in this trace. The caller owns one per run. */
export type Memory = Map<Oid, Slot>;

export function valueRef(v: Value): Oid | undefined {
  return "r" in v ? v.r : undefined;
}

/** Objects referenced directly by an object, in display order. */
export function childRefs(obj: HeapObject): Oid[] {
  const values: Value[] = [];
  switch (obj.k) {
    case "list":
    case "tuple":
    case "set":
    case "frozenset":
      values.push(...obj.items, ...Object.values(obj.attrs ?? {}));
      break;
    case "dict":
      for (const [k, v] of obj.entries) values.push(k, v);
      values.push(...Object.values(obj.attrs ?? {}));
      break;
    case "instance":
    case "class":
      values.push(...Object.values(obj.attrs));
      break;
    default:
      break;
  }
  return values.flatMap((v) => valueRef(v) ?? []);
}

/** Objects referenced by the variables and return values of the frames, in order. */
export function rootRefs(state: State): Oid[] {
  return state.frames.flatMap((f) =>
    [...Object.values(f.vars), ...(f.ret ? [f.ret] : [])].flatMap((v) => valueRef(v) ?? []),
  );
}

/**
 * Slots of every object of `state.heap`. Remembered objects keep their slot. A new object that a
 * variable refers to opens the first free row. The objects it reaches go to the right, in the
 * same row. `memory` is updated.
 */
export function layout(state: State, memory: Memory): Map<Oid, Slot> {
  const placed = new Map<Oid, Slot>();
  const rows = new Map<number, Set<number>>();
  const put = (oid: Oid, slot: Slot): void => {
    placed.set(oid, slot);
    let cols = rows.get(slot.row);
    if (!cols) rows.set(slot.row, (cols = new Set()));
    cols.add(slot.col);
  };
  const freeRow = (): number => {
    let r = 0;
    while (rows.has(r)) r += 1;
    return r;
  };
  const freeColAfter = (row: number, col: number): number => {
    const used = rows.get(row);
    let c = col + 1;
    while (used?.has(c)) c += 1;
    return c;
  };

  const present = Object.keys(state.heap)
    .map(Number)
    .sort((a, b) => a - b);
  // Older objects win a slot that two present objects remember (they were placed in different visits).
  for (const oid of present) {
    const s = memory.get(oid);
    if (s && !rows.get(s.row)?.has(s.col)) put(oid, s);
  }

  const visited = new Set<Oid>();
  const walk = (start: Oid): void => {
    const stack = [start];
    for (let o = stack.pop(); o !== undefined; o = stack.pop()) {
      if (visited.has(o)) continue;
      visited.add(o);
      const obj = state.heap[String(o)];
      const at = placed.get(o);
      if (!obj || !at) continue;
      const children = childRefs(obj).filter((c) => state.heap[String(c)]);
      for (const c of children) if (!placed.has(c)) put(c, { row: at.row, col: freeColAfter(at.row, at.col) });
      stack.push(...children.reverse());
    }
  };
  for (const root of [...rootRefs(state), ...present]) {
    if (!state.heap[String(root)]) continue;
    if (!placed.has(root)) put(root, { row: freeRow(), col: 0 });
    walk(root);
  }

  for (const [oid, slot] of placed) memory.set(oid, slot);
  return placed;
}

/**
 * Pixel offsets of one run (F34, TDD 6.2 rule 3): `x[row][col]` is the left edge of a slot, which
 * depends only on the objects before it in its own row, and `y[row]` the top of a row. Offsets only
 * grow: a slot that empties keeps its place, so nothing moves when an object dies. A slot moves only
 * when the objects before it grow until they would overlap it, and then it leaves `SLACK` px of room,
 * so the next small growth does not push it again.
 */
export interface Tracks {
  x: number[][];
  y: number[];
}

export const GAP_X = 56;
export const GAP_Y = 20;
export const SLACK = 24;

function ratchetAxis(prev: number[], sizes: number[], gap: number): number[] {
  const n = Math.max(prev.length, sizes.length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const need = i === 0 ? 0 : (out[i - 1] ?? 0) + (sizes[i - 1] ?? 0) + gap;
    const had = prev[i];
    if (had === undefined) out.push(i === 0 ? 0 : need + SLACK);
    else out.push(had < need ? need + SLACK : had);
  }
  return out.length === prev.length && out.every((v, i) => v === prev[i]) ? prev : out;
}

/** The offsets that fit the current sizes: `widths[row][col]` per slot, `heights[row]` tallest per row. */
export function ratchet(prev: Tracks, widths: number[][], heights: number[]): Tracks {
  const rows = Math.max(prev.x.length, widths.length);
  const x: number[][] = [];
  for (let r = 0; r < rows; r++) x.push(ratchetAxis(prev.x[r] ?? [], widths[r] ?? [], GAP_X));
  const y = ratchetAxis(prev.y, heights, GAP_Y);
  const same = x.length === prev.x.length && x.every((row, r) => row === prev.x[r]);
  return same && y === prev.y ? prev : { x, y };
}
