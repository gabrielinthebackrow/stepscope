// Replays real traces (fixtures/traces) through `layout`, step by step, as the viewer does: the cards that a step makes
// bigger must stay near where they were (TDD 6.2.3) and a step that is visited again must be drawn the same.
import { describe, expect, test } from "vitest";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { HeapObject, Value } from "@/trace/types";
import { layout, slotXY, type Memory, type Slot } from "./layout";

function snapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

/** Pixels between the corners of two slots. */
const px = (a: Slot, b: Slot): number => Math.hypot(slotXY(a).x - slotXY(b).x, slotXY(a).y - slotXY(b).y);

/** Lays the steps out in order; returns the slots of each step. */
function replay(name: string): Map<number, Slot>[] {
  const memory: Memory = new Map();
  return snapshots(name).map(({ state }) => layout(state, memory));
}

/** Whether `v` is the inline value `text`. */
const same = (v: Value | undefined, text: string): boolean => v !== undefined && "v" in v && v.v === text;

/** The oid at `step` of the object `is` accepts: found by what the object is, not by its oid (oids move when the tracer allocates objects, C3). */
function oidAt(name: string, step: number, is: (o: HeapObject) => boolean): number {
  const heap = snapshots(name)[step]?.state.heap ?? {};
  const found = Object.keys(heap).filter((o) => is(heap[o] as HeapObject));
  expect(found).toHaveLength(1);
  return Number(found[0]);
}

describe("P1: replay of real traces", () => {
  for (const [name, what, is, step, max] of [
    ["descrittori_meta", "the instance of Positivo", (o: HeapObject) => o.k === "instance" && o.cls === "Positivo", 24, 240],
    ["banca", "the account of Luca", (o: HeapObject) => o.k === "instance" && o.cls === "Conto" && same(o.attrs.titolare, "Luca"), 78, 250],
  ] as const) {
    test(`${name}: ${what} moves at most ${max} px at step ${step - 1} -> ${step} (was ${name === "banca" ? 1086 : 871} px)`, () => {
      const oid = oidAt(name, step, is);
      const slots = replay(name);
      const [before, after] = [slots[step - 1]?.get(oid), slots[step]?.get(oid)];
      expect(before).toBeDefined();
      expect(after).toBeDefined();
      expect(px(before as Slot, after as Slot)).toBeLessThanOrEqual(max);
    });

    test(`${name}: visiting ${step - 1}, ${step}, ${step - 1}, ${step} gives identical slots`, () => {
      const snaps = snapshots(name);
      const memory: Memory = new Map();
      for (let i = 0; i < step - 1; i++) layout(snaps[i]?.state as Snapshot["state"], memory);
      const visits = [step - 1, step, step - 1, step].map((i) => layout(snaps[i]?.state as Snapshot["state"], memory));
      expect(visits[2]).toEqual(visits[0]);
      expect(visits[3]).toEqual(visits[1]);
    });
  }
});

describe("P5: replay of real traces, a list with a column of children grows within the P1 limit", () => {
  test("hanoi: mosse (oid 6) moves at most 240 px at any step (432 px at step 85 when its own children blocked it)", () => {
    const slots = replay("hanoi");
    for (const [i, after] of slots.entries()) {
      const before = slots[i - 1];
      for (const [oid, s] of after) {
        const was = before?.get(oid);
        if (was) expect(px(was, s), `step ${i}, oid ${oid}`).toBeLessThanOrEqual(240);
      }
    }
  });
});

describe("P2: replay of real traces, the first item of an empty container", () => {
  /** The oids whose slot differs between two consecutive steps. */
  const moved = (name: string, step: number): number[] => {
    const slots = replay(name);
    const [before, after] = [slots[step - 1], slots[step]];
    return [...(after ?? [])].filter(([oid, s]) => before?.has(oid) && px(before.get(oid) as Slot, s) > 0).map(([oid]) => oid);
  };

  test("descrittori_meta: oid 2 stays put at step 25 -> 26 (classi_create)", () => {
    const oid = oidAt("descrittori_meta", 26, (o) => o.k === "list" && o.len === 1); // classi_create = ['Conto'] at step 26
    expect(moved("descrittori_meta", 26)).not.toContain(oid);
  });

  test("matrici: no card moves at step 16 -> 17 (was 140 px)", () => {
    expect(moved("matrici", 17)).toEqual([]);
  });

  test("record_json: no card moves at step 14 -> 15 (voti {}, was 673 px)", () => {
    expect(moved("record_json", 15)).toEqual([]);
  });
});

describe("P3: same step, same drawing", () => {
  test("ciclo_weakref_with: after jumps 40, 15, 30, 31, 30 oid 5 is in the same slot at both visits of 30 and at 31", () => {
    const snaps = snapshots("ciclo_weakref_with");
    const memory: Memory = new Map();
    const visits = [40, 15, 30, 31, 30].map((i) => layout(snaps[i]?.state as Snapshot["state"], memory));
    const first = visits[2];
    expect(visits[4]?.get(5)).toEqual(first?.get(5));
    expect(visits[3]?.get(5)).toEqual(first?.get(5));
    expect(visits[4]).toEqual(first);
    for (const slots of visits) {
      const cells = new Set<string>();
      for (const s of slots.values()) for (let r = s.row; r < s.row + s.h; r++) for (let c = s.col; c < s.col + s.w; c++) expect(cells.size === cells.add(`${r},${c}`).size).toBe(false);
    }
    const count = (): number => [...memory.values()].reduce((n, slots) => n + slots.length, 0);
    const known = count();
    for (const i of [40, 15, 30, 31, 30]) layout(snaps[i]?.state as Snapshot["state"], memory);
    expect(count()).toBe(known);
  });
});

describe("P4: replay of real traces, continuity wins", () => {
  test("bst_da_lista: nothing present at both step 106 and 107 moves", () => {
    const slots = replay("bst_da_lista");
    const [before, after] = [slots[106], slots[107]];
    const moved = [...(after ?? [])].filter(([oid, s]) => before?.has(oid) && px(before.get(oid) as Slot, s) > 0).map(([oid]) => oid);
    expect(moved).toEqual([]);
  });

  test("chiusure: moltiplicatori never moves", () => {
    // Found by name, not by oid: the oids of this trace move whenever the tracer allocates objects (cells, C3).
    const last = snapshots("chiusure").at(-1)?.state.heap ?? {};
    const oid = Number(Object.keys(last).find((o) => last[o]?.k === "function" && last[o].name === "moltiplicatori"));
    expect(oid).toBeGreaterThan(0);
    const at = replay("chiusure").flatMap((slots) => slots.get(oid) ?? []);
    expect(at.length).toBeGreaterThan(40); // the case is real: it is there at many steps
    for (const s of at) expect(s).toEqual(at[0]);
  });
});
