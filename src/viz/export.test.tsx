import { act, render } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import type { Snapshot } from "@/trace/reconstruct";
import type { HeapObject, State } from "@/trace/types";
import { exportWorld } from "./export";
import { Viz } from "./Viz";

// A small viewport and a heap whose slots lie far outside it: the culling of Viz draws only a few cards.
const proto = HTMLElement.prototype;
const originals = {
  cw: Object.getOwnPropertyDescriptor(proto, "clientWidth"),
  ch: Object.getOwnPropertyDescriptor(proto, "clientHeight"),
};
const isViewport = (el: HTMLElement): boolean => el.classList.contains("dot-grid");

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  Object.defineProperty(proto, "clientWidth", { configurable: true, get(this: HTMLElement) { return isViewport(this) ? 800 : 0; } });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get(this: HTMLElement) { return isViewport(this) ? 500 : 0; } });
});
afterAll(() => {
  for (const [k, d] of [["clientWidth", originals.cw], ["clientHeight", originals.ch]] as const) {
    if (d) Object.defineProperty(proto, k, d);
  }
});
beforeEach(() => resetApp());

const SIZE = 400;
const list = (n: number): HeapObject => ({ k: "list", items: Array.from({ length: n }, (_, k) => ({ v: k })), len: n });
// 400 variables, each a list of 60 items of its own (wide and tall: a few of them per row)
const state: State = {
  frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(Array.from({ length: SIZE }, (_, i) => [`v${i}`, { r: i + 1 }])) }],
  heap: Object.fromEntries(Array.from({ length: SIZE }, (_, i) => [String(i + 1), list(60)])),
};

/**
 * Runs the export outside `act`: inside it React holds every render until the scope ends, and the export waits for two real
 * animation frames in the middle of it, as the app does.
 */
async function exporting<T>(render: (world: HTMLElement) => Promise<T>): Promise<T> {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    return await exportWorld(render);
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true;
  }
}

const cards = (root: ParentNode): number => root.querySelectorAll("[data-oid]").length;

describe("export mode (F39)", () => {
  test("every card is mounted at scale 1 while the world is rendered, and the view comes back after", async () => {
    const s = { meta: { idx: 0 }, state } as unknown as Snapshot;
    useApp.setState({ snap: s, prev: null, run: { id: 1, files: [] } as never, cur: 0 });
    const { container } = render(<Viz />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    const before = cards(container);
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(SIZE);
    const transform = (container.querySelector('[style*="scale"]') as HTMLElement).style.transform;

    let seen = { cards: 0, transform: "" };
    await exporting(async (world) => {
      seen = { cards: cards(world), transform: world.style.transform };
    });
    expect(seen).toEqual({ cards: SIZE, transform: "none" });
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(cards(container)).toBe(before);
    expect((container.querySelector('[style*="scale"]') as HTMLElement).style.transform).toBe(transform);
  });

  test("the view comes back when the renderer fails", async () => {
    const s = { meta: { idx: 0 }, state } as unknown as Snapshot;
    useApp.setState({ snap: s, prev: null, run: { id: 1, files: [] } as never, cur: 0 });
    const { container } = render(<Viz />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    const before = cards(container);
    await expect(exporting(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(cards(container)).toBe(before);
  });
});
