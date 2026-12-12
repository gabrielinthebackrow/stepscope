import { describe, expect, test } from "vitest";
import type { HeapObject, State } from "@/trace/types";
import { GAP_X, GAP_Y, layout, UNIT_H, UNIT_W, type Slot } from "./layout";
import { corridor, corridorLine, crossingRow, variableRoute } from "./route";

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

describe("P6: corridorLine, the vertical line of an orthogonal arrow between two cards", () => {
  test("free way: the line is the gap right of the source", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)]]);
    expect(corridorLine(slots, 1, 2)).toBe(1);
  });

  test("none when a card sits between the two on their rows", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)], [3, card(0, 1)]]);
    expect(corridorLine(slots, 1, 2)).toBeUndefined();
  });

  test("a card on other rows does not block", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)], [3, card(5, 1)]]);
    expect(corridorLine(slots, 1, 2)).toBe(1);
  });

  test("none for an unknown card", () => {
    expect(corridorLine(new Map([[1, card(0, 0)]]), 1, 2)).toBeUndefined();
  });
});

describe("P9: corridor rules, the line is on the right of the source whenever one is free", () => {
  test("two functions above a class: the line is the right edge of the wider ones (5), not the left edge of the class (0)", () => {
    const slots = new Map([[1, card(0, 0, 5, 3)], [2, card(3, 0, 5, 3)], [3, card(6, 0, 3, 6)]]);
    expect(corridorLine(slots, 3, 1)).toBe(5);
    expect(corridorLine(slots, 3, 2)).toBe(5);
  });

  test("an empty list above a class enters from its right edge: the line is the right edge of the class (4), inside the slot of the list", () => {
    const slots = new Map([[1, card(3, 0, 6, 2)], [2, card(5, 0, 4, 4)]]);
    const heap = { "1": { k: "list", items: [], len: 0 } as HeapObject, "2": { k: "class", name: "C", bases: [], attrs: {} } as HeapObject };
    expect(corridorLine(slots, 2, 1, heap)).toBe(4);
    // with the slot width the card would span the line: the next line is farther right
    expect(corridorLine(slots, 2, 1)).toBe(6);
  });

  test("lista_concatenata at step 14: methods above the class; the line is right of the class, never on or left of its left edge", () => {
    const slots = new Map([[1, card(0, 0, 2, 3)], [2, card(3, 0, 4, 3)], [3, card(6, 0, 6, 3)], [4, card(9, 0, 3, 3)], [5, card(12, 0, 4, 6)]]);
    expect(corridorLine(slots, 5, 2)).toBe(6);
    expect(corridorLine(slots, 5, 3)).toBe(6);
    expect(corridorLine(slots, 5, 4)).toBe(4);
  });

  test("only a left line is free: it goes around the source, through the gap above it (target above) with no run over its rows", () => {
    // a wide card between the two blocks the lines right of the source, and another one beside the source blocks the farther ones
    const slots = new Map([[1, card(0, 2, 2, 2)], [2, card(3, 2, 8, 2)], [3, card(6, 2, 2, 2)], [4, card(6, 4, 2, 2)]]);
    expect(corridor(slots, 3, 1)).toEqual({ line: 2, around: { right: 4, boundary: 6 } });
  });

  test("the same with the target below: through the gap under the source", () => {
    const slots = new Map([[1, card(6, 2, 2, 2)], [2, card(3, 2, 8, 2)], [3, card(0, 2, 2, 2)], [4, card(0, 4, 2, 2)]]);
    const found = corridor(slots, 3, 1);
    expect(found).toEqual({ line: 2, around: { right: 4, boundary: 2 } });
  });
});

describe("P10: corridor, a target to the left of the source", () => {
  test("a target wholly left and below, nothing between: the line is the right edge of the source (9)", () => {
    const slots = new Map([[1, card(0, 6, 3, 5)], [2, card(10, 0, 3, 5)]]);
    expect(corridor(slots, 1, 2)).toEqual({ line: 9 });
  });

  test("a target wholly left on rows the source spans: no line right of the source (the run back would cross it), the way around on the left", () => {
    const slots = new Map([[1, card(0, 6, 3, 5)], [2, card(1, 0, 3, 2)]]);
    expect(corridor(slots, 1, 2)).toEqual({ line: 6, around: { right: 9, boundary: 5 } });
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
