import { describe, expect, test } from "vitest";
import type { HeapObject, State } from "@/trace/types";
import { layout, type Slot } from "./layout";
import { assignTracks, cardRoutes, corridorLines, crossingRow, gutterXs, TRACK_GAP, Tracks, variableRoute } from "./route";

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

describe("P6: corridorLines, the vertical lines an orthogonal arrow between two cards can use", () => {
  test("free way: the lines right of the source first, the nearest first, then the left one around the source", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)]]);
    expect(corridorLines(slots, 1, 2)).toEqual([{ line: 1 }, { line: 2 }, { line: 3 }, { line: 0, around: { right: 1, boundary: 1 } }]);
  });

  test("none when a card sits between the two on their rows", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)], [3, card(0, 1)]]);
    expect(corridorLines(slots, 1, 2)).toEqual([]);
  });

  test("a card on other rows does not block", () => {
    const slots = new Map([[1, card(0, 0)], [2, card(0, 2)], [3, card(5, 1)]]);
    expect(corridorLines(slots, 1, 2)[0]).toEqual({ line: 1 });
  });

  test("none for an unknown card", () => {
    expect(corridorLines(new Map([[1, card(0, 0)]]), 1, 2)).toEqual([]);
  });
});

describe("P9: corridor rules, the line is on the right of the source whenever one is free", () => {
  const first = (slots: Map<number, Slot>, a: number, b: number, heap?: Record<string, HeapObject>) => corridorLines(slots, a, b, heap)[0];
  const line = (slots: Map<number, Slot>, a: number, b: number, heap?: Record<string, HeapObject>) => first(slots, a, b, heap)?.line;

  test("two functions above a class: the line is the right edge of the wider ones (5), not the left edge of the class (0)", () => {
    const slots = new Map([[1, card(0, 0, 5, 3)], [2, card(3, 0, 5, 3)], [3, card(6, 0, 3, 6)]]);
    expect(line(slots, 3, 1)).toBe(5);
    expect(line(slots, 3, 2)).toBe(5);
  });

  test("an empty list above a class enters from its right edge: the line is the right edge of the class (4), inside the slot of the list", () => {
    const slots = new Map([[1, card(3, 0, 6, 2)], [2, card(5, 0, 4, 4)]]);
    const heap = { "1": { k: "list", items: [], len: 0 } as HeapObject, "2": { k: "class", name: "C", bases: [], attrs: {} } as HeapObject };
    expect(line(slots, 2, 1, heap)).toBe(4);
    // with the slot width the card would span the line: the next line is farther right
    expect(line(slots, 2, 1)).toBe(6);
  });

  test("lista_concatenata at step 14: methods above the class; the line is right of the class, never on or left of its left edge", () => {
    const slots = new Map([[1, card(0, 0, 2, 3)], [2, card(3, 0, 4, 3)], [3, card(6, 0, 6, 3)], [4, card(9, 0, 3, 3)], [5, card(12, 0, 4, 6)]]);
    expect(line(slots, 5, 2)).toBe(6);
    expect(line(slots, 5, 3)).toBe(6);
    expect(line(slots, 5, 4)).toBe(4);
  });

  test("only a left line is free: it goes around the source, through the gap above it (target above) with no run over its rows", () => {
    // a wide card between the two blocks the lines right of the source, and another one beside the source blocks the farther ones
    const slots = new Map([[1, card(0, 2, 2, 2)], [2, card(3, 2, 8, 2)], [3, card(6, 2, 2, 2)], [4, card(6, 4, 2, 2)]]);
    expect(first(slots, 3, 1)).toEqual({ line: 2, around: { right: 4, boundary: 6 } });
  });

  test("the same with the target below: through the gap under the source", () => {
    const slots = new Map([[1, card(6, 2, 2, 2)], [2, card(3, 2, 8, 2)], [3, card(0, 2, 2, 2)], [4, card(0, 4, 2, 2)]]);
    expect(first(slots, 3, 1)).toEqual({ line: 2, around: { right: 4, boundary: 2 } });
  });
});

describe("P10: corridor, a target to the left of the source", () => {
  const first = (slots: Map<number, Slot>, a: number, b: number) => corridorLines(slots, a, b)[0];

  test("a target wholly left and below, nothing between: the line is the right edge of the source (9)", () => {
    const slots = new Map([[1, card(0, 6, 3, 5)], [2, card(10, 0, 3, 5)]]);
    expect(first(slots, 1, 2)).toEqual({ line: 9 });
  });

  test("a target wholly left on rows the source spans: no line right of the source (the run back would cross it), the way around on the left", () => {
    const slots = new Map([[1, card(0, 6, 3, 5)], [2, card(1, 0, 3, 2)]]);
    expect(first(slots, 1, 2)).toEqual({ line: 6, around: { right: 9, boundary: 5 } });
  });
});

describe("P10: corridor, a target that starts left of the source is entered from its right edge", () => {
  const first = (slots: Map<number, Slot>, a: number, b: number) => corridorLines(slots, a, b)[0];

  test("a line on the left edge of the target is not used: no line, the arrow stays a curve into the right edge", () => {
    // the only free line on the left of the source is the left edge of the target (col 1): the arrow would run back along the target
    const slots = new Map([[1, card(2, 4, 2, 2)], [2, card(8, 1, 1, 1)], [3, card(5, 1, 6, 1)], [4, card(7, 5, 1, 2)], [5, card(1, 7, 6, 1)]]);
    expect(corridorLines(slots, 1, 2)).toEqual([]);
  });

  test("a line right of the right edge of the target, left of the source, is used", () => {
    const slots = new Map([[1, card(0, 6, 3, 5)], [2, card(1, 0, 3, 2)]]);
    expect(first(slots, 1, 2)?.line).toBeGreaterThanOrEqual(3);
  });
});

describe("P7: assignTracks, one x per vertical run, arrows to different targets TRACK_GAP apart", () => {
  const mid = 3 * 48 - 8; // the middle of the gutter left of column 3
  const [left, right] = [mid + TRACK_GAP / 2, mid - TRACK_GAP / 2]; // its two tracks, in the order they are taken: 5 px from the cards
  const xs = (runs: Parameters<typeof assignTracks>[0]): (number | undefined)[] => assignTracks(runs);

  test("three runs on one line that overlap in pairs get three tracks, the longest outermost and the shortest in the middle", () => {
    const x = xs([
      { line: 3, y: [550, 607], to: 2 },
      { line: 3, y: [550, 747], to: 3 },
      { line: 3, y: [663, 887], to: 4 },
    ]);
    expect(x).toEqual([mid, mid - TRACK_GAP, mid + TRACK_GAP]);
  });

  test("the middle track goes to the shortest run, whatever the order of the runs", () => {
    const x = xs([
      { line: 3, y: [0, 900], to: 2 },
      { line: 3, y: [100, 300], to: 3 },
      { line: 3, y: [150, 160], to: 4 },
    ]);
    expect(x).toEqual([mid + TRACK_GAP, mid - TRACK_GAP, mid]);
  });

  test("disjoint runs share a track", () => {
    const x = xs([
      { line: 3, y: [0, 100], to: 2 },
      { line: 3, y: [300, 400], to: 3 },
    ]);
    expect(x).toEqual([left, left]);
  });

  test("two overlapping runs to different targets take the two tracks 6 px apart, 5 px from the cards", () => {
    const x = xs([
      { line: 3, y: [0, 100], to: 2 },
      { line: 3, y: [50, 400], to: 3 },
    ]);
    expect(x).toEqual([left, right]);
    expect(Math.min(...(x as number[]))).toBeGreaterThanOrEqual(3 * 48 - 16 + 3);
    expect(Math.max(...(x as number[]))).toBeLessThanOrEqual(3 * 48 - 3);
  });

  test("runs to the same target share a track even when they overlap", () => {
    const x = xs([
      { line: 3, y: [0, 200], to: 2 },
      { line: 3, y: [50, 400], to: 2 },
    ]);
    expect(x).toEqual([left, left]);
  });

  test("runs on other lines do not meet", () => {
    expect(xs([{ line: 3, y: [0, 200], to: 2 }, { line: 4, y: [0, 200], to: 3 }])).toEqual([left, left + 48]);
  });

  test("a fork of tracks that hold arrows keeps their layout: a gutter with 2 tracks takes no third, one with 3 is full", () => {
    const run = (to: number) => ({ line: 3, y: [0, 500] as [number, number], to });
    const base = new Tracks();
    assignTracks([run(1), run(2)], base);
    const fork = new Tracks(base);
    expect(assignTracks([run(3)], fork)).toEqual([undefined]);
    const empty = new Tracks(new Tracks());
    expect(assignTracks([run(1), run(2), run(3)], empty).filter((v) => v !== undefined)).toHaveLength(2);
  });

  test("a fourth overlapping run does not fit in a gutter: undefined, so the caller takes the next line or a curve", () => {
    const run = (to: number) => ({ line: 3, y: [0, 500] as [number, number], to });
    const x = xs([run(1), run(2), run(3), run(4)]);
    expect(x.slice(0, 3).every((v) => v !== undefined)).toBe(true);
    expect(x[3]).toBeUndefined();
  });

  test("a gutter is 16 px wide: its two tracks keep 3 px from the cards, and three (only when three arrows need them) stay inside it", () => {
    const two = gutterXs(3, 2);
    expect(two).toHaveLength(2);
    expect(Math.min(...two)).toBeGreaterThanOrEqual(3 * 48 - 16 + 3);
    expect(Math.max(...two)).toBeLessThanOrEqual(3 * 48 - 3);
    const three = gutterXs(3, 3);
    expect(Math.min(...three)).toBeGreaterThanOrEqual(3 * 48 - 16);
    expect(Math.max(...three)).toBeLessThan(3 * 48);
  });

  test("the gap beside the heap keeps 8 px past the arrowheads that end at x = -1: its lines are at x <= -9, and the col-0 corridor is one of them", () => {
    const gap = gutterXs(0);
    expect(gap.length).toBeGreaterThanOrEqual(8);
    expect(Math.max(...gap)).toBeLessThanOrEqual(-9);
    expect(assignTracks([{ line: 0, y: [0, 100], to: 1 }])).toEqual([gap[0]]);
  });
});

describe("P7: cardRoutes, tracks of the arrows between cards, from slots and references only", () => {
  const inst = (attrs: Record<string, { r: number } | { v: null }>): HeapObject => ({ k: "instance", cls: "Node", attrs }) as HeapObject;

  test("the two children of a node get two lines, 6 px apart; a run far away along the gutter shares a track", () => {
    const heap = { "1": inst({ left: { r: 2 }, right: { r: 3 } }), "2": inst({}), "3": inst({}), "4": inst({ next: { r: 5 } }), "5": inst({}) };
    const slots = new Map([[1, card(0, 0, 2, 4)], [2, card(0, 2, 2, 1)], [3, card(2, 2, 2, 1)], [4, card(10, 0, 2, 2)], [5, card(10, 2, 2, 1)]]);
    const routes = cardRoutes(slots, heap);
    const a = routes.get("1>2");
    const b = routes.get("1>3");
    expect(a && b && Math.abs(a.x - b.x)).toBe(TRACK_GAP);
    expect(a?.onRight).toBe(false);
    expect(routes.get("4>5")?.x).toBe(a?.x);
  });

  test("three arrows that run together: two share the gutter 3 px from its cards, the third takes the next clear line", () => {
    const heap = { "1": inst({ a: { r: 2 }, b: { r: 3 }, c: { r: 4 } }), "2": inst({}), "3": inst({}), "4": inst({}) };
    const slots = new Map([[1, card(0, 0, 2, 8)], [2, card(0, 4, 2, 1)], [3, card(2, 4, 2, 1)], [4, card(4, 4, 2, 1)]]);
    const routes = cardRoutes(slots, heap);
    const [a, b, c] = [routes.get("1>2"), routes.get("1>3"), routes.get("1>4")];
    const xs = [a?.x, b?.x].map(Number);
    expect(Math.abs((xs[0] ?? 0) - (xs[1] ?? 0))).toBe(TRACK_GAP);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(2 * 48 - 16 + 3);
    expect(Math.max(...xs)).toBeLessThanOrEqual(2 * 48 - 3);
    expect(c?.x).toBe(4 * 48 - 8 + TRACK_GAP / 2); // the gutter on the left of the targets, its first track
  });

  test("three arrows that have no other line take three tracks of one gutter, 6 px apart, before a curve", () => {
    const heap = { "1": inst({ a: { r: 2 }, b: { r: 3 }, c: { r: 4 } }), "2": inst({}), "3": inst({}), "4": inst({}) };
    const slots = new Map([[1, card(0, 0, 2, 8)], [2, card(0, 2, 2, 1)], [3, card(2, 2, 2, 1)], [4, card(4, 2, 2, 1)]]);
    const xs = ["1>2", "1>3", "1>4"].map((k) => cardRoutes(slots, heap).get(k)?.x);
    expect(xs.every((x) => x !== undefined && x >= 2 * 48 - 16 && x < 2 * 48)).toBe(true);
    expect(new Set(xs).size).toBe(3);
    expect(Math.max(...(xs as number[])) - Math.min(...(xs as number[]))).toBe(2 * TRACK_GAP);
  });

  test("a line that is only free on the left of the source goes around it: three tracks (the gutter right of the source, the row boundary, the line)", () => {
    // a wide card between the two blocks the lines right of the source
    const heap = { "1": inst({}), "3": inst({ up: { r: 1 } }) };
    const slots = new Map([[1, card(0, 2, 2, 2)], [2, card(3, 2, 8, 2)], [3, card(6, 2, 2, 2)], [4, card(6, 4, 2, 2)]]);
    const route = cardRoutes(slots, heap).get("3>1");
    expect(route?.x).toBe(2 * 48 - 8 + TRACK_GAP / 2); // the gutter left of column 2: the first of its two tracks
    expect(route?.around?.x).toBe(4 * 48 - 8 + TRACK_GAP / 2);
    expect(route?.around?.y).toBe(6 * 28 - 6 - TRACK_GAP / 2);
    expect(route?.onRight).toBe(false);
  });

  test("arrows to the same card, or from a list or a self reference, take no route", () => {
    const heap = { "1": inst({ a: { r: 2 }, b: { r: 2 }, me: { r: 1 } }), "2": inst({}), "3": { k: "list", items: [{ r: 2 }], len: 1 } as HeapObject };
    const slots = new Map([[1, card(0, 0, 2, 3)], [2, card(0, 2, 2, 1)], [3, card(4, 0, 2, 1)]]);
    const routes = cardRoutes(slots, heap);
    expect([...routes.keys()]).toEqual(["1>2"]);
  });

  test("a target wholly on the left of the source takes a route into its right edge when a line is clear (P10)", () => {
    const heap = { "1": inst({}), "2": inst({ back: { r: 1 } }) };
    const slots = new Map([[1, card(0, 0, 3, 2)], [2, card(10, 3, 3, 2)]]);
    const route = cardRoutes(slots, heap).get("2>1");
    expect(route?.onRight).toBe(true);
    expect(route?.x).toBeGreaterThanOrEqual(3 * 48 - 8 - 8); // a line right of the target's right edge (column 3), not its left edge
  });

  test("a target that starts left of the source gets no route on a line at its left edge: it stays a curve into the right edge (P10)", () => {
    // the only free line on the left of the source is the left edge of the target (column 1)
    const heap = { "1": inst({ to: { r: 2 } }), "2": inst({}) };
    const slots = new Map([[1, card(2, 4, 2, 2)], [2, card(8, 1, 1, 1)], [3, card(5, 1, 6, 1)], [4, card(7, 5, 1, 2)], [5, card(1, 7, 6, 1)]]);
    expect(corridorLines(slots, 1, 2)).toEqual([]);
    expect(cardRoutes(slots, heap).size).toBe(0);
  });
});

describe("P7: variableRoute, the corners of an arrow from a variable to a card of a further lane", () => {
  const from = { x: 10, y: 40, width: 8, height: 8 };
  const at = { x: 352, y: 20 };
  const slots = new Map([[1, card(0, 0)], [2, card(0, 3)], [3, card(0, 4)]]);
  const to = { x: at.x + 3 * 48, y: at.y, width: 80, height: 40 };
  const lanes = () => ({ gutters: new Tracks(), rows: new Tracks() });

  test("goes down the gap beside the heap, along the crossing row and into the gutter left of the target", () => {
    const b = crossingRow(slots, 2) as number;
    const lane = at.x + 3 * 48 - 8;
    const line = at.y + b * 28 - 6 - 3;
    expect(variableRoute(slots, 2, from, to, at, lanes())).toEqual([[14, 44], [at.x - 15, 44], [at.x - 15, line], [lane, line], [lane, at.y + 16], [to.x - 1, at.y + 16]]);
  });

  test("none for a card of the first lane, an unknown card, or a frame too close to the gap", () => {
    expect(variableRoute(slots, 1, from, { ...to, x: at.x }, at, lanes())).toBeUndefined();
    expect(variableRoute(slots, 9, from, to, at, lanes())).toBeUndefined();
    expect(variableRoute(slots, 2, { ...from, x: at.x }, to, at, lanes())).toBeUndefined();
  });

  test("a card of the first lane far below the dot is entered straight from a line of the gap; a near one is not routed", () => {
    const l = lanes();
    const far = { ...to, x: at.x, y: at.y + 400 };
    expect(variableRoute(slots, 1, from, far, at, l)).toEqual([[14, 44], [at.x - 15, 44], [at.x - 15, at.y + 416], [at.x - 1, at.y + 416]]);
    const [, gap] = variableRoute(new Map([...slots, [4, card(10, 0)]]), 4, { ...from, y: 50 }, { ...far, y: at.y + 420 }, at, l) as [number, number][];
    expect(Math.abs((gap?.[0] ?? 0) - (at.x - 15))).toBe(TRACK_GAP); // to another card, down the same stretch
    expect(variableRoute(slots, 1, { ...from, y: 340 }, far, at, lanes())).toBeUndefined();
  });

  test("P8: a card of the first lane is routed when its row is more than 3 rows from the row of the dot, not at 3 rows", () => {
    // the dot is in row 0 of the heap (y 44 - 20 = 24 px); the top of a card of row r is at.y + 28 r, its entry 16 px below
    const entry = (r: number) => ({ ...to, x: at.x, y: at.y + 28 * r });
    expect(variableRoute(slots, 1, from, entry(3), at, lanes())).toBeUndefined();
    expect(variableRoute(slots, 1, from, entry(4), at, lanes())).toEqual([[14, 44], [at.x - 15, 44], [at.x - 15, at.y + 28 * 4 + 16], [at.x - 1, at.y + 28 * 4 + 16]]);
    // above the dot: the same, by rows
    const low = { ...from, y: at.y + 28 * 6 }; // row 6
    expect(variableRoute(slots, 1, low, entry(3), at, lanes())).toBeUndefined();
    expect(variableRoute(slots, 1, low, entry(2), at, lanes())).toBeDefined();
  });

  test("9 variables, the 1st and the 8th routed: distinct lines in the gap, neither on the col-0 corridor", () => {
    const l = lanes();
    const [corridor] = assignTracks([{ line: 0, y: [0, 500], to: 99 }], l.gutters) as [number];
    const dot = (i: number) => ({ x: 230, y: 30 + 27 * i, width: 8, height: 8 });
    const target = (i: number) => (i === 0 ? 2 : i === 7 ? 3 : 9); // the others point at no card
    const gapOf = (i: number): number | undefined => variableRoute(slots, target(i), dot(i), i === 0 ? to : { ...to, x: at.x + 4 * 48 }, at, l)?.[1]?.[0];
    const gaps = Array.from({ length: 9 }, (_, i) => gapOf(i));
    expect(gaps.filter((g) => g !== undefined)).toHaveLength(2);
    const [first, eighth] = [gaps[0] as number, gaps[7] as number];
    expect(first).not.toBe(eighth);
    expect(Math.abs(first - eighth)).toBeGreaterThanOrEqual(TRACK_GAP);
    expect([first, eighth]).not.toContain(at.x + corridor);
  });

  test("two routed variables that cross along the same row boundary run 6 px apart", () => {
    const l = lanes();
    const a = variableRoute(slots, 2, from, to, at, l);
    const b = variableRoute(slots, 3, { ...from, y: 70 }, { ...to, x: at.x + 4 * 48 }, at, l);
    expect(a && b && Math.abs((a[2]?.[1] ?? 0) - (b[2]?.[1] ?? 0))).toBe(TRACK_GAP);
  });
});
