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
import { exportWorld, renderPng, renderSvg } from "./export";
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

// jsdom has no layout: a range has no client rects (a browser gives one per line of text), and none means "not one line".
const lines = { current: [] as { top: number }[] };
beforeAll(() => {
  (Range.prototype as unknown as { getClientRects: () => { top: number }[] }).getClientRects = () => lines.current;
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

  test("during playback the file is named after the step that is rendered, and playback stops", async () => {
    // A playback that moves one step every 10 ms while `playing` is set, as the controller does.
    const timer = setInterval(() => {
      const { playing, snap } = useApp.getState();
      if (playing && snap) useApp.setState({ snap: { ...snap, meta: { ...snap.meta, idx: snap.meta.idx + 1 } } as Snapshot, cur: snap.meta.idx + 1 });
    }, 10);
    try {
      vi.mocked(save).mockImplementation(() => new Promise((r) => setTimeout(() => r("/h/a.svg"), 80))); // the dialog is open for a while
      let rendered = -1;
      vi.mocked(toSvg).mockImplementationOnce(async () => {
        rendered = useApp.getState().snap?.meta.idx ?? -1;
        return "data:image/svg+xml;charset=utf-8,<svg/>";
      });
      show();
      useApp.setState({ playing: true });
      click("SVG");
      await vi.waitFor(() => expect(writeTextFile).toHaveBeenCalledTimes(1));
      const name = (vi.mocked(save).mock.calls[0]?.[0] as { defaultPath: string }).defaultPath;
      expect(name).toBe(`prog.py-step-${rendered + 1}.svg`);
      expect(useApp.getState().playing).toBe(false);
    } finally {
      clearInterval(timer);
    }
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

describe("a frame that never comes (EX6)", () => {
  test("the export goes on after about a second, and the view comes back", async () => {
    const s = { meta: { idx: 0 }, state } as unknown as Snapshot;
    useApp.setState({ snap: s, prev: null, run: { id: 1, files: [] } as never, cur: 0 });
    const { container } = render(<Viz />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    const before = cards(container);
    const frames = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0); // a hidden window never calls back
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); // the wait of about a second is not real
    try {
      const hung = new Promise<string>((r) => setTimeout(() => r("still waiting"), 2500));
      const outcome = exporting(async (world) => `rendered ${cards(world)}`).then(
        (r) => r,
        (e: Error) => e.message,
      );
      await act(async () => {}); // React renders every card of the export mode
      await vi.advanceTimersByTimeAsync(2500);
      expect(await Promise.race([outcome, hung])).toBe(`rendered ${SIZE}`);
    } finally {
      vi.useRealTimers();
      frames.mockRestore();
    }
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(cards(container)).toBe(before);
  });
});

describe("the fonts of the export (EX5)", () => {
  const WOFF2 = "data:font/woff2;base64,AAAA";
  const face = (src: string): string => `@font-face { font-family: "Face"; font-weight: 400; font-style: normal; src: url(${src}) format("woff2"); }`;
  let style: HTMLStyleElement;
  let world: HTMLElement;

  /** What `fetch` answers: jsdom has its own `Blob`, which a `Response` of Node does not give. */
  const reply = (status: number, body: string) => ({ ok: status >= 200 && status < 300, status, blob: async () => new Blob([body]) });

  /** The `fontEmbedCSS` that the last call of `renderSvg` gave to html-to-image. */
  const embedded = (): string => (vi.mocked(toSvg).mock.calls.at(-1)?.[1] as { fontEmbedCSS: string }).fontEmbedCSS;

  function useFaces(...rules: string[]): void {
    style.textContent = `div { font-family: Face; font-weight: 400; font-style: normal; } ${rules.join("\n")}`;
  }

  beforeAll(() => {
    HTMLImageElement.prototype.decode = async () => undefined;
    HTMLCanvasElement.prototype.toBlob = function (callback: BlobCallback) {
      callback(new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" }));
    };
  });
  beforeEach(() => {
    style = document.head.appendChild(document.createElement("style"));
    world = document.body.appendChild(document.createElement("div"));
    world.textContent = "point";
    vi.mocked(toSvg).mockClear();
  });
  afterEach(() => {
    style.remove();
    world.remove();
    vi.unstubAllGlobals();
  });

  test("a failed font fetch makes renderPng reject with errors.exportFailed", async () => {
    useFaces(face("/fonts/a.woff2"));
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(renderPng(world)).rejects.toThrow("errors.exportFailed");
  });

  test("a font that answers 404 is not embedded", async () => {
    useFaces(face("/fonts/a.woff2"));
    const fetchMock = vi.fn(async () => reply(404, "not found"));
    vi.stubGlobal("fetch", fetchMock);
    await renderSvg(world);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(embedded()).toBe("");
  });

  test("a font that answers 200 is embedded as a data URL", async () => {
    useFaces(face("/fonts/a.woff2"));
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, "font")));
    await renderSvg(world);
    expect(embedded()).toContain('src:url(data:');
  });

  test("a face that the bundler inlined as data:font/woff2 stays in the CSS and is not fetched", async () => {
    useFaces(face(WOFF2));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await renderSvg(world);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(embedded()).toContain(`src:url(${WOFF2}) format("woff2")`);
  });

  describe("a text that is one line live stays one line in the clone, a longer one is not cut", () => {
    /** The inline `white-space` and `overflow-x` that the text element has while html-to-image reads the page, and after. */
    async function whileCloning(rects: { top: number }[], whiteSpace: string, clamp = ""): Promise<{ during: string; after: string }> {
      style.textContent = `div { white-space: ${whiteSpace}; }`;
      const text = world.appendChild(document.createElement("span"));
      text.textContent = "moved(self, dx)";
      lines.current = rects;
      text.style.overflowX = "hidden"; // a value that clamps its lines
      if (clamp !== "") text.style.setProperty("-webkit-line-clamp", clamp);
      let during = "";
      vi.mocked(toSvg).mockImplementationOnce(async () => {
        during = `${text.style.getPropertyValue("white-space")} ${text.style.getPropertyValue("overflow-x")}`;
        return "data:image/svg+xml;charset=utf-8,<svg/>";
      });
      await renderSvg(world);
      return { during, after: `${text.style.getPropertyValue("white-space")} ${text.style.getPropertyValue("overflow-x")}` };
    }
    afterEach(() => {
      lines.current = [];
    });

    test("a wrapping text of one line gets nowrap and a visible overflow, and the page gets its style back", async () => {
      expect(await whileCloning([{ top: 10 }, { top: 10.2 }], "normal")).toEqual({ during: "nowrap visible", after: " hidden" });
    });

    test("pre-wrap of one line gets pre and a visible overflow", async () => {
      expect(await whileCloning([{ top: 10 }], "pre-wrap")).toEqual({ during: "pre visible", after: " hidden" });
    });

    test("a text of two lines keeps wrapping, but its box no longer hides the overflow: a third line shows", async () => {
      expect(await whileCloning([{ top: 10 }, { top: 28 }], "normal")).toEqual({ during: " visible", after: " hidden" });
    });

    test("a text with more lines than its clamp keeps its overflow: the lines past the clamp stay hidden", async () => {
      const five = [{ top: 10 }, { top: 28 }, { top: 46 }, { top: 64 }, { top: 82 }];
      expect(await whileCloning(five, "pre-wrap", "4")).toEqual({ during: " hidden", after: " hidden" });
      expect(await whileCloning(five.slice(0, 4), "pre-wrap", "4")).toEqual({ during: " visible", after: " hidden" });
    });
  });

  test("a style sheet that cannot be read does not stop the export", async () => {
    useFaces(face(WOFF2));
    const sheets = [...document.styleSheets];
    const blocked = { get cssRules(): CSSRuleList { throw new DOMException("blocked", "SecurityError"); } };
    vi.spyOn(document, "styleSheets", "get").mockReturnValue([blocked, ...sheets] as unknown as StyleSheetList);
    await renderSvg(world);
    expect(embedded()).toContain(WOFF2);
    vi.restoreAllMocks();
  });
});
