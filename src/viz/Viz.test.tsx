import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { Frame, HeapObject, State, Value } from "@/trace/types";
import { extent, GAP_X, layout, slotXY, UNIT_H, UNIT_W } from "./layout";
import { Viz } from "./Viz";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  if (typeof DOMRect === "undefined") {
    vi.stubGlobal(
      "DOMRect",
      class {
        constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
      },
    );
  }
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

beforeEach(() => resetApp());

function snapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

const frame = (vars: Record<string, Value>, extra: Partial<Frame> = {}): Frame => ({
  fid: 1,
  name: "<module>",
  file_id: 0,
  line: 1,
  vars,
  ...extra,
});

function snap(state: State, idx = 0): Snapshot {
  return { meta: { idx }, state } as unknown as Snapshot;
}

function show(s: Snapshot, prev: Snapshot | null = null) {
  useApp.setState({ snap: s, prev, run: { id: 1, files: [] } as never, cur: s.meta.idx });
  return render(<Viz />);
}

function showState(state: State, prevState?: State) {
  return show(snap(state, 1), prevState ? snap(prevState, 0) : null);
}

const box = (c: HTMLElement, oid: number): HTMLElement => {
  const el = c.querySelector<HTMLElement>(`[data-oid="${oid}"]`);
  if (!el) throw new Error(`no box ${oid}`);
  return el;
};
const list = (n: number, ...refs: Value[]): HeapObject => ({ k: "list", items: refs.length ? refs : [{ v: n }], len: refs.length || 1 });
const fixtureState = (name: string, idx: number): State => {
  const s = snapshots(name)[idx];
  if (!s) throw new Error("no step");
  return s.state;
};

describe("frames (F24)", () => {
  test("the global frame comes first, with its variables, then the function frames", () => {
    const state = fixtureState("recursion", 7);
    const { container } = showState(state);
    const frames = [...container.querySelectorAll(".viz-frame")];
    expect(frames).toHaveLength(state.frames.length);
    expect(frames[0]?.textContent).toContain("Global frame");
    expect(frames[1]?.textContent).toContain("fact");
    expect(frames.at(-1)?.getAttribute("data-current")).toBe("true");
    expect(frames[0]?.getAttribute("data-current")).toBe("false");
    for (const f of state.frames) {
      const el = frames[state.frames.indexOf(f)] as HTMLElement;
      expect([...el.querySelectorAll("[data-var]")].map((v) => v.firstElementChild?.textContent)).toEqual(Object.keys(f.vars));
    }
  });

  test("the return value appears only on the frame whose ret is set", () => {
    const state: State = {
      frames: [frame({ x: { v: 1 } }), frame({ n: { v: 2 } }, { fid: 2, name: "f", ret: { v: 42 } }), frame({ m: { v: 3 } }, { fid: 3, name: "g" })],
      heap: {},
    };
    const { container } = showState(state);
    const rets = container.querySelectorAll("[data-ret]");
    expect(rets).toHaveLength(1);
    expect(rets[0]?.closest(".viz-frame")?.textContent).toContain("f");
    expect(rets[0]?.textContent).toContain("Returns");
    expect(rets[0]?.textContent).toContain("42");
  });

  test("a function frame shows its name and line", () => {
    const { container } = showState({ frames: [frame({}), frame({}, { fid: 2, name: "fact", line: 3 })], heap: {} });
    const f = container.querySelectorAll(".viz-frame")[1];
    expect(f?.textContent).toContain("fact");
    expect(f?.textContent).toContain("line 3");
  });

  test("the empty state is shown without a snapshot", () => {
    const { container } = render(<Viz />);
    expect(container.textContent).toContain("Run the program");
  });
});

describe("arrows (F25)", () => {
  test("one arrow per reference dot", () => {
    const state: State = {
      frames: [frame({ a: { r: 1 }, b: { r: 1 }, c: { r: 2 }, n: { v: 5 } })],
      heap: { "1": list(1), "2": list(2, { r: 1 }) },
    };
    const { container } = showState(state);
    expect(container.querySelectorAll("[data-to]")).toHaveLength(4);
    expect(container.querySelectorAll("path.arrow")).toHaveLength(4);
  });

  test("a self reference is an arrow that starts inside its own object", () => {
    const state: State = { frames: [frame({})], heap: { "1": { k: "list", items: [{ r: 1 }], len: 1 } } };
    const { container } = showState(state);
    const dot = box(container, 1).querySelector("[data-to]");
    expect(dot?.getAttribute("data-to")).toBe("1");
    expect(container.querySelectorAll("path.arrow")).toHaveLength(1);
    // the own-object curve rises above the box: its control points are above the end point
    expect(container.querySelector("path.arrow")?.getAttribute("d")).toMatch(/^M[^C]+C[^ ]+,-50 [^ ]+,-50 /);
  });

  test("a dot to an object that is not shown draws nothing", () => {
    const { container } = showState({ frames: [frame({ a: { r: 9 } })], heap: {} });
    expect(container.querySelectorAll("[data-to]")).toHaveLength(1);
    expect(container.querySelectorAll("path.arrow")).toHaveLength(0);
  });
});

describe("object kinds (F26)", () => {
  test.each([
    ["value_kinds", ["set", "frozenset", "range(0, 5)", "bytes", "ValueError", "len 2"]],
    ["class_instances", ["class", "instance", "Point", "function", "generator"]],
    ["primitives_heap", ["int", "float", "str", "list"]],
  ])("%s: every object renders its type", (name, expected) => {
    const snaps = snapshots(name);
    const last = snaps.at(-1) as Snapshot;
    const { container } = showState(last.state);
    const boxes = [...container.querySelectorAll(".viz-box")];
    expect(boxes).toHaveLength(Object.keys(last.state.heap).length);
    for (const b of boxes) expect(b.querySelector(".viz-head")?.textContent?.length).toBeGreaterThan(0);
    const text = container.textContent ?? "";
    for (const e of expected) expect(text, e).toContain(e);
  });

  test("list items show indexes, set items do not, and dicts show key and value", () => {
    const state: State = {
      frames: [frame({})],
      heap: {
        "1": { k: "list", items: [{ v: "a" }, { v: "b" }], len: 2 },
        "2": { k: "set", items: [{ v: 7 }], len: 1 },
        "3": { k: "dict", entries: [[{ v: "k" }, { v: 1 }]], len: 1 },
      },
    };
    const { container } = showState(state);
    expect(box(container, 1).querySelectorAll(".viz-idx")).toHaveLength(2);
    expect(box(container, 2).querySelectorAll(".viz-idx")).toHaveLength(0);
    expect(box(container, 3).textContent).toContain('"k"');
    expect(box(container, 3).textContent).toContain("1");
  });

  test("integral floats show as floats, ints as ints, and non-finite floats by name", () => {
    const state: State = {
      frames: [frame({ a: { v: 5 }, b: { v: 5, t: "float" }, c: { v: 2.5 }, d: { f: "inf" }, e: { v: 1e16, t: "float" }, g: { v: 1e-5 } })],
      heap: {},
    };
    const { container } = showState(state);
    const shown = [...container.querySelectorAll("[data-var]")].map((v) => v.lastElementChild?.textContent);
    expect(shown).toEqual(["5", "5.0", "2.5", "inf", "1e+16", "1e-05"]);
  });

  test("an instance shows its class and attributes; a class shows its bases", () => {
    const { container } = showState(fixtureState("class_instances", 39));
    const text = container.textContent ?? "";
    expect(text).toContain("Point");
    expect(text).toContain("instance");
    expect(container.querySelectorAll("table.viz-table").length).toBeGreaterThan(0);
  });
});

describe("numpy and pandas (F27, F28, F29)", () => {
  test("ndarray: shape and dtype chips and the preview cells", () => {
    const state = fixtureState("libs", 9);
    const { container } = showState(state);
    const arrays = Object.entries(state.heap).filter(([, o]) => o.k === "ndarray");
    expect(arrays.length).toBeGreaterThan(0);
    for (const [oid, o] of arrays) {
      if (o.k !== "ndarray") continue;
      const chips = [...box(container, Number(oid)).querySelectorAll(".viz-chip")].map((c) => c.textContent);
      expect(chips).toEqual([`(${o.shape.join(", ")})`, o.dtype]);
    }
    const first = arrays[0]?.[1];
    if (first?.k === "ndarray" && first.shape.length > 0) {
      expect(box(container, Number(arrays[0]?.[0])).querySelectorAll("td.num").length).toBeGreaterThan(0);
    }
  });

  describe("text cells of an ndarray (SV10)", () => {
    const array = (shape: number[], dtype: string, preview: unknown): State => ({
      frames: [frame({})],
      heap: { "1": { k: "ndarray", shape, dtype, preview } as HeapObject },
    });
    const rows = (state: State): string[] => [...box(showState(state).container, 1).querySelectorAll("td.num")].map((c) => c.textContent ?? "");

    test("newline, carriage return and tab in a cell show as their escapes", () => {
      expect(rows(array([1, 3], "<U3", [["a\nb", "c\rd", "e\tf"]]))).toEqual(["a\\nb  c\\rd  e\\tf"]);
    });

    test("an int64 cell beyond 2^53 that arrives as a string ends in the column of its number neighbour", () => {
      expect(rows(array([2, 1], "int64", [[-9007199254740991], ["9007199254740993"]]))).toEqual(["-9007199254740991", " 9007199254740993"]);
    });

    test("a float64 nan that arrives as a string ends in the column of its number neighbour", () => {
      expect(rows(array([3, 1], "float64", [[100.5], ["nan"], ["inf"]]))).toEqual(["100.5", "  nan", "  inf"]);
    });

    test("a text array stays left-aligned", () => {
      expect(rows(array([2, 1], "<U3", [["abc"], ["d"]]))).toEqual(["abc", "d  "]);
    });
  });

  test("dataframe: column headers with their own dtype", () => {
    const state = fixtureState("libs", 9);
    const { container } = showState(state);
    const [oid, df] = Object.entries(state.heap).find(([, o]) => o.k === "dataframe") as [string, Extract<HeapObject, { k: "dataframe" }>];
    const heads = [...box(container, Number(oid)).querySelectorAll("thead th")].slice(1);
    expect(heads.map((h) => h.children[0]?.textContent)).toEqual(df.columns.map((c) => (c === "" ? "-" : c)));
    expect(heads.map((h) => h.children[1]?.textContent)).toEqual(df.dtypes);
    expect(box(container, Number(oid)).querySelectorAll("tbody tr")).toHaveLength(df.rows.length);
  });

  test("float columns keep a decimal point", () => {
    const state: State = {
      frames: [frame({})],
      heap: {
        "1": { k: "dataframe", shape: [1, 2], columns: ["i", "f"], dtypes: ["int64", "float64"], index: [0], rows: [[3, 3]] } as HeapObject,
      },
    };
    const { container } = showState(state);
    expect([...box(container, 1).querySelectorAll("td.num")].map((c) => c.textContent)).toEqual(["3", "3.0"]);
  });

  test("a preview smaller than the shape says so", () => {
    const state: State = {
      frames: [frame({})],
      heap: { "1": { k: "ndarray", shape: [100, 100], dtype: "int64", preview: [[1, 2], [3, 4]] } as HeapObject },
    };
    const { container } = showState(state);
    expect(box(container, 1).textContent).toContain("Showing 2 x 2 of 100 x 100");
  });

  describe("an array of 3 or more dimensions names its last two axes and its section (W1)", () => {
    const grid = (rows: number, cols: number): number[][] => Array.from({ length: rows }, () => Array.from({ length: cols }, () => 1));
    const nd = (shape: number[], preview: unknown): State => ({
      frames: [frame({})],
      heap: { "1": { k: "ndarray", shape, dtype: "int64", preview, sliceable: shape.length > 2 } as HeapObject },
    });

    test("(2, 3, 4) shows its section and no cut note", () => {
      const text = box(showState(nd([2, 3, 4], grid(3, 4))).container, 1).textContent;
      expect(text).toContain("[0, :, :]");
      expect(text).not.toContain("Showing");
    });

    test("(100, 60, 30) with a 50x20 preview compares the preview with the last two axes", () => {
      const text = box(showState(nd([100, 60, 30], grid(50, 20))).container, 1).textContent;
      expect(text).toContain("Showing 50 x 20 of 60 x 30");
    });

    test("(0, 2, 3) has no cells and no cut note", () => {
      const text = box(showState(nd([0, 2, 3], [])).container, 1).textContent;
      expect(text).not.toContain("Showing");
    });
  });

  describe("section navigation of an array of 3 or more dimensions (W2)", () => {
    const libs = () => snapshots("libs");
    const cells = (c: HTMLElement) => [...box(c, 1).querySelectorAll("td.num")].flatMap((td) => (td.textContent ?? "").trim().split(/\s+/));
    const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => String(from + i));
    const next = (c: HTMLElement) => fireEvent.click(within(box(c, 1)).getByRole("button", { name: "Next section" }));
    const where = (c: HTMLElement) => {
      const slot = box(c, 1).parentElement as HTMLElement;
      return [slot.style.left, slot.style.top];
    };
    const at = (i: number): Snapshot => libs()[i] as Snapshot;

    test("the cube shows its first section, Next shows the second, and the card does not move", () => {
      const { container } = show(at(9), at(8));
      expect(box(container, 1).textContent).toContain("[0, :, :]");
      expect(box(container, 1).textContent).toContain("1 of 2");
      expect(cells(container)).toEqual(range(0, 12));
      const before = where(container);
      next(container);
      expect(cells(container)).toEqual(range(12, 24));
      expect(box(container, 1).textContent).toContain("[1, :, :]");
      expect(box(container, 1).textContent).toContain("2 of 2");
      expect(where(container)).toEqual(before);
      expect(within(box(container, 1)).getByRole("button", { name: "Next section" })).toBeDisabled();
      fireEvent.click(within(box(container, 1)).getByRole("button", { name: "Previous section" }));
      expect(cells(container)).toEqual(range(0, 12));
    });

    test("the section survives a step forward and back, and a new run starts at the first one", () => {
      const { container } = show(at(8), at(7));
      next(container);
      act(() => useApp.setState({ snap: at(9), prev: at(8), cur: 9 }));
      expect(box(container, 1).textContent).toContain("[1, :, :]");
      act(() => useApp.setState({ snap: at(8), prev: at(7), cur: 8 }));
      expect(box(container, 1).textContent).toContain("[1, :, :]");
      expect(cells(container)).toEqual(range(12, 24));
      act(() => useApp.setState({ run: { id: 2, files: [] } as never, snap: at(8), prev: at(7), cur: 8 }));
      expect(box(container, 1).textContent).toContain("[0, :, :]");
      expect(cells(container)).toEqual(range(0, 12));
    });

    const cube = (shape: number[], stored: number): State => {
      const sec = (n: number) => [[n, n]];
      return {
        frames: [frame({})],
        heap: { "1": { k: "ndarray", shape, dtype: "int64", preview: sec(0), sections: Array.from({ length: stored - 1 }, (_, i) => sec(i + 1)), sliceable: true } as HeapObject },
      };
    };

    test("it is clamped when a later step stores fewer sections, and a note says how many are recorded", () => {
      const { container } = show(snap(cube([4, 1, 2], 3), 1));
      expect(box(container, 1).textContent).toContain("3 of 4 sections recorded");
      next(container);
      next(container);
      expect(box(container, 1).textContent).toContain("[2, :, :]");
      act(() => useApp.setState({ snap: snap(cube([4, 1, 2], 2), 2), prev: snap(cube([4, 1, 2], 3), 1), cur: 2 }));
      expect(box(container, 1).textContent).toContain("[1, :, :]");
      expect(box(container, 1).textContent).toContain("2 of 2");
      expect(box(container, 1).textContent).toContain("2 of 4 sections recorded");
    });

    test("the label names an index for every leading axis", () => {
      const { container } = show(snap(cube([2, 2, 1, 2], 4), 1));
      next(container);
      next(container);
      next(container);
      expect(box(container, 1).textContent).toContain("[1, 1, :, :]");
      expect(box(container, 1).textContent).toContain("4 of 4");
      expect(box(container, 1).textContent).not.toContain("recorded");
    });
  });

  describe("a 1-d array never takes its rank from its first cell (T1)", () => {
    const nd1 = (preview: unknown, n: number): State => ({
      frames: [frame({})],
      heap: { "1": { k: "ndarray", shape: [n], dtype: "object", preview } as HeapObject },
    });
    const rows = (c: HTMLElement) => [...box(c, 1).querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td")?.textContent ?? "");

    test("[[10, 20], 30] is one row of two cells, with no cut note, and its siblings stay mounted", () => {
      useApp.setState({ snap: snap(nd1([[10, 20], 30], 2), 1), prev: null, run: { id: 1, files: [] } as never, cur: 1 });
      const { container } = render(
        <>
          <div data-testid="editor" />
          <Viz />
          <div data-testid="timeline" />
        </>,
      );
      expect(screen.getByTestId("editor")).toBeTruthy();
      expect(screen.getByTestId("timeline")).toBeTruthy();
      expect(rows(container)).toHaveLength(1);
      expect(rows(container)[0]?.trim().split(/\s{2,}/)).toEqual(["[10,20]", "30"]);
      expect(box(container, 1).textContent).not.toContain("Showing");
    });

    test("three structured records are three cells in one row, with no cut note", () => {
      const { container } = showState(nd1([[1, 2.5], [2, 3.5], [3, 4.5]], 3));
      expect(rows(container)).toHaveLength(1);
      expect(rows(container)[0]?.trim().split(/\s{2,}/)).toEqual(["[1,2.5]", "[2,3.5]", "[3,4.5]"]);
      expect(box(container, 1).textContent).not.toContain("Showing");
    });
  });

  describe("a grid row is one text node (W3)", () => {
    const next = (c: HTMLElement) => fireEvent.click(within(box(c, 1)).getByRole("button", { name: "Next section" }));
    const rowsOf = (c: HTMLElement) => [...box(c, 1).querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td")?.textContent ?? "");
    const pad = (cells: string[], widths: number[]) => cells.map((s, j) => s.padStart(widths[j] ?? 0)).join("  ");
    const grid = (rows: number, cols: number, f: (i: number, j: number) => number) => Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => f(i, j)));
    const cube = (shape: number[], preview: unknown, sections: unknown[]): State => ({
      frames: [frame({})],
      heap: { "1": { k: "ndarray", shape, dtype: "int64", preview, sections, sliceable: true } as HeapObject },
    });

    test("a 50 x 20 card has one td per row, with the cells of the row padded to the column width", () => {
      const first = grid(50, 20, (i, j) => i * 20 + j);
      const second = grid(50, 20, (i, j) => 1000 + i * 20 + j);
      const { container } = showState(cube([2, 50, 20], first, [second]));
      expect(box(container, 1).querySelectorAll("td").length).toBeLessThanOrEqual(50);
      const widths = Array.from({ length: 20 }, (_, j) => Math.max(...[...first, ...second].map((r) => String(r[j]).length)));
      expect(rowsOf(container)[3]).toBe(pad((first[3] ?? []).map(String), widths));
      next(container);
      expect(rowsOf(container)[3]).toBe(pad((second[3] ?? []).map(String), widths));
    });

    test("sections with cells of different widths give rows of the same length", () => {
      const { container } = showState(cube([2, 3, 4], grid(3, 4, (i, j) => i + j), [grid(3, 4, (i, j) => 123456 * (i + j + 1))]));
      const lengths = new Set(rowsOf(container).map((r) => r.length));
      next(container);
      for (const r of rowsOf(container)) lengths.add(r.length);
      expect(lengths.size).toBe(1);
    });
  });

  test("an opaque object is a card with its type and an attributes button that opens the inspector", () => {
    const { container } = showState(fixtureState("value_kinds", 16));
    const opaque = [...container.querySelectorAll(".viz-box")].find((b) => b.textContent?.includes("ValueError"));
    expect(opaque?.querySelector(".viz-head")?.textContent).toContain("ValueError");
    const ns = [...container.querySelectorAll(".viz-box")].find((b) => b.textContent?.includes("SimpleNamespace"));
    expect(ns?.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded")).toBe("false");
    expect(ns?.querySelector("table")).toBeNull();
  });
});

describe("the attributes of an opaque object (F29, D6)", () => {
  const attrs = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, { v: i }]));
  const two = (): State => ({
    frames: [frame({ a: { r: 1 }, b: { r: 2 } })],
    heap: { "1": { k: "opaque", type: "NsOne", attrs: attrs(3) }, "2": { k: "opaque", type: "NsTwo", attrs: attrs(5) } },
  });
  const inspector = (c: HTMLElement): HTMLElement | null => c.querySelector("[data-inspector]");
  const open = (c: HTMLElement, oid: number): void => {
    fireEvent.click(box(c, oid).querySelector("button[aria-expanded]") as HTMLElement);
  };

  test("the attributes are shown by one inspector, not in the card; opening another object replaces it, and a second click closes it", () => {
    const { container } = showState(two());
    expect(inspector(container)).toBeNull();
    open(container, 1);
    expect(inspector(container)?.textContent).toContain("NsOne");
    expect(inspector(container)?.querySelectorAll("tr")).toHaveLength(3);
    open(container, 2);
    expect(container.querySelectorAll("[data-inspector]")).toHaveLength(1);
    expect(inspector(container)?.textContent).toContain("NsTwo");
    expect(inspector(container)?.querySelectorAll("tr")).toHaveLength(5);
    expect(box(container, 1).querySelector("table")).toBeNull();
    open(container, 2);
    expect(inspector(container)).toBeNull();
  });

  test("the close button closes it, and opening it moves no card", () => {
    const { container } = showState(two());
    const slots = (): string[] => [...container.querySelectorAll<HTMLElement>("[data-slot]")].map((s) => `${s.style.left},${s.style.top}`);
    const before = slots();
    open(container, 1);
    expect(slots()).toEqual(before);
    fireEvent.click(screen.getByRole("button", { name: "Close attributes" }));
    expect(inspector(container)).toBeNull();
    expect(slots()).toEqual(before);
  });
});

describe("truncation (F30)", () => {
  test("a '+N more' chip holds len minus the preview", () => {
    const state: State = {
      frames: [frame({})],
      heap: {
        "1": { k: "list", items: [{ v: 1 }, { v: 2 }, { v: 3 }], len: 1000 },
        "2": { k: "dict", entries: [[{ v: "a" }, { v: 1 }]], len: 5 },
        "3": { k: "list", items: [{ v: 1 }], len: 1 },
      },
    };
    const { container } = showState(state);
    expect(box(container, 1).querySelector(".viz-more")?.textContent).toBe("+997 more");
    expect(box(container, 2).querySelector(".viz-more")?.textContent).toBe("+4 more");
    expect(box(container, 3).querySelector(".viz-more")).toBeNull();
  });
});

describe("changes (F31)", () => {
  test("a changed variable and a changed list cell get the flash class, an unchanged one does not", () => {
    const before: State = { frames: [frame({ x: { v: 1 }, y: { v: 1 }, l: { r: 1 } })], heap: { "1": list(0, { v: 1 }, { v: 2 }) } };
    const after: State = { frames: [frame({ x: { v: 2 }, y: { v: 1 }, l: { r: 1 } })], heap: { "1": list(0, { v: 1 }, { v: 9 }) } };
    const { container } = showState(after, before);
    const flashed = (el: Element | null | undefined): boolean => /flash-[ab]/.test(el?.className ?? "");
    const vars = [...container.querySelectorAll("[data-var]")];
    expect(flashed(vars[0]?.lastElementChild)).toBe(true);
    expect(flashed(vars[1]?.lastElementChild)).toBe(false);
    const cells = [...box(container, 1).querySelectorAll(".viz-cell")];
    expect(/flash/.test(cells[0]?.innerHTML ?? "")).toBe(false);
    expect(/flash/.test(cells[1]?.innerHTML ?? "")).toBe(true);
    expect(box(container, 1).className).toMatch(/flash-[ab]/);
  });

  test("a value that changes on consecutive steps flashes with a different class each time, so the animation restarts", async () => {
    const at = (n: number, other = 0): State => ({ frames: [frame({ i: { v: n }, k: { v: other } })], heap: {} });
    const { container } = show(snap(at(2), 2), snap(at(1), 1));
    const flash = (name: number): string | undefined => {
      const el = container.querySelectorAll("[data-var]")[name]?.lastElementChild;
      return /flash-[ab]/.exec(el?.className ?? "")?.[0];
    };
    const first = flash(0);
    expect(first).toMatch(/^flash-[ab]$/);
    await moveTo(at(3), 3);
    const second = flash(0);
    expect(second).toMatch(/^flash-[ab]$/);
    expect(second).not.toBe(first);
    await moveTo(at(4), 4);
    expect(flash(0)).toBe(first);
    // an unchanged variable never flashes, and neither does a step that changes nothing
    expect(flash(1)).toBeUndefined();
    await moveTo(at(4), 5);
    expect(flash(0)).toBeUndefined();
    expect(container.innerHTML).not.toMatch(/flash-/);
  });

  test("a jump over an even number of steps still restarts the flash (F8, Ctrl+G, scrubbing)", async () => {
    const at = (n: number): State => ({ frames: [frame({ i: { v: n } })], heap: {} });
    const { container } = show(snap(at(1), 1), snap(at(0), 0));
    const flash = (): string | undefined => /flash-[ab]/.exec(container.querySelector("[data-var]")?.lastElementChild?.className ?? "")?.[0];
    let before = flash();
    for (const idx of [3, 5, 9, 17]) {
      await moveTo(at(idx), idx); // odd distance 2, 2, 4, 8 between the displayed steps
      expect(flash()).toMatch(/^flash-[ab]$/);
      expect(flash()).not.toBe(before);
      before = flash();
    }
  });

  describe("containers are compared by key, and new entries flash", () => {
    const dict = (...pairs: [string, number][]): State => ({
      frames: [frame({ d: { r: 1 } })],
      heap: { "1": { k: "dict", entries: pairs.map(([k, v]) => [{ v: k }, { v }]), len: pairs.length } },
    });
    const flashing = (c: HTMLElement, oid: number, selector: string): boolean[] =>
      [...box(c, oid).querySelectorAll(selector)].map((el) => /flash-[ab]/.test(el.innerHTML));
    const rowsOf = (c: HTMLElement): boolean[] =>
      [...box(c, 1).querySelectorAll("tbody tr")].map((tr) => /flash-[ab]/.test(tr.children[1]?.innerHTML ?? ""));

    test("deleting a dict key does not flash the entries after it", () => {
      const { container } = showState(dict(["b", 2], ["c", 3]), dict(["a", 1], ["b", 2], ["c", 3]));
      expect(rowsOf(container)).toEqual([false, false]);
    });

    test("a new dict key flashes, an updated value flashes, the rest does not", () => {
      const { container } = showState(dict(["a", 1], ["b", 5], ["x", 9], ["c", 3]), dict(["a", 1], ["b", 2], ["c", 3]));
      expect(rowsOf(container)).toEqual([false, true, true, false]);
    });

    test("an appended list item and a new set element flash, the others do not", () => {
      const before: State = { frames: [frame({})], heap: { "1": list(0, { v: 1 }, { v: 2 }), "2": { k: "set", items: [{ v: 1 }], len: 1 } } };
      const after: State = {
        frames: [frame({})],
        heap: { "1": list(0, { v: 1 }, { v: 2 }, { v: 3 }), "2": { k: "set", items: [{ v: 1 }, { v: 7 }], len: 2 } },
      };
      const { container } = showState(after, before);
      expect(flashing(container, 1, ".viz-cell")).toEqual([false, false, true]);
      expect(flashing(container, 2, ".viz-cell")).toEqual([false, true]);
    });

    test("removing the first list item shifts the others: they changed by position", () => {
      const before: State = { frames: [frame({})], heap: { "1": list(0, { v: 1 }, { v: 2 }) } };
      const after: State = { frames: [frame({})], heap: { "1": list(0, { v: 2 }) } };
      const { container } = showState(after, before);
      expect(flashing(container, 1, ".viz-cell")).toEqual([true]);
    });
  });

  test("nothing flashes without a previous step", () => {
    const { container } = showState({ frames: [frame({ x: { v: 2 } })], heap: {} });
    expect(container.innerHTML).not.toMatch(/flash-/);
  });
});

describe("selection (F33)", () => {
  const state: State = {
    frames: [frame({ a: { r: 1 }, b: { r: 2 }, n: { v: 1 } })],
    heap: { "1": list(1), "2": list(2) },
  };

  test("a click on a variable marks it, its object and its arrow; a click on the background clears", async () => {
    const { container } = showState(state);
    const vars = container.querySelectorAll<HTMLElement>("[data-var]");
    await act(async () => fireEvent.click(vars[0] as HTMLElement));
    expect(vars[0]?.getAttribute("data-selected")).toBe("true");
    expect(vars[1]?.getAttribute("data-selected")).toBe("false");
    expect(box(container, 1).getAttribute("data-selected")).toBe("true");
    expect(box(container, 2).getAttribute("data-selected")).toBe("false");
    const arrows = [...container.querySelectorAll("path.arrow")];
    expect(arrows.map((a) => a.getAttribute("data-active")).sort()).toEqual(["false", "true"]);
    expect(arrows.filter((a) => a.getAttribute("data-dim") === "true")).toHaveLength(1);

    const viewport = container.firstElementChild as HTMLElement;
    await act(async () => {
      fireEvent.pointerDown(viewport, { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
      fireEvent.pointerUp(viewport, { pointerId: 1 });
    });
    expect(useApp.getState().selected).toBeNull();
    expect(container.querySelectorAll("[data-selected='true']")).toHaveLength(0);
    expect(container.querySelectorAll("path.arrow[data-active='true']")).toHaveLength(0);
  });

  test("clicking the selected variable again deselects it, and dragging does not clear", async () => {
    const { container } = showState(state);
    const v = container.querySelector<HTMLElement>("[data-var]") as HTMLElement;
    await act(async () => fireEvent.click(v));
    await act(async () => fireEvent.click(v));
    expect(useApp.getState().selected).toBeNull();
    await act(async () => fireEvent.click(v));
    const viewport = container.firstElementChild as HTMLElement;
    await act(async () => {
      fireEvent.pointerDown(viewport, { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
      fireEvent.pointerMove(viewport, { clientX: 50, clientY: 50, pointerId: 1 });
      fireEvent.pointerUp(viewport, { pointerId: 1 });
    });
    expect(useApp.getState().selected).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// jsdom has no layout: these tests give the world, the viewport and rectangles through stubs.
// ---------------------------------------------------------------------------

interface Stub {
  world: { w: number; h: number };
  viewport: { w: number; h: number };
  rect: (el: Element) => { x: number; y: number; width: number; height: number } | null;
}
let stub: Stub = { world: { w: 0, h: 0 }, viewport: { w: 0, h: 0 }, rect: () => null };
const proto = HTMLElement.prototype;
const originals = {
  ow: Object.getOwnPropertyDescriptor(proto, "offsetWidth"),
  oh: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
  cw: Object.getOwnPropertyDescriptor(proto, "clientWidth"),
  ch: Object.getOwnPropertyDescriptor(proto, "clientHeight"),
  rect: Element.prototype.getBoundingClientRect,
};

const isWorld = (el: HTMLElement): boolean => el.style.transform.includes("scale");
const isViewport = (el: HTMLElement): boolean => el.classList.contains("dot-grid");

beforeAll(() => {
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return isWorld(this) ? stub.world.w : 0;
    },
  });
  Object.defineProperty(proto, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return isWorld(this) ? stub.world.h : 0;
    },
  });
  Object.defineProperty(proto, "clientWidth", { configurable: true, get(this: HTMLElement) { return isViewport(this) ? stub.viewport.w : 0; } });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get(this: HTMLElement) { return isViewport(this) ? stub.viewport.h : 0; } });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const r = stub.rect(this);
    return (r ?? { x: 0, y: 0, width: 0, height: 0 }) as DOMRect;
  };
});
afterEach(() => {
  stub = { world: { w: 0, h: 0 }, viewport: { w: 0, h: 0 }, rect: () => null };
});
afterAll(() => {
  for (const [k, d] of [["offsetWidth", originals.ow], ["offsetHeight", originals.oh], ["clientWidth", originals.cw], ["clientHeight", originals.ch]] as const) {
    if (d) Object.defineProperty(proto, k, d);
  }
  Element.prototype.getBoundingClientRect = originals.rect;
});

const pos = (c: HTMLElement, oid: number): { left: string; top: string } => {
  const style = (box(c, oid).parentElement as HTMLElement).style;
  return { left: style.left, top: style.top };
};
const px = (v: string): number => Number.parseFloat(v);
const frameOf = (c: HTMLElement): HTMLElement => c.querySelector<HTMLElement>('[style*="scale"]') as HTMLElement;
const transform = (c: HTMLElement): { x: number; y: number; k: number } => {
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(frameOf(c).style.transform);
  if (!m) throw new Error(`transform: ${frameOf(c).style.transform}`);
  return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
};
const label = (c: HTMLElement): string => c.querySelector(".font-mono.w-10")?.textContent ?? "";
const settleFrame = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

/** Moves a mounted Viz to another step. */
const moveTo = (state: State, idx: number): Promise<void> =>
  act(async () => useApp.setState((s) => ({ prev: s.snap, snap: snap(state, idx), cur: idx, seq: s.seq + 1 })));

const slotOf = (oid: number) => {
  const slot = useApp.getState().layout.get(oid)?.at(-1);
  if (!slot) throw new Error(`no slot ${oid}`);
  return slot;
};

describe("stable positions (F34, review frontend#13)", () => {
  const a = list(1);
  const three = (names: string[]): State => ({
    frames: [frame(Object.fromEntries(names.map((n) => [n, { r: n.charCodeAt(0) - 96 }])))],
    heap: Object.fromEntries(names.map((n) => [String(n.charCodeAt(0) - 96), a])),
  });
  const cell = (c: HTMLElement, oid: number): { left: number; top: number } => {
    const p = pos(c, oid);
    return { left: px(p.left), top: px(p.top) };
  };

  test("a surviving object is drawn at the same pixel position when another one dies", async () => {
    const { container } = show(snap(three(["a", "b", "c"]), 0));
    const before = [1, 2, 3].map((o) => pos(container, o));
    expect(new Set(before.map((p) => `${p.left},${p.top}`)).size).toBe(3);
    await moveTo(three(["b", "c"]), 1);
    expect(pos(container, 2)).toEqual(before[1]);
    expect(pos(container, 3)).toEqual(before[2]);
    await moveTo(three(["c"]), 2);
    expect(pos(container, 3)).toEqual(before[2]);
  });

  test("a position is the corner of the slot and depends on nothing else", () => {
    const { container } = show(snap(three(["a", "b", "c"]), 0));
    for (const oid of [1, 2, 3]) {
      const { x, y } = slotXY(slotOf(oid));
      expect(cell(container, oid)).toEqual({ left: x, top: y });
    }
  });

  test("growing one object moves no other object, and going back to a step gives the same layout, the card included (the review's a, b and c)", async () => {
    const two = (n: number): State => ({
      frames: [frame({ a: { r: 1 }, b: { r: 2 } })],
      heap: {
        "1": { k: "list", items: Array.from({ length: n }, (_, i) => ({ v: i })), len: n },
        "2": { k: "list", items: [{ v: 0 }], len: 1 },
      },
    });
    const { container } = show(snap(two(3), 0));
    const a0 = cell(container, 1);
    const b0 = cell(container, 2);
    await moveTo(two(60), 1);
    expect(cell(container, 2)).toEqual(b0);
    const grown = cell(container, 1);
    expect(grown).not.toEqual(a0); // blocked by the card below: it moved
    await moveTo(two(3), 2);
    expect(cell(container, 2)).toEqual(b0);
    expect(cell(container, 1)).toEqual(a0);
    await moveTo(two(60), 3);
    expect(cell(container, 1)).toEqual(grown);
    // and backward, step by step and by a jump to the first step (ArrowLeft, Home): top and left are those of that step
    await moveTo(two(3), 2);
    expect(cell(container, 1)).toEqual(a0);
    await moveTo(two(60), 1);
    expect(cell(container, 1)).toEqual(grown);
    await moveTo(two(3), 0);
    expect(cell(container, 1)).toEqual(a0);
    expect(cell(container, 2)).toEqual(b0);
  });

  test("a card has all its room: no scroll box and no height limit, the area is as big as the slots", () => {
    const tall: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "list", items: Array.from({ length: 100 }, (_, i) => ({ v: i })), len: 100 } },
    };
    const { container } = show(snap(tall, 0));
    const slot = box(container, 1).parentElement as HTMLElement;
    expect(slot.className).not.toContain("overflow");
    expect(slot.style.maxHeight).toBe("");
    expect(slot.style.width).toBe("");
    expect(container.querySelectorAll('[data-oid="1"] .viz-cell')).toHaveLength(100);
    const area = extent([...useApp.getState().layout.values()].flat());
    const heapArea = slot.parentElement as HTMLElement;
    expect([px(heapArea.style.width), px(heapArea.style.height)]).toEqual([area.width, area.height]);
    expect(area.height).toBeGreaterThan(300);
  });

  test("the object area follows the slots in use, and a new run starts from scratch", async () => {
    const { container } = show(snap(three(["a", "b"]), 0));
    const heapArea = box(container, 1).parentElement?.parentElement as HTMLElement;
    const area = extent([...useApp.getState().layout.values()].flat());
    expect([px(heapArea.style.width), px(heapArea.style.height)]).toEqual([area.width, area.height]);
    useApp.setState({ run: { id: 2, files: [] } as never, snap: snap(three(["b"]), 0), layout: new Map() });
    await act(async () => undefined);
    expect(pos(container, 2).top).toBe("0px");
  });
});

describe("arrows follow their dots (F25, review frontend#13)", () => {
  const at = (items: Value[]): State => ({
    frames: [frame({ a: { r: 1 } })],
    heap: { "1": { k: "list", items, len: items.length }, "2": list(2) },
  });
  /** Dot of item `i` at x = 100 + 40 i, a card of a fixed size: moving a reference inside it changes no size. */
  const place = (): void => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) {
        const cell = el.closest(".viz-cell") as HTMLElement;
        const index = [...(cell.parentElement as HTMLElement).querySelectorAll(".viz-cell")].indexOf(cell);
        return { x: 100 + 40 * index, y: 50, width: 1, height: 1 };
      }
      if (el.hasAttribute("data-oid")) return { x: 400, y: 100, width: 82, height: 30 };
      return null;
    };
  };
  const itemArrowStart = (c: HTMLElement): string => {
    const arrows = [...c.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d") ?? "");
    const start = arrows.map((d) => /^M([-\d.]+),/.exec(d)?.[1]).find((x) => x === "100.5" || x === "140.5");
    if (!start) throw new Error(`no item arrow in ${arrows.join(" | ")}`);
    return start;
  };

  test("a reference that moves inside a card of the same size moves the start of its arrow", async () => {
    place();
    const { container } = showState(at([{ r: 2 }, { v: 0 }]));
    await act(async () => undefined);
    expect(itemArrowStart(container)).toBe("100.5");
    await moveTo(at([{ v: 0 }, { r: 2 }]), 2);
    expect(itemArrowStart(container)).toBe("140.5");
    await moveTo(at([{ r: 2 }, { v: 0 }]), 1);
    expect(itemArrowStart(container)).toBe("100.5");
  });

  const orthogonal = (oid: number): string => {
    const slot = slotOf(oid);
    const x = (slot.col + slot.w) * UNIT_W - GAP_X / 2 + 3; // a lone arrow takes the first track of the gutter, 5 px from the cards
    return `M100.5,50.5 H${x - 6} Q${x},50.5 ${x},56.5 V209 Q${x},215 ${x + 6},215 H299`;
  };

  test("an arrow to a card on the right of its own card leaves sideways and goes down in the gap between the two", async () => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: 100, y: 50, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 50, y: 40, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 300, y: 200, width: 82, height: 30 };
      return null;
    };
    const node: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "instance", cls: "Node", attrs: { next: { r: 2 } } }, "2": { k: "instance", cls: "Node", attrs: { next: { v: null } } } },
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const inner = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith("M100.5,50.5"));
    // the line is the gap right of the card in the grid (the stubbed rects only place the dot and the target)
    expect(inner).toBe(orthogonal(1));
  });

  test("the same from a class", async () => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: 100, y: 50, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 50, y: 40, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 300, y: 200, width: 82, height: 30 };
      return null;
    };
    const node: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "class", name: "A", bases: [], attrs: { next: { r: 2 } } }, "2": { k: "class", name: "B", bases: [], attrs: { next: { v: null } } } },
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const inner = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith("M100.5,50.5"));
    expect(inner).toBe(orthogonal(1));
  });

  test("an arrow from an instance back to a card wholly on its left goes along a clear line and enters the card from its right edge", async () => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return el.closest("[data-oid]")?.getAttribute("data-oid") === "2" ? { x: 320, y: 210, width: 1, height: 1 } : { x: 100, y: 50, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 50, y: 40, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 300, y: 200, width: 82, height: 30 };
      return null;
    };
    // the slots come from the layout, not from the stubbed rects: node 2 is the child of node 1, so on its right
    const node: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "instance", cls: "Node", attrs: { next: { r: 2 } } }, "2": { k: "instance", cls: "Node", attrs: { prev: { r: 1 } } } },
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const inner = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith("M320.5,210.5"));
    expect(inner).toMatch(/ [HV]/);
    expect(inner).not.toMatch(/ C/);
    expect(inner).toMatch(/ H131$/); // the right edge of the target (50 + 80) + 1
  });

  test("the curves of variables to cards of the first lane are not bent: the gap between them and the dots holds the routed tracks (P8)", async () => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && !el.closest("[data-oid]")) return { x: 10, y: 100 + 30 * Number(el.getAttribute("data-to")), width: 2, height: 2 };
      if (el.hasAttribute("data-oid")) return { x: 300, y: 100 * Number(el.getAttribute("data-oid")), width: 80, height: 40 };
      return null;
    };
    const state: State = { frames: [frame({ a: { r: 1 }, b: { r: 2 }, c: { r: 2 }, d: { r: 3 } })], heap: { "1": list(1), "2": list(2), "3": list(3) } };
    const { container } = showState(state);
    await act(async () => undefined);
    const paths = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "");
    // x1 = 11, the target's left edge 299: the first control point is 144 px on for every target of the column (the three lists are in lane 0)
    expect(paths).toEqual(["M11,131 C155,131 155,116 299,116", "M11,161 C155,161 155,216 299,216", "M11,161 C155,161 155,216 299,216", "M11,191 C155,191 155,316 299,316"]);
  });

  test("a target whose left edge is more than 20 px left of the dot is entered from its right edge, also by a curve", async () => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: 320, y: 210, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 250, y: 40, width: 200, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 300, y: 200, width: 82, height: 30 };
      return null;
    };
    const node: State = {
      frames: [frame({ a: { r: 2 } })],
      heap: { "1": { k: "list", items: [{ v: 0 }], len: 1 }, "2": { k: "dict", entries: [[{ v: "a" }, { r: 1 }]], len: 1 } }, // a dict: its entries are one under the other, its arrows leave sideways (a list: P11)
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const inner = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith("M320.5,210.5"));
    expect(inner).toMatch(/^M\S+ C/);
    expect(inner).toMatch(/ 451,\S+$/); // the right edge of the target (250 + 200) + 1, not its left edge
    expect(Number(inner?.match(/ C(\S+?),/)?.[1])).toBeGreaterThan(382); // the first segment is out of the card of the item (it ends at 300 + 82)
  });

  test("an arrow from an entry of a wide dict to a card on the left does not run along its entries: its first segment is 50 px, not out of the card", async () => {
    stub.world = { w: 1200, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: 320, y: 210, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 250, y: 40, width: 200, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 300, y: 200, width: 900, height: 30 };
      return null;
    };
    const node: State = {
      frames: [frame({ a: { r: 2 } })],
      heap: { "1": { k: "list", items: [{ v: 0 }], len: 1 }, "2": { k: "dict", entries: [[{ v: "a" }, { r: 1 }]], len: 1 } }, // a dict: its entries are one under the other, its arrows leave sideways (a list: P11)
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const inner = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith("M320.5,210.5"));
    expect(inner).toMatch(/^M320\.5,210\.5 C370\.5,210\.5 /);
  });

  test("an arrow between two nodes one under the other goes down the gap right of their column and enters from the right", async () => {
    stub.world = { w: 800, h: 600 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return el.closest("[data-oid]")?.getAttribute("data-oid") === "2" ? { x: 100, y: 50, width: 1, height: 1 } : { x: 10, y: 10, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 0, y: 0, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 0, y: 0, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "3") return { x: 0, y: 200, width: 82, height: 30 };
      return null;
    };
    // the two children of node 1 are one under the other in the lane after it; node 2 points at node 3, the one under it
    const node: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: {
        "1": { k: "instance", cls: "Node", attrs: { left: { r: 2 }, right: { r: 3 } } },
        "2": { k: "instance", cls: "Node", attrs: { next: { r: 3 } } },
        "3": { k: "instance", cls: "Node", attrs: { next: { v: null } } },
      },
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const d = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((x) => x.startsWith("M100.5,50.5"));
    // D3.5: the exact x of the line: the right edge of the column of the cards, in the gap (the stubbed rects only place the dot and the target)
    const slot = slotOf(2);
    const x = (slot.col + slot.w) * UNIT_W - GAP_X / 2 + 3; // a lone arrow takes the first track of the gutter, 5 px from the cards
    expect(d).toBe(`M100.5,50.5 H${x - 6} Q${x},50.5 ${x},56.5 V209 Q${x},215 ${x - 6},215 H83`);
  });

  test("the last corner of an orthogonal arrow stays between its line and the card: no overshoot into the card when they are less than 6 px apart", async () => {
    stub.world = { w: 800, h: 600 };
    const line = (): number => (slotOf(2).col + slotOf(2).w) * UNIT_W - GAP_X / 2 + 3; // read when the arrows are measured: the layout is there by then
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return el.closest("[data-oid]")?.getAttribute("data-oid") === "2" ? { x: 100, y: 50, width: 1, height: 1 } : { x: 10, y: 10, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1" || el.getAttribute("data-oid") === "2") return { x: 0, y: 0, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "3") return { x: 0, y: 200, width: line() - 4 - 1, height: 30 }; // its right edge + 1 is 4 px from the line
      return null;
    };
    const node: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: {
        "1": { k: "instance", cls: "Node", attrs: { left: { r: 2 }, right: { r: 3 } } },
        "2": { k: "instance", cls: "Node", attrs: { next: { r: 3 } } },
        "3": { k: "instance", cls: "Node", attrs: { next: { v: null } } },
      },
    };
    const { container } = showState(node);
    await act(async () => undefined);
    const d = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((p) => p.startsWith("M100.5,50.5"));
    const x = line();
    expect(d).toBe(`M100.5,50.5 H${x - 6} Q${x},50.5 ${x},56.5 V211 Q${x},215 ${x - 4},215 H${x - 4}`);
  });

  test("an arrow from an item of a list to a card on its right stays a curve (the gap right of a list is not kept free)", async () => {
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: 100, y: 50, width: 1, height: 1 };
      if (el.getAttribute("data-oid") === "1") return { x: 50, y: 40, width: 80, height: 60 };
      if (el.getAttribute("data-oid") === "2") return { x: 300, y: 200, width: 82, height: 30 };
      return null;
    };
    const items: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "list", items: [{ r: 2 }], len: 1 }, "2": { k: "instance", cls: "Node", attrs: { next: { v: null } } } },
    };
    const { container } = showState(items);
    await act(async () => undefined);
    const inner = [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith("M100.5,50.5"));
    expect(inner).toMatch(/^M100\.5,50\.5 C/);
  });

  describe("P11: an arrow from a cell of a sequence leaves it downward, not sideways along the dots of its neighbours", () => {
    const itemArrow = async (card: HeapObject, dot: { x: number; y: number }, target: { x: number; y: number; width: number }): Promise<string | undefined> => {
      stub.world = { w: 800, h: 400 };
      stub.rect = (el) => {
        if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: dot.x, y: dot.y, width: 1, height: 1 };
        if (el.getAttribute("data-oid") === "1") return { x: 50, y: 40, width: 200, height: 60 };
        if (el.getAttribute("data-oid") === "2") return { x: target.x, y: target.y, width: target.width, height: 30 };
        return null;
      };
      const { container } = showState({ frames: [frame({ a: { r: 1 } })], heap: { "1": card, "2": list(2) } });
      await act(async () => undefined);
      return [...container.querySelectorAll<SVGPathElement>("path.arrow")].map((p) => p.getAttribute("d") ?? "").find((d) => d.startsWith(`M${dot.x + 0.5},${dot.y + 0.5}`));
    };

    test("to a card on the right: the first control point is 30 px under the dot", async () => {
      expect(await itemArrow({ k: "list", items: [{ r: 2 }], len: 1 }, { x: 100, y: 50 }, { x: 400, y: 200, width: 82 })).toMatch(/^M100\.5,50\.5 C100\.5,80\.5 /);
    });

    test("to a card level with the dot or above it: the curve stays under the row of dots until just before the target", async () => {
      const d = await itemArrow({ k: "list", items: [{ r: 2 }], len: 1 }, { x: 100, y: 50 }, { x: 400, y: 40, width: 82 });
      expect(d).toBe("M100.5,50.5 C100.5,80.5 379,80.5 399,55");
    });

    test("to a card far above: it is still a curve whose first control point is 30 px under the dot (no route, known-issues)", async () => {
      const d = await itemArrow({ k: "list", items: [{ r: 2 }], len: 1 }, { x: 100, y: 50 }, { x: 400, y: -100, width: 82 });
      expect(d).toMatch(/^M100\.5,50\.5 C100\.5,80\.5 \S+ 399,-?\d+(\.\d+)?$/);
    });

    test("to a card on the left: the same, and the curve enters the right edge of the target", async () => {
      const d = await itemArrow({ k: "tuple", items: [{ r: 2 }], len: 1 }, { x: 200, y: 50 }, { x: 60, y: 200, width: 82 });
      expect(d).toMatch(/^M200\.5,50\.5 C200\.5,80\.5 /);
      expect(d).toMatch(/ 143,\S+$/);
    });

    test("to a card on the left level with the dot or above it: out under the row, 120 px right of the target, then up (not through the cards above)", async () => {
      const d = await itemArrow({ k: "tuple", items: [{ r: 2 }], len: 1 }, { x: 200, y: 150 }, { x: 60, y: 20, width: 82 });
      expect(d).toBe("M200.5,150.5 C200.5,180.5 263,180.5 143,35");
    });

    test("the items of a dict are one under the other: its arrows still leave sideways", async () => {
      const d = await itemArrow({ k: "dict", entries: [[{ v: "a" }, { r: 2 }]], len: 1 }, { x: 100, y: 50 }, { x: 400, y: 200, width: 82 });
      expect(d).toMatch(/^M100\.5,50\.5 C2\d\d(\.\d+)?,50\.5 /);
    });
  });

  test("D2: a jump between two steps where nothing changes still moves the arrow when the card was drawn with another width before", async () => {
    // A value before the reference gets wider: the dot moves inside a card whose structure is the same, and the step
    // before the target step is the same as the target (the jump does not come from a neighbour): nothing in the diff
    // against the previous step says that the card is not what was drawn.
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) {
        const cell = el.closest(".viz-cell") as HTMLElement;
        const before = [...(cell.parentElement as HTMLElement).querySelectorAll(".viz-cell")].slice(0, [...(cell.parentElement as HTMLElement).querySelectorAll(".viz-cell")].indexOf(cell));
        return { x: 100 + 7 * before.reduce((n, c) => n + (c.textContent?.length ?? 0), 0), y: 50, width: 1, height: 1 };
      }
      if (el.hasAttribute("data-oid")) return { x: 400, y: 100, width: 82, height: 30 };
      return null;
    };
    const wide = (text: string): State => at([{ v: text }, { r: 2 }]);
    const { container } = showState(wide("a"));
    await act(async () => undefined);
    const start = (): number => {
      const xs = [...container.querySelectorAll("path.arrow")].map((p) => Number(/^M([-\d.]+),/.exec(p.getAttribute("d") ?? "")?.[1])).filter((x) => x >= 100);
      expect(xs).toHaveLength(1);
      return xs[0] as number;
    };
    const narrow = start();
    await act(async () => useApp.setState((s) => ({ prev: snap(wide("aaaaaaaa"), 19), snap: snap(wide("aaaaaaaa"), 20), cur: 20, seq: s.seq + 1 })));
    expect(start()).toBeGreaterThan(narrow);
  });

  test("D7: a variable that changes object measures its own arrow only, not the dots of the cards (the heap is the same)", async () => {
    const heap: State["heap"] = { "1": { k: "list", items: [{ r: 2 }, { r: 3 }], len: 2 }, "2": list(2), "3": list(3) };
    const step = (b: number, idx: number): Snapshot => snap({ frames: [frame({ a: { r: 1 }, b: { r: b } })], heap }, idx);
    const reads = new Map<string, number>();
    stub.world = { w: 800, h: 400 };
    stub.rect = (el) => {
      if (el.hasAttribute("data-to")) {
        const where = el.closest("[data-oid]") ? "card" : "frame";
        reads.set(where, (reads.get(where) ?? 0) + 1);
        return { x: 100, y: 50, width: 1, height: 1 };
      }
      if (el.hasAttribute("data-oid")) return { x: 400, y: 100, width: 82, height: 30 };
      return null;
    };
    const { container } = show(step(2, 0));
    await act(async () => undefined);
    const arrowsOf = (): string[] => [...container.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d") ?? "");
    const drawn = arrowsOf();
    expect(drawn).toHaveLength(4);
    reads.clear();
    await act(async () => useApp.setState((s) => ({ prev: step(2, 0), snap: step(3, 1), cur: 1, seq: s.seq + 1 })));
    expect(reads.get("card") ?? 0).toBe(0);
    expect(reads.get("frame") ?? 0).toBeGreaterThan(0);
    expect(arrowsOf()).toHaveLength(4);
  });

  test("an attribute that changes from a reference to None and back moves its arrow", async () => {
    place();
    const node = (left: Value, right: Value): State => ({
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "instance", cls: "Node", attrs: { left, right } }, "2": list(2) },
    });
    stub.rect = (el) => {
      if (el.hasAttribute("data-to") && el.closest("[data-oid]")) {
        const row = el.closest("tr") as Element;
        const index = ([...(row.parentElement as HTMLElement).querySelectorAll("tr")] as Element[]).indexOf(row);
        return { x: 100, y: 50 + 30 * index, width: 1, height: 1 };
      }
      return el.hasAttribute("data-oid") ? { x: 400, y: 100, width: 82, height: 60 } : null;
    };
    const startY = (c: HTMLElement): string | undefined =>
      [...c.querySelectorAll("path.arrow")].map((p) => /^M100\.5,([-\d.]+)/.exec(p.getAttribute("d") ?? "")?.[1]).find(Boolean);
    const { container } = showState(node({ r: 2 }, { v: null }));
    await act(async () => undefined);
    expect(startY(container)).toBe("50.5");
    await moveTo(node({ v: null }, { r: 2 }), 2);
    expect(startY(container)).toBe("80.5");
  });

  test("a card that grows moves its dots, and the resize observer measures the arrows again", async () => {
    const watchers = new Set<() => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private cb: () => void) {}
        observe(): void {
          watchers.add(this.cb);
        }
        disconnect(): void {
          watchers.delete(this.cb);
        }
      },
    );
    try {
      let shift = 0;
      stub.world = { w: 800, h: 400 };
      stub.rect = (el) => {
        if (el.hasAttribute("data-to") && el.closest("[data-oid]")) return { x: 100 + shift, y: 50, width: 1, height: 1 };
        if (el.hasAttribute("data-oid")) return { x: 400, y: 100, width: 82 + shift, height: 30 };
        return null;
      };
      const { container } = showState(at([{ r: 2 }, { v: 0 }]));
      await act(async () => undefined);
      expect(itemArrowStart(container)).toBe("100.5");
      shift = 40; // the card grew (a value got wider): the same step, the dot is elsewhere
      await act(async () => watchers.forEach((cb) => cb()));
      expect(itemArrowStart(container)).toBe("140.5");
    } finally {
      vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    }
  });
});

describe("arrows of a linked list class with method cards, stepped from step 0 (D2: round-6 corridorOf)", () => {
  // The browser-check scene 7b in jsdom: class cards with their method cards beside them, and 8 nodes that first appear
  // through `self` in `__init__`, are stacked in the lane of the variables and are linked afterwards (F34). The geometry
  // is the grid's: a card is the rectangle of its slot, a dot sits in the top right of its card, where an attribute's dot is.
  const methods = ["__init__", "append", "prepend", "find", "remove", "show"];
  const states = (): State[] => {
    const node = (cls: string, attrs: Record<string, Value>): HeapObject => ({ k: "instance", cls, attrs });
    const fn = (name: string, qualname: string): HeapObject => ({ k: "function", name, qualname, params: ["self"], line: 2 }) as HeapObject;
    const base: State["heap"] = {
      "1": { k: "class", name: "Node", bases: [], attrs: { __init__: { r: 100 } } },
      "2": { k: "class", name: "LinkedList", bases: [], attrs: Object.fromEntries(methods.map((m, i) => [m, { r: 200 + i }])) },
      "100": fn("__init__", "Node.__init__"),
    };
    methods.forEach((m, i) => (base[String(200 + i)] = fn(m, `LinkedList.${m}`)));
    const heapOf = (n: number, linked: number): State["heap"] => {
      const heap: State["heap"] = { ...base, "3": node("LinkedList", { head: linked > 0 ? { r: 4 } : { v: null } }) };
      for (let i = 1; i <= n; i++) heap[String(3 + i)] = node("Node", { val: { v: i }, next: i < linked ? { r: 4 + i } : { v: null } });
      return heap;
    };
    const mod = frame({ Node: { r: 1 }, LinkedList: { r: 2 }, ll: { r: 3 } });
    const out: State[] = [{ frames: [mod], heap: heapOf(0, 0) }];
    for (let i = 1; i <= 8; i++) {
      out.push({ frames: [mod, frame({ self: { r: 3 + i } }, { fid: 2, name: "__init__" })], heap: heapOf(i, i - 1) });
      out.push({ frames: [mod], heap: heapOf(i, i) });
    }
    return out;
  };
  type Rect = { x: number; y: number; width: number; height: number };
  const cardOf = (c: HTMLElement | Element, oid: number): Rect => {
    const slot = slotOf(oid);
    const style = (c.querySelector<HTMLElement>(`[data-oid="${oid}"]`)?.parentElement as HTMLElement).style;
    return { x: px(style.left), y: px(style.top), width: slot.w * UNIT_W - GAP_X, height: slot.h * UNIT_H - 12 };
  };
  /** Points of an arrow: along the corners of an orthogonal route (H, V and Q commands), or 40 samples of a Bezier. */
  const points = (d: string): [number, number][] => {
    if (!d.includes("C")) {
      const corners: [number, number][] = [];
      for (const [cmd, args] of [...d.matchAll(/([MHVQ])([^MHVQ]*)/g)].map((m) => [m[1], (m[2] ?? "").trim().split(/[ ,]+/).map(Number)] as const)) {
        const [cx, cy] = corners.at(-1) ?? [0, 0];
        if (cmd === "M") corners.push([args[0] as number, args[1] as number]);
        else if (cmd === "H") corners.push([args[0] as number, cy]);
        else if (cmd === "V") corners.push([cx, args[0] as number]);
        else corners.push([args[0] as number, args[1] as number], [args[2] as number, args[3] as number]);
      }
      const out: [number, number][] = [];
      corners.forEach(([x, y], i) => {
        const [px, py] = corners[i - 1] ?? [x, y];
        for (let t = 0; t <= 1; t += 0.025) out.push([px + (x - px) * t, py + (y - py) * t]);
      });
      return out;
    }
    const b = /^M(\S+),(\S+) C(\S+),(\S+) (\S+),(\S+) (\S+),(\S+)$/.exec(d);
    if (!b) throw new Error(`unknown path ${d}`);
    const [x0, y0, x1, y1, x2, y2, x3, y3] = b.slice(1).map(Number) as number[] as [number, number, number, number, number, number, number, number];
    const out: [number, number][] = [];
    for (let t = 0; t <= 1; t += 0.025) {
      const u = 1 - t;
      out.push([u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3]);
    }
    return out;
  };

  test("no arrow between instances or from a class runs over a card that is not its own, with the nodes stacked in the lane", async () => {
    const all = states();
    stub.world = { w: 1600, h: 1600 };
    let root: HTMLElement | null = null;
    stub.rect = (el) => {
      const own = el.closest("[data-oid]");
      if (el.hasAttribute("data-to") && own && root) {
        const r = cardOf(root, Number((own as HTMLElement).dataset.oid));
        return { x: r.x + r.width - 12, y: r.y + 10, width: 1, height: 1 };
      }
      return el.hasAttribute("data-oid") && root ? cardOf(root, Number((el as HTMLElement).dataset.oid)) : null;
    };
    const { container } = showState(all[0] as State);
    root = container;
    for (let i = 1; i < all.length; i++) await moveTo(all[i] as State, i + 1);
    await act(async () => undefined);
    expect([4, 5, 6, 7].map((o) => slotOf(o).col)).toEqual([0, 0, 0, 0]); // stacked in the lane of the variables (the rest in the next lane)
    const dots = [...container.querySelectorAll<HTMLElement>("[data-to]")];
    const arrows = [...container.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d") ?? "");
    expect(arrows).toHaveLength(dots.length);
    let checked = 0;
    dots.forEach((dot, i) => {
      const from = Number(dot.closest<HTMLElement>("[data-oid]")?.dataset.oid);
      if (!from) return; // an arrow from a variable
      const to = Number(dot.dataset.to);
      const bad = [...container.querySelectorAll<HTMLElement>("[data-oid]")]
        .map((e) => Number(e.dataset.oid))
        .filter((o) => {
          if (o === from || o === to) return false;
          const c = cardOf(container, o);
          return points(arrows[i] ?? "").some(([x, y]) => x > c.x + 3 && x < c.x + c.width - 3 && y > c.y + 3 && y < c.y + c.height - 3);
        });
      expect(bad, `the arrow ${from} -> ${to} runs over cards ${bad.join(",")}`).toEqual([]);
      checked++;
    });
    expect(checked).toBe(6 + 1 + 7 + 1); // LinkedList methods, Node.__init__, the 7 next arrows, head
  });
});

describe("a big heap draws only what is in view (review frontend#13)", () => {
  // 400 variables, each a list of 8 items of its own
  const many = (): State => ({
    frames: [frame(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`v${i}`, { r: i + 1 }])))],
    heap: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [String(i + 1), list(8, ...Array.from({ length: 8 }, (_, k) => ({ v: k })))])),
  });
  const drawn = (c: HTMLElement): number[] => [...c.querySelectorAll<HTMLElement>("[data-oid]")].map((b) => Number(b.dataset.oid));
  const worldHeight = (): number => extent(layout(many(), new Map()).values()).height;

  test("only the cells in the viewport and a margin are in the DOM, and their arrows", async () => {
    stub.viewport = { w: 800, h: 500 };
    stub.world = { w: 600, h: worldHeight() };
    const { container } = show(snap(many(), 0));
    await settleFrame();
    const shown = drawn(container);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(400);
    expect(shown).toContain(1);
    expect(shown).not.toContain(400);
    // one arrow per dot that is drawn: the ones to cards that are not drawn end at their slot
    expect(container.querySelectorAll("path.arrow")).toHaveLength(container.querySelectorAll("[data-to]").length);
  });

  test("panning brings the next cards in and takes the far ones out", async () => {
    stub.viewport = { w: 800, h: 500 };
    stub.world = { w: 600, h: worldHeight() };
    const { container } = show(snap(many(), 0));
    await settleFrame();
    useApp.setState({ selected: null });
    const viewport = container.firstElementChild as HTMLElement;
    const down = slotXY(slotOf(300)).y;
    // the first automatic fit zoomed out: pan far down
    await act(async () => {
      fireEvent.pointerDown(viewport, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
      fireEvent.pointerMove(viewport, { clientX: 0, clientY: -transform(container).k * down, pointerId: 1 });
      fireEvent.pointerUp(viewport, { pointerId: 1 });
    });
    const shown = drawn(container);
    expect(shown).not.toContain(1);
    expect(shown).toContain(300);
    expect(shown.length).toBeLessThan(400);
  });

  test("D3.5: a card 200 px outside the viewport is in the DOM and one 400 px outside is not (margin 300 px)", async () => {
    const state: State = {
      frames: [frame(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`v${i}`, { r: i + 1 }])))],
      heap: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i + 1), list(1)])),
    };
    stub.viewport = { w: 800, h: 500 };
    stub.world = { w: 100, h: 50 }; // fits: 100%
    const { container } = show(snap(state, 0));
    await settleFrame();
    const view = transform(container);
    expect(view.k).toBe(1);
    const slots = layout(state, new Map());
    // distance of the top of a card below the bottom edge of the viewport
    const below = (oid: number): number => slotXY(slots.get(oid) as never).y + view.y - stub.viewport.h;
    const oids = [...slots.keys()];
    const near = oids.find((o) => below(o) >= 200);
    const far = oids.find((o) => below(o) >= 400);
    expect(near).toBeDefined();
    expect(far).toBeDefined();
    expect(below(near as number)).toBeLessThan(250);
    expect(below(far as number)).toBeLessThan(500);
    const shown = drawn(container);
    expect(shown).toContain(near);
    expect(shown).not.toContain(far);
  });

  const chain = (n: number): State => ({
    frames: [frame({ head: { r: 1 }, tail: { r: n } })],
    heap: Object.fromEntries(
      Array.from({ length: n }, (_, i) => [String(i + 1), { k: "instance", cls: "Node", attrs: { val: { v: i }, next: i + 1 < n ? { r: i + 2 } : { v: null } } }]),
    ) as State["heap"],
  });

  test("a visible dot whose target is not drawn still has its arrow, to where the target is (review frontend#13)", async () => {
    stub.viewport = { w: 800, h: 500 };
    stub.world = { w: 100, h: 50 }; // fits: 100%
    // (the first render has no viewport size and draws every card: a card measured at 40 px high, as a real one, is kept for the arrow)
    stub.rect = (el) => ((el as HTMLElement).hasAttribute("data-heap") ? { x: 352, y: 10, width: 1, height: 1 } : (el as HTMLElement).hasAttribute("data-oid") ? { x: 0, y: 0, width: 100, height: 40 } : null);
    const { container } = show(snap(chain(100), 0));
    await settleFrame();
    expect(transform(container).k).toBe(1);
    expect(drawn(container)).not.toContain(100); // the tail node is past the viewport
    const dots = [...container.querySelectorAll<HTMLElement>("[data-to]")];
    const tail = dots.findIndex((d) => d.dataset.to === "100");
    expect(tail).toBeGreaterThanOrEqual(0);
    const paths = [...container.querySelectorAll("path.arrow")];
    expect(paths).toHaveLength(dots.length);
    const nums = (paths[tail]?.getAttribute("d") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
    const slot = slotOf(100);
    // the left edge of the slot of node 100, a little below its top
    // (a routed arrow, from the slots: it ends with a corner at the row of the target, then a horizontal line to the edge)
    expect(nums.at(-1)).toBe(352 + slotXY(slot).x - 1);
    expect(nums.at(-2)).toBe(10 + slotXY(slot).y + 16);
  });

  test("a target that leaves the DOM keeps the arrow end of its measured size (VN-1)", async () => {
    // list 2 refers to list 1, which is the first card of its column: the arrow enters list 1 by its right edge
    const state: State = {
      frames: [frame({ a: { r: 1 }, b: { r: 2 } })],
      heap: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i + 1), i === 0 ? list(1) : list(i + 1, { r: 1 })])),
    };
    const MEASURED_W = 321; // the real card is wider than any estimate of a list of one item
    stub.viewport = { w: 800, h: 500 };
    stub.world = { w: 100, h: 50 }; // fits: 100%
    stub.rect = (el) => {
      const h = el as HTMLElement;
      if (h.hasAttribute("data-heap")) return { x: 352, y: 10, width: 1, height: 1 };
      const own = h.closest<HTMLElement>("[data-oid]");
      if (!own) return null;
      const s = slotXY(slotOf(Number(own.dataset.oid)));
      return h === own ? { x: 352 + s.x, y: 10 + s.y, width: MEASURED_W, height: 24 } : { x: 352 + s.x + 100, y: 10 + s.y + 4, width: 14, height: 14 };
    };
    const { container } = show(snap(state, 0));
    await settleFrame();
    const endOf = (): string => {
      const dots = [...container.querySelectorAll<HTMLElement>("[data-to]")];
      const n = dots.findIndex((d) => d.dataset.to === "1" && d.closest("[data-oid]")?.getAttribute("data-oid") === "2");
      expect(n).toBeGreaterThanOrEqual(0);
      return (container.querySelectorAll("path.arrow")[n]?.getAttribute("d") ?? "").split(" ").slice(-2).join(" ");
    };
    expect(drawn(container)).toContain(1);
    const fit = endOf();
    expect(fit).toContain(String(352 + slotXY(slotOf(1)).x + MEASURED_W + 1));
    // pan down until list 1 is out of the DOM and list 2 still in
    const viewport = container.firstElementChild as HTMLElement;
    const dy = 32 + 300 + 4 * UNIT_H; // top of the range: row 4, past the three rows of list 1
    await act(async () => {
      fireEvent.pointerDown(viewport, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
      fireEvent.pointerMove(viewport, { clientX: 0, clientY: -dy, pointerId: 1 });
      fireEvent.pointerUp(viewport, { pointerId: 1 });
    });
    expect(drawn(container)).not.toContain(1);
    expect(drawn(container)).toContain(2);
    expect(endOf()).toBe(fit);
    // the next step decodes the same objects again (a new batch of steps): they are other references, and the end stays
    await moveTo(structuredClone(state), 1);
    expect(drawn(container)).not.toContain(1);
    expect(endOf()).toBe(fit);
  });

  test("an object that refers to one in view is drawn, so that its arrow has a start", async () => {
    // 100 variables, each a list that refers to the first list: they stack down the column, most out of view
    const state: State = {
      frames: [frame(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`v${i}`, { r: i + 1 }])))],
      heap: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i + 1), i === 0 ? list(1) : list(i + 1, { r: 1 })])),
    };
    stub.viewport = { w: 800, h: 500 };
    stub.world = { w: 100, h: 50 };
    const { container } = show(snap(state, 0));
    await settleFrame();
    expect(drawn(container)).toContain(100);
    expect(drawn(container)).toContain(1);
    expect(container.querySelectorAll("path.arrow")).toHaveLength(container.querySelectorAll("[data-to]").length);
  });

  test("without a known viewport every object is drawn", () => {
    const { container } = show(snap(many(), 0));
    expect(drawn(container)).toHaveLength(400);
  });
});

describe("zoom and pan (F33)", () => {
  const state: State = { frames: [frame({ a: { r: 1 }, n: { v: 1 } })], heap: { "1": list(1) } };
  // a world that fits the viewport: the first automatic fit leaves 100%
  beforeEach(() => {
    stub.world = { w: 100, h: 50 };
    stub.viewport = { w: 600, h: 400 };
  });

  test("the zoom buttons change the scale and stop at the limits", async () => {
    const { container } = showState(state);
    await settleFrame();
    expect(label(container)).toBe("100%");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom in" })));
    expect(label(container)).toBe("125%");
    expect(transform(container).k).toBeCloseTo(1.25);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom out" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom out" })));
    expect(label(container)).toBe("80%");
    for (let i = 0; i < 20; i++) await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom in" })));
    expect(label(container)).toBe("250%");
    for (let i = 0; i < 30; i++) await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom out" })));
    expect(label(container)).toBe("5%");
  });

  test("zooming with the buttons keeps the center of the viewport still", async () => {
    stub.viewport = { w: 600, h: 400 };
    const { container } = showState(state);
    await settleFrame();
    const before = transform(container);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom in" })));
    const after = transform(container);
    expect((300 - after.x) / after.k).toBeCloseTo((300 - before.x) / before.k);
    expect((200 - after.y) / after.k).toBeCloseTo((200 - before.y) / before.k);
  });

  test("fit scales the world to the viewport and puts the origin back", async () => {
    stub.world = { w: 1000, h: 500 };
    stub.viewport = { w: 600, h: 400 };
    const { container } = showState(state);
    await settleFrame();
    const viewport = container.firstElementChild as HTMLElement;
    await act(async () => {
      fireEvent.pointerDown(viewport, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
      fireEvent.pointerMove(viewport, { clientX: 90, clientY: 70, pointerId: 1 });
      fireEvent.pointerUp(viewport, { pointerId: 1 });
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Zoom in" })));
    expect(transform(container).x).not.toBe(32);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Fit to window" })));
    const t = transform(container);
    expect(t.k).toBeCloseTo((600 - 64) / 1000);
    expect([t.x, t.y]).toEqual([32, 32]);
    expect(label(container)).toBe("54%");
  });

  test("fit puts every card of a 20 x 30 grid of objects (621) inside the viewport (review frontend#13)", async () => {
    const heap: State["heap"] = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
    let oid = 22;
    for (let i = 0; i < 20; i++) {
      heap[String(2 + i)] = { k: "list", items: Array.from({ length: 30 }, () => ({ r: oid++ })), len: 30 };
    }
    for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
    const grid: State = { frames: [frame({ grid: { r: 1 } })], heap };
    const area = extent(layout(grid, new Map()).values());
    // frames (w-64) + gap-24 on the left of the object area
    stub.world = { w: 352 + area.width, h: area.height };
    stub.viewport = { w: 1000, h: 800 };
    const { container } = show(snap(grid, 0));
    await settleFrame();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Fit to window" })));
    const t = transform(container);
    expect(t.k).toBeGreaterThan(0.05);
    for (const s of [...useApp.getState().layout.values()].flat()) {
      const left = t.x + (352 + s.col * UNIT_W) * t.k;
      const right = t.x + (352 + (s.col + s.w) * UNIT_W - GAP_X) * t.k;
      const top = t.y + s.row * UNIT_H * t.k;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(1000);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThanOrEqual(800);
    }
  });

  test("fit never enlarges a small world beyond 100%", async () => {
    stub.world = { w: 100, h: 50 };
    stub.viewport = { w: 600, h: 400 };
    const { container } = showState(state);
    await settleFrame();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Fit to window" })));
    expect(transform(container).k).toBe(1);
  });

  test("the wheel zooms around the pointer", async () => {
    const { container } = showState(state);
    await settleFrame();
    const viewport = container.firstElementChild as HTMLElement;
    const v = transform(container);
    await act(async () => void fireEvent.wheel(viewport, { deltaY: -100, clientX: 200, clientY: 100 }));
    const t = transform(container);
    const k = Math.exp(0.15);
    expect(t.k).toBeCloseTo(k);
    expect(t.x).toBeCloseTo(200 - ((200 - v.x) / v.k) * k);
    expect(t.y).toBeCloseTo(100 - ((100 - v.y) / v.k) * k);
    // the point under the pointer stays under the pointer
    expect((200 - t.x) / t.k).toBeCloseTo((200 - v.x) / v.k);
    await act(async () => void fireEvent.wheel(viewport, { deltaY: 100000, clientX: 0, clientY: 0 }));
    expect(label(container)).toBe("5%");
  });

  test("a drag on the background moves the world, a drag with the right button does not (from a box: pan.test.tsx)", async () => {
    const { container } = showState(state);
    await settleFrame();
    const viewport = container.firstElementChild as HTMLElement;
    const start = transform(container);
    const drag = async (from: Element): Promise<void> =>
      act(async () => {
        fireEvent.pointerDown(from, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
        fireEvent.pointerMove(from, { clientX: 60, clientY: 30, pointerId: 1 });
        fireEvent.pointerUp(from, { pointerId: 1 });
      });
    await drag(viewport);
    expect(transform(container)).toEqual({ ...start, x: start.x + 50, y: start.y + 20 });
    const moved = transform(container);
    await act(async () => {
      fireEvent.pointerDown(viewport, { button: 2, clientX: 0, clientY: 0, pointerId: 1 });
      fireEvent.pointerMove(viewport, { clientX: 99, clientY: 99, pointerId: 1 });
    });
    expect(transform(container)).toEqual(moved);
  });
});

describe("values (F26)", () => {
  test("booleans and None read as Python writes them, in frames and in containers", () => {
    const state: State = {
      frames: [frame({ t: { v: true }, f: { v: false }, n: { v: null }, l: { r: 1 } })],
      heap: { "1": { k: "list", items: [{ v: true }, { v: false }, { v: null }], len: 3 } },
    };
    const { container } = showState(state);
    const vars = [...container.querySelectorAll("[data-var]")].map((v) => v.lastElementChild?.textContent);
    expect(vars.slice(0, 3)).toEqual(["True", "False", "None"]);
    expect([...box(container, 1).querySelectorAll(".viz-cell")].map((c) => c.textContent?.replace(/^\d/, ""))).toEqual(["True", "False", "None"]);
    expect(container.textContent).not.toMatch(/true|false|null/);
  });

  test("big ints show their digits or, when too long to convert, their digit count", () => {
    const state: State = {
      frames: [frame({ big: { v: String(2n ** 70n), t: "int", len: 22 }, huge: { v: "", t: "int", len: 5000 }, ok: { v: 7 } })],
      heap: {},
    };
    const { container } = showState(state);
    const shown = [...container.querySelectorAll("[data-var]")].map((v) => v.lastElementChild?.textContent);
    expect(shown[0]).toBe("1180591620717411303424");
    expect(shown[0]).toHaveLength(22);
    expect(shown[1]).toBe("int (5000 digits)");
    expect(shown[2]).toBe("7");
    const none = showState({ frames: [frame({ huge: { v: "", t: "int", len: 22 } })], heap: {} });
    expect(none.container.textContent).toContain("int (22 digits)");
  });

  test("a cut string shows its prefix and the note with the full length; a short one has no note", () => {
    const state: State = {
      frames: [frame({ cut: { v: "x".repeat(1000), len: 1500 }, short: { v: "hi", len: 2 }, plain: { v: "yo" } })],
      heap: {},
    };
    const { container } = showState(state);
    const vars = [...container.querySelectorAll("[data-var]")].map((v) => v.lastElementChild);
    expect(vars[0]?.textContent).toContain("x".repeat(1000));
    expect(vars[0]?.textContent).toContain("1500 chars");
    expect(vars[1]?.textContent).toBe('"hi"');
    expect(vars[2]?.textContent).toBe('"yo"');
  });

  test("a lambda's head reads lambda and a def's reads function", () => {
    const state: State = {
      frames: [frame({})],
      heap: {
        "1": { k: "function", name: "<lambda>", params: ["x"], line: 1 } as HeapObject,
        "2": { k: "function", name: "square", params: ["n"], line: 3 } as HeapObject,
      },
    };
    const { container } = showState(state);
    expect(box(container, 1).querySelector(".viz-head span")?.textContent).toBe("lambda");
    expect(box(container, 2).querySelector(".viz-head span")?.textContent).toBe("function");
    expect(box(container, 2).textContent).toContain("square(n)");
    expect(box(container, 1).textContent).toContain("<lambda>(x)");
  });

  test("a tuple's head reads tuple and its items have index labels", () => {
    const last = snapshots("aliasing_copy").at(-1) as Snapshot;
    const { container } = showState(last.state);
    const tuples = Object.entries(last.state.heap).filter(([, o]) => o.k === "tuple");
    expect(tuples.length).toBeGreaterThan(0);
    for (const [oid, o] of tuples) {
      if (o.k !== "tuple") continue;
      const b = box(container, Number(oid));
      expect(b.querySelector(".viz-head span")?.textContent).toBe("tuple");
      expect([...b.querySelectorAll(".viz-idx")].map((i) => i.textContent)).toEqual(o.items.map((_, i) => String(i)));
    }
  });
});

describe("arrow targets (F25)", () => {
  /** Boxes at x = 200 * oid, y = 50 * oid, 100 x 40. Dots at x = 10, y = 20 * their position. */
  function place(): void {
    stub.rect = (el) => {
      const h = el as HTMLElement;
      if (h.dataset.oid) {
        const oid = Number(h.dataset.oid);
        return { x: 200 * oid, y: 50 * oid, width: 100, height: 40 };
      }
      if (h.dataset.to) {
        const all = [...document.querySelectorAll("[data-to]")];
        return { x: 10, y: 20 * all.indexOf(h), width: 8, height: 8 };
      }
      return null;
    };
  }
  const ends = (c: HTMLElement): [number, number][] =>
    [...c.querySelectorAll("path.arrow")].map((p) => {
      const n = (p.getAttribute("d") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
      return [n.at(-2) ?? NaN, n.at(-1) ?? NaN];
    });

  test("every arrow ends at the left edge of the object its dot refers to", () => {
    place();
    const state: State = {
      frames: [frame({ a: { r: 2 }, b: { r: 1 }, c: { r: 3 }, d: { r: 2 } })],
      heap: { "1": list(1), "2": list(2), "3": list(3) },
    };
    const { container } = showState(state);
    const dots = [...container.querySelectorAll<HTMLElement>("[data-to]")];
    expect(dots.map((d) => d.dataset.to)).toEqual(["2", "1", "3", "2"]);
    const got = ends(container);
    expect(got).toEqual(dots.map((d) => [200 * Number(d.dataset.to) - 1, 50 * Number(d.dataset.to) + 16]));
    expect(new Set(got.map((e) => e.join())).size).toBe(3);
  });

  test("a box to the left of its dot is entered from its right edge", () => {
    stub.rect = (el) => {
      const h = el as HTMLElement;
      if (h.dataset.oid) return { x: 0, y: 100, width: 100, height: 40 };
      if (h.dataset.to) return { x: 400, y: 0, width: 8, height: 8 };
      return null;
    };
    const { container } = showState({ frames: [frame({ a: { r: 1 } })], heap: { "1": list(1) } });
    expect(ends(container)).toEqual([[101, 116]]);
  });

  test("a self reference enters the own box from above, its middle", () => {
    place();
    const state: State = {
      frames: [frame({ a: { r: 1 } })],
      heap: { "1": { k: "list", items: [{ r: 1 }], len: 1 }, "2": list(2, { r: 1 }) },
    };
    const { container } = showState(state);
    const paths = [...container.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d") ?? "");
    expect(paths).toHaveLength(3);
    // the dot inside box 1 refers to box 1: the end is above the middle of box 1 (x 200 + 50, y 50 - 1)
    const own = ends(container).filter(([x, y]) => x === 250 && y === 49);
    expect(own).toHaveLength(1);
    // the others end on the left edge of box 1
    expect(ends(container).filter(([x, y]) => x === 199 && y === 66)).toHaveLength(2);
  });
});
