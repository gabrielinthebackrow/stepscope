import { describe, expect, test } from "vitest";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { State, Value } from "@/trace/types";
import { diffStates } from "./diff";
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

  test("what a dict reaches keeps the flow: on the row of the dict, with increasing columns", () => {
    const heap: State["heap"] = {
      "1": { k: "dict", entries: [1, 2, 3].map((o) => [{ v: `k${o}` }, { r: o + 1 }] as [Value, Value]), len: 3 },
      "2": node(null),
      "3": node(null),
      "4": node(null),
    };
    const slots = layout({ frames: [roots("d")], heap }, new Map());
    const kids = [2, 3, 4].map((o) => slots.get(o) as Slot);
    for (const k of kids) expect(k.row).toBe(0);
    expect(kids[0]?.col).toBeLessThan(kids[1]?.col as number);
    expect(kids[1]?.col).toBeLessThan(kids[2]?.col as number);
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

  test("a child never sits behind a wider card of its parent's column: the column moves right of it", () => {
    // Node 3 is much wider than node 2 (a long string), so it also covers the column where the children of 2 would go.
    const heap: State["heap"] = {};
    for (let o = 1; o <= 7; o++) {
      const val = { v: o === 3 ? "a value that is long enough to be wider than three cells" : o };
      heap[String(o)] = { k: "instance", cls: "T", attrs: { val, ...(o < 4 ? { left: { r: 2 * o }, right: { r: 2 * o + 1 } } : {}) } };
    }
    const slots = layout({ frames: [roots("root")], heap }, new Map());
    expect(disjoint(slots)).toBe(true);
    const [two, three] = [slots.get(2) as Slot, slots.get(3) as Slot];
    expect(three.col + three.w).toBeGreaterThan(two.col + two.w + 1); // the case is real: 3 reaches into the children's column
    for (const o of [4, 5]) {
      const child = slots.get(o) as Slot;
      for (let r = two.row; r <= child.row; r++) {
        // no card other than the child and its parent has a cell on both sides of the line left of the child on this row
        for (const [oid, s] of slots) {
          if (oid === 2 || oid === o) continue;
          const across = s.row <= r && r < s.row + s.h && s.col < child.col && s.col + s.w > child.col;
          expect(across, `oid ${oid} runs across the line of the arrow to ${o}`).toBe(false);
        }
      }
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
  /** The arrow parent -> child leaves along the rows of the parent, goes down the line left of the child and enters it. */
  const routeClear = (slots: Map<number, Slot>, parent: number, child: number): boolean => {
    const p = slots.get(parent) as Slot;
    const c = slots.get(child) as Slot;
    const to = Math.max(c.row, p.row + p.h - 1);
    for (const [oid, s] of slots) {
      if (oid === parent || oid === child) continue;
      for (let r = p.row; r <= to; r++) {
        if (r < s.row || r >= s.row + s.h) continue;
        if (s.col < c.col && s.col + s.w > c.col) return false; // across the line left of the child
        if (r < p.row + p.h && s.col < c.col && s.col + s.w > p.col + p.w) return false; // on the row of the dot
      }
    }
    return true;
  };
  const edges = (kids: number[][]): [number, number][] => kids.flatMap((k, i) => k.map((c) => [i + 1, c] as [number, number]));

  test("a child is put right of a wider card that reaches into its column, with the arrow route free", () => {
    // depth 4: node 2 has two tall subtrees below it, node 3 is wide and sits under node 2
    const kids = [[2, 3], [4, 5], [6, 7], [8, 9], [10, 11], [12, 13], [14, 15], [], [], [], [], [], [], [], []];
    const len = kids.map((_, i) => (i === 2 ? 20 : 1));
    const slots = layout({ frames: [roots("root")], heap: treeOf(kids, len) }, new Map());
    expect(disjoint(slots)).toBe(true);
    for (const [p, c] of edges(kids)) expect(routeClear(slots, p, c), `arrow ${p} -> ${c}`).toBe(true);
  });

  test("the arrow of every child of a tree of instances crosses no card (a case that crossed one)", () => {
    const kids = [[2, 3, 6], [4, 7], [5], [], [], [], []];
    const len = [1, 1, 1, 40, 1, 40, 40];
    const slots = layout({ frames: [roots("root")], heap: treeOf(kids, len) }, new Map());
    expect(disjoint(slots)).toBe(true);
    for (const [p, c] of edges(kids)) expect(routeClear(slots, p, c), `arrow ${p} -> ${c}`).toBe(true);
  });

  /** A frame whose variables, in the order given, refer to the given oids. */
  const frameOf = (oids: number[]) => ({ ...roots("v"), vars: Object.fromEntries(oids.map((o, i) => [`v${i}`, { r: o }])) });

  test("a card placed after the arrow routes of earlier trees stays off them (the routes stay reserved)", () => {
    const kids = [[2, 3, 5, 6], [4], [7], [8], [], [], [], [], [10], []];
    const heap = { ...treeOf(kids, kids.map((_, i) => (i === 8 ? 1 : 20))), "11": list(2) };
    const slots = layout({ frames: [frameOf([1, 6, 9, 11])], heap }, new Map());
    expect(disjoint(slots)).toBe(true);
    for (const [p, c] of edges(kids)) expect(routeClear(slots, p, c), `arrow ${p} -> ${c}`).toBe(true);
    expect((slots.get(11) as Slot).row).toBe(17); // below the route of 9 -> 10, not at row 11 beside 9
  });

  test("random forests of instances and a list: an arrow crosses no card, or its child sits next to the parent because nothing else was free", () => {
    let seed = 12345;
    const rnd = (n: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    let blocked = 0;
    let total = 0;
    for (let t = 0; t < 300; t++) {
      const n = 3 + rnd(30);
      const kids: number[][] = Array.from({ length: n }, () => []);
      const top = [1];
      for (let o = 2; o <= n; o++) {
        if (top.length < 4 && rnd(8) === 0) top.push(o);
        else kids[rnd(o - 1)]?.push(o);
      }
      // A node that was given a parent by the random choice above may sit under a tree root only: that is fine.
      const len = kids.map(() => 1 + rnd(50));
      const vars = [...top, n + 1];
      for (let i = vars.length - 1; i > 0; i--) {
        const j = rnd(i + 1);
        [vars[i], vars[j]] = [vars[j] as number, vars[i] as number];
      }
      const slots = layout({ frames: [frameOf(vars)], heap: { ...treeOf(kids, len), [String(n + 1)]: list(2) } }, new Map());
      expect(disjoint(slots)).toBe(true);
      for (const [p, c] of edges(kids)) {
        total++;
        const parent = slots.get(p) as Slot;
        const child = slots.get(c) as Slot;
        expect(child.row).toBeGreaterThanOrEqual(parent.row);
        if (routeClear(slots, p, c)) continue;
        blocked++;
        expect(child.col, `forest ${t} arrow ${p} -> ${c}`).toBe(parent.col + parent.w);
      }
    }
    expect(blocked / total).toBeLessThan(0.05);
  });

  test("an object first seen through a variable keeps its place when an instance refers to it later (F34), so its arrow is a back arrow", () => {
    const node = (kid: number | null) => ({ k: "instance" as const, cls: "T", attrs: { next: kid === null ? { v: null } : { r: kid } } });
    const memory: Memory = new Map();
    const alone = layout({ frames: [frameOf([1, 2])], heap: { "1": node(null), "2": node(null) } }, memory);
    const linked = layout({ frames: [frameOf([1])], heap: { "1": node(2), "2": node(null) } }, memory);
    expect(linked.get(2)).toEqual(alone.get(2));
    expect((linked.get(2) as Slot).col).toBe(0);
  });

  test("with no free place for the arrow route (a tall subtree on the parent's rows, a wide sibling under it), the child goes next to its parent below the others and its arrow crosses a card", () => {
    const kids = [[2, 4, 9], [3, 5, 6], [], [7], [], [8], [], [], []];
    const slots = layout({ frames: [roots("root")], heap: treeOf(kids, [45, 2, 46, 11, 31, 19, 44, 20, 23]) }, new Map());
    expect(disjoint(slots)).toBe(true);
    const parent = slots.get(4) as Slot;
    const child = slots.get(7) as Slot;
    expect(child.col).toBe(parent.col + parent.w);
    expect(child.row).toBeGreaterThan(parent.row + parent.h);
    expect(routeClear(slots, 4, 7)).toBe(false);
    for (const [p, c] of edges(kids).filter(([p]) => p !== 4)) expect(routeClear(slots, p, c), `arrow ${p} -> ${c}`).toBe(true);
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

  test("an object that was alive at a step keeps its place when it is back with one that took the place while it was dead", () => {
    const one = { frames: [{ ...roots("a") }], heap: { "1": list(2) } };
    const two = { frames: [{ ...roots("b"), vars: { b: { r: 2 } } }], heap: { "2": list(2) } };
    const both = { frames: [{ ...roots("a", "b") }], heap: { "1": list(2), "2": list(2) } };
    const memory: Memory = new Map();
    const first = layout(one, memory).get(1);
    expect(layout(two, memory).get(2)).toEqual(first); // the new object takes the free place
    const slots = layout(both, memory);
    expect(slots.get(1)).toEqual(first);
    expect(disjoint(slots)).toBe(true);
  });

  test("a cycle terminates", () => {
    const state: State = {
      frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }],
      heap: { "1": { k: "list", items: [{ r: 1 }], len: 1 } },
    };
    expect(layout(state, new Map()).size).toBe(1);
  });
});

describe("diffStates", () => {
  const snaps = allSnapshots("aliasing_copy");

  test("nothing changes without a previous step", () => {
    const d = diffStates(null, snaps[3]?.state as State);
    expect(d.vars.size + d.objects.size).toBe(0);
  });

  test("a step that assigns a variable marks it", () => {
    const changed = snaps.flatMap((s, i) => (i === 0 ? [] : [diffStates(snaps[i - 1]?.state ?? null, s.state)]));
    expect(changed.some((c) => c.vars.size > 0)).toBe(true);
    expect(changed.some((c) => c.objects.size > 0)).toBe(true);
  });
});

describe("wrapping (review frontend#13)", () => {
  const chain = (n: number): State => ({
    frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { head: { r: 1 } } }],
    heap: Object.fromEntries(
      Array.from({ length: n }, (_, i) => [String(i + 1), i + 1 < n ? { k: "list", items: [{ r: i + 2 }], len: 1 } : { k: "list", items: [], len: 0 }]),
    ) as State["heap"],
  });

  test("what an object reaches continues on the rows below after COLS columns, never in one long row", () => {
    const slots = layout(chain(40), new Map());
    expect(disjoint(slots)).toBe(true);
    expect(slots.size).toBe(40);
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
