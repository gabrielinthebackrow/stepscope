// Routes of the arrows that start in a variable (TDD 6.2). A variable of a further lane points at a card that is behind the
// cards of the lanes before it: the arrow leaves the frame, goes down the gap beside the heap, crosses the lanes along the
// gap between two rows where no card is, and enters its target from the gutter on its left. Pure, from the slots only.
// Also the vertical line of an orthogonal arrow between two cards. Slots (and measured boxes) in, x and corners out.
import type { HeapObject, Oid } from "@/trace/types";
import { GAP_X, GAP_Y, UNIT_H, UNIT_W, type Slot } from "./layout";
import { estimate } from "./size";

/** A measured box, in world px (a DOMRect fits). */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How many row boundaries are tried on each side of the target's top. */
const REACH = 40;

/**
 * Row boundary (the line between rows `b - 1` and `b`) along which an arrow can cross the columns before `target`, and
 * after which it can go to the target's row down the gutter left of the target. The nearest to the top of the target.
 * None for a card in the first lane, or when no boundary is free: the arrow stays a curve.
 */
export function crossingRow(slots: Map<Oid, Slot>, target: Oid): number | undefined {
  const at = slots.get(target);
  if (!at || at.col === 0) return undefined;
  const before: Slot[] = [];
  const across: Slot[] = []; // cards that run across the line of the gutter of the target
  for (const [oid, s] of slots) {
    if (oid === target) continue;
    if (s.col < at.col) before.push(s);
    if (s.col < at.col && at.col < s.col + s.w) across.push(s);
  }
  // A candidate b is a free way if no card before the target spans it, and no card across the gutter lies between b and the target's row.
  const free = (b: number): boolean => {
    if (before.some((s) => s.row < b && b < s.row + s.h)) return false;
    const [lo, hi] = b <= at.row ? [b, at.row + 1] : [at.row, b];
    return across.every((s) => s.row + s.h <= lo || s.row >= hi);
  };
  for (let d = 0; d <= REACH; d++) {
    for (const b of d === 0 ? [at.row] : [at.row - d, at.row + d]) {
      if (b >= 0 && free(b)) return b;
    }
  }
  return undefined;
}

/** A route between two cards: the vertical line (of the grid: the gutter on the left of that column) and, for a line left of the source, how it is reached. */
export interface Corridor {
  line: number;
  /** The arrow leaves its dot to the right, down the gutter on the line `right`, along the gap between two rows (`boundary`: the line between rows `boundary - 1` and `boundary`, above or below the source), to `line`. */
  around?: { right: number; boundary: number };
}

/**
 * The vertical line of an orthogonal arrow between two cards of the grid (`heap`, when given, gives the width of the target as
 * drawn: the slot of a sequence also holds room to grow, which the arrow can pass through). The lines are edges of the cards
 * between and around the two, nearest first, and a line on the right of the source comes first (the dots are on the right of
 * their card): one that no card runs across between their rows, with no card on the rows where the arrow leaves the source and
 * enters the target between those cards and the line. A line on the left of the source is the last resort: the arrow leaves the
 * dot to the right and passes through the gap above the source (when the target is above, else below), never over its rows.
 * None: the arrow stays a curve (it may cross cards).
 */
export function corridor(slots: Map<Oid, Slot>, a: Oid, b: Oid, heap?: Record<string, HeapObject>): Corridor | undefined {
  const sa = slots.get(a);
  const sb = slots.get(b);
  if (!sa || !sb) return undefined;
  const top = Math.min(sa.row, sb.row);
  const bottom = Math.max(sa.row + sa.h, sb.row + 1);
  const near: Slot[] = [];
  for (const [o, s] of slots) if (o !== a && o !== b && s.row < bottom && s.row + s.h > top) near.push(s);
  if (near.length > 200) return undefined;
  const object = heap?.[b];
  const wb = object ? Math.min(sb.w, Math.ceil((estimate(object).w + GAP_X) / UNIT_W)) : sb.w;
  // The line is outside the card, and no card is between them on the rows where the arrow touches that card.
  const reaches = (card: Slot, w: number, r1: number, line: number): boolean => {
    const [lo, hi] = line >= card.col + w ? [card.col + w, line] : [line, card.col];
    return (line <= card.col || line >= card.col + w) && near.every((s) => s.row >= r1 || s.row + s.h <= card.row || s.col >= hi || s.col + s.w <= lo);
  };
  const free = (line: number): boolean => near.every((s) => s.col >= line || s.col + s.w <= line) && reaches(sb, wb, sb.row + 1, line);
  const right = sa.col + sa.w;
  const edges = new Set([sa.col, right, sb.col, sb.col + sb.w]);
  for (const s of near) edges.add(s.col).add(s.col + s.w);
  const lines = [...edges].sort((p, q) => p - q);
  // A target wholly left on rows the source spans: the run back along its row would cross the source.
  const behind = sb.col + sb.w <= sa.col && sa.row <= sb.row && sb.row < sa.row + sa.h;
  const onRight = behind ? undefined : lines.find((line) => line >= right && free(line) && reaches(sa, sa.w, sa.row + sa.h, line));
  if (onRight !== undefined) return { line: onRight };
  // The gap above or below the source must have no card across it between the line and the gutter right of the source.
  const boundary = sb.row < sa.row ? sa.row : sa.row + sa.h;
  const open = (line: number): boolean => ![...slots].some(([o, s]) => o !== a && s.row < boundary && boundary < s.row + s.h && s.col < right && s.col + s.w > line);
  const onLeft = lines.reverse().find((line) => line <= sa.col && free(line) && open(line));
  return onLeft === undefined ? undefined : { line: onLeft, around: { right, boundary } };
}

/** The line of `corridor`, or none. */
export function corridorLine(slots: Map<Oid, Slot>, a: Oid, b: Oid, heap?: Record<string, HeapObject>): number | undefined {
  return corridor(slots, a, b, heap)?.line;
}

/**
 * Corners of the arrow from a variable dot (`from`) to its target card (`to`, slot `target`) in a further lane: out of the dot, down
 * the line beside the heap (`at`: the world origin of the heap; one line per arrow, `n` picks it among seven), along the crossing
 * row, down the gutter left of the target, into the target. None: the arrow stays a curve.
 */
export function variableRoute(slots: Map<Oid, Slot>, target: Oid, from: Box, to: Box, at: { x: number; y: number }, n: number): [number, number][] | undefined {
  const slot = slots.get(target);
  const b = crossingRow(slots, target);
  if (!slot || b === undefined) return undefined;
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height / 2;
  const x2 = to.x - 1;
  const gap = at.x - 8 - (n % 7) * 12; // the vertical line beside the heap: one per arrow, so that two do not run together
  const lane = at.x + slot.col * UNIT_W - GAP_X / 2; // the gutter left of the target
  if (gap <= x1 + 6 || lane >= x2) return undefined;
  const line = at.y + b * UNIT_H - GAP_Y / 2;
  const ty = to.y + Math.min(16, to.height / 2);
  return [[x1, y1], [gap, y1], [gap, line], [lane, line], [lane, ty], [x2, ty]];
}
