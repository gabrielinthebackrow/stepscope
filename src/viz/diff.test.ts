import { describe, expect, test } from "vitest";
import type { HeapObject, State, Value } from "@/trace/types";
import { attrChanged, diffStates, entryChanged, itemChanged, objectChanged, valueChanged } from "./diff";

const float = (v: number): Value => ({ v, t: "float" });
const frame = (vars: Record<string, Value>) => ({ fid: 1, name: "<module>", file_id: 0, line: 1, vars });

describe("0.0 and -0.0 are different values (review frontend#16)", () => {
  test("a variable that goes from 0.0 to -0.0 is changed, and an equal value is not", () => {
    expect(valueChanged(float(0), float(-0))).toBe(true);
    expect(valueChanged(float(-0), float(0))).toBe(true);
    expect(valueChanged(float(0), float(0))).toBe(false);
    expect(valueChanged({ v: 1 }, { v: 1 })).toBe(false);
  });

  test("the frame diff flags the variable", () => {
    const prev: State = { frames: [frame({ n: float(0) })], heap: {} };
    const cur: State = { frames: [frame({ n: float(-0) })], heap: {} };
    expect([...diffStates(prev, cur).vars]).toEqual(["1:n"]);
  });

  test("the same holds for items, dict entries, attributes and whole heap objects", () => {
    expect(itemChanged([float(0)], 0, float(-0), true)).toBe(true);
    expect(itemChanged([float(0)], 0, float(0), true)).toBe(false);
    expect(entryChanged([[{ v: "k" }, float(0)]], { v: "k" }, float(-0))).toBe(true);
    expect(entryChanged([[float(0), { v: 1 }]], float(-0), { v: 1 })).toBe(true); // -0.0 is another key than 0.0 here
    expect(attrChanged({ x: float(0) }, "x", float(-0))).toBe(true);
    const list = (v: number): HeapObject => ({ k: "list", items: [float(v)], len: 1 });
    expect(objectChanged(list(0), list(-0))).toBe(true);
    expect(objectChanged(list(0), list(0))).toBe(false);
  });

  test("numbers inside a numpy or pandas preview are compared the same way", () => {
    const arr = (cells: number[]): HeapObject => ({ k: "ndarray", shape: [2], dtype: "float64", preview: cells, sliceable: false }) as never;
    expect(objectChanged(arr([0, 1]), arr([-0, 1]))).toBe(true);
    expect(objectChanged(arr([0, 1]), arr([0, 1]))).toBe(false);
  });

  test("everything else still compares by content", () => {
    expect(valueChanged({ r: 1 }, { r: 2 })).toBe(true);
    expect(valueChanged({ v: "a" }, { v: "a", len: 1 })).toBe(true);
    expect(valueChanged({ v: 5, t: "float" }, { v: 5 })).toBe(true);
    expect(valueChanged({ v: null }, { v: null })).toBe(false);
    expect(valueChanged(undefined, float(0))).toBe(false);
  });
});
