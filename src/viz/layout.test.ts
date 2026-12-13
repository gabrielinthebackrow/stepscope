import { describe, expect, test } from "vitest";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { HeapObject, Oid, State, Value } from "@/trace/types";
import { BOX_MAX_W, estimate } from "./size";
import { COLS, extent, GAP_X, GAP_Y, LANE_ROWS, layout, slotXY, UNIT_H, UNIT_W, type Memory, type Slot } from "./layout";

function allSnapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

const key = (s: Slot): string => `${s.row},${s.col}`;
/** No two slots share a cell. */
function disjoint(slots: Map<number, Slot>): boolean {
  const cells = new Set<string>();
  for (const s of slots.values()) {
    for (let r = s.row; r < s.row + s.h; r++) for (let c = s.col; c < s.col + s.w; c++) if (cells.size === cells.add(`${r},${c}`).size) return false;
  }
  return true;
}

describe("layout", () => {
  for (const name of ["recursion", "class_instances", "aliasing_copy", "value_kinds", "libs"]) {
    test(`${name}: an object keeps its corner while it exists, slots never overlap`, () => {
      const memory: Memory = new Map();
      let prev = new Map<number, string>();
      for (const { state } of allSnapshots(name)) {
        const slots = layout(state, memory);
        expect(slots.size).toBe(Object.keys(state.heap).length);
        expect(disjoint(slots)).toBe(true);
        for (const [oid, s] of slots) {
          const before = prev.get(oid);
          if (before !== undefined) expect(key(s), `oid ${oid}`).toBe(before);
        }
        prev = new Map([...slots].map(([oid, s]) => [oid, key(s)]));
      }
    });
  }

  test("D3.4: the memory grows by objects and distinct slots, not by steps (a second pass over the trace adds nothing)", () => {
    const snaps = allSnapshots("recursion");
    const memory: Memory = new Map();
    for (const { state } of snaps) layout(state, memory);
    const count = (): number => [...memory.values()].reduce((n, slots) => n + slots.length, 0);
    const objects = memory.size;
    const slots = count();
    expect(objects).toBeGreaterThan(1);
    for (const { state } of snaps) layout(state, memory);
    for (const { state } of [...snaps].reverse()) layout(state, memory);
    expect([memory.size, count()]).toEqual([objects, slots]);
  });

  test("jumping around the trace never moves an object that was already placed", () => {
    const snaps = allSnapshots("recursion");
    const memory: Memory = new Map();
    const first = new Map<number, string>();
    for (const i of [200, 5, 150, 293, 60, 0, 120, 250]) {
      const slots = layout(snaps[i]?.state as State, memory);
      expect(disjoint(slots)).toBe(true);
      for (const [oid, s] of slots) {
        const seen = first.get(oid);
        if (seen === undefined) first.set(oid, key(s));
        else expect(key(s), `oid ${oid} at step ${i}`).toBe(seen);
      }
    }
  });

  test("laying out the same state twice gives the same result", () => {
    const state = allSnapshots("class_instances").at(-1)?.state as State;
    const memory: Memory = new Map();
    const a = layout(state, memory);
    expect(layout(state, memory)).toEqual(a);
  });

  test("a variable opens a new row in column 0, reached objects go right of their parent", () => {
    const state: State = {
      frames: [
        { fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 }, b: { r: 3 } } },
      ],
      heap: {
        "1": { k: "list", items: [{ r: 2 }], len: 1 },
        "2": { k: "list", items: [{ v: 1 }], len: 1 },
        "3": { k: "list", items: [], len: 0 },
      },
    };
    const slots = layout(state, new Map());
    const one = slots.get(1) as Slot;
    expect(one).toMatchObject({ row: 0, col: 0 });
    expect(slots.get(2)).toMatchObject({ row: 0, col: one.w });
    expect(slots.get(3)).toMatchObject({ col: 0 });
    expect((slots.get(3) as Slot).row).toBeGreaterThan(0);
  });

  test("a new object takes the place freed by a dead one, and the others stay", () => {
    const frame = (vars: Record<string, { r: number }>) => ({
      fid: 1, name: "<module>", file_id: 0, line: 1, vars,
    });
    const list = { k: "list" as const, items: [], len: 0 };
    const memory: Memory = new Map();
    const first = layout({ frames: [frame({ a: { r: 1 }, b: { r: 2 } })], heap: { "1": list, "2": list } }, memory);
    const slots = layout({ frames: [frame({ b: { r: 2 }, c: { r: 3 } })], heap: { "2": list, "3": list } }, memory);
    expect(slots.get(2)).toEqual(first.get(2));
    expect(slots.get(3)).toEqual(first.get(1));
  });

  test("compact: a few variables stack in a narrow column, each below the last, none beside another", () => {
    const names = "abcd".split("");
    const state: State = {
      frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }])) }],
      heap: Object.fromEntries(names.map((_, i) => [String(i + 1), { k: "list", items: [{ v: i }, { v: i }, { v: i }], len: 3 }])) as State["heap"],
    };
    const slots = layout(state, new Map());
    const area = extent(slots.values());
    expect(area.width).toBeLessThanOrEqual(7 * UNIT_W);
    expect(area.height).toBeLessThanOrEqual(4 * 100);
    for (const oid of [1, 2, 3, 4]) expect(slots.get(oid)).toMatchObject({ col: 0 });
    expect((slots.get(2) as Slot).row).toBeGreaterThan((slots.get(1) as Slot).row);
  });

  test("variables beyond a lane of rows stack in a new lane to the right, then in the next one, and never move once placed", () => {
    const count = 30;
    const names = Array.from({ length: count }, (_, i) => `v${i}`);
    const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }])) };
    const heap = Object.fromEntries(names.map((_, i) => [String(i + 1), { k: "list" as const, items: [{ v: i }], len: 1 }]));
    const memory: Memory = new Map();
    const slots = layout({ frames: [frame], heap }, memory);
    const bottom = Math.max(...[...slots.values()].map((s) => s.row + s.h));
    expect(bottom).toBeLessThanOrEqual(LANE_ROWS);
    expect(disjoint(slots)).toBe(true);
    const lanes = [...new Set([...slots.values()].map((s) => s.col))].sort((a, b) => a - b);
    expect(lanes).toHaveLength(3); // 12 one-item lists per lane
    for (const lane of lanes) {
      const rows = [...slots.values()].filter((s) => s.col === lane).map((s) => s.row);
      expect(rows[0]).toBe(0);
      expect(new Set(rows).size).toBe(rows.length);
    }
    expect(slots.get(13)).toMatchObject({ row: 0, col: lanes[1] });
    expect((slots.get(14) as Slot).col).toBe(lanes[1]); // stacks under v12 in its lane
    expect((slots.get(14) as Slot).row).toBeGreaterThan(0);
    const again = layout({ frames: [frame], heap: Object.fromEntries(Object.entries(heap).slice(0, 15)) }, memory);
    for (const [oid, s] of again) expect(s).toEqual(slots.get(oid));
  });

  test("when no new lane fits in the columns, variables keep stacking in the last lane, past LANE_ROWS", () => {
    const names = Array.from({ length: 45 }, (_, i) => `v${i}`);
    const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }])) };
    const heap = Object.fromEntries(names.map((_, i) => [String(i + 1), { k: "list" as const, items: Array.from({ length: 10 }, (_, k) => ({ v: k })), len: 10 }]));
    const slots = layout({ frames: [frame], heap }, new Map());
    expect(disjoint(slots)).toBe(true);
    const cards = names.map((_, i) => slots.get(i + 1) as Slot);
    const lanes = [...new Set(cards.map((s) => s.col))].sort((a, b) => a - b);
    expect(lanes.length).toBeLessThanOrEqual(3);
    expect(cards.map((s) => s.col)).toEqual(cards.map((s) => s.col).sort((a, b) => a - b)); // lanes fill in order
    for (const lane of lanes) {
      const rows = cards.filter((s) => s.col === lane).map((s) => s.row);
      expect(rows, `lane ${lane}`).toEqual([...rows].sort((a, b) => a - b));
      expect(new Set(rows).size).toBe(rows.length);
    }
    expect(Math.max(...cards.map((s) => s.row + s.h))).toBeGreaterThan(LANE_ROWS);
  });

  test("small heaps stay in one column: no variable is beside another, so no arrow crosses a card", () => {
    for (let count = 1; count <= 12; count++) {
      const names = Array.from({ length: count }, (_, i) => `v${i}`);
      const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }])) };
      const heap = Object.fromEntries(names.map((_, i) => [String(i + 1), { k: "list" as const, items: [{ v: i }, { v: i }], len: 2 }]));
      const slots = layout({ frames: [frame], heap }, new Map());
      for (const [oid, s] of slots) expect(s.col, `${count} variables, oid ${oid}`).toBe(0);
    }
  });

  test("a sequence keeps its slot, and the objects it reaches keep theirs, when it grows by a normal append (room kept)", () => {
    const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: { m: { r: 1 } } };
    const inner = (n: number) => ({ k: "list" as const, items: Array.from({ length: n }, (_, i) => ({ v: i })), len: n });
    const matrix = (rows: number) => ({ k: "list" as const, items: Array.from({ length: rows }, (_, i) => ({ r: i + 2 })), len: rows });
    const heapOf = (rows: number, width: number) => ({
      "1": matrix(rows),
      ...Object.fromEntries(Array.from({ length: rows }, (_, i) => [String(i + 2), inner(width)])),
    });
    const memory: Memory = new Map();
    const before = layout({ frames: [frame], heap: heapOf(3, 2) }, memory);
    const after = layout({ frames: [frame], heap: heapOf(4, 2) }, memory);
    expect(after.get(1)).toEqual(before.get(1));
    for (const oid of [2, 3, 4]) expect(after.get(oid)).toEqual(before.get(oid));
  });

  describe("D3.5: the room a card asks for", () => {
    const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } };
    const widthOf = (obj: HeapObject): number => layout({ frames: [frame], heap: { "1": obj } }, new Map()).get(1)?.w ?? 0;
    const cells = (px: number): number => Math.ceil((px + GAP_X) / UNIT_W);
    const items = (n: number): Value[] => Array.from({ length: n }, (_, i) => ({ v: 1000 + i }));
    const seq = (k: "list" | "tuple" | "set" | "frozenset", n: number): HeapObject => ({ k, items: items(n), len: n }) as HeapObject;
    const dict = (n: number): HeapObject => ({ k: "dict", entries: items(n).map((v, i) => [{ v: 100 + i }, v] as [Value, Value]), len: n }) as HeapObject;

    for (const k of ["list", "set"] as const) {
      test(`${k}: a sequence wider than the minimum room keeps half its width again to grow into (factor 1.5)`, () => {
        for (const n of [5, 6, 7]) {
          const obj = seq(k, n);
          const px = estimate(obj).w;
          expect(px).toBeGreaterThan(5 * UNIT_W);
          expect(px * 1.5).toBeLessThan(BOX_MAX_W);
          expect(widthOf(obj), `${n} items`).toBe(cells(px * 1.5));
        }
      });
      test(`${k}: a short sequence keeps at least 5 cells of room`, () => {
        expect(estimate(seq(k, 1)).w).toBeLessThan(5 * UNIT_W);
        expect(widthOf(seq(k, 1))).toBe(cells(5 * UNIT_W));
      });
    }

    for (const k of ["tuple", "frozenset"] as const) {
      test(`${k}: an immutable sequence keeps no room to grow: exactly the width of its content (P2)`, () => {
        for (const n of [0, 1, 3, 6, 9]) {
          const obj = seq(k, n);
          expect(widthOf(obj), `${n} items`).toBe(cells(estimate(obj).w));
        }
      });
    }

    test("a dict and an instance get no room to grow: exactly the width of their content", () => {
      const d = dict(6);
      expect(estimate(d).w).toBeGreaterThan(2 * UNIT_W);
      expect(widthOf(d)).toBe(cells(estimate(d).w));
      const small = dict(1);
      expect(widthOf(small)).toBe(cells(estimate(small).w));
      const inst: HeapObject = { k: "instance", cls: "P", attrs: { x: { v: 1 } } };
      expect(widthOf(inst)).toBe(cells(estimate(inst).w));
    });
  });

  test("a list of 2 items with a reached list on its right takes 4 items in place", () => {
    const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } };
    const items = (n: number) => [{ r: 2 }, ...Array.from({ length: n - 1 }, (_, i) => ({ v: i }))];
    const heapOf = (n: number) => ({ "1": { k: "list" as const, items: items(n), len: n }, "2": { k: "list" as const, items: [{ v: 0 }], len: 1 } });
    const memory: Memory = new Map();
    const before = layout({ frames: [frame], heap: heapOf(2) }, memory);
    const after = layout({ frames: [frame], heap: heapOf(4) }, memory);
    expect(after.get(1)).toEqual(before.get(1));
    expect(after.get(2)).toEqual(before.get(2));
  });

  const list = (n: number) => ({ k: "list" as const, items: Array.from({ length: n }, (_, i) => ({ v: i })), len: n });
  const roots = (...names: string[]) => ({
    fid: 1, name: "<module>", file_id: 0, line: 1,
    vars: Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }])),
  });

  describe("P2: the first item of an empty container moves nobody", () => {
    const state = (a: HeapObject, b: HeapObject): State => ({
      frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 }, b: { r: 2 } } }],
      heap: { "1": a, "2": b },
    });
    const two = list(2);
    const cases: [string, HeapObject, HeapObject][] = [
      ["a list", { k: "list", items: [], len: 0 }, { k: "list", items: [{ v: 1 }], len: 1 }],
      ["a set", { k: "set", items: [], len: 0 }, { k: "set", items: [{ v: 1 }], len: 1 }],
      ["a dict", { k: "dict", entries: [], len: 0 }, { k: "dict", entries: [[{ v: 0 }, { v: 1 }]], len: 1 }],
    ];
    for (const [what, empty, one] of cases) {
      test(`${what} gaining its first item keeps its slot, and the card below keeps its own`, () => {
        const memory: Memory = new Map();
        const before = layout(state(empty, two), memory);
        const after = layout(state(one, two), memory);
        expect(after.get(1)).toEqual(before.get(1));
        expect(after.get(2)).toEqual(before.get(2));
        expect(layout(state(empty, two), memory)).toEqual(before);
      });
    }
    test("an empty list, set or dict takes the rows of one with an item", () => {
      const height = (obj: HeapObject): number => (layout(state(obj, two), new Map()).get(1) as Slot).h;
      expect(height({ k: "list", items: [], len: 0 })).toBe(height({ k: "list", items: [{ v: 0 }], len: 1 }));
      expect(height({ k: "set", items: [], len: 0 })).toBe(height({ k: "set", items: [{ v: 0 }], len: 1 }));
      expect(height({ k: "dict", entries: [], len: 0 })).toBe(height({ k: "dict", entries: [[{ v: 0 }, { v: 0 }]], len: 1 }));
    });
  });

  test("a list that grows (append) keeps its corner, and takes the room on its right, which was kept free", () => {
    const frame = roots("a", "b");
    const memory: Memory = new Map();
    const before = layout({ frames: [frame], heap: { "1": list(2), "2": list(2) } }, memory);
    const after = layout({ frames: [frame], heap: { "1": list(5), "2": list(2) } }, memory);
    expect(after.get(1)).toMatchObject({ row: 0, col: 0 });
    expect(after.get(2)).toEqual(before.get(2));
  });

  test("a card that cannot grow where it is (100 items need more rows than are free) moves itself and nobody else, and returns home when the room is not needed any more", () => {
    const frame = roots("a", "b", "c");
    const memory: Memory = new Map();
    const before = layout({ frames: [frame], heap: { "1": list(2), "2": list(2), "3": list(2) } }, memory);
    expect(before.get(3)).toBeDefined();
    const after = layout({ frames: [frame], heap: { "1": list(100), "2": list(2), "3": list(2) } }, memory);
    expect(after.get(2)).toEqual(before.get(2));
    expect(after.get(3)).toEqual(before.get(3));
    expect(disjoint(after)).toBe(true);
    expect(key(after.get(1) as Slot)).not.toBe(key(before.get(1) as Slot));
    const back = layout({ frames: [frame], heap: { "1": list(2), "2": list(2), "3": list(2) } }, memory);
    expect(back.get(1)).toEqual(before.get(1));
    const again = layout({ frames: [frame], heap: { "1": list(100), "2": list(2), "3": list(2) } }, memory);
    expect(again.get(1)).toEqual(after.get(1));
  });

  describe("P1: a card that cannot grow where it is moves to the free slot nearest its old corner", () => {
    const dist = (a: Slot, b: Slot): number => Math.hypot(slotXY(a).x - slotXY(b).x, slotXY(a).y - slotXY(b).y);
    const inst = (extra: number) => ({
      k: "instance" as const,
      cls: "P",
      attrs: { items: { r: 2 }, ...Object.fromEntries(Array.from({ length: extra }, (_, i) => [`a${i}`, { v: i }])) },
    });
    const frame = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 }, b: { r: 3 }, c: { r: 4 }, d: { r: 5 }, e: { r: 6 } } };
    const heap = (extra: number): State["heap"] => ({ "1": inst(extra), "2": list(1), "3": inst(1), "4": list(1), "5": list(1), "6": list(1) });

    test("an instance with its list child at col + w and a card below that grows lands within 240 px, and nothing else moves", () => {
      const memory: Memory = new Map();
      const before = layout({ frames: [frame], heap: heap(0) }, memory);
      const home = before.get(1) as Slot;
      expect(before.get(2)).toMatchObject({ row: home.row, col: home.col + home.w }); // the case is real: the child sits at col + w
      expect((before.get(3) as Slot).row).toBe(home.row + home.h); // and the card below stops the growth
      const after = layout({ frames: [frame], heap: heap(1) }, memory);
      const moved = after.get(1) as Slot;
      expect(moved.h).toBeGreaterThan(home.h);
      expect(key(moved)).not.toBe(key(home));
      expect(dist(moved, home)).toBeLessThanOrEqual(240);
      for (const oid of [2, 3, 4, 5, 6]) expect(after.get(oid), `oid ${oid}`).toEqual(before.get(oid));
      expect(disjoint(after)).toBe(true);
    });

    test("it takes the nearest free slot, and a tie goes to the first in reading order", () => {
      const memory: Memory = new Map();
      const before = layout({ frames: [frame], heap: heap(0) }, memory);
      const home = before.get(1) as Slot;
      const moved = layout({ frames: [frame], heap: heap(1) }, memory).get(1) as Slot;
      const cells = new Set<string>();
      for (const [oid, s] of layout({ frames: [frame], heap: heap(1) }, new Map(memory))) {
        if (oid === 1) continue;
        for (let r = s.row; r < s.row + s.h; r++) for (let c = s.col; c < s.col + s.w; c++) cells.add(`${r},${c}`);
      }
      for (let r = home.row; r < home.row + home.h; r++) for (let c = home.col; c < home.col + home.w; c++) cells.add(`${r},${c}`); // its old slot stays reserved
      const best = dist(moved, home);
      for (let row = 0; row <= home.row + 24; row++) {
        for (let col = 0; col <= COLS - moved.w; col++) {
          const cand = { row, col, w: moved.w, h: moved.h };
          let ok = true;
          for (let r = row; r < row + cand.h && ok; r++) for (let c = col; c < col + cand.w && ok; c++) ok = !cells.has(`${r},${c}`);
          if (!ok) continue;
          expect(dist(cand, home), `${row},${col}`).toBeGreaterThanOrEqual(best);
          if (dist(cand, home) === best) expect(row * COLS + col).toBeGreaterThanOrEqual(moved.row * COLS + moved.col);
        }
      }
    });

    test("visiting the steps in the order small, big, small, big gives the same slots each time", () => {
      const memory: Memory = new Map();
      const visits = [0, 1, 0, 1].map((extra) => layout({ frames: [frame], heap: heap(extra) }, memory));
      expect(visits[2]).toEqual(visits[0]);
      expect(visits[3]).toEqual(visits[1]);
    });

    test("a root that moved does not open a lane: a new variable does not stack in its column", () => {
      const more = Array.from({ length: 9 }, (_, i) => String(i + 7));
      const vars = { ...frame.vars, ...Object.fromEntries(more.map((o) => [`g${o}`, { r: Number(o) }])) };
      const full = { ...frame, vars };
      const grown = (extra: number): State["heap"] => ({ ...heap(extra), ...Object.fromEntries(more.map((o) => [o, { k: "instance" as const, cls: "P", attrs: { x: { v: 1 } } }])) });
      const memory: Memory = new Map();
      const before = layout({ frames: [full], heap: grown(0) }, memory);
      const home = before.get(1) as Slot;
      const moved = layout({ frames: [full], heap: grown(1) }, memory).get(1) as Slot;
      expect(moved.col).not.toBe(home.col); // the case is real: the root went to another column
      const later = { ...full, vars: { ...vars, n: { r: 99 } } };
      for (const extra of [1, 0, 1]) {
        const slots = layout({ frames: [later], heap: { ...grown(extra), "99": list(1) } }, memory);
        expect((slots.get(99) as Slot).col, `variable stacked in the column of the moved root (extra ${extra})`).not.toBe(moved.col);
        expect(disjoint(slots)).toBe(true);
      }
    });

    test("with no free slot in the window the card is placed by the rule for a new object (outside the window)", () => {
      const wide = { k: "list" as const, items: Array.from({ length: 40 }, (_, i) => ({ v: i })), len: 40 };
      const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
      const vars = Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }]));
      const wideHeap = (extra: number): State["heap"] => ({
        "1": inst(extra),
        "2": list(1),
        ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 3), wide])),
      });
      const full = { fid: 1, name: "<module>", file_id: 0, line: 1, vars };
      const memory: Memory = new Map();
      const before = layout({ frames: [full], heap: wideHeap(0) }, memory);
      const after = layout({ frames: [full], heap: wideHeap(1) }, memory);
      const home = before.get(1) as Slot;
      const moved = after.get(1) as Slot;
      expect(moved.h).toBeGreaterThan(home.h);
      expect(moved.row).toBeGreaterThan(home.row + 24); // outside the window: every slot in it is taken
      expect(disjoint(after)).toBe(true);
      expect(after.get(3)).toEqual(before.get(3));
    });
  });

  test("an object created while a card is away does not take the home of that card", () => {
    const frame = roots("a", "b", "c");
    const memory: Memory = new Map();
    const before = layout({ frames: [frame], heap: { "1": list(2), "2": list(2), "3": list(2) } }, memory);
    layout({ frames: [frame], heap: { "1": list(100), "2": list(2), "3": list(2) } }, memory);
    // The new variable comes first, so the new object is placed before the card that is away.
    const other = { ...frame, vars: { n: { r: 4 }, ...frame.vars } };
    const during = layout({ frames: [other], heap: { "1": list(100), "2": list(2), "3": list(2), "4": list(2) } }, memory);
    expect(disjoint(during)).toBe(true);
    const home = before.get(1) as Slot;
    const n = during.get(4) as Slot;
    const apart = n.row >= home.row + home.h || n.row + n.h <= home.row || n.col >= home.col + home.w || n.col + n.w <= home.col;
    expect(apart).toBe(true);
    const back = layout({ frames: [other], heap: { "1": list(2), "2": list(2), "3": list(2), "4": list(2) } }, memory);
    expect(back.get(1)).toEqual(before.get(1));
    expect(back.get(4)).toEqual(during.get(4));
    expect(disjoint(back)).toBe(true);
  });

  test("a card that grew in place and left the heap does not keep its neighbours away when it is back at its old size", () => {
    const s1 = { frames: [roots("a", "b")], heap: { "1": list(2), "2": node(null) } };
    const s2 = { frames: [roots("a")], heap: { "1": list(60) } };
    const memory: Memory = new Map();
    const first = layout(s1, memory);
    expect(layout(s2, memory).get(1)?.h).toBeGreaterThan((first.get(1) as Slot).h);
    for (const state of [s1, s2, s1, s1]) {
      const slots = layout(state, memory);
      if (state === s1) {
        expect(slots.get(1)).toEqual(first.get(1));
        expect(slots.get(2)).toEqual(first.get(2));
      }
    }
  });

  test("a card that grows back to a size it had before never moves a neighbour that was placed in the rows it left", () => {
    const dict = (n: number) => ({ k: "dict" as const, entries: Array.from({ length: n }, (_, i) => [{ v: `k${i}` }, { v: i }] as [Value, Value]), len: n });
    const memory: Memory = new Map();
    const only = { frames: [roots("d")], heap: {} as State["heap"] };
    for (const n of [1, 2, 3, 4, 5, 2]) layout({ ...only, heap: { "1": dict(n) } }, memory);
    const both = (n: number): State => ({ frames: [{ ...roots("d"), vars: { d: { r: 1 }, x: { r: 2 } } }], heap: { "1": dict(n), "2": list(1) } });
    const x = layout(both(2), memory).get(2);
    for (const n of [3, 4, 5, 2]) {
      const slots = layout(both(n), memory);
      expect(slots.get(2), `dict of ${n}`).toEqual(x);
      expect(disjoint(slots)).toBe(true);
    }
  });

  test("D3.1: a card whose size swings across its home size, with a card below it, is at its home at the small size and at its other slot at the big one, on every step (docs/known-issues.md)", () => {
    const heightOf = (n: number): number => (layout({ frames: [roots("a")], heap: { "1": list(n) } }, new Map()).get(1) as Slot).h;
    let small = 1;
    while (heightOf(small + 1) === heightOf(small)) small++; // the largest size that has the height of the home
    const both = (n: number): State => ({ frames: [roots("a", "b")], heap: { "1": list(n), "2": list(1) } });
    const memory: Memory = new Map();
    const at = [small, small + 1, small, small + 1, small, small + 1].map((n) => {
      const slots = layout(both(n), memory);
      expect(disjoint(slots)).toBe(true);
      return { a: key(slots.get(1) as Slot), b: key(slots.get(2) as Slot) };
    });
    expect(new Set(at.map((s) => s.b)).size).toBe(1); // the card below never moves
    expect(at[0]?.a).not.toBe(at[1]?.a); // the card is away at the big size ...
    for (let i = 2; i < at.length; i++) expect(at[i]?.a, `step ${i}`).toBe(at[i % 2]?.a); // ... and jumps on each step that swings
  });

  for (const name of ["recursion", "class_instances", "libs"]) {
    test(`${name}: laying the trace out again remembers no new slot, and an object that never moves has one`, () => {
      const memory: Memory = new Map();
      const snaps = allSnapshots(name);
      const total = (): number => [...memory.values()].reduce((n, s) => n + s.length, 0);
      for (const { state } of snaps) layout(state, memory);
      const once = total();
      for (const { state } of snaps) layout(state, memory);
      expect(total()).toBe(once);
      expect(once).toBeLessThanOrEqual(memory.size * 2);
      expect([...memory.values()].filter((s) => s.length === 1).length).toBeGreaterThan(memory.size / 2);
    });
  }

  test("what a dict of more than 8 children reaches keeps the flow: on the row of the dict, with increasing columns", () => {
    const oids = Array.from({ length: 9 }, (_, i) => i + 2);
    const heap: State["heap"] = {
      "1": { k: "dict", entries: oids.map((o) => [{ v: `k${o}` }, { r: o }] as [Value, Value]), len: 9 },
      ...Object.fromEntries(oids.map((o) => [String(o), node(null)])),
    };
    const slots = layout({ frames: [roots("d")], heap }, new Map());
    const kids = oids.slice(0, 3).map((o) => slots.get(o) as Slot);
    for (const k of kids) expect(k.row).toBe(0);
    expect(kids[0]?.col).toBeLessThan(kids[1]?.col as number);
    expect(kids[1]?.col).toBeLessThan(kids[2]?.col as number);
  });

  describe("P5: a container of at most 8 children puts them in the column right of it", () => {
    const pair = (a: number): HeapObject => ({ k: "list", items: [{ v: a }, { v: a + 1 }], len: 2 });
    /** `n` lists of two ints, referenced by one container made by `make`. */
    const nested = (n: number, make: (refs: Oid[]) => HeapObject): State => {
      const oids = Array.from({ length: n }, (_, i) => i + 2);
      return { frames: [roots("m")], heap: { "1": make(oids), ...Object.fromEntries(oids.map((o) => [String(o), pair(o)])) } };
    };
    const asList = (refs: Oid[]): HeapObject => ({ k: "list", items: refs.map((r) => ({ r })), len: refs.length });
    const asDict = (refs: Oid[]): HeapObject => ({ k: "dict", entries: refs.map((r) => [{ v: `k${r}` }, { r }] as [Value, Value]), len: refs.length });
    const asTuple = (refs: Oid[]): HeapObject => ({ k: "tuple", items: refs.map((r) => ({ r })), len: refs.length });
    const asSet = (refs: Oid[]): HeapObject => ({ k: "set", items: refs.map((r) => ({ r })), len: refs.length });

    /** Every child is in the column right of the parent, one under the other with no gap. */
    function expectColumn(state: State, n: number): void {
      const slots = layout(state, new Map());
      const parent = slots.get(1) as Slot;
      const kids = Array.from({ length: n }, (_, i) => slots.get(i + 2) as Slot);
      let row = parent.row;
      for (const [i, k] of kids.entries()) {
        expect(k.col, `child ${i}`).toBe(parent.col + parent.w);
        expect(k.row, `child ${i}`).toBe(row);
        row += k.h;
      }
      expect(disjoint(slots)).toBe(true);
    }

    test("m = [[1,2],[3,4],[5,6]]: the children are at col m.col + m.w, on rows 0, h, 2h", () => {
      const state = nested(3, asList);
      expectColumn(state, 3);
      const slots = layout(state, new Map());
      const h = (slots.get(2) as Slot).h;
      expect([2, 3, 4].map((o) => (slots.get(o) as Slot).row)).toEqual([0, h, 2 * h]);
    });

    test("a dict of 3 dicts, a tuple, a set: the same", () => {
      expectColumn(nested(3, asDict), 3);
      expectColumn(nested(3, asTuple), 3);
      expectColumn(nested(3, asSet), 3);
    });

    test("8 children make a column, 9 keep the row rule (on the row of the container, increasing columns)", () => {
      expectColumn(nested(8, asList), 8);
      const slots = layout(nested(9, asList), new Map());
      const parent = slots.get(1) as Slot;
      const kids = Array.from({ length: 9 }, (_, i) => slots.get(i + 2) as Slot);
      expect(kids.slice(0, 2).every((k) => k.row === parent.row)).toBe(true);
      expect(kids.some((k) => k.col !== parent.col + parent.w)).toBe(true);
    });

    test("references to the same object count once", () => {
      const state = nested(2, (refs) => asList([...refs, ...refs, ...refs, ...refs, ...refs]));
      expectColumn(state, 2);
    });

    // Lists as children stop at 15: the 16th makes the list taller (13 references wrap its card) and the children after the 8th (the
    // row rule) have wrapped onto the rows below it, so it moves 252 px (168 px on the base; docs/known-issues.md).
    for (const [kind, max] of [["tuple", 20], ["list", 15]] as const) {
      test(`a list that appends ${max} ${kind}s one at a time (past 8 references too), with another variable below it, never moves more than 240 px`, () => {
        const memory: Memory = new Map();
        let before: Map<Oid, Slot> | undefined;
        for (let n = 0; n <= max; n++) {
          const heap: State["heap"] = { "1": { k: "list", items: Array.from({ length: n }, (_, i) => ({ r: i + 10 })), len: n }, "2": { k: "list", items: [{ v: 1 }], len: 1 } };
          for (let i = 0; i < n; i++) heap[String(i + 10)] = { k: kind, items: [{ v: i }, { v: i }], len: 2 };
          const slots = layout({ frames: [roots("mosse", "other")], heap }, memory);
          for (const [oid, s] of slots) {
            const was = before?.get(oid);
            if (was) expect(Math.hypot(slotXY(s).x - slotXY(was).x, slotXY(s).y - slotXY(was).y), `n=${n} oid ${oid}`).toBeLessThanOrEqual(240);
          }
          const [list, first] = [slots.get(1) as Slot, slots.get(10)];
          if (first) expect(first.col).toBe(list.col + list.w);
          before = slots;
        }
      });
    }

    test("the column does not wrap back to column 0, even when it is far to the right (a deep nesting)", () => {
      // l1 -> l2 -> ... -> l12, each a list of one list: depth is the column, as for a chain of instances.
      const heap: State["heap"] = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [String(i + 1), { k: "list" as const, items: i < 11 ? [{ r: i + 2 }] : [], len: i < 11 ? 1 : 0 }]),
      );
      const slots = layout({ frames: [roots("m")], heap }, new Map());
      for (let i = 1; i < 12; i++) {
        const [p, c] = [slots.get(i) as Slot, slots.get(i + 1) as Slot];
        expect(c.col).toBe(p.col + p.w);
        expect(c.row).toBe(p.row);
      }
      expect(extent(slots.values()).width).toBeGreaterThan(COLS * UNIT_W);
    });
  });

  const node = (next: number | null) => ({ k: "instance" as const, cls: "Node", attrs: { val: { v: 0 }, next: next === null ? { v: null } : { r: next } } });

  test("a linked list of 15 instances sits on one row with increasing columns, past the 32 columns", () => {
    const heap = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [String(i + 1), node(i < 14 ? i + 2 : null)]));
    const slots = layout({ frames: [roots("head")], heap }, new Map());
    expect(disjoint(slots)).toBe(true);
    const all = Array.from({ length: 15 }, (_, i) => slots.get(i + 1) as Slot);
    for (const s of all) expect(s.row).toBe(0);
    for (let i = 1; i < 15; i++) expect((all[i] as Slot).col).toBe((all[i - 1] as Slot).col + (all[i - 1] as Slot).w);
    expect(extent(slots.values()).width).toBeGreaterThan(COLS * UNIT_W);
  });

  test("every child of an instance of a tree is in the column right of its parent, on its row or below", () => {
    const heap: State["heap"] = {};
    for (let o = 1; o <= 15; o++) {
      heap[String(o)] = { k: "instance", cls: "T", attrs: o < 8 ? { left: { r: 2 * o }, right: { r: 2 * o + 1 } } : { left: { v: null }, right: { v: null } } };
    }
    const slots = layout({ frames: [roots("root")], heap }, new Map());
    expect(slots.size).toBe(15);
    expect(disjoint(slots)).toBe(true);
    for (let o = 2; o <= 15; o++) {
      const parent = slots.get(Math.floor(o / 2)) as Slot;
      const child = slots.get(o) as Slot;
      expect(child.col, `oid ${o}`).toBe(parent.col + parent.w);
      expect(child.row, `oid ${o}`).toBeGreaterThanOrEqual(parent.row);
    }
  });

  test("every child of a class of a tree is in the column right of its parent, on its row or below", () => {
    const heap: State["heap"] = {};
    for (let o = 1; o <= 7; o++) {
      heap[String(o)] = { k: "class", name: "T", bases: [], attrs: o < 4 ? { left: { r: 2 * o }, right: { r: 2 * o + 1 } } : { left: { v: null } } };
    }
    const slots = layout({ frames: [roots("root")], heap }, new Map());
    expect(slots.size).toBe(7);
    for (let o = 2; o <= 7; o++) {
      const parent = slots.get(Math.floor(o / 2)) as Slot;
      const child = slots.get(o) as Slot;
      expect(child.col, `oid ${o}`).toBe(parent.col + parent.w);
      expect(child.row, `oid ${o}`).toBeGreaterThanOrEqual(parent.row);
    }
  });

  test("D1: a child is in the first free rows of the column right of its parent, even when a wider card reaches into that column (a tree arrow may cross a card)", () => {
    // Node 3 is much wider than node 2, so it also covers the column where the children of 2 go: the column does not move.
    const heap: State["heap"] = {};
    for (let o = 1; o <= 7; o++) {
      const val = { v: o === 3 ? "a value that is long enough to be wider than three cells" : o };
      heap[String(o)] = { k: "instance", cls: "T", attrs: { val, ...(o < 4 ? { left: { r: 2 * o }, right: { r: 2 * o + 1 } } : {}) } };
    }
    const slots = layout({ frames: [roots("root")], heap }, new Map());
    expect(disjoint(slots)).toBe(true);
    const [two, three] = [slots.get(2) as Slot, slots.get(3) as Slot];
    expect(three.col + three.w).toBeGreaterThan(two.col + two.w + 1); // the case is real: 3 reaches into the children's column
    for (let o = 2; o <= 7; o++) {
      const parent = slots.get(Math.floor(o / 2)) as Slot;
      const child = slots.get(o) as Slot;
      expect(child.col, `oid ${o}`).toBe(parent.col + parent.w);
      expect(child.row, `oid ${o}`).toBeGreaterThanOrEqual(parent.row);
    }
  });

  /** Instances 1..n: `kids[i]` are the children of i + 1, `len[i]` the length of its string value. */
  const treeOf = (kids: number[][], len: number[]): State["heap"] =>
    Object.fromEntries(
      kids.map((k, i) => [
        String(i + 1),
        { k: "instance" as const, cls: "T", attrs: { val: { v: "x".repeat(len[i] ?? 1) }, ...Object.fromEntries(k.map((c, j) => [`c${j}`, { r: c }])) } },
      ]),
    );
  /** A frame whose variables, in the order given, refer to the given oids. */
  const frameOf = (oids: number[]) => ({ ...roots("v"), vars: Object.fromEntries(oids.map((o, i) => [`v${i}`, { r: o }])) });

  test("an object first seen through a variable keeps its place when an instance refers to it later (F34), so its arrow is a back arrow", () => {
    const node = (kid: number | null) => ({ k: "instance" as const, cls: "T", attrs: { next: kid === null ? { v: null } : { r: kid } } });
    const memory: Memory = new Map();
    const alone = layout({ frames: [frameOf([1, 2])], heap: { "1": node(null), "2": node(null) } }, memory);
    const linked = layout({ frames: [frameOf([1])], heap: { "1": node(2), "2": node(null) } }, memory);
    expect(linked.get(2)).toEqual(alone.get(2));
    expect((linked.get(2) as Slot).col).toBe(0);
  });

  test("a complete binary tree of 1023 instances is laid out in well under a second (N2: the first view of a step)", () => {
    const n = 1023;
    const kids = Array.from({ length: n }, (_, i) => [2 * i + 2, 2 * i + 3].filter((c) => c <= n));
    const heap = treeOf(kids, kids.map(() => 3));
    const t0 = performance.now();
    const slots = layout({ frames: [roots("root")], heap }, new Map());
    const ms = performance.now() - t0;
    expect(slots.size).toBe(n);
    expect(ms).toBeLessThan(250);
  });

  /** Calls of `Set.add` (one per cell taken, and a few per object) while `layout` lays out `state`. */
  const cellsTaken = (state: State, memory: Memory): number => {
    const add = Set.prototype.add;
    let added = 0;
    Set.prototype.add = function (this: Set<unknown>, v: unknown) {
      added++;
      return add.call(this, v);
    };
    try {
      layout(state, memory);
      return added;
    } finally {
      Set.prototype.add = add;
    }
  };

  /** Area of the first slot of every object of `memory`. */
  const cellsOf = (memory: Memory): number => [...memory.values()].reduce((n, slots) => n + (slots[0] as Slot).w * (slots[0] as Slot).h, 0);

  test("D3.2: a step where every object already has its place does not reserve the other slots of the objects (it takes each cell once, however many slots they remember)", () => {
    const dict = (len: number) => ({ k: "dict" as const, entries: Array.from({ length: len }, (_, i) => [{ v: `key${i}` }, { v: i }] as [Value, Value]), len });
    const state = (len: number): State => ({ frames: [{ ...roots("a", "b"), vars: { a: { r: 1 }, b: { r: 2 }, c: { r: 3 } } }], heap: { "1": dict(len), "2": dict(len), "3": list(1) } });
    const memory: Memory = new Map();
    for (let len = 1; len <= 30; len++) layout(state(len), memory);
    expect(memory.get(1)?.length).toBeGreaterThan(5); // the case is real: a slot for every growth
    const once: Memory = new Map();
    layout(state(30), once); // the same objects with one slot each
    // the same number of cells taken, whatever else the objects remember
    const taken = cellsTaken(state(30), once);
    // every cell of every card is one `add` of the set of cells in use (the walk adds only a few entries per object besides)
    expect(taken).toBeGreaterThanOrEqual(cellsOf(once));
    expect(cellsTaken(state(30), memory)).toBe(taken);
  });

  /** Calls of `Map.prototype.set` (one per cell of an index of the remembered slots, and a few per object) while `layout` lays out `state`. */
  const mapSets = (state: State, memory: Memory): number => {
    const set = Map.prototype.set;
    let calls = 0;
    Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
      calls++;
      return set.call(this, k, v);
    };
    try {
      layout(state, memory);
      return calls;
    } finally {
      Map.prototype.set = set;
    }
  };

  test("P4: with no place contested, a step back to a small size does not index the many slots a list that grew remembers (N2)", () => {
    const state = (n: number): State => ({ frames: [roots("a", "b")], heap: { "1": list(n), "2": list(1) } });
    const memory: Memory = new Map();
    for (let n = 1; n <= 1500; n += 5) layout(state(n), memory);
    expect(memory.get(1)?.length).toBeGreaterThan(100); // the case is real: a slot for every growth
    for (const n of [1, 700, 1, 1500, 3]) {
      const calls = mapSets(state(n), memory);
      expect(calls, `list of ${n}`).toBeLessThan(20); // a few entries per object, not one per cell of every slot
    }
    expect(layout(state(1), memory).get(2)).toEqual(layout(state(700), memory).get(2));
  });

  test("D3.2: with a new object in the step, an object that remembers one slot takes its cells once (the reservation skips it)", () => {
    const heap = (n: number): State["heap"] => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), list(8)]));
    const state = (n: number): State => ({ frames: [{ ...roots("a"), vars: Object.fromEntries(Array.from({ length: n }, (_, i) => [`v${i}`, { r: i + 1 }])) }], heap: heap(n) });
    const memory: Memory = new Map();
    layout(state(40), memory);
    const added = cellsTaken(state(41), memory); // one more object
    const cells = cellsOf(memory);
    expect(added).toBeGreaterThanOrEqual(cells); // every cell is an `add` to the set of cells in use, so a layout that does not keep them in a Set fails here
    expect(added / cells).toBeLessThan(1.5); // once each, and a few entries in the sets of the roots and the walk (not 3 times)
  });

  test("a list of 3000 dict items is laid out in well under a second (N2: the first view of a step)", () => {
    const n = 3000;
    const heap: State["heap"] = { "1": { k: "list", items: Array.from({ length: n }, (_, i) => ({ r: i + 2 })), len: n } };
    for (let o = 2; o <= n + 1; o++) heap[String(o)] = { k: "dict", entries: [[{ v: "a" }, { v: o }]] as [Value, Value][], len: 1 };
    const t0 = performance.now();
    const slots = layout({ frames: [roots("xs")], heap }, new Map());
    const ms = performance.now() - t0;
    expect(slots.size).toBe(n + 1);
    expect(disjoint(slots)).toBe(true);
    expect(ms).toBeLessThan(250);
  });

  describe("P4: continuity wins", () => {
    const one = { frames: [{ ...roots("a") }], heap: { "1": list(2) } };
    const two = { frames: [{ ...roots("b"), vars: { b: { r: 2 } } }], heap: { "2": list(2) } };
    const both = { frames: [{ ...roots("a", "b") }], heap: { "1": list(2), "2": list(2) } };

    test("an object that is back keeps nothing over one that took its place while it was dead and stayed: the returning one finds a new place", () => {
      const memory: Memory = new Map();
      const first = layout(one, memory).get(1);
      expect(layout(two, memory).get(2)).toEqual(first); // the new object takes the free place
      const slots = layout(both, memory);
      expect(slots.get(2)).toEqual(first); // it stays where it was drawn at the step before
      expect(slots.get(1)).not.toEqual(first); // the object that comes back moves
      expect(disjoint(slots)).toBe(true);
    });

    test("visiting the steps in the order one, two, both, two, both gives the same slots at each visit of a step", () => {
      const memory: Memory = new Map();
      const visits = [one, two, both, two, both, one, both].map((state) => layout(state, memory));
      expect(visits[3]).toEqual(visits[1]);
      expect(visits[4]).toEqual(visits[2]);
      expect(visits[5]).toEqual(visits[0]);
      expect(visits[6]).toEqual(visits[2]);
    });

    test("a card that was drawn at the step before keeps its place against one that is back, for every order of the oids (the card was moved once)", () => {
      // A is drawn alone, then C takes its place and B another, then A is back (A moves, C stays), then B is back too: A and C
      // were both on screen at the step before, so neither moves.
      const perms = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]];
      for (const [a, b, c] of perms as [number, number, number][]) {
        const state = (vars: [string, number][]): State => ({
          frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(vars.map(([n, o]) => [n, { r: o }])) }],
          heap: Object.fromEntries(vars.map(([, o]) => [String(o), list(2)])),
        });
        const memory: Memory = new Map();
        layout(state([["a", a]]), memory);
        layout(state([["c", c], ["b", b]]), memory);
        const third = layout(state([["c", c], ["a", a]]), memory);
        const fourth = layout(state([["c", c], ["a", a], ["b", b]]), memory);
        expect(fourth.get(a), `A${a} B${b} C${c}: A`).toEqual(third.get(a));
        expect(fourth.get(c), `A${a} B${b} C${c}: C`).toEqual(third.get(c));
        expect(disjoint(fourth)).toBe(true);
        const again = layout(state([["c", c], ["a", a]]), memory);
        expect(again, `A${a} B${b} C${c}: the third step again`).toEqual(third);
      }
    });

    test("known limit: the stamp is the first time an object remembered a place, so an object that went back to its old place after another took it loses it to that other one when both are present (drawing is the same on every visit)", () => {
      // {A}, {B}, {A}, {A,B}: B took A's place while A was away, A went back to it, B comes back while A is on screen. A restamped on
      // use would keep it, but then a step would be drawn by the order of the visits (F34): see docs/known-issues.md.
      for (const [a, b] of [[1, 2], [2, 1]] as [number, number][]) {
        const state = (oids: number[]): State => ({
          frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(oids.map((o) => [`v${o}`, { r: o }])) }],
          heap: Object.fromEntries(oids.map((o) => [String(o), list(2)])),
        });
        const stepped: Memory = new Map();
        const home = layout(state([a]), stepped).get(a);
        expect(layout(state([b]), stepped).get(b)).toEqual(home); // B takes the place of A
        expect(layout(state([a]), stepped).get(a)).toEqual(home); // A is back in its place
        const forward = layout(state([a, b]), stepped);
        expect(forward.get(b), `A${a} B${b}: B keeps the place it took`).toEqual(home);
        expect(forward.get(a)).not.toEqual(home);
        expect(disjoint(forward)).toBe(true);
        // Jumping to {A,B} without visiting the step before gives the same drawing.
        const jumped: Memory = new Map();
        layout(state([a]), jumped);
        layout(state([b]), jumped);
        expect(layout(state([a, b]), jumped)).toEqual(forward);
        expect(layout(state([a]), jumped).get(a)).toEqual(home);
        expect(layout(state([a, b]), jumped)).toEqual(forward);
      }
    });
  });

  test("a cycle terminates", () => {
    const state: State = {
      frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }],
      heap: { "1": { k: "list", items: [{ r: 1 }], len: 1 } },
    };
    expect(layout(state, new Map()).size).toBe(1);
  });
});

describe("wrapping (review frontend#13)", () => {
  /** A chain of `n` lists; each also refers to 9 empty lists, so it has more than 8 children (P5: a column is for 8 at most). */
  const chain = (n: number): State => {
    const heap: State["heap"] = {};
    for (let i = 0; i < n; i++) {
      const leaves = Array.from({ length: 9 }, (_, k) => n + 1 + i * 9 + k);
      const items = [...(i + 1 < n ? [{ r: i + 2 }] : []), ...leaves.map((r) => ({ r }))];
      heap[String(i + 1)] = { k: "list", items, len: items.length };
      for (const o of leaves) heap[String(o)] = { k: "list", items: [], len: 0 };
    }
    return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { head: { r: 1 } } }], heap };
  };

  test("what an object reaches continues on the rows below after COLS columns, never in one long row", () => {
    const slots = layout(chain(40), new Map());
    expect(disjoint(slots)).toBe(true);
    expect(slots.size).toBe(40 * 10);
    expect(extent(slots.values()).width).toBeLessThanOrEqual(COLS * UNIT_W - GAP_X);
    expect(Math.max(...[...slots.values()].map((s) => s.row))).toBeGreaterThan(0);
  });

  const grid = (): State => {
    const heap: State["heap"] = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
    let oid = 22;
    for (let i = 0; i < 20; i++) {
      const items = Array.from({ length: 30 }, () => ({ r: oid++ }));
      heap[String(2 + i)] = { k: "list", items, len: 30 };
    }
    for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
    return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 } } }], heap };
  };

  test("a grid of 20 lists of 30 objects (621 objects) does not overlap and has a bounded width", () => {
    const slots = layout(grid(), new Map());
    expect(slots.size).toBe(621);
    expect(disjoint(slots)).toBe(true);
    expect(extent(slots.values()).width).toBeLessThanOrEqual(COLS * UNIT_W - GAP_X);
  });

  test("where a slot is drawn depends on the slot alone", () => {
    expect(slotXY({ row: 0, col: 0, w: 1, h: 1 })).toEqual({ x: 0, y: 0 });
    expect(slotXY({ row: 3, col: 2, w: 5, h: 5 })).toEqual({ x: 2 * UNIT_W, y: 3 * UNIT_H });
    expect(extent([])).toEqual({ width: 0, height: 0 });
    expect(extent([{ row: 1, col: 2, w: 2, h: 3 }, { row: 0, col: 3, w: 3, h: 1 }])).toEqual({
      width: 6 * UNIT_W - GAP_X,
      height: 4 * UNIT_H - GAP_Y,
    });
  });
});
