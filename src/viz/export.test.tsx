import { act, fireEvent, render, screen } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import type { Snapshot } from "@/trace/reconstruct";
import type { HeapObject, State } from "@/trace/types";
import { toSvg } from "html-to-image";
import { exportWorld, renderSvg } from "./export";
import { Viz } from "./Viz";

// html-to-image needs a browser (fonts, images, layout): it answers with a fixed SVG here, as the data URL it returns.
vi.mock("html-to-image", () => ({ toSvg: vi.fn(async () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"></svg>')}`) }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(), writeFile: vi.fn(), writeTextFile: vi.fn() }));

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

const SIZE = 40;
const list = (n: number): HeapObject => ({ k: "list", items: Array.from({ length: n }, (_, k) => ({ v: k })), len: n });
// 40 variables, each a list of 20 items of its own (wide and tall: a few of them per row)
const state: State = {
  frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: Object.fromEntries(Array.from({ length: SIZE }, (_, i) => [`v${i}`, { r: i + 1 }])) }],
  heap: Object.fromEntries(Array.from({ length: SIZE }, (_, i) => [String(i + 1), list(20)])),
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

describe("the PNG and SVG buttons (F39)", () => {
  const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
  const small: State = { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }], heap: { "1": list(3) } };

  beforeAll(() => {
    // jsdom decodes no image and encodes no canvas: the canvas gives a PNG signature
    HTMLImageElement.prototype.decode = async () => undefined;
    HTMLCanvasElement.prototype.toBlob = function (callback: BlobCallback) {
      callback(new Blob([PNG], { type: "image/png" }));
    };
  });
  afterEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false; // the export waits for real frames
    useApp.setState({ tabs: [{ id: "t1", path: "/h/prog.py", name: "prog.py", text: "", dirty: false, rev: 0, disk: "" }], activeId: "t1" });
  });

  function show(withSnapshot = true): void {
    if (withSnapshot) useApp.setState({ snap: { meta: { idx: 2 }, state: small } as unknown as Snapshot, prev: null, run: { id: 1, files: [] } as never, cur: 2 });
    render(<Viz />);
  }
  const click = (name: string): void => void fireEvent.click(screen.getByRole("button", { name }));

  test("both are disabled without a snapshot", () => {
    show(false);
    expect(screen.getByRole("button", { name: "PNG" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "SVG" })).toBeDisabled();
  });

  test("SVG asks for a path named after the tab and the step, and writes the text there", async () => {
    vi.mocked(save).mockResolvedValue("/h/a.svg");
    show();
    click("SVG");
    await vi.waitFor(() => expect(writeTextFile).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({ defaultPath: "prog.py-step-3.svg", filters: [{ name: "SVG", extensions: ["svg"] }] });
    const [path, text] = vi.mocked(writeTextFile).mock.calls[0] as [string, string];
    expect(path).toBe("/h/a.svg");
    expect(text.startsWith("<svg")).toBe(true);
    expect(writeFile).not.toHaveBeenCalled();
  });

  test("PNG writes the bytes of a PNG", async () => {
    vi.mocked(save).mockResolvedValue("/h/a.png");
    show();
    click("PNG");
    await vi.waitFor(() => expect(writeFile).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({ defaultPath: "prog.py-step-3.png", filters: [{ name: "PNG", extensions: ["png"] }] });
    const [path, bytes] = vi.mocked(writeFile).mock.calls[0] as [string, Uint8Array];
    expect(path).toBe("/h/a.png");
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(writeTextFile).not.toHaveBeenCalled();
  });

  test("a cancelled dialog writes nothing and reports nothing", async () => {
    vi.mocked(save).mockResolvedValue(null);
    show();
    click("SVG");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(writeTextFile).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(useApp.getState().error).toBeNull();
    expect(screen.getByRole("button", { name: "SVG" })).toBeEnabled();
  });

  test("a failed write goes to the error banner and the buttons work again", async () => {
    vi.mocked(save).mockResolvedValue("/h/a.svg");
    vi.mocked(writeTextFile).mockRejectedValue(new Error("disk full"));
    show();
    click("SVG");
    await vi.waitFor(() => expect(useApp.getState().error).toBe("disk full"));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "SVG" })).toBeEnabled());
  });

  test("both buttons are busy while the file is made", async () => {
    let release: (path: string) => void = () => undefined;
    vi.mocked(save).mockReturnValue(new Promise((r) => (release = r)));
    show();
    click("PNG");
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "SVG" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Exporting..." })).toBeDisabled();
    release("/h/a.png");
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "PNG" })).toBeEnabled());
  });
});

describe("the exported SVG in WebKit (EX7)", () => {
  const soft = "box-shadow: oklch(0.2 0.02 260 / 0.06) 0px 1px 2px 0px";
  const ring = "box-shadow: oklch(0.5 0.1 260) 0px 0px 0px 2px";

  test("blurred shadows are dropped, an outline stays, and a rectangle of the background paints the margin", async () => {
    const html = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject><div style="${soft}; color: red"></div><div style="${ring}"></div><div style="box-shadow: none"></div></foreignObject></svg>`;
    vi.mocked(toSvg).mockResolvedValueOnce(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(html)}`);
    const world = document.createElement("div");
    world.style.setProperty("--background", "#f5f6f8");
    document.body.append(world);
    const svg = await renderSvg(world);
    world.remove();
    expect(svg).not.toContain(soft);
    expect(svg).toContain(`style="box-shadow: none; color: red"`);
    expect(svg).toContain(ring);
    expect(svg).toMatch(/^<svg [^>]*><rect width="100%" height="100%" fill="#f5f6f8"\/><foreignObject>/);
  });
});
