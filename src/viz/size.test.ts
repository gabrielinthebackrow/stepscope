import { describe, expect, test } from "vitest";
import type { HeapObject, State, Value } from "@/trace/types";
import { layout } from "./layout";
import { BOX_MAX_W, estimate, ndarrayRows, pairColumns } from "./size";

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

describe("T1: the rank of an ndarray preview comes from its shape, never from its first cell", () => {
  const nd = (shape: number[], preview: unknown): HeapObject => ({ k: "ndarray", shape, dtype: "object", preview }) as HeapObject;

  test("a 1-d object array whose first cell is a list is one row", () => {
    expect(estimate(nd([2], [[10, 20], 30])).h).toBe(estimate(nd([2], [1, 2])).h);
  });

  test("a 1-d array of three structured records is one row with no cut note", () => {
    const records = [[1, 2.5], [2, 3.5], [3, 4.5]];
    expect(estimate(nd([3], records)).h).toBe(estimate(nd([3], [1, 2, 3])).h);
  });
});

describe("SV10: text cells of an ndarray are one line, and a payload of the wrong shape is no row", () => {
  const nd = (preview: unknown): HeapObject => ({ k: "ndarray", shape: [1, 1], dtype: "<U4", preview }) as HeapObject;

  test("a newline in a cell counts as its two-character escape, like the render shows it", () => {
    expect(estimate(nd([["\n".repeat(30)]]))).toEqual(estimate(nd([["\\n".repeat(30)]])));
  });

  test("a section that is not made of rows has no row", () => {
    expect(ndarrayRows([2, 2], [1, 2])).toEqual([]);
    expect(ndarrayRows([2, 2], 5)).toEqual([]);
    expect(ndarrayRows([2], 5)).toEqual([]);
    expect(ndarrayRows([2, 2], [[1, 2], 3])).toEqual([[1, 2]]);
    expect(() => estimate({ k: "ndarray", shape: [2, 2], dtype: "int64", preview: [1, 2] } as HeapObject)).not.toThrow();
  });
});

describe("W1: the estimate of an array of 3 or more dimensions compares its preview with the last two axes", () => {
  const grid = (rows: number, cols: number, v: unknown = 1) => Array.from({ length: rows }, () => Array.from({ length: cols }, () => v));
  const nd = (shape: number[], rows: number, cols: number, sections: unknown[] = []): HeapObject =>
    ({ k: "ndarray", shape, dtype: "int64", preview: grid(rows, cols), sections: sections.length > 0 ? sections : undefined, sliceable: shape.length > 2 }) as HeapObject;
  const NOTE = 36;

  test("(100, 60, 30) with a 50x20 preview counts the cut note, and a 50x20 last-two-axes array does not", () => {
    expect(estimate(nd([100, 60, 30], 50, 20)).h - estimate(nd([3, 50, 20], 50, 20)).h).toBe(NOTE);
  });

  test("(2, 3, 4) with both sections counts the control row and no cut note", () => {
    expect(estimate(nd([2, 3, 4], 3, 4, [grid(3, 4)])).h - estimate(nd([3, 4], 3, 4)).h).toBe(NOTE);
  });

  test("W3: a row is one text, so one more character in every cell of 4 columns adds 4 monospace characters", () => {
    const wide = (v: number) => estimate({ ...nd([30, 4], 30, 4), preview: grid(30, 4, v) } as HeapObject).w;
    expect(wide(10000000)).toBeCloseTo(wide(1000000) + 4 * 7.2, 6);
  });

  describe("W2: the room of the control row and of every stored section", () => {
    test("fewer sections stored than the array has adds the note of how many are recorded", () => {
      expect(estimate(nd([4, 3, 4], 3, 4, [grid(3, 4)])).h - estimate(nd([2, 3, 4], 3, 4, [grid(3, 4)])).h).toBe(NOTE);
    });

    test("an array with no cells has no control row", () => {
      expect(estimate(nd([0, 2, 3], 0, 0)).h).toBe(estimate(nd([0, 3], 0, 0)).h);
    });

    test("the card is as wide as its widest stored section, so no section changes the slot", () => {
      const wide = estimate(nd([2, 3, 4], 3, 4, [grid(3, 4, 123456789)]));
      const first = estimate(nd([2, 3, 4], 3, 4, [grid(3, 4)]));
      const only = estimate({ ...nd([2, 3, 4], 3, 4), preview: grid(3, 4, 123456789), sections: [grid(3, 4)] } as HeapObject);
      expect(wide.w).toBeGreaterThan(first.w);
      expect(wide.w).toBe(only.w);
      expect(wide.h).toBe(only.h);
    });
  });
});
