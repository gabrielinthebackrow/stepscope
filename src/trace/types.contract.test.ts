// Checks docs/ipc.md and types.ts against the real tracer output stored in fixtures/traces:
// state types, delta reconstruction and step metadata. Tables and messages: tables.contract.test.ts.
import { describe, expect, test } from "vitest";
import { fixtures, type RawFixture } from "./fixtures";
import { DELTA, expectKeys, FRAME, HEAP_KEYS, STATE, STEP_RECORD } from "./key-tables";
import type { Cell, DeltaData, Frame, Heap, KeyframeData, State, Value } from "./types";

const named = fixtures.map((f) => [f.name, f] as const);
const allStates = fixtures.flatMap((f) => Object.values(f.expected_states));
const allObjects = allStates.flatMap((s) => Object.values(s.heap));

function checkValue(v: object): void {
  const keys = Object.keys(v);
  expect(keys.every((k) => ["v", "t", "len", "r", "f"].includes(k))).toBe(true);
  expect(["v", "r", "f"].filter((k) => k in v)).toHaveLength(1);
  const x = v as Record<string, unknown>;
  if ("r" in x) expect(keys).toEqual(["r"]);
  if ("r" in x) expect(typeof x.r).toBe("number");
  if ("f" in x) expect(["nan", "inf", "-inf"]).toContain(x.f);
  if ("v" in x) expect(["object", "boolean", "number", "string"]).toContain(typeof x.v);
  if ("t" in x) expect(["int", "float", "obj"]).toContain(x.t);
  if ("len" in x) expect(typeof x.len).toBe("number");
}

function attrValues(attrs: Record<string, Value> | undefined): Value[] {
  return Object.values(attrs ?? {});
}

/** Every Value of a state: frame variables, return values and everything inside heap objects. */
function valuesOf(state: State): Value[] {
  const out: Value[] = [];
  for (const f of state.frames) out.push(...Object.values(f.vars), ...(f.ret ? [f.ret] : []));
  for (const o of Object.values(state.heap)) {
    switch (o.k) {
      case "list":
      case "tuple":
      case "set":
      case "frozenset":
        out.push(...o.items, ...attrValues(o.attrs));
        break;
      case "dict":
        out.push(...o.entries.flat(), ...attrValues(o.attrs));
        break;
      case "instance":
      case "class":
      case "opaque":
        out.push(...attrValues(o.attrs));
        break;
      case "function":
        out.push(...attrValues(o.defaults), ...attrValues(o.cells));
        break;
      case "cell":
        if (o.value) out.push(o.value);
        break;
      default:
    }
  }
  return out;
}

/** State at step `idx`: the greatest keyframe `<= idx`, then each delta in order (ipc.md). */
function rebuild(steps: RawFixture["steps"], idx: number): State {
  let start = idx;
  while (steps[start]?.keyframe !== 1) start--;
  const key = steps[start]?.data as unknown as KeyframeData;
  const framesByFid = new Map(key.frames.map((f) => [String(f.fid), f]));
  let stack = key.frames.map((f) => f.fid);
  const heap: Heap = { ...key.heap };
  for (let i = start + 1; i <= idx; i++) {
    const d = steps[i]?.data as DeltaData;
    if (d.frames) stack = d.frames;
    for (const [fid, f] of Object.entries(d.fset ?? {})) framesByFid.set(fid, f);
    Object.assign(heap, d.hset);
    for (const oid of d.hdel ?? []) {
      expect(typeof oid).toBe("number");
      delete heap[String(oid)];
    }
  }
  return { frames: stack.map((fid) => framesByFid.get(String(fid)) as Frame), heap };
}

describe("state types match the fixtures", () => {
  test.each(named)("%s: frames, heap objects and values", (_name, fx) => {
    for (const state of Object.values(fx.expected_states)) {
      expectKeys(state, STATE);
      for (const f of state.frames) expectKeys(f, FRAME);
      valuesOf(state).forEach(checkValue);
      for (const obj of Object.values(state.heap)) {
        const { k, ...rest } = obj;
        expectKeys(rest, HEAP_KEYS[k]);
        if (k === "int" || k === "float" || k === "str") checkValue(rest);
      }
    }
  });

  test("the fixtures contain every heap kind", () => {
    const seen = new Set(allObjects.map((o) => o.k));
    expect([...seen].sort()).toEqual(Object.keys(HEAP_KEYS).sort());
  });

  test("the fixtures contain the special value forms", () => {
    const values = allStates.flatMap(valuesOf);
    const inline = values.filter((v): v is Extract<Value, { v: unknown }> => "v" in v);
    const objs = allObjects.filter((o) => o.k === "int" || o.k === "float" || o.k === "str");
    expect(values.filter((v) => "f" in v).map((v) => (v as { f: string }).f).sort()).toEqual(
      expect.arrayContaining(["-inf", "inf", "nan"]),
    );
    const bigInt = inline.find((v) => v.t === "int");
    expect(bigInt).toEqual({ v: String(2n ** 70n), t: "int", len: 22 });
    const cut = inline.find((v) => v.t === undefined && v.len !== undefined);
    expect(cut).toEqual({ v: "x".repeat(1000), len: 1500 });
    expect(inline.some((v) => v.t === undefined && v.len === undefined)).toBe(true);
    // Heap mode: non-finite floats have `f` and no `v`, big ints keep their extras.
    expect(objs).toContainEqual({ k: "float", f: "inf" });
    expect(objs).toContainEqual({ k: "int", v: String(2n ** 70n), t: "int", len: 22 });
  });

  test("opaque attributes are inline summaries and never references", () => {
    for (const o of allObjects) {
      if (o.k === "opaque") {
        for (const a of Object.values(o.attrs ?? {})) expect("r" in a).toBe(false);
      }
    }
  });

  test("opaque attributes use the cut-down forms documented in ipc.md", () => {
    const ns = allObjects.find((o) => o.k === "opaque" && o.type === "types.SimpleNamespace");
    expect(ns?.k === "opaque" && ns.attrs).toEqual({
      big: { v: "<int>", t: "obj" },
      nan: { v: "<float>", t: "obj" },
      name: { v: "y".repeat(100) },
      items: { v: "<list>", t: "obj" },
      ok: { v: 3 },
    });
    for (const o of allObjects) {
      if (o.k !== "opaque") continue;
      for (const a of Object.values(o.attrs ?? {})) {
        expect("f" in a || "len" in a).toBe(false);
        if (a.t === "obj") expect(a.v).toMatch(/^<.+>$/);
      }
    }
  });

  test("the defaults of a function are values named by its parameters, in parameter order", () => {
    const withDefaults = allObjects.filter((o) => o.k === "function" && o.defaults !== undefined);
    expect(withDefaults.length).toBeGreaterThan(0);
    for (const f of withDefaults) {
      if (f.k !== "function") continue;
      const names = f.params.map((p) => p.replace(/^\*+/, ""));
      const keys = Object.keys(f.defaults ?? {});
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((k) => names.includes(k))).toBe(true);
      expect(keys.map((k) => names.indexOf(k))).toEqual(keys.map((k) => names.indexOf(k)).sort((a, b) => a - b));
    }
  });

  test("the cells of a function are references to cell objects of the same state, named by free variables", () => {
    const states = allStates.filter((s) => Object.values(s.heap).some((o) => o.k === "function" && o.cells));
    expect(states.length).toBeGreaterThan(0);
    for (const s of states) {
      for (const o of Object.values(s.heap)) {
        if (o.k !== "function" || !o.cells) continue;
        expect(Object.keys(o.cells).length).toBeGreaterThan(0);
        for (const [name, v] of Object.entries(o.cells)) {
          expect(name).not.toBe("__class__");
          expect("r" in v && s.heap[String(v.r)]?.k).toBe("cell");
        }
      }
    }
  });

  test("a cell holds one value, and none while its variable is not bound", () => {
    const cells = allObjects.filter((o) => o.k === "cell");
    expect(cells.some((c) => c.value !== undefined)).toBe(true);
    for (const c of cells) expect(Object.keys(c).sort()).toEqual(c.value ? ["k", "value"] : ["k"]);
  });

  test("a frame lists the variables it shares with a closure, all of them in its vars", () => {
    const marked = allStates.flatMap((s) => s.frames).filter((f) => f.remembered !== undefined);
    expect(marked.length).toBeGreaterThan(0);
    for (const f of marked) {
      expect(f.remembered?.length).toBeGreaterThan(0);
      for (const name of f.remembered ?? []) expect(Object.keys(f.vars)).toContain(name);
    }
  });

  /** The attribute names of the class `name` at the last step of the fixture, in the order of the card, with the oid each one refers to. */
  function classAttrs(fixture: string, name: string): [string, Value][] {
    const fx = fixtures.find((f) => f.name === fixture);
    const last = Math.max(...Object.keys(fx?.expected_states ?? {}).map(Number));
    const heap = fx?.expected_states[String(last)]?.heap ?? {};
    const cls = Object.values(heap).find((o) => o.k === "class" && o.name === name);
    expect(cls?.k).toBe("class");
    return cls?.k === "class" ? Object.entries(cls.attrs) : [];
  }

  test("a class card has the dunder methods of the class body, in definition order with the other methods (C5)", () => {
    const names = classAttrs("gerarchia", "Animale").map(([k]) => k);
    expect(names).toEqual(["regno", "conteggio", "__init__", "verso", "descrivi"]);
    expect(classAttrs("gerarchia", "Cane").map(([k]) => k)).toEqual(["specie", "__init__", "verso"]);
    expect(classAttrs("ciclo_weakref_with", "ScudoErrori").map(([k]) => k)).toEqual(["__enter__", "__exit__"]);
    expect(classAttrs("descrittori_meta", "Positivo").map(([k]) => k)).toEqual(["__set_name__", "__get__", "__set__"]);
  });

  test("every dunder of a class card is a function defined in that class: never an automatic or an inherited one (C5)", () => {
    let dunders = 0;
    for (const fx of fixtures) {
      for (const s of Object.values(fx.expected_states)) {
        for (const o of Object.values(s.heap)) {
          if (o.k !== "class") continue;
          for (const [name, v] of Object.entries(o.attrs)) {
            if (!name.startsWith("__") || !name.endsWith("__")) continue;
            dunders++;
            const target = "r" in v ? s.heap[String(v.r)] : undefined;
            // a function, or the opaque card of a staticmethod, classmethod or property (`__new__` is a staticmethod)
            expect(["function", "opaque"], `${fx.name}: ${o.name}.${name}`).toContain(target?.k);
            if (target?.k === "function") expect(target.qualname, `${fx.name}: ${o.name}.${name}`).toBe(`${o.name}.${name}`);
          }
        }
      }
    }
    expect(dunders).toBeGreaterThan(20);
  });

  test("generator state is one of the documented values", () => {
    const gens = allObjects.filter((o) => o.k === "generator");
    expect(gens.length).toBeGreaterThan(0);
    for (const g of gens) expect(["created", "suspended", "running", "finished"]).toContain(g.state);
  });
});

describe("step payloads and metadata", () => {
  test.each(named)("%s: keyframes and deltas", (_name, fx) => {
    for (const s of fx.steps) {
      expectKeys(s, STEP_RECORD);
      expectKeys(s.data, s.keyframe ? STATE : DELTA);
      expect(s.keyframe === 1).toBe(s.idx % 200 === 0);
      expect(s.idx).toBe(fx.steps.indexOf(s));
      // The uncaught step exists only for status exception, and it is the last step.
      expect(s.event === 4).toBe(fx.status === "exception" && s.idx === fx.steps.length - 1);
    }
  });

  test.each(named)("%s: rebuilding from the nearest keyframe gives the expected states", (_name, fx) => {
    for (const [idx, expected] of Object.entries(fx.expected_states)) {
      expect(rebuild(fx.steps, Number(idx))).toEqual(expected);
    }
  });

  test("a delta in the fixtures deletes objects", () => {
    const hdels = fixtures.flatMap((f) => f.steps.filter((s) => "hdel" in s.data));
    expect(hdels.length).toBeGreaterThan(0);
  });

  test.each(named)("%s: depth, call_id, line and ret agree with the rebuilt state", (_name, fx) => {
    const callIds = new Set(fx.calls.map((c) => c.id));
    for (const s of fx.steps) {
      const { frames } = rebuild(fx.steps, s.idx);
      const top = frames[frames.length - 1] as Frame;
      expect([0, 1, 2, 3, 4]).toContain(s.event);
      // Depth counts calls: a module scope frame (the globals of a function's module) is not one.
      expect(s.depth).toBe(frames.filter((f) => callIds.has(f.fid)).length);
      expect(s.call_id).toBe(top.fid);
      if (s.event <= 3) expect(s.line).toBe(top.line);
      if (s.event !== 2) expect(frames.some((f) => "ret" in f)).toBe(false);
      else {
        // A return that ends an exception unwind (event 3 of the same call just before) has no ret.
        const before = fx.steps[s.idx - 1];
        const unwinding = before?.event === 3 && before.call_id === s.call_id;
        // The class body that returns the implicit `__class__` cell of its methods has none (the call row reads `<cell>`).
        const classCell = fx.calls.find((c) => c.id === top.fid)?.ret === "<cell>";
        expect("ret" in top).toBe(!unwinding && !classCell);
      }
    }
  });
});

describe("numpy and pandas views", () => {
  const objs = allObjects.filter(
    (o) => o.k === "ndarray" || o.k === "dataframe" || o.k === "series",
  );
  const dims = (c: Cell): number[] => (Array.isArray(c) ? [c.length, ...dims(c[0] ?? null)] : []);

  test("the libs fixture has every view kind", () => {
    expect(new Set(objs.map((o) => o.k))).toEqual(new Set(["ndarray", "dataframe", "series"]));
  });

  test("previews are capped at 50 rows and 20 columns", () => {
    for (const o of objs) {
      expect(o.shape.every((n) => Number.isInteger(n))).toBe(true);
      if (o.k === "ndarray") {
        expect(typeof o.sliceable).toBe("boolean");
        expect(o.sliceable).toBe(o.shape.length > 2);
        const [rows = 0, cols = 0] = dims(o.preview);
        expect(rows).toBeLessThanOrEqual(50);
        expect(cols).toBeLessThanOrEqual(o.shape.length === 1 ? 50 : 20);
      } else {
        expect(o.rows.length).toBeLessThanOrEqual(50);
        expect(o.index).toHaveLength(o.rows.length);
        expect(o.dtypes).toHaveLength(o.columns.length);
        for (const row of o.rows) {
          expect(row).toHaveLength(o.columns.length);
          expect(row.length).toBeLessThanOrEqual(20);
        }
      }
    }
    const sizes = objs.flatMap((o) => (o.k === "ndarray" ? [dims(o.preview).join("x")] : []));
    expect(sizes).toContain("50x20");
    const frame = objs.find((o) => o.k === "dataframe");
    expect(frame?.k === "dataframe" && [frame.rows.length, frame.columns.length]).toEqual([50, 20]);
  });

  test("a 3-d array is sliceable and previews its leading 2-d section", () => {
    const cube = objs.find((o) => o.k === "ndarray" && o.shape.length === 3);
    expect(cube?.k === "ndarray" && [cube.sliceable, dims(cube.preview)]).toEqual([true, [3, 4]]);
  });

  test("a 3-d array stores its other sections, and every ndarray stays within the cell budget", () => {
    const cube = objs.find((o) => o.k === "ndarray" && o.shape.length === 3);
    expect(cube?.k === "ndarray" && cube.sections).toEqual([
      [
        [12, 13, 14, 15],
        [16, 17, 18, 19],
        [20, 21, 22, 23],
      ],
    ]);
    const cells = (c: Cell): number => (Array.isArray(c) ? c.reduce<number>((n, i) => n + cells(i), 0) : 1);
    for (const o of objs) {
      if (o.k !== "ndarray") continue;
      expect(o.sections === undefined || o.shape.length > 2).toBe(true);
      const stored = cells(o.preview) + (o.sections ?? []).reduce<number>((n, s) => n + cells(s), 0);
      expect(stored).toBeLessThanOrEqual(2048);
      for (const s of o.sections ?? []) {
        const [rows = 0, cols = 0] = dims(s);
        expect(rows).toBeLessThanOrEqual(50);
        expect(cols).toBeLessThanOrEqual(20);
      }
    }
  });

  test("non-finite floats arrive as strings", () => {
    const text = JSON.stringify(objs);
    expect(text).toContain('"nan"');
    expect(text).not.toMatch(/NaN|Infinity/);
  });
});
