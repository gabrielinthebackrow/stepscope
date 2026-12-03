// Layout of the object area (TDD 6.2). Pure: an object sits on a rectangle of cells of the grid (`Slot`), kept per oid
// for the whole trace in a `Memory`, so it stays where it is while it exists. The size of a slot is the room the card
// asks for (`estimate`), and only grows. Where a card is drawn depends on its slot alone: an object that grows, dies
// or is added moves no other object.
import type { HeapObject, Oid, State, Value } from "@/trace/types";
import { BOX_MAX_W, estimate } from "./size";

/** A rectangle of grid cells: top left corner and size. */
export interface Slot {
  row: number;
  col: number;
  w: number;
  h: number;
}

/** Size of a cell, and the space kept free between two cards. */
export const UNIT_W = 48;
export const UNIT_H = 28;
export const GAP_X = 16;
export const GAP_Y = 12;
/** Columns of the grid: what an object reaches continues on the next rows instead of making the row longer. */
export const COLS = 32;

/** Top left corner of a slot in the object area. It never depends on the other objects or on the steps visited. */
export const slotXY = (s: Slot): { x: number; y: number } => ({ x: s.col * UNIT_W, y: s.row * UNIT_H });

/** Size of the object area for the given slots. */
export function extent(slots: Iterable<Slot>): { width: number; height: number } {
  let right = 0;
  let bottom = 0;
  for (const s of slots) {
    right = Math.max(right, s.col + s.w);
    bottom = Math.max(bottom, s.row + s.h);
  }
  return { width: right > 0 ? right * UNIT_W - GAP_X : 0, height: bottom > 0 ? bottom * UNIT_H - GAP_Y : 0 };
}
/** Slot of every oid ever placed in this trace. The caller owns one per run. */
export type Memory = Map<Oid, Slot>;

/** Rows of a lane of variables: a new variable that would end below this starts a new lane to the right instead. */
export const LANE_ROWS = 36;

/** Room kept for a sequence to grow into: at least this many px, and half again its width beyond that. */
const GROWTH_MIN_W = 5 * UNIT_W;

/**
 * Cells a card asks for. A sequence also asks for room to grow to the right (what it reaches is placed after that):
 * an `append` then does not run into the object beside it. A sequence wider than a row of items wraps downwards.
 */
function span(obj: HeapObject): { w: number; h: number } {
  const px = estimate(obj);
  const flows = obj.k === "list" || obj.k === "tuple" || obj.k === "set" || obj.k === "frozenset";
  const w = flows ? Math.min(BOX_MAX_W, px.w <= GROWTH_MIN_W ? GROWTH_MIN_W : px.w * 1.5) : px.w;
  return { w: Math.min(COLS, Math.ceil((w + GAP_X) / UNIT_W)), h: Math.ceil((px.h + GAP_Y) / UNIT_H) };
}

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
 * Slots of every object of `state.heap`. Remembered objects keep their corner (and grow in place if they can). A new
 * object that a variable refers to opens a new row, in column 0 (as in Python Tutor): variables stack downwards, until a lane of LANE_ROWS rows is full and
 * the next one starts a lane to the right. The
 * objects it reaches go to the first free place after it, so they continue to its right and then on the rows below.
 * `memory` is updated.
 */
export function layout(state: State, memory: Memory): Map<Oid, Slot> {
  const placed = new Map<Oid, Slot>();
  const used = new Set<number>(); // row * COLS + col of every cell taken
  const free = (s: Slot): boolean => {
    if (s.col + s.w > COLS) return false;
    for (let r = s.row; r < s.row + s.h; r++) for (let c = s.col; c < s.col + s.w; c++) if (used.has(r * COLS + c)) return false;
    return true;
  };
  const take = (s: Slot, on: boolean): void => {
    for (let r = s.row; r < s.row + s.h; r++) {
      for (let c = s.col; c < s.col + s.w; c++) {
        if (on) used.add(r * COLS + c);
        else used.delete(r * COLS + c);
      }
    }
  };
  const put = (oid: Oid, s: Slot): Slot => {
    placed.set(oid, s);
    take(s, true);
    return s;
  };
  /** First place for a `w` x `h` card at or after the cell (row, col) in reading order, in column `onlyCol` only if given. */
  const firstFree = (w: number, h: number, row: number, col: number, onlyCol?: number): Slot => {
    for (let r = row; ; r++) {
      for (let c = onlyCol ?? (r === row ? col : 0); c <= (onlyCol ?? COLS - w); c++) {
        const s = { row: r, col: c, w, h };
        if (free(s)) return s;
      }
    }
  };
  const size = (oid: Oid): { w: number; h: number } => {
    const obj = state.heap[String(oid)];
    return obj ? span(obj) : { w: 1, h: 1 };
  };

  const present = Object.keys(state.heap)
    .map(Number)
    .sort((a, b) => a - b);
  // Older objects win a place that two present objects remember (they were placed in different visits).
  for (const oid of present) {
    const m = memory.get(oid);
    if (m && free(m)) put(oid, m);
  }
  // One that asks for more room than it has takes it only where it is free: it never pushes a neighbour away. If it
  // cannot grow in place it is placed again like a new one (and keeps the new room).
  for (const oid of present) {
    const m = placed.get(oid);
    if (!m) continue;
    const want = size(oid);
    if (want.w <= m.w && want.h <= m.h) continue;
    const grown = { ...m, w: Math.max(m.w, want.w), h: Math.max(m.h, want.h) };
    take(m, false);
    if (free(grown)) put(oid, grown);
    else placed.delete(oid);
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
      for (const c of children) {
        if (placed.has(c)) continue;
        const { w, h } = size(c);
        put(c, firstFree(w, h, at.row, at.col + at.w));
      }
      stack.push(...children.reverse());
    }
  };
  const roots = new Set<Oid>(rootRefs(state));
  for (const root of [...rootRefs(state), ...present]) {
    if (!state.heap[String(root)]) continue;
    if (!placed.has(root)) {
      const { w, h } = size(root);
      // The lanes are the columns that roots already stand in: the first lane with room takes it, else a new lane opens.
      const lanes = [...new Set([0, ...[...placed.entries()].filter(([o]) => roots.has(o)).map(([, p]) => p.col)])].sort((a, b) => a - b);
      let at: Slot | null = null;
      for (const lane of lanes) {
        if (lane + w > COLS) continue;
        const s = firstFree(w, h, 0, lane, lane);
        if (s.row + s.h <= LANE_ROWS || s.row === 0) {
          at = s;
          break;
        }
      }
      if (!at) {
        const right = Math.max(...[...placed.values()].map((p) => p.col + p.w));
        if (right + w <= COLS) {
          at = firstFree(w, h, 0, right, right);
        } else {
          // No new lane fits in the columns: keep stacking in the last lane, below its bottom (even past LANE_ROWS).
          const last = lanes.filter((l) => l + w <= COLS).at(-1) ?? 0;
          const bottom = Math.max(0, ...[...placed.entries()].filter(([o, p]) => roots.has(o) && p.col === last).map(([, p]) => p.row + p.h));
          at = firstFree(w, h, bottom, last, last);
        }
      }
      roots.add(root);
      put(root, at);
    }
    walk(root);
  }

  for (const [oid, slot] of placed) memory.set(oid, slot);
  return placed;
}
