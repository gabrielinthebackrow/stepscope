// C2: the defaults of a function (`__defaults__`, `__kwdefaults__`) are in the encoding and in its card, and their objects stay in the
// heap between calls. The reference is what Python holds (see docs/TDD.md 4.4).
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import i18n from "@/i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct, type Snapshot } from "@/trace/reconstruct";
import type { FunctionObject, HeapObject, State } from "@/trace/types";
import { diffStates } from "./diff";
import { estimate } from "./size";
import { Viz } from "./Viz";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  HTMLElement.prototype.setPointerCapture = vi.fn();
});
beforeEach(() => resetApp());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

function snapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

const functionNamed = (state: State, name: string): [string, FunctionObject] => {
  const found = Object.entries(state.heap).find(([, o]) => o.k === "function" && o.name === name);
  if (!found) throw new Error(`no function ${name}`);
  return [found[0], found[1] as FunctionObject];
};

function showState(state: State) {
  const s = { meta: { idx: 1 }, state } as unknown as Snapshot;
  useApp.setState({ snap: s, prev: null, run: { id: 1, files: [] } as never, cur: 1 });
  return render(<Viz />);
}

const card = (state: State, name: string): FunctionObject => functionNamed(state, name)[1];
const withDefaults = (defaults: FunctionObject["defaults"]): State => ({
  frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { f: { r: 1 } } }],
  heap: {
    "1": { k: "function", name: "f", qualname: "f", params: ["a", "b", "*rest", "k"], line: 1, defaults } as HeapObject,
    "2": { k: "list", items: [{ v: 1 }], len: 1 },
  },
});

describe("C2: the function encoding in the fixture valori_predefiniti", () => {
  const snaps = snapshots("valori_predefiniti");

  test("a function lists its defaults in parameter order, positional then keyword-only, each as a value", () => {
    const last = (snaps.at(-1) as Snapshot).state;
    const conta = card(last, "conta");
    expect(Object.keys(conta.defaults ?? {})).toEqual(["visti"]);
    const visti = conta.defaults?.visti;
    expect(visti && "r" in visti && last.heap[String(visti.r)]?.k).toBe("list");
    expect(card(last, "scala").defaults).toEqual({ b: { v: 2 }, k: { v: 10 }, nome: { v: "s" } });
    expect(Object.keys(card(last, "scala").defaults ?? {})).toEqual(["b", "k", "nome"]);
    const lambdas = Object.values(last.heap).filter((o): o is FunctionObject => o.k === "function" && o.name === "<lambda>");
    expect(lambdas.map((l) => l.defaults)).toEqual([{ i: { v: 0 } }, { i: { v: 1 } }]);
  });

  test("the default object stays in the heap between the calls (nothing but the function holds it)", () => {
    const between = (snaps[8] as Snapshot).state; // line 9, the first call has returned
    expect(snaps[8]?.meta.line).toBe(9);
    expect(Object.keys(between.frames[0]?.vars ?? {})).not.toContain("visti");
    const oid = functionNamed(between, "conta")[1].defaults?.visti;
    expect(oid && "r" in oid && between.heap[String(oid.r)]).toEqual({ k: "list", items: [{ v: 1 }], len: 1 });
  });

  test("the call that uses the default does not show it as new", () => {
    const [before, call] = [snaps[8], snaps[9]] as [Snapshot, Snapshot];
    expect(call.meta.event).toBe(0); // the call event of conta(2)
    const [oid] = Object.entries(call.state.heap).find(([, o]) => o.k === "list") ?? [];
    expect(oid).toBeDefined();
    expect(before.state.heap[oid as string]).toBeDefined();
    expect(diffStates(before.state, call.state).objects.has(Number(oid))).toBe(false);
  });
});

describe("C2: the function card", () => {
  test("shows a default arguments section with one `param = value` row each, and an arrow dot for a reference", () => {
    const { container } = showState(withDefaults({ b: { r: 2 }, k: { v: 10 } }));
    const box = container.querySelector<HTMLElement>('[data-oid="1"]') as HTMLElement;
    expect(box.textContent).toContain("default arguments");
    const rows = [...box.querySelectorAll("tr")];
    expect(rows.map((r) => r.firstElementChild?.textContent)).toEqual(["b =", "k ="]);
    expect(rows[1]?.lastElementChild?.textContent).toBe("10");
    const dots = rows[0]?.querySelectorAll("[data-to]") ?? [];
    expect([...dots].map((d) => d.getAttribute("data-to"))).toEqual(["2"]);
  });

  test("is labelled in Italian when the language is Italian, and a function with no default has no section", async () => {
    await i18n.changeLanguage("it");
    const { container, unmount } = showState(withDefaults({ k: { v: 10 } }));
    expect(container.querySelector('[data-oid="1"]')?.textContent).toContain("valori predefiniti");
    unmount();
    const none = showState(withDefaults(undefined));
    expect(none.container.querySelector('[data-oid="1"]')?.querySelector("table")).toBeNull();
    expect(none.container.querySelector('[data-oid="1"]')?.textContent).not.toContain("valori predefiniti");
  });

  test("the estimate reserves the room of the section", () => {
    const plain = estimate(withDefaults(undefined).heap["1"] as HeapObject);
    const two = estimate(withDefaults({ b: { v: 1 }, k: { v: 2 } }).heap["1"] as HeapObject);
    expect(two.h).toBeGreaterThan(plain.h + 2 * 18);
    expect(two.w).toBeGreaterThanOrEqual(plain.w);
  });
});
