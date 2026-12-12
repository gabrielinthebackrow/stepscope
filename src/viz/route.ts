// Routes of the arrows that start in a variable (TDD 6.2). A variable of a further lane points at a card that is behind the
// cards of the lanes before it: the arrow leaves the frame, goes down the gap beside the heap, crosses the lanes along the
// gap between two rows where no card is, and enters its target from the gutter on its left. Pure, from the slots only.
// Also the vertical line of an orthogonal arrow between two cards. Slots (and measured boxes) in, x and corners out.
import type { Oid } from "@/trace/types";
import { GAP_X, GAP_Y, UNIT_H, UNIT_W, type Slot } from "./layout";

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

/**
 * x of the vertical line of an orthogonal arrow between two cards of the grid (`x0`: the world x of the heap): the edge of one
 * of the two cards that no card runs across between their rows, with no card on the rows where the arrow leaves the source and
 * enters the target between those cards and the line. The nearest such line to the source. None: the arrow stays a curve (it may
 * cross cards).
 */
export function corridorX(slots: Map<Oid, Slot>, a: Oid, b: Oid, x0: number): number | undefined {
  const sa = slots.get(a);
  const sb = slots.get(b);
  if (!sa || !sb) return undefined;
  const top = Math.min(sa.row, sb.row);
  const bottom = Math.max(sa.row + sa.h, sb.row + 1);
  const near: Slot[] = [];
  for (const [o, s] of slots) if (o !== a && o !== b && s.row < bottom && s.row + s.h > top) near.push(s);
  if (near.length > 200) return undefined;
  // The line is outside the card, and no card is between them on the rows where the arrow touches that card.
  const reaches = (card: Slot, r1: number, line: number): boolean => {
    const [lo, hi] = line >= card.col + card.w ? [card.col + card.w, line] : [line, card.col];
    return (line <= card.col || line >= card.col + card.w) && near.every((s) => s.row >= r1 || s.row + s.h <= card.row || s.col >= hi || s.col + s.w <= lo);
  };
  const clear = (line: number): boolean => near.every((s) => s.col >= line || s.col + s.w <= line) && reaches(sa, sa.row + sa.h, line) && reaches(sb, sb.row + 1, line);
  const lines = [sa.col, sa.col + sa.w, sb.col, sb.col + sb.w];
  const away = (line: number): number => Math.min(Math.abs(line - sa.col), Math.abs(line - sa.col - sa.w));
  const line = lines.sort((p, q) => away(p) - away(q) || q - p).find(clear);
  return line === undefined ? undefined : x0 + line * UNIT_W - GAP_X / 2;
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
