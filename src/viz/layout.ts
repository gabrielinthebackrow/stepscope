// Layout of the object area (TDD 6.2). Pure: an object sits on a rectangle of cells of the grid (`Slot`). Every slot an
// oid has had in the trace is kept in a `Memory`, so it stays where it is while it exists and returns to its home when
// a step it has seen is shown again. The size of a slot is the room the card asks for (`estimate`). Where a card is
// drawn depends on its slot alone: an object that grows, dies or is added moves no other object.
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
/** Columns of the grid: root lanes and sequences stay inside them, and what a sequence reaches wraps on the next rows. */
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
/** Every slot each oid has had in this trace, oldest first. The caller owns one per run. */
export type Memory = Map<Oid, Slot[]>;

/** When each remembered slot was first remembered (a counter), so that of two objects that remember a place the newer wins. */
const stamps = new WeakMap<Slot, number>();
let clock = 0;

/** Stride of a row in the key of a cell: wider than any chain of instances. */
const CELL_ROW = 65536;

/** Rows of a lane of variables: a new variable that would end below this starts a new lane to the right instead. */
export const LANE_ROWS = 36;

/** The window, in cells around the old corner, in which a card that cannot grow looks for the free slot nearest to it. */
const NEAR_UP = 12;
const NEAR_DOWN = 24;
const NEAR_LEFT = 8;
const NEAR_RIGHT = 16;

/** The most children of a list, tuple, set or dict that are laid out in a column right of it (more keep the row rule). */
const COLUMN_MAX = 8;

/** Room kept for a list or a set to grow into: at least this many px, and half again its width beyond that. */
const GROWTH_MIN_W = 5 * UNIT_W;

/**
 * Cells a card asks for. A list or a set also asks for room to grow to the right (what it reaches is placed after that):
 * an `append` then does not run into the object beside it. An empty list, set or dict asks for the rows of one with an
 * item, so its first item moves nothing. A tuple or a frozenset cannot grow and asks for its content only. A sequence
 * wider than a row of items wraps downwards.
 */
function span(obj: HeapObject): { w: number; h: number } {
  let known = spans.get(obj);
  if (!known) {
    known = measure(obj);
    spans.set(obj, known);
  }
  return known;
}
/** Cells of an object, kept while the object (the same value in the trace's states) lives: most steps change few objects. */
const spans = new WeakMap<HeapObject, { w: number; h: number }>();

/** An empty list, set or dict as if it held one item (its first item must not move it). */
function asIfOne(obj: HeapObject): HeapObject {
  if (obj.k === "dict" && obj.entries.length === 0) return { ...obj, entries: [[{ v: 0 }, { v: 0 }]], len: 1 };
  if ((obj.k === "list" || obj.k === "set") && obj.items.length === 0) return { ...obj, items: [{ v: 0 }], len: 1 };
  return obj;
}

function measure(obj: HeapObject): { w: number; h: number } {
  const px = estimate(asIfOne(obj));
  const grows = obj.k === "list" || obj.k === "set";
  // A list or set with references has its children placed right of it (a column, or a row when there are many), which would
  // block it when it outgrows its room: it reserves the most a card can be wide (BOX_MAX_W), so no append moves it.
  const refs = grows && childRefs(obj).length > 0;
  const w = grows ? Math.min(BOX_MAX_W, refs ? BOX_MAX_W : px.w <= GROWTH_MIN_W ? GROWTH_MIN_W : px.w * 1.5) : px.w;
  return { w: Math.min(COLS, Math.ceil((w + GAP_X) / UNIT_W)), h: Math.ceil((px.h + GAP_Y) / UNIT_H) };
}

function valueRef(v: Value): Oid | undefined {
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
 * Slots of every object of `state.heap`. Remembered objects keep their corner (and grow in place if they can, else move to the free slot nearest it). A new
 * object that a variable refers to opens a new row, in column 0 (as in Python Tutor): variables stack downwards, until a lane of LANE_ROWS rows is full and
 * the next one starts a lane to the right. What a sequence or a dict reaches goes to the first free place after it,
 * to its right and then on the rows below. What an instance or a class reaches goes in the column right of it, at the
 * first free place on its row or below (depth is the column, so a chain can pass COLS). `memory` is updated.
 */
export function layout(state: State, memory: Memory): Map<Oid, Slot> {
  const placed = new Map<Oid, Slot>();
  const used = new Set<number>(); // row * CELL_ROW + col of every cell taken
  const free = (s: Slot): boolean => {
    for (let r = s.row; r < s.row + s.h; r++) for (let c = s.col; c < s.col + s.w; c++) if (used.has(r * CELL_ROW + c)) return false;
    return true;
  };
  const take = (s: Slot, on: boolean): void => {
    for (let r = s.row; r < s.row + s.h; r++) {
      for (let c = s.col; c < s.col + s.w; c++) {
        if (on) used.add(r * CELL_ROW + c);
        else used.delete(r * CELL_ROW + c);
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
  // A card uses its first remembered slot that is free and big enough. Two present objects that remember overlapping places
  // contest them slot by slot: the one whose stamp on its slot is newer wins, the lower oid on a tie. The stamp is when the object first
  // remembered the slot, never when it last used it (that would draw a step by the order of the visits, F34): an object that took a
  // place while another was away keeps it when the other comes back, and one that went back to its old place after another took
  // it loses it to that other (docs/known-issues.md). A card waits while another that has not been placed has a free fitting slot over
  // its choice with a newer stamp; with a cycle the newest choice goes first. Where nothing overlaps, every card gets its
  // first free fitting slot. Every such card is placed first, so what a card finds free does not depend on the other
  // cards' undersized homes. Then one with no such slot reserves its last free one, to grow from.
  const growing = new Map<Oid, Slot>();
  const unfit: Oid[] = [];
  const fits = new Map<Oid, Slot[]>();
  for (const oid of present) {
    const want = size(oid);
    fits.set(
      oid,
      (memory.get(oid) ?? []).filter((s) => s.w >= want.w && s.h >= want.h),
    );
  }
  // cell -> the fitting remembered slots of present objects over it. Built only when two cards choose overlapping places (N2: a list
  // that grew remembers a slot per growth, and stepping back must not index them all when nothing is contested).
  let claims: Map<number, [Oid, Slot][]> | null = null;
  const claimsIndex = (): Map<number, [Oid, Slot][]> => {
    if (claims) return claims;
    claims = new Map();
    for (const [oid, homes] of fits) {
      for (const s of homes) {
        for (let r = s.row; r < s.row + s.h; r++) {
          for (let c = s.col; c < s.col + s.w; c++) {
            const over = claims.get(r * CELL_ROW + c);
            if (over) over.push([oid, s]);
            else claims.set(r * CELL_ROW + c, [[oid, s]]);
          }
        }
      }
    }
    return claims;
  };
  /** No two of the chosen places share a cell: each card gets its choice, in any order. */
  const apart = (chosen: [Oid, Slot][]): boolean => {
    const byRow = chosen.map(([, s]) => s).sort((a, b) => a.row - b.row);
    for (const [i, a] of byRow.entries()) {
      for (let j = i + 1; j < byRow.length; j++) {
        const b = byRow[j];
        if (!b || b.row >= a.row + a.h) break;
        if (a.col < b.col + b.w && b.col < a.col + a.w) return false;
      }
    }
    return true;
  };
  const stampOf = (s: Slot): number => stamps.get(s) ?? 0;
  /** `a` wins over `b` on a contested place. */
  const wins = (a: [Oid, Slot], b: [Oid, Slot]): boolean => stampOf(a[1]) > stampOf(b[1]) || (stampOf(a[1]) === stampOf(b[1]) && a[0] < b[0]);
  const beaten = (oid: Oid, at: Slot): boolean => {
    for (let r = at.row; r < at.row + at.h; r++) {
      for (let c = at.col; c < at.col + at.w; c++) {
        for (const claim of claimsIndex().get(r * CELL_ROW + c) ?? []) {
          if (claim[0] !== oid && !placed.has(claim[0]) && free(claim[1]) && wins(claim, [oid, at])) return true;
        }
      }
    }
    return false;
  };
  for (let waiting = present; waiting.length > 0; ) {
    const chosen: [Oid, Slot][] = [];
    for (const oid of waiting) {
      const fit = (fits.get(oid) ?? []).find(free);
      if (fit) chosen.push([oid, fit]);
      else unfit.push(oid);
    }
    let ready = apart(chosen) ? chosen : chosen.filter(([oid, fit]) => !beaten(oid, fit));
    if (ready.length === 0 && chosen.length > 0) ready = [chosen.reduce((a, b) => (wins(b, a) ? b : a))];
    for (const [oid, fit] of ready) put(oid, fit);
    waiting = chosen.filter(([oid]) => !placed.has(oid)).map(([oid]) => oid);
  }
  for (const oid of unfit) {
    const last = (memory.get(oid) ?? []).filter(free).at(-1);
    if (last) {
      take(last, true);
      growing.set(oid, last);
    }
  }
  // It asks for more room and takes it only where it is free: it never pushes a neighbour away. If it cannot grow in
  // place it is a blocked grower: its old slot stays reserved and it gets a new slot (below).
  const blocked: [Oid, Slot][] = [];
  for (const [oid, last] of growing) {
    const want = size(oid);
    const grown = { ...last, w: Math.max(last.w, want.w), h: Math.max(last.h, want.h) };
    take(last, false);
    if (free(grown)) put(oid, grown);
    else {
      take(last, true);
      blocked.push([oid, last]);
    }
  }
  // The other slots of a present object that no other object holds stay reserved while it exists (the biggest first,
  // also over the slot it uses now): a card that is away (it did not fit where it was) finds its home free again, and
  // one that grows back to a size it had never takes the place of an object that is there now. Only an object that is
  // placed later (a new one, or one that had to move) can take such a place: with none, there is nothing to protect.
  for (const oid of placed.size < present.length ? present : []) {
    const at = placed.get(oid);
    const homes = memory.get(oid) ?? [];
    if (homes.length === 0 || (homes.length === 1 && homes[0] === at)) continue; // nothing else to keep
    if (at) take(at, false);
    for (const m of [...homes].sort((a, b) => b.w * b.h - a.w * a.h)) if (free(m)) take(m, true);
    if (at) take(at, true);
  }
  // A blocked grower takes the free slot nearest its old corner (within NEAR_ROWS x NEAR_COLS, ties in reading order); with
  // none it is placed like a new object, below. The slots reserved above are not free: it never takes a home.
  for (const [oid, last] of blocked) {
    const { w, h } = size(oid);
    let best: Slot | null = null;
    let bestD = Infinity;
    for (let row = Math.max(0, last.row - NEAR_UP); row <= last.row + NEAR_DOWN; row++) {
      for (let col = Math.max(0, last.col - NEAR_LEFT); col <= Math.min(last.col + NEAR_RIGHT, Math.max(last.col, COLS - w)); col++) {
        const d = Math.hypot((col - last.col) * UNIT_W, (row - last.row) * UNIT_H);
        const s = { row, col, w, h };
        if (d < bestD && free(s)) {
          best = s;
          bestD = d;
        }
      }
    }
    if (best) put(oid, best);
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
      // An instance or a class puts what it reaches in the column right of it (depth is the column, so a chain can pass
      // COLS), and so does a list, a tuple, a set or a dict of at most COLUMN_MAX different children; a longer one, in the
      // first free place after it. Each child looks from the place of the one before it (not from the parent): the cost is
      // linear in the children.
      const column = obj.k === "instance" || obj.k === "class" || new Set(children).size <= COLUMN_MAX;
      let row = at.row;
      let col = at.col + at.w;
      for (const c of children) {
        if (placed.has(c)) continue;
        const { w, h } = size(c);
        const slot = put(c, firstFree(w, h, row, col, column ? col : undefined));
        row = slot.row;
        col = slot.col;
      }
      stack.push(...children.reverse());
    }
  };
  const roots = new Set<Oid>(rootRefs(state));
  for (const root of [...rootRefs(state), ...present]) {
    if (!state.heap[String(root)]) continue;
    if (!placed.has(root)) {
      const { w, h } = size(root);
      // The lanes are the columns that roots were first placed in (not where a card that moved went): the first lane with
      // room takes it, else a new lane opens.
      const lanes = [...new Set([0, ...[...placed.entries()].filter(([o]) => roots.has(o)).map(([o, p]) => memory.get(o)?.[0]?.col ?? p.col)])].sort((a, b) => a - b);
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

  for (const [oid, slot] of placed) {
    const seen = memory.get(oid) ?? [];
    if (!seen.some((m) => m.row === slot.row && m.col === slot.col && m.w === slot.w && m.h === slot.h)) {
      seen.push(slot);
      stamps.set(slot, ++clock);
    }
    memory.set(oid, seen);
  }
  return placed;
}
