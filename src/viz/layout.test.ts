import { describe, expect, test } from "vitest";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { State } from "@/trace/types";
import { diffStates } from "./diff";
import { GAP_X, layout, ratchet, SLACK, type Memory, type Tracks } from "./layout";

function allSnapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

const key = (s: { row: number; col: number }): string => `${s.row},${s.col}`;

describe("layout", () => {
  for (const name of ["recursion", "class_instances", "aliasing_copy", "value_kinds", "libs"]) {
    test(`${name}: an object keeps its slot while it exists, slots never collide`, () => {
      const memory: Memory = new Map();
      let prev = new Map<number, string>();
      for (const { state } of allSnapshots(name)) {
        const slots = layout(state, memory);
        expect(slots.size).toBe(Object.keys(state.heap).length);
        expect(new Set([...slots.values()].map(key)).size).toBe(slots.size);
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
      expect(new Set([...slots.values()].map(key)).size).toBe(slots.size);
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

  test("a variable opens a row, reached objects go right in the same row", () => {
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
    expect(slots.get(1)).toEqual({ row: 0, col: 0 });
    expect(slots.get(2)).toEqual({ row: 0, col: 1 });
    expect(slots.get(3)).toEqual({ row: 1, col: 0 });
  });

  test("a new object takes the first row freed by a dead one", () => {
    const frame = (vars: Record<string, { r: number }>) => ({
      fid: 1, name: "<module>", file_id: 0, line: 1, vars,
    });
    const list = { k: "list" as const, items: [], len: 0 };
    const memory: Memory = new Map();
    layout({ frames: [frame({ a: { r: 1 }, b: { r: 2 } })], heap: { "1": list, "2": list } }, memory);
    const slots = layout({ frames: [frame({ b: { r: 2 }, c: { r: 3 } })], heap: { "2": list, "3": list } }, memory);
    expect(slots.get(2)).toEqual({ row: 1, col: 0 });
    expect(slots.get(3)).toEqual({ row: 0, col: 0 });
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

describe("ratchet (pixel offsets)", () => {
  const empty: Tracks = { x: [], y: [] };

  test("the first slot of a row is at 0, the next ones follow with a gap and some room", () => {
    const t = ratchet(empty, [[100, 50]], [40]);
    expect(t.x).toEqual([[0, 100 + GAP_X + SLACK]]);
    expect(t.y).toEqual([0]);
  });

  test("offsets never shrink: an emptied slot keeps its place", () => {
    const t = ratchet(empty, [[100, 50, 30]], []);
    expect(ratchet(t, [[0, 50, 30]], [])).toBe(t);
    expect(ratchet(t, [], [])).toBe(t);
  });

  test("a growth inside the room moves nothing", () => {
    const t = ratchet(empty, [[100, 50]], []);
    expect(ratchet(t, [[100 + SLACK, 50]], [])).toBe(t);
  });

  test("a growth beyond the room pushes the next slots of that row, keeping the gap, and then leaves room again", () => {
    const t = ratchet(empty, [[100, 50, 30]], []);
    const grown = ratchet(t, [[300, 50, 30]], []);
    const x = grown.x[0] ?? [];
    expect(x[0]).toBe(0);
    expect(x[1]).toBe(300 + GAP_X + SLACK);
    expect(x[2]).toBeGreaterThanOrEqual((x[1] ?? 0) + 50 + GAP_X);
    expect(ratchet(grown, [[300, 50, 30]], [])).toBe(grown);
  });

  test("a wide object in another row does not move the slots of the existing rows", () => {
    // people = [p1, p2]: row 0 holds the list and two Persons
    const a = ratchet(empty, [[120, 150, 150]], [60]);
    // matrix = [[0]*10, ...]: row 1 holds a wide list and three wide inner lists
    const b = ratchet(a, [[120, 150, 150], [90, 400, 400, 400]], [60, 80]);
    expect(b.x[0]).toBe(a.x[0]);
    expect(b.x[1]?.length).toBe(4);
    // and it stays so after the matrix dies
    const c = ratchet(b, [[120, 150, 150]], [60]);
    expect(c.x[0]).toBe(a.x[0]);
    expect(c.x[1]).toBe(b.x[1]);
  });

  test("rows follow the same rule vertically", () => {
    const t = ratchet(empty, [], [40, 60, 20]);
    expect(t.y[0]).toBe(0);
    expect(t.y[1]).toBeGreaterThanOrEqual(40);
    expect(ratchet(t, [], [40, 0, 20])).toBe(t);
  });
});
