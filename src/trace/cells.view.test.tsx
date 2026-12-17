// C3: closure cells in the viz. A function card lists its remembered variables, a cell that functions share is one small card that
// their rows point to, and a frame tags the variables it shares with a closure (TDD 4.4).
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import i18n from "@/i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { Frame, FunctionObject, HeapObject, State } from "@/trace/types";
import { estimate } from "@/viz/size";
import { Viz } from "@/viz/Viz";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  HTMLElement.prototype.setPointerCapture = vi.fn();
});
beforeEach(() => resetApp());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

function showState(state: State) {
  const s = { meta: { idx: 1 }, state } as unknown as Snapshot;
  useApp.setState({ snap: s, prev: null, run: { id: 1, files: [] } as never, cur: 1 });
  return render(<Viz />);
}

const frame = (extra: Partial<Frame>): Frame => ({ fid: 1, name: "<module>", file_id: 0, line: 1, vars: {}, ...extra });
const card = (c: HTMLElement, oid: number): HTMLElement => c.querySelector(`[data-oid="${oid}"]`) as HTMLElement;
const rowsOf = (el: HTMLElement) => [...el.querySelectorAll("tr")].map((tr) => ({ name: tr.firstElementChild?.textContent, value: tr.lastElementChild?.textContent, to: tr.querySelector("[data-to]")?.getAttribute("data-to") ?? null }));

/** A function whose variables are: `n` (the cell of a single function, shown by value), `shared` (a card), `unbound` (an empty cell). */
const closure: State = {
  frames: [frame({ vars: { f: { r: 1 } } })],
  heap: {
    "1": { k: "function", name: "f", qualname: "f", params: [], line: 1, cells: { n: { v: 17 }, shared: { r: 2 }, later: { v: "", t: "obj" } } } as HeapObject,
    "2": { k: "cell", value: { v: 5 } },
  },
};

describe("C3: the function card", () => {
  test("lists the remembered variables as `name = value` rows, a shared cell as an arrow to its card", () => {
    const { container } = showState(closure);
    const f = card(container, 1);
    expect(f.textContent).toContain("remembered variables");
    expect(rowsOf(f)).toEqual([
      { name: "n =", value: "17", to: null },
      { name: "shared =", value: "", to: "2" },
      { name: "later =", value: "unbound", to: null },
    ]);
  });

  test("shows the default arguments first, then the remembered variables, each section once", () => {
    const state: State = { frames: closure.frames, heap: { ...closure.heap, "1": { ...(closure.heap["1"] as FunctionObject), defaults: { d: { v: 1 } } } } };
    const { container } = showState(state);
    const text = card(container, 1).textContent ?? "";
    expect(text.indexOf("default arguments")).toBeGreaterThan(-1);
    expect(text.indexOf("default arguments")).toBeLessThan(text.indexOf("remembered variables"));
    expect(rowsOf(card(container, 1)).map((r) => r.name)).toEqual(["d =", "n =", "shared =", "later ="]);
  });

  test("is labelled in Italian", async () => {
    await i18n.changeLanguage("it");
    const { container } = showState(closure);
    expect(card(container, 1).textContent).toContain("variabili ricordate");
    expect(rowsOf(card(container, 1)).at(-1)?.value).toBe("non assegnata");
  });

  test("a function with no cell has no section", () => {
    const state: State = { frames: closure.frames, heap: { "1": { k: "function", name: "g", qualname: "g", params: [], line: 1 } } };
    expect(showState(state).container.textContent).not.toContain("remembered variables");
  });

  test("the estimate reserves the room of the rows", () => {
    const f = closure.heap["1"] as HeapObject;
    const plain = estimate({ ...(f as object), cells: undefined } as HeapObject);
    expect(estimate(f).h).toBeGreaterThan(plain.h + 3 * 18);
  });
});

describe("C3: the cell card", () => {
  test("is a small card titled cell with one row, the value; an empty one reads unbound", () => {
    const state: State = { ...closure, heap: { ...closure.heap, "3": { k: "cell" }, "4": { k: "list", items: [], len: 0 }, "5": { k: "cell", value: { r: 4 } } } };
    const { container } = showState(state);
    const shared = card(container, 2);
    expect(shared.querySelector(".viz-head span")?.textContent).toBe("cell");
    expect(shared.querySelector(".viz-body")?.textContent).toBe("5");
    expect(card(container, 3).querySelector(".viz-body")?.textContent).toBe("unbound");
    expect([...card(container, 5).querySelectorAll("[data-to]")].map((d) => d.getAttribute("data-to"))).toEqual(["4"]);
  });

  test("its head reads cella in Italian", async () => {
    await i18n.changeLanguage("it");
    const { container } = showState(closure);
    expect(card(container, 2).querySelector(".viz-head span")?.textContent).toBe("cella");
  });

  test("the estimate is small", () => {
    const { w, h } = estimate({ k: "cell", value: { v: 5 } });
    expect(w).toBeLessThan(200);
    expect(h).toBeLessThan(80);
  });
});

describe("C3: frames tag the variables shared with a closure", () => {
  const state = (remembered?: string[]): State => ({
    frames: [frame({ name: "inc", vars: { step: { v: 1 }, value: { v: 2 } }, remembered })],
    heap: {},
  });
  const rows = (c: HTMLElement) => [...c.querySelectorAll("[data-var]")].map((v) => ({ name: v.firstElementChild?.textContent, tag: v.querySelector(".viz-chip")?.textContent ?? null }));

  test("a small tag follows the name of a remembered variable, and the name is still the first child", () => {
    const { container } = showState(state(["value"]));
    expect(rows(container)).toEqual([{ name: "step", tag: null }, { name: "value", tag: "remembered" }]);
  });

  test("the tag is read in Italian, and a frame with no mark has none", async () => {
    await i18n.changeLanguage("it");
    expect(rows(showState(state(["value"])).container)[1]?.tag).toBe("ricordata");
    cleanup();
    expect(rows(showState(state()).container).map((r) => r.tag)).toEqual([null, null]);
  });
});

describe("C3: the fixture variabili_ricordate, drawn", () => {
  test("the two counters read valore 17 and 110, and the shared cells are cards that the rows of their functions point to", () => {
    const fx = fixtures.find((f) => f.name === "variabili_ricordate");
    if (!fx) throw new Error("missing fixture");
    const t = new FixtureTrace(fx);
    const last = reconstruct(t.getSteps(0, t.n), 0).at(-1) as Snapshot;
    const { container } = showState(last.state);
    const named = (name: string) => Object.entries(last.state.heap).filter(([, o]) => o.k === "function" && o.name === name).map(([oid]) => card(container, Number(oid)));
    expect(named("incrementa").map((c) => rowsOf(c).map((r) => `${r.name} ${r.value}`))).toEqual([["valore = 17"], ["valore = 110"]]);
    const cells = [...container.querySelectorAll<HTMLElement>("[data-oid]")].filter((c) => c.querySelector(".viz-head span")?.textContent === "cell");
    expect(cells).toHaveLength(2);
    const [add] = named("aggiungi");
    const [read] = named("leggi");
    const target = (c?: HTMLElement) => c && rowsOf(c).find((r) => r.name === "totale =")?.to;
    expect(target(add)).toBeTruthy();
    expect(target(add)).toBe(target(read));
  });
});
