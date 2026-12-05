import { describe, expect, test } from "vitest";
import type { HeapObject, State, Value } from "@/trace/types";
import { layout } from "./layout";
import { BOX_MAX_W, estimate, pairColumns } from "./size";

const opaque = (n: number): HeapObject => ({
  k: "opaque",
  type: "SimpleNamespace",
  attrs: Object.fromEntries(Array.from({ length: n }, (_, i) => [`field${i}`, { v: i }])),
});

describe("size of an opaque object (TDD 6.2: its attributes are closed and do not count)", () => {
  test("the estimate does not depend on how many attributes it has", () => {
    expect(estimate(opaque(7))).toEqual(estimate(opaque(1)));
  });

  test("its slot does not depend on the attribute count", () => {
    const at = (n: number) => {
      const state: State = { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }], heap: { "1": opaque(n) } };
      return layout(state, new Map()).get(1);
    };
    expect(at(7)).toEqual(at(1));
  });
});

describe("D4: the columns of a table of pairs (a dict, the attributes of an instance) are one rule for the estimate and the table", () => {
  const inner = BOX_MAX_W - 14;
  const dict = (keys: string[], value = "v"): HeapObject => ({ k: "dict", entries: keys.map((k) => [{ v: k }, { v: value }]), len: keys.length });

  test("the key column is as wide as the widest key, at most half the card, and the value column is the rest at most", () => {
    const narrow = pairColumns([[{ v: "ab" }, { v: 1 }]], inner);
    const wide = pairColumns([[{ v: "ab" }, { v: 1 }], [{ v: "a key of twenty chars" }, { v: 1 }]], inner);
    expect(wide.key).toBeGreaterThan(narrow.key);
    const huge = pairColumns([[{ v: "k".repeat(200) }, { v: "x".repeat(500) }]], inner);
    expect(huge.key).toBe(inner / 2);
    expect(huge.key + huge.value).toBeLessThanOrEqual(inner);
    expect(pairColumns([], inner)).toEqual({ key: 0, value: 0 });
  });

  test("a key longer than its column wraps, and the estimate counts its lines", () => {
    const oneLine = estimate(dict(["k"])).h;
    const wrapped = estimate(dict(["a long key ".repeat(20)])).h;
    expect(wrapped).toBeGreaterThanOrEqual(oneLine + 2 * 18);
  });

  test("an attribute name longer than half the card wraps too, and the estimate counts its lines", () => {
    const inst = (name: string): HeapObject => ({ k: "instance", cls: "P", attrs: { [name]: { v: 1 } } });
    expect(estimate(inst("a".repeat(100))).h).toBeGreaterThanOrEqual(estimate(inst("a")).h + 2 * 18);
  });

  test("the estimate of a dict is the width of its two columns plus the frame", () => {
    const rows: [Value, Value][] = [[{ v: "user name" }, { v: "value" }]];
    const { key, value } = pairColumns(rows, inner);
    expect(estimate(dict(["user name"], "value")).w).toBe(Math.min(BOX_MAX_W, Math.max(key + value, 0) + 14));
  });
});

describe("W1: the estimate of an array of 3 or more dimensions compares its preview with the last two axes", () => {
  const nd = (shape: number[], rows: number, cols: number): HeapObject =>
    ({ k: "ndarray", shape, dtype: "int64", preview: Array.from({ length: rows }, () => Array.from({ length: cols }, () => 1)), sliceable: shape.length > 2 }) as HeapObject;
  const NOTE = 36;

  test("(100, 60, 30) with a 50x20 preview counts the cut note, and a 50x20 last-two-axes array does not", () => {
    expect(estimate(nd([100, 60, 30], 50, 20)).h - estimate(nd([3, 50, 20], 50, 20)).h).toBe(NOTE);
  });

  test("(2, 3, 4) counts the section note and no cut note", () => {
    expect(estimate(nd([2, 3, 4], 3, 4)).h - estimate(nd([3, 4], 3, 4)).h).toBe(NOTE);
  });
});
