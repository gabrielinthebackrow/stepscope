// C3: closure cells. The tracer sends each cell as a heap object; the app shows a cell that one function reaches in that function's
// row and a shared one as a card (showCells). The reference is what Python holds (docs/TDD.md 4.4).
import { describe, expect, test } from "vitest";
import { showCells, UNBOUND } from "./cells";
import { fixtures } from "./fixtures";
import { FixtureTrace } from "./mock";
import { reconstruct } from "./reconstruct";
import type { Frame, FunctionObject, Heap, HeapObject, Value } from "./types";

const fn = (cells: Record<string, Value>): HeapObject => ({ k: "function", name: "f", qualname: "f", params: [], line: 1, cells });
const frame = (vars: Record<string, Value>): Frame => ({ fid: 1, name: "<module>", file_id: 0, line: 1, vars });
const cellOf = (heap: Heap, oid: number): HeapObject | undefined => heap[String(oid)];

describe("showCells", () => {
  test("a cell that one function reaches is replaced by its value in the row, and leaves the heap", () => {
    const heap: Heap = { "1": fn({ n: { r: 2 }, xs: { r: 3 } }), "2": { k: "cell", value: { v: 7 } }, "3": { k: "cell", value: { r: 4 } }, "4": { k: "list", items: [], len: 0 } };
    const shown = showCells(heap, [frame({ f: { r: 1 } })]);
    expect(Object.keys(shown)).toEqual(["1", "4"]);
    expect((shown["1"] as FunctionObject).cells).toEqual({ n: { v: 7 }, xs: { r: 4 } });
    expect(Object.keys(heap)).toEqual(["1", "2", "3", "4"]); // the argument is not changed
    expect((heap["1"] as FunctionObject).cells).toEqual({ n: { r: 2 }, xs: { r: 3 } });
  });

  test("a cell that two functions share stays a card and both rows point to it", () => {
    const heap: Heap = { "1": fn({ n: { r: 3 } }), "2": fn({ n: { r: 3 } }), "3": { k: "cell", value: { v: 5 } } };
    const shown = showCells(heap, [frame({ a: { r: 1 }, b: { r: 2 } })]);
    expect(shown).toBe(heap);
  });

  test("a cell that another object or a variable also refers to stays a card", () => {
    const withTuple: Heap = { "1": fn({ n: { r: 3 } }), "2": { k: "tuple", items: [{ r: 3 }], len: 1 }, "3": { k: "cell", value: { v: 5 } } };
    expect(showCells(withTuple, [frame({ f: { r: 1 }, t: { r: 2 } })])).toBe(withTuple);
    const withVariable: Heap = { "1": fn({ n: { r: 2 } }), "2": { k: "cell", value: { v: 5 } } };
    expect(showCells(withVariable, [frame({ f: { r: 1 }, c: { r: 2 } })])).toBe(withVariable);
  });

  test("an empty cell that one function reaches is an unbound row", () => {
    const heap: Heap = { "1": fn({ later: { r: 2 } }), "2": { k: "cell" } };
    const shown = showCells(heap, [frame({ f: { r: 1 } })]);
    expect((shown["1"] as FunctionObject).cells).toEqual({ later: UNBOUND });
    expect(UNBOUND).toEqual({ v: "", t: "obj" });
  });

  test("the heap is the same object when there is no cell, and the result is remembered for the same heap", () => {
    const plain: Heap = { "1": { k: "list", items: [], len: 0 } };
    const frames = [frame({ x: { r: 1 } })];
    expect(showCells(plain, frames)).toBe(plain);
    const heap: Heap = { "1": fn({ n: { r: 2 } }), "2": { k: "cell", value: { v: 1 } } };
    const first = showCells(heap, frames);
    expect(showCells(heap, frames)).toBe(first);
    // a step that changes only variables: a new frames array, the same heap, the same objects back (the layout and route caches of Viz)
    expect(showCells(heap, [frame({ x: { r: 1 }, y: { v: 2 } })])).toBe(first);
  });
});

describe("C3: the fixture variabili_ricordate", () => {
  const fx = fixtures.find((f) => f.name === "variabili_ricordate");
  if (!fx) throw new Error("missing fixture variabili_ricordate");
  const trace = new FixtureTrace(fx);
  const last = trace.n - 1;
  const raw = fx.expected_states[String(last)];
  const snap = reconstruct(trace.getSteps(last, last + 1), last)[0];
  const functions = (heap: Heap, name: string): FunctionObject[] =>
    Object.values(heap).filter((o): o is FunctionObject => o.k === "function" && o.name === name);

  test("as sent: every function has its cells as references to cell objects, two counters have two cells", () => {
    expect(raw).toBeDefined();
    const heap = (raw as NonNullable<typeof raw>).heap;
    const [c1, c2] = functions(heap, "incrementa");
    const ref = (f?: FunctionObject): number => {
      const v = f?.cells?.valore;
      if (!v || !("r" in v)) throw new Error("no cell reference");
      return v.r;
    };
    expect([cellOf(heap, ref(c1)), cellOf(heap, ref(c2))]).toEqual([{ k: "cell", value: { v: 17 } }, { k: "cell", value: { v: 110 } }]);
    expect(Object.values(heap).filter((o) => o.k === "cell")).toHaveLength(4); // valore twice, totale, i
  });

  test("as shown: the two counters read valore 17 and 110 in their rows, the shared cells are the only cell cards", () => {
    const heap = (snap as NonNullable<typeof snap>).state.heap;
    const [c1, c2] = functions(heap, "incrementa");
    expect(c1?.cells).toEqual({ valore: { v: 17 } });
    expect(c2?.cells).toEqual({ valore: { v: 110 } });
    const cells = Object.entries(heap).filter(([, o]) => o.k === "cell");
    expect(cells.map(([, o]) => o)).toEqual(expect.arrayContaining([{ k: "cell", value: { v: 5 } }, { k: "cell", value: { v: 1 } }]));
    expect(cells).toHaveLength(2);
    const [add] = functions(heap, "aggiungi");
    const [read] = functions(heap, "leggi");
    expect(add?.cells?.totale).toEqual(read?.cells?.totale); // the same card: the sharing is visible
    const lambdas = functions(heap, "<lambda>");
    expect(lambdas).toHaveLength(2);
    expect(lambdas[0]?.cells?.i).toEqual(lambdas[1]?.cells?.i);
  });

  test("a frame marks its free and cell variables", () => {
    const states = reconstruct(trace.getSteps(0, trace.n), 0).map((s) => s.state);
    const marked = states.flatMap((s) => s.frames.filter((f) => f.remembered).map((f) => [f.name, f.remembered]));
    expect(marked).toContainEqual(["incrementa", ["valore"]]);
    expect(marked).toContainEqual(["crea_contatore", ["valore"]]);
    for (const s of states) for (const f of s.frames) for (const name of f.remembered ?? []) expect(Object.keys(f.vars)).toContain(name);
  });
});
