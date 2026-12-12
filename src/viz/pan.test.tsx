import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import type { Frame, HeapObject, State, Value } from "@/trace/types";
import type { Snapshot } from "@/trace/reconstruct";
import { Viz } from "./Viz";

// Q7: a drag pans everywhere in the viz (card, frame and variable included), Shift+drag selects text, a pan leaves no selection.
// jsdom has no layout: the sizes of the world and of the viewport come from stubs, as in Viz.test.tsx.

const capture = vi.fn();
const proto = HTMLElement.prototype;
const originals = {
  ow: Object.getOwnPropertyDescriptor(proto, "offsetWidth"),
  oh: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
  cw: Object.getOwnPropertyDescriptor(proto, "clientWidth"),
  ch: Object.getOwnPropertyDescriptor(proto, "clientHeight"),
};
const isWorld = (el: HTMLElement): boolean => el.style.transform.includes("scale");
const isViewport = (el: HTMLElement): boolean => el.classList.contains("dot-grid");

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  HTMLElement.prototype.setPointerCapture = capture;
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get(this: HTMLElement) { return isWorld(this) ? 100 : 0; } });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get(this: HTMLElement) { return isWorld(this) ? 50 : 0; } });
  Object.defineProperty(proto, "clientWidth", { configurable: true, get(this: HTMLElement) { return isViewport(this) ? 600 : 0; } });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get(this: HTMLElement) { return isViewport(this) ? 400 : 0; } });
});
afterAll(() => {
  for (const [k, d] of [["offsetWidth", originals.ow], ["offsetHeight", originals.oh], ["clientWidth", originals.cw], ["clientHeight", originals.ch]] as const) {
    if (d) Object.defineProperty(proto, k, d);
  }
});
beforeEach(() => {
  resetApp();
  capture.mockClear();
});
afterEach(() => window.getSelection()?.removeAllRanges());

const frame = (vars: Record<string, Value>): Frame => ({ fid: 1, name: "<module>", file_id: 0, line: 1, vars });
const list = (n: number): HeapObject => ({ k: "list", items: [{ v: n }], len: 1 });
const state: State = { frames: [frame({ a: { r: 1 }, n: { v: 1 } })], heap: { "1": list(1) } };

async function mount() {
  const snap = { meta: { idx: 1 }, state } as unknown as Snapshot;
  useApp.setState({ snap, prev: null, run: { id: 1, files: [] } as never, cur: 1 });
  const view = render(<Viz />);
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  const viewport = view.container.firstElementChild as HTMLElement;
  const q = (sel: string): HTMLElement => view.container.querySelector<HTMLElement>(sel) as HTMLElement;
  const world = (): { x: number; y: number } => {
    const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\)/.exec(q("[style*='scale']").style.transform);
    return { x: Number(m?.[1]), y: Number(m?.[2]) };
  };
  return { viewport, q, world, container: view.container };
}

const MOUSE = { pointerId: 1, pointerType: "mouse", buttons: 1 };
const press = (on: Element, init: object = {}): void => void fireEvent.pointerDown(on, { button: 0, clientX: 10, clientY: 10, ...MOUSE, ...init });
const move = (on: Element, dx: number, dy: number, init: object = {}): void =>
  void fireEvent.pointerMove(on, { clientX: 10 + dx, clientY: 10 + dy, ...MOUSE, ...init });
const release = (on: Element): void => void fireEvent.pointerUp(on, { pointerId: 1, pointerType: "mouse" });
const selectStart = (on: Element): boolean => on.dispatchEvent(new Event("selectstart", { bubbles: true, cancelable: true }));

describe("a drag pans from anywhere (Q7)", () => {
  const starts: [string, string][] = [
    ["the background", ""],
    ["a card", "[data-oid]"],
    ["the heading of a card", ".viz-head"],
    ["a frame", ".viz-frame"],
    ["a variable", "[data-var]"],
  ];
  test.each(starts)("a drag that starts on %s moves the world by the drag delta", async (_name, sel) => {
    const { viewport, q, world } = await mount();
    const from = sel ? q(sel) : viewport;
    const start = world();
    await act(async () => {
      press(from);
      move(from, 50, 20);
      release(from);
    });
    expect(world()).toEqual({ x: start.x + 50, y: start.y + 20 });
  });

  test("the pan follows the pointer move by move, the part before the threshold included", async () => {
    const { viewport, q, world } = await mount();
    const start = world();
    await act(async () => {
      press(q("[data-oid]"));
      move(viewport, 2, 0);
      move(viewport, 30, 10);
      move(viewport, 40, 15);
      release(viewport);
    });
    expect(world()).toEqual({ x: start.x + 40, y: start.y + 15 });
  });

  test("a press on a button, a popover or with the right button does not pan", async () => {
    const { viewport, world } = await mount();
    const start = world();
    const popover = viewport.appendChild(document.createElement("aside"));
    popover.className = "popover";
    const inner = popover.appendChild(document.createElement("span"));
    const button = screen.getByRole("button", { name: "Zoom in" });
    await act(async () => {
      for (const on of [button, inner]) {
        press(on);
        move(on, 50, 50);
        release(on);
      }
      press(viewport, { button: 2, buttons: 2 });
      move(viewport, 50, 50, { buttons: 2 });
      release(viewport);
    });
    expect(world()).toEqual(start);
  });

  test("Shift+drag does not pan: the drag selects text", async () => {
    const { q, world } = await mount();
    const start = world();
    await act(async () => {
      press(q("[data-oid]"), { shiftKey: true });
      expect(selectStart(q("[data-oid]"))).toBe(true);
      move(q("[data-oid]"), 50, 20, { shiftKey: true });
      release(q("[data-oid]"));
    });
    expect(world()).toEqual(start);
    expect(capture).not.toHaveBeenCalled();
  });
});

describe("a plain click stays a click (F33)", () => {
  test("the pointer is captured only after the movement threshold", async () => {
    const { viewport, q } = await mount();
    await act(async () => {
      press(q("[data-var]"));
      move(viewport, 2, 1);
    });
    expect(capture).not.toHaveBeenCalled();
    await act(async () => move(viewport, 30, 0));
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(1);
    await act(async () => release(viewport));
  });

  test("a press and release on a variable, with a small tremor, selects it and a second one deselects it", async () => {
    const { q } = await mount();
    const v = q("[data-var]");
    const click = async (): Promise<void> =>
      act(async () => {
        press(v);
        move(v, 2, 1);
        release(v);
        fireEvent.click(v);
      });
    await click();
    expect(useApp.getState().selected).toEqual({ fid: 1, name: "a" });
    await click();
    expect(useApp.getState().selected).toBeNull();
  });

  test("a press on a card does not clear the selected variable, a press on the background does", async () => {
    const { viewport, q } = await mount();
    await act(async () => fireEvent.click(q("[data-var]")));
    expect(useApp.getState().selected).not.toBeNull();
    await act(async () => {
      press(q("[data-oid]"));
      release(q("[data-oid]"));
    });
    expect(useApp.getState().selected).not.toBeNull();
    await act(async () => {
      press(viewport);
      release(viewport);
    });
    expect(useApp.getState().selected).toBeNull();
  });
});

describe("a pan leaves no selection (Q7)", () => {
  test("selectstart is cancelled from the press to the release, on the background and on a card", async () => {
    const { viewport, q } = await mount();
    for (const from of [viewport, q("[data-oid]"), q(".viz-frame"), q("[data-var]")]) {
      expect(selectStart(from)).toBe(true);
      await act(async () => press(from));
      expect(selectStart(from)).toBe(false);
      await act(async () => release(from));
      expect(selectStart(from)).toBe(true);
    }
  });

  test("selectstart is not cancelled in a button or a popover", async () => {
    const { viewport } = await mount();
    const popover = viewport.appendChild(document.createElement("aside"));
    popover.className = "popover";
    const button = screen.getByRole("button", { name: "Zoom in" });
    for (const on of [popover, button]) {
      await act(async () => press(on));
      expect(selectStart(on)).toBe(true);
      await act(async () => release(on));
    }
  });

  test("a press drops the text selected before it (a press on selected text would drag the text)", async () => {
    const { viewport, q } = await mount();
    const range = document.createRange();
    range.selectNodeContents(q("[data-oid]"));
    window.getSelection()?.addRange(range);
    expect(window.getSelection()?.rangeCount).toBe(1);
    await act(async () => press(viewport));
    expect(window.getSelection()?.rangeCount).toBe(0);
    await act(async () => release(viewport));
  });

  test("a Shift press keeps the selection", async () => {
    const { q } = await mount();
    const range = document.createRange();
    range.selectNodeContents(q("[data-oid]"));
    window.getSelection()?.addRange(range);
    await act(async () => press(q("[data-oid]"), { shiftKey: true }));
    expect(window.getSelection()?.rangeCount).toBe(1);
    await act(async () => release(q("[data-oid]")));
  });
});

describe("the press keeps its default (the focus leaves the editor, a menu on the document closes)", () => {
  test("pointerdown and mousedown are not cancelled, on the background and on a card", async () => {
    const { viewport, q } = await mount();
    for (const from of [viewport, q("[data-oid]")]) {
      let ok = true;
      await act(async () => {
        ok = fireEvent.pointerDown(from, { button: 0, clientX: 10, clientY: 10, ...MOUSE }) && fireEvent.mouseDown(from, { button: 0 });
      });
      expect(ok).toBe(true);
      await act(async () => release(from));
    }
  });
});

describe("a pan ends", () => {
  test.each(["pointerCancel", "lostPointerCapture"] as const)("after %s a move does not pan", async (end) => {
    const { viewport, world } = await mount();
    const start = world();
    await act(async () => {
      press(viewport);
      fireEvent[end](viewport, { pointerId: 1 });
      move(viewport, 200, 150);
    });
    expect(world()).toEqual(start);
  });

  test("a press released outside the viewport (no capture yet) does not start a pan on the next move", async () => {
    const { viewport, world } = await mount();
    const start = world();
    await act(async () => {
      press(viewport);
      move(viewport, 1, 1);
      release(document.body); // the button went up where the viewport saw nothing
      move(viewport, 100, 100);
    });
    expect(world()).toEqual(start);
  });

  test("a fast move that leaves the viewport before the threshold is seen still pans", async () => {
    const { viewport, world } = await mount();
    const start = world();
    await act(async () => {
      press(viewport);
      move(document.body, -160, 0);
      release(document.body);
    });
    expect(world()).toEqual({ x: start.x - 160, y: start.y });
  });

  test("the capture moving to the viewport (lostpointercapture on the old target) does not end the pan", async () => {
    // A touch pointer is captured by the element under the finger: setPointerCapture on the viewport makes it lose that capture.
    const { viewport, q, world } = await mount();
    const start = world();
    const card = q("[data-oid]");
    await act(async () => {
      press(card, { pointerType: "touch" });
      move(viewport, 30, 0, { pointerType: "touch" });
      fireEvent.lostPointerCapture(card, { pointerId: 1 });
      move(viewport, 100, 0, { pointerType: "touch" });
    });
    expect(world()).toEqual({ x: start.x + 100, y: start.y });
    await act(async () => release(viewport));
  });

  test("the pointerup of another pointer does not end the pan", async () => {
    const { viewport, world } = await mount();
    const start = world();
    await act(async () => {
      press(viewport);
      move(viewport, 30, 0);
      fireEvent.pointerUp(viewport, { pointerId: 2, pointerType: "mouse" });
      move(viewport, 60, 0);
    });
    expect(world()).toEqual({ x: start.x + 60, y: start.y });
    await act(async () => release(viewport));
  });

  test("another pointer does not move the view", async () => {
    const { viewport, world } = await mount();
    const start = world();
    await act(async () => {
      press(viewport);
      move(viewport, 100, 100, { pointerId: 2 });
    });
    expect(world()).toEqual(start);
    await act(async () => release(viewport));
  });

  test("a stale press does not cancel the selection in a later press that the pan ignores", async () => {
    const { viewport } = await mount();
    const popover = viewport.appendChild(document.createElement("aside"));
    popover.className = "popover";
    await act(async () => press(viewport)); // its release never came
    await act(async () => press(popover));
    expect(selectStart(popover)).toBe(true);
  });
});

describe("the viewport never scrolls (focus reveal moves the camera)", () => {
  test("the viewport clips, and a scroll of it is undone", async () => {
    const { viewport } = await mount();
    expect(viewport.style.overflow).toBe("clip");
    viewport.scrollTop = 40;
    viewport.scrollLeft = 70;
    await act(async () => void fireEvent.scroll(viewport));
    expect([viewport.scrollTop, viewport.scrollLeft]).toEqual([0, 0]);
  });

  const rects = (from: Element, to: { left: number; top: number; width: number; height: number }) =>
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const r = this === from ? to : { left: 0, top: 0, width: 600, height: 400 };
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => ({}) } as DOMRect;
    });

  test.each([
    ["the right edge", { left: 700, top: 100, width: 40, height: 20 }, { x: -(740 - 584), y: 0 }],
    ["the left edge", { left: -90, top: 100, width: 40, height: 20 }, { x: 16 + 90, y: 0 }],
    ["the bottom edge", { left: 100, top: 500, width: 40, height: 20 }, { x: 0, y: -(520 - 384) }],
    ["the top edge", { left: 100, top: -50, width: 40, height: 20 }, { x: 0, y: 16 + 50 }],
    ["no edge (it is in view)", { left: 100, top: 100, width: 40, height: 20 }, { x: 0, y: 0 }],
  ])("a focused control at %s: the camera moves to bring it in", async (_edge, rect, delta) => {
    const { viewport, q, world } = await mount();
    const start = world();
    const button = q("[data-oid]").appendChild(document.createElement("button"));
    const spy = rects(button, rect);
    viewport.scrollLeft = 30; // what the browser did to reveal it
    await act(async () => void button.focus());
    spy.mockRestore();
    expect(world()).toEqual({ x: start.x + delta.x, y: start.y + delta.y });
    expect([viewport.scrollTop, viewport.scrollLeft]).toEqual([0, 0]);
  });

  test("the focus that a press gives a control does not move the camera, a keyboard focus after the release does", async () => {
    const { q, world } = await mount();
    const start = world();
    const button = q("[data-oid]").appendChild(document.createElement("button"));
    const spy = rects(button, { left: 590, top: 100, width: 40, height: 20 }); // cut by the right edge
    await act(async () => {
      press(button); // the press focuses the button, then the click would land where the pointer is
      button.focus();
    });
    expect(world()).toEqual(start);
    await act(async () => {
      release(button);
      button.blur();
      button.focus();
    });
    spy.mockRestore();
    expect(world()).toEqual({ x: start.x - (630 - 584), y: start.y });
  });

  test("a focus on a control outside the world (the toolbar) does not move the camera", async () => {
    const { viewport, world } = await mount();
    const start = world();
    const button = screen.getByRole("button", { name: "Zoom in" });
    const spy = rects(button, { left: 900, top: 900, width: 20, height: 20 });
    await act(async () => void button.focus());
    spy.mockRestore();
    expect(world()).toEqual(start);
    expect(viewport.scrollLeft).toBe(0);
  });
});
