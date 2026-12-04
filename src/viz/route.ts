// Routes of the arrows that start in a variable (TDD 6.2). A variable of a further lane points at a card that is behind the
// cards of the lanes before it: the arrow leaves the frame, goes down the gap beside the heap, crosses the lanes along the
// gap between two rows where no card is, and enters its target from the gutter on its left. Pure, from the slots only.
import type { Oid } from "@/trace/types";
import type { Slot } from "./layout";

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
