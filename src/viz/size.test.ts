import { describe, expect, test } from "vitest";
import type { HeapObject, State } from "@/trace/types";
import { layout } from "./layout";
import { estimate } from "./size";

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
