import { describe, expect, test } from "vitest";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { State } from "@/trace/types";
import { diffStates } from "./diff";
import { COLS, extent, GAP_X, GAP_Y, LANE_ROWS, layout, slotXY, UNIT_H, UNIT_W, type Memory, type Slot } from "./layout";

function allSnapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

const key = (s: Slot): string => `${s.row},${s.col}`;
/** No two slots share a cell, and every slot is inside the columns of the grid. */
function disjoint(slots: Map<number, Slot>): boolean {
  const cells = new Set<string>();
  for (const s of slots.values()) {
    if (s.col + s.w > COLS) return false;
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

  test("a card that cannot grow where it is (100 items need more rows than are free) moves itself and nobody else, and keeps the room it asked for", () => {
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
    expect(back.get(1)).toEqual(after.get(1));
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
