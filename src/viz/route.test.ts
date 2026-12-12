import { describe, expect, test } from "vitest";
import type { State } from "@/trace/types";
import { GAP_X, GAP_Y, layout, UNIT_H, UNIT_W, type Slot } from "./layout";
import { corridorX, crossingRow, variableRoute } from "./route";

const named = (count: number): State => ({
  frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(Array.from({ length: count }, (_, i) => [`v${i}`, { r: i + 1 }])) }],
  heap: Object.fromEntries(Array.from({ length: count }, (_, i) => [String(i + 1), { k: "list", items: [{ v: i }, { v: i + 1 }], len: 2 }])),
});

/** No slot (of a column before `col`) spans the boundary between rows `b - 1` and `b`. */
const clearAcross = (slots: Slot[], b: number, col: number): boolean => slots.every((s) => s.col >= col || !(s.row < b && b < s.row + s.h));

describe("D8: the row where an arrow from a variable crosses the lanes before its target", () => {
  test("none for a card in the first lane: nothing is in the way", () => {
    const slots = layout(named(3), new Map());
    expect(crossingRow(slots, 1)).toBeUndefined();
  });

  test("14 named lists: each card of a further lane has a row boundary that no card before it spans, near its own top", () => {
    const slots = layout(named(14), new Map());
    const all = [...slots.values()];
    const later = [...slots].filter(([, s]) => s.col > 0);
    expect(later.length).toBeGreaterThan(0);
    for (const [oid, s] of later) {
      const b = crossingRow(slots, oid);
      expect(b, `card ${oid}`).toBeDefined();
      expect(clearAcross(all, b as number, s.col), `card ${oid} at boundary ${b}`).toBe(true);
      expect(Math.abs((b as number) - s.row)).toBeLessThanOrEqual(2);
    }
  });

  test("60 named lists: every card of a further lane has such a boundary", () => {
    const slots = layout(named(60), new Map());
    const all = [...slots.values()];
    for (const [oid, s] of slots) {
      if (s.col === 0) continue;
      const b = crossingRow(slots, oid);
      expect(b, `card ${oid}`).toBeDefined();
      expect(clearAcross(all, b as number, s.col)).toBe(true);
    }
  });

  test("none when a wide card of an earlier lane spans every boundary near the target", () => {
    const slots = new Map<number, Slot>([
      [1, { row: 0, col: 0, w: 4, h: 400 }],
      [2, { row: 200, col: 5, w: 2, h: 3 }],
    ]);
    expect(crossingRow(slots, 2)).toBeUndefined();
  });
});

const card = (row: number, col: number, w = 1, h = 1): Slot => ({ row, col, w, h });

describe("P6: corridorX, the vertical line of an orthogonal arrow between two cards", () => {
  test("free way: the line is the gap right of the source, at x0", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)]]);
    expect(corridorX(slots, 1, 2, 100)).toBe(100 + UNIT_W - GAP_X / 2);
  });

  test("none when a card sits between the two on their rows", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)], [3, card(0, 1)]]);
    expect(corridorX(slots, 1, 2, 0)).toBeUndefined();
  });

  test("a card on other rows does not block", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)], [3, card(5, 1)]]);
    expect(corridorX(slots, 1, 2, 0)).toBe(UNIT_W - GAP_X / 2);
  });

  test("none for an unknown card", () => {
    expect(corridorX(new Map([[1, card(0, 0)]]), 1, 2, 0)).toBeUndefined();
  });
});

describe("P6: variableRoute, the corners of an arrow from a variable to a card of a further lane", () => {
  const from = { x: 10, y: 40, width: 8, height: 8 };
  const at = { x: 352, y: 20 };
  const slots = new Map([[1, card(0, 0)], [2, card(0, 3)]]);
  const to = { x: at.x + 3 * UNIT_W, y: at.y, width: 80, height: 40 };

  test("goes down the gap beside the heap, along the crossing row and into the gutter left of the target", () => {
    const b = crossingRow(slots, 2) as number;
    const lane = at.x + 3 * UNIT_W - GAP_X / 2;
    const line = at.y + b * UNIT_H - GAP_Y / 2;
    expect(variableRoute(slots, 2, from, to, at, 0)).toEqual([[14, 44], [at.x - 8, 44], [at.x - 8, line], [lane, line], [lane, at.y + 16], [to.x - 1, at.y + 16]]);
  });

  test("each arrow has its own line beside the heap, seven in all", () => {
    const gapOf = (n: number): number => (variableRoute(slots, 2, from, to, at, n) as [number, number][])[1]?.[0] as number;
    expect(gapOf(1)).toBe(gapOf(0) - 12);
    expect(gapOf(7)).toBe(gapOf(0));
  });

  test("none for a card of the first lane, an unknown card, or when the frame is too close to the gap", () => {
    expect(variableRoute(slots, 1, from, { ...to, x: at.x }, at, 0)).toBeUndefined();
    expect(variableRoute(slots, 9, from, to, at, 0)).toBeUndefined();
    expect(variableRoute(slots, 2, { ...from, x: at.x }, to, at, 0)).toBeUndefined();
  });
});
