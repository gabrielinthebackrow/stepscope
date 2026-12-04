import { describe, expect, test } from "vitest";
import type { State } from "@/trace/types";
import { layout, type Slot } from "./layout";
import { crossingRow } from "./route";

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
