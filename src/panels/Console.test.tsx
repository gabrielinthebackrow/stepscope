import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { discardTrace, goTo, run } from "@/controller";
import { holdReplies, resetApp, startFixtureRun } from "@/test-support";
import { useApp } from "@/store";
import { command, startRun } from "@/trace/client";
import type { OutputChunk } from "@/trace/types";
import { Console, WINDOW } from "./Console";

beforeEach(() => resetApp());

// jsdom has no layout: give the scroll area a 400px viewport and a 5000px content.
const saved = {
  clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight"),
  scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight"),
};
beforeAll(() => {
  Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => 400 });
  Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: (): number => 5000 });
});
afterAll(() => {
  if (saved.scrollHeight) Object.defineProperty(Element.prototype, "scrollHeight", saved.scrollHeight);
  if (saved.clientHeight) Object.defineProperty(Element.prototype, "clientHeight", saved.clientHeight);
});

const lines = (c: HTMLElement): HTMLElement[] => [...c.querySelectorAll<HTMLElement>("[data-line]")];
const texts = (c: HTMLElement): string[] => lines(c).map((l) => l.textContent ?? "");
const settle = (): Promise<void> => act(async () => void (await vi.waitFor(() => undefined)));

/** Answers get_output from a stream of chunks (a count query has limit 1). */
function serve(total: number, chunk: (i: number) => OutputChunk): void {
  vi.mocked(command).mockImplementation((async (cmd: string, args: { offset: number; limit: number; upto: number }) => {
    if (cmd !== "get_output") return null;
    const all = Math.min(total, args.upto >= 0 ? total : 0);
    const n = Math.max(0, Math.min(args.limit, all - args.offset));
    return { total: all, chunks: Array.from({ length: n }, (_, i) => chunk(args.offset + i)) };
  }) as never);
}

describe("console (F36)", () => {
  test("shows what the program wrote before the current step: chunks with step < cur", async () => {
    const b = await startFixtureRun("exception");
    const { container } = render(<Console />);
    await settle();
    expect(lines(container)).toHaveLength(0);
    expect(container.textContent).toContain("The program output appears here.");

    // The chunk of step 11 is written after step 11: it is not there yet at step 11
    await act(() => goTo(11));
    await settle();
    expect(lines(container)).toHaveLength(0);
    expect(b.log.filter((l) => l.cmd === "get_output").every((l) => (l.args.upto as number) < 11)).toBe(true);

    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["caught list index out of range"]));
    const sent = b.log.filter((l) => l.cmd === "get_output" && l.args.upto === 11).map((l) => l.args);
    expect(sent).toEqual([
      { runId: 1, upto: 11, offset: 0, limit: 1 },
      { runId: 1, upto: 11, offset: 0, limit: 200 },
    ]);

    await act(() => goTo(10));
    await vi.waitFor(() => expect(lines(container)).toHaveLength(0));
  });

  test("the output of the line just executed (step cur - 1) is highlighted, and only that", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    const lit = (): boolean => (container.querySelector("[data-step]")?.className ?? "").includes("bg-accent-soft");
    await act(() => goTo(12));
    await vi.waitFor(() => expect(lines(container)).toHaveLength(1));
    expect(lit()).toBe(true);
    await act(() => goTo(13));
    await vi.waitFor(() => expect(lit()).toBe(false));
    await act(() => goTo(11));
    await vi.waitFor(() => expect(lines(container)).toHaveLength(0));
    await act(() => goTo(12));
    await vi.waitFor(() => expect(lit()).toBe(true));
  });

  test("the last step of a finished run also shows the chunks tagged with it (the traceback), highlighted", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(18));
    await vi.waitFor(() => expect(lines(container)).toHaveLength(1));
    await act(() => goTo(19));
    await vi.waitFor(() => expect(container.textContent).toContain("Traceback"));
    const spans = [...container.querySelectorAll<HTMLElement>("[data-step]")];
    const out = spans[0];
    const err = spans.find((x) => x.textContent?.includes("Traceback"));
    expect(out?.className).not.toContain("bg-accent-soft");
    expect(err?.className).toContain("bg-accent-soft");
    expect(err?.className).toContain("text-danger");
  });

  test("a live run does not show the chunks of its last readable step", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 20 });
    const { container } = render(<Console />);
    await act(() => goTo(19));
    await settle();
    expect(b.log.findLast((l) => l.cmd === "get_output")?.args).toMatchObject({ upto: 18 });
    expect(lines(container)).toHaveLength(1);
  });

  test("stderr that is not an exception is not red", async () => {
    await startFixtureRun("exception");
    // The run has no exception row at the step of that stderr text.
    const impl = vi.mocked(command).getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: unknown) => (cmd === "get_exceptions_at" ? Promise.resolve([]) : impl(cmd, args))) as never);
    const { container } = render(<Console />);
    await act(() => goTo(19));
    await vi.waitFor(() => expect(container.textContent).toContain("Traceback"));
    const err = (): HTMLElement | undefined => [...container.querySelectorAll<HTMLElement>("[data-step]")].find((x) => x.textContent?.includes("Traceback"));
    await vi.waitFor(() => expect(err()?.className).not.toContain("text-danger"));
    expect(err()?.className).toContain("italic");
  });

  test("stderr whose state is not known yet is neither muted italic nor red, then settles once get_exceptions_at answers", async () => {
    await startFixtureRun("exception");
    const reply = holdReplies((cmd) => cmd === "get_exceptions_at");
    const { container } = render(<Console />);
    await act(() => goTo(19));
    await vi.waitFor(() => expect(container.textContent).toContain("Traceback"));
    const err = (): HTMLElement | undefined => [...container.querySelectorAll<HTMLElement>("[data-step]")].find((x) => x.textContent?.includes("Traceback"));
    await vi.waitFor(() => expect(vi.mocked(command).mock.calls.some((c) => c[0] === "get_exceptions_at")).toBe(true));
    expect(err()?.className).not.toContain("text-muted");
    expect(err()?.className).not.toContain("italic");
    expect(err()?.className).not.toContain("text-danger");
    await act(async () => reply.release());
    await vi.waitFor(() => expect(err()?.className).toContain("text-danger"));
  });

  test("a window with no stderr never asks get_exceptions_at", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["caught list index out of range"]));
    await settle();
    expect(vi.mocked(command).mock.calls.filter((c) => c[0] === "get_exceptions_at")).toEqual([]);
  });

  test("the raw tracer output section appears only when there is some", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(lines(container)).toHaveLength(1));
    expect(container.textContent).not.toContain("Tracer output");
    await act(async () => useApp.setState((s) => ({ run: s.run && { ...s.run, raw: "tracer says hi" } })));
    expect(container.textContent).toContain("Tracer output");
    expect(container.querySelector("pre")?.textContent).toBe("tracer says hi");
  });
});

describe("lines follow newline characters, not chunks (review frontend#11)", () => {
  test("print('A', end='') then print('B') shows AB on one line", async () => {
    await startFixtureRun("exception");
    serve(2, (i) => (i === 0 ? { step: 5, stream: 1, text: "A" } : { step: 6, stream: 1, text: "B\n" }));
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["AB"]));
    // the spans keep their step: only the last executed line's text is highlighted
    const spans = [...container.querySelectorAll<HTMLElement>("[data-step]")];
    expect(spans.map((x) => x.dataset.step)).toEqual(["5", "6"]);
    expect(spans.map((x) => x.className.includes("bg-accent-soft"))).toEqual([false, false]);
  });

  test("a line that continues on the next page is joined, and the next line starts after its newline", async () => {
    await startFixtureRun("exception");
    // 201 chunks: the first 200 have no newline, the last one ends the line
    serve(201, (i) => ({ step: 1, stream: 1, text: i < 200 ? "x" : "end\nnext\n" }));
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["x".repeat(200) + "end", "next"]));
  });

  test("a window that opens inside a line that began many pages before shows the whole line (review frontend#11)", async () => {
    await startFixtureRun("exception");
    // 1,000 chunks of 'x' without a newline, then the newline: five pages
    serve(1001, (i) => ({ step: 1, stream: 1, text: i < 1000 ? "x" : "\n" }));
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["x".repeat(1000)]));
  });

  test("the carried line is whole when the window is far from where the line began", async () => {
    await startFixtureRun("exception");
    const pagesBefore = WINDOW + 3;
    const n = pagesBefore * 200 + 50; // a line of n chunks, ended by the last chunk
    serve(n + 1, (i) => ({ step: 1, stream: 1, text: i < n ? "x" : "\n" }));
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["x".repeat(n)]));
  });

  test("a page that has not arrived is a loading gap: the text around it is not joined (review console)", async () => {
    await startFixtureRun("exception");
    serve(401, (i) => ({ step: 1, stream: 1, text: i === 400 ? "tail\n" : "x" }));
    const hold = holdReplies((cmd, a) => cmd === "get_output" && a.offset === 200 && a.limit === 200);
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(hold.held).toHaveLength(1));
    await settle();
    expect(texts(container).some((l) => l.includes("xtail"))).toBe(false);
    expect(texts(container)).toContain("tail");
    expect(container.querySelectorAll("[data-gap]")).toHaveLength(1);
    await act(async () => hold.release());
    await vi.waitFor(() => expect(texts(container)).toEqual(["x".repeat(400) + "tail"]));
    expect(container.querySelector("[data-gap]")).toBeNull();
  });

  test.each([
    { edge: "first", offset: 0 },
    { edge: "last", offset: 400 },
  ])("the $edge page of the window that has not arrived is a loading gap", async ({ edge, offset }) => {
    await startFixtureRun("exception");
    serve(401, (i) => ({ step: 1, stream: 1, text: i === 400 ? "tail\n" : "x" }));
    const hold = holdReplies((cmd, a) => cmd === "get_output" && a.offset === offset && a.limit === 200);
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(hold.held).toHaveLength(1));
    await settle();
    const rows = [...(container.firstElementChild?.children ?? [])];
    const gap = edge === "first" ? rows[0] : rows.at(-1);
    expect(gap?.hasAttribute("data-gap")).toBe(true);
    expect(gap?.textContent).toBe("Loading output...");
    await act(async () => hold.release());
    await vi.waitFor(() => expect(texts(container)).toEqual(["x".repeat(400) + "tail"]));
    expect(container.querySelector("[data-gap]")).toBeNull();
  });

  test("stdout and stderr text in one line keep their own style", async () => {
    await startFixtureRun("exception");
    serve(2, (i) => (i === 0 ? { step: 3, stream: 1, text: "out " } : { step: 4, stream: 2, text: "err\n" }));
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["out err"]));
    const [out, err] = [...container.querySelectorAll<HTMLElement>("[data-step]")];
    expect(out?.className).not.toContain("italic");
    expect(err?.className).toContain("italic");
  });
});

describe("a very long output (review frontend#12)", () => {
  const total = 2_000_004; // 400,000 px at 20px a line... the real console ran into the 33 million px limit
  const text = (i: number): OutputChunk => ({ step: 1, stream: 1, text: `line ${i}\n` });

  test("the end is reachable: a bounded window shows the last lines, with no tall element", async () => {
    await startFixtureRun("exception");
    serve(total, text);
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container).at(-1)).toBe(`line ${total - 1}`));
    const calls = vi.mocked(command).mock.calls.filter((c) => c[0] === "get_output").map((c) => c[1] as { offset: number; limit: number });
    expect(calls[0]).toMatchObject({ offset: 0, limit: 1 });
    expect(calls.every((c) => c.limit <= 200)).toBe(true);
    expect(calls.length).toBeLessThan(WINDOW + 8);
    expect(lines(container).length).toBeLessThanOrEqual(WINDOW * 200);
    // no element is sized by the number of chunks
    const heights = [...container.querySelectorAll<HTMLElement>("*")].map((el) => Number.parseFloat(el.style.height || "0"));
    expect(Math.max(...heights)).toBeLessThan(100_000);
    expect(container.textContent).not.toContain("line 0\n");
  });

  test("scrolling to the top slides the window to the earlier pages, which stay bounded", async () => {
    await startFixtureRun("exception");
    serve(total, text);
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container).at(-1)).toBe(`line ${total - 1}`));
    const el = container.querySelector<HTMLElement>("[data-testid=console]") as HTMLElement;
    const firstShown = Number(texts(container)[0]?.slice(5));
    const pages = Math.ceil(total / 200); // 10,001: the last page holds 4 chunks
    expect(firstShown).toBe((pages - WINDOW) * 200);
    Object.defineProperty(el, "scrollTop", { configurable: true, writable: true, value: 0 });
    await act(async () => void el.dispatchEvent(new Event("scroll")));
    await vi.waitFor(() => expect(Number(texts(container)[0]?.slice(5))).toBe((pages - WINDOW - 1) * 200));
    expect(lines(container).length).toBeLessThanOrEqual(WINDOW * 200);
    expect(texts(container).at(-1)).toBe(`line ${(pages - 1) * 200 - 1}`);
    // and back down
    Object.defineProperty(el, "scrollTop", { configurable: true, writable: true, value: 5000 - 400 });
    await act(async () => void el.dispatchEvent(new Event("scroll")));
    await vi.waitFor(() => expect(texts(container).at(-1)).toBe(`line ${total - 1}`));
  });

  test("the page cache has a byte budget: pages far from the window are dropped", async () => {
    await startFixtureRun("exception");
    // a step n has n * 5,000 chunks of 200 characters: every step is a window far from the last one. Each chunk is a
    // line, so no line carries back into the pages before the window (that only made the test slow, not stricter).
    const big = `${"x".repeat(199)}\n`;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { offset: number; limit: number; upto: number }) => {
      if (cmd !== "get_output") return null;
      const all = (args.upto + 1) * WINDOW * 200;
      const n = Math.max(0, Math.min(args.limit, all - args.offset));
      return { total: all, chunks: Array.from({ length: n }, () => ({ step: 1, stream: 1, text: big })) };
    }) as never);
    const { container } = render(<Console />);
    const pageCalls = (): number => vi.mocked(command).mock.calls.filter((c) => c[0] === "get_output" && (c[1] as { limit: number }).limit === 200).length;
    for (let n = 2; n <= 7; n++) {
      await act(() => goTo(n));
      await vi.waitFor(() => expect(container.querySelectorAll("[data-line]").length).toBeGreaterThan(0));
      await settle();
    }
    // the window of the step just visited is still cached, the first one was dropped long ago
    let mark = pageCalls();
    await act(() => goTo(7));
    await settle();
    expect(pageCalls()).toBe(mark);
    mark = pageCalls();
    await act(() => goTo(2));
    await settle();
    expect(pageCalls()).toBeGreaterThan(mark);
    expect(container.querySelectorAll("[data-line]").length).toBeGreaterThan(0);
    expect(useApp.getState().error).toBeNull();
    // About 4 s alone and 11 s with three suites at once on the VPS: the timeout leaves room for the lanes' load.
  }, 60_000);
});

/**
 * jsdom has no scrolling: `scrollTop` keeps what is written to it, and rows are 20 px lines from the top of the
 * content, in a 400 px scroller at the top of the page. `sets` records every write.
 */
function fakeScroll(): { sets: number[]; restore: () => void } {
  const top = new WeakMap<Element, number>();
  const sets: number[] = [];
  const realTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  const realRect = Element.prototype.getBoundingClientRect;
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: Element): number {
      return top.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      top.set(this, v);
      sets.push(v);
    },
  });
  const box = (t: number, h: number): DOMRect => ({ top: t, bottom: t + h, left: 0, right: 100, x: 0, y: t, width: 100, height: h, toJSON: () => ({}) });
  Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
    if (this.getAttribute("data-testid") === "console") return box(0, 400);
    const scroller = this.closest("[data-testid=console]");
    if (scroller && this.hasAttribute("data-line")) {
      // one chunk is one line in these tests, and its key starts with the chunk index: no scan over the rows
      const index = Number.parseInt(this.getAttribute("data-line") ?? "0", 10) - Number.parseInt(scroller.querySelector("[data-line]")?.getAttribute("data-line") ?? "0", 10);
      return box(index * 20 - (top.get(scroller) ?? 0), 20);
    }
    return realRect.call(this);
  };
  return {
    sets,
    restore: () => {
      if (realTop) Object.defineProperty(Element.prototype, "scrollTop", realTop);
      Element.prototype.getBoundingClientRect = realRect;
    },
  };
}

describe("scrolling follows the output and holds its place (review frontend#12)", () => {
  const total = 2_000_004;
  const text = (i: number): OutputChunk => ({ step: 1, stream: 1, text: `line ${i}\n` });

  test("after the last page is drawn the scroller is put at its end, so the last lines are the ones in view", async () => {
    await startFixtureRun("exception");
    serve(total, text);
    const scroll = fakeScroll();
    try {
      const { container } = render(<Console />);
      await act(() => goTo(12));
      await vi.waitFor(() => expect(texts(container).at(-1)).toBe(`line ${total - 1}`));
      expect(scroll.sets.at(-1)).toBe(5000); // scrollHeight
    } finally {
      scroll.restore();
    }
  });

  test("a step reached while the tab is hidden is followed when the tab is shown, a hide and show at one step keeps the scroll", async () => {
    await startFixtureRun("exception");
    serve(total, text);
    const scroll = fakeScroll();
    try {
      const { container } = render(<Console />);
      await act(() => goTo(12));
      await vi.waitFor(() => expect(texts(container).at(-1)).toBe(`line ${total - 1}`));
      const el = container.querySelector<HTMLElement>("[data-testid=console]") as HTMLElement;
      // same step: the user scrolled up, hides and shows the tab, the place is kept
      el.scrollTop = 1234;
      act(() => useApp.setState({ bottomTab: "callTree" }));
      act(() => useApp.setState({ bottomTab: "console" }));
      expect(el.scrollTop).toBe(1234);
      // a new step while hidden: nothing can scroll now, and the follow happens when the tab is shown
      act(() => useApp.setState({ bottomTab: "callTree" }));
      const before = scroll.sets.length;
      await act(() => goTo(11));
      await vi.waitFor(() => expect(texts(container).length).toBeGreaterThan(0));
      expect(scroll.sets.slice(before)).toEqual([]);
      el.scrollTop = 0;
      act(() => useApp.setState({ bottomTab: "console" }));
      expect(el.scrollTop).toBe(5000);
    } finally {
      scroll.restore();
    }
  });

  test("a window that slides to the earlier output keeps the line under the top edge where it was", async () => {
    await startFixtureRun("exception");
    serve(total, text);
    const scroll = fakeScroll();
    try {
      const { container } = render(<Console />);
      await act(() => goTo(12));
      await vi.waitFor(() => expect(texts(container).at(-1)).toBe(`line ${total - 1}`));
      const el = container.querySelector<HTMLElement>("[data-testid=console]") as HTMLElement;
      el.scrollTop = 0; // the user scrolled to the top
      const before = lines(container)[1] as HTMLElement; // the second visible line is the anchor
      const key = before.dataset.line;
      const offset = (): number => (container.querySelector(`[data-line="${key}"]`) as HTMLElement).getBoundingClientRect().top - el.getBoundingClientRect().top;
      expect(offset()).toBe(20);
      const firstBefore = texts(container)[0];
      await act(async () => void el.dispatchEvent(new Event("scroll")));
      await vi.waitFor(() => expect(texts(container)[0]).not.toBe(firstBefore));
      // a page of 200 lines came in above: the anchor moved 4,000 px down, and the scroll followed it
      expect(offset()).toBe(20);
      expect(el.scrollTop).toBe(4000);
    } finally {
      scroll.restore();
    }
  });
});

describe("a window that does not fill the panel (review frontend#12)", () => {
  // for r in range(40): for c in range(300): print('.', end=''); print()  -> 301 chunks a line, 12,040 chunks
  const char = (i: number): OutputChunk => ({ step: 1, stream: 1, text: i % 301 === 300 ? "\n" : "." });

  test("the window grows until it overflows, starts at a line boundary, and reaches the last line", async () => {
    await startFixtureRun("exception");
    serve(40 * 301, char);
    // the content is as tall as its lines now: 20px each, in a 400px panel
    const real = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true,
      get(this: Element): number {
        return this.getAttribute("data-testid") === "console" ? this.querySelectorAll("[data-line]").length * 20 : 0;
      },
    });
    try {
      const { container } = render(<Console />);
      await act(() => goTo(12));
      await vi.waitFor(() => expect(lines(container).length).toBeGreaterThan(400 / 20));
      // 25 pages are 16 lines: the window grew past that, and every line is whole
      expect(lines(container).length).toBeLessThan(40);
      expect(texts(container).every((t) => t === ".".repeat(300))).toBe(true);
      expect(lines(container).at(-1)?.dataset.line).toBe(`${40 * 301 - 1 - 300}:0`);
    } finally {
      if (real) Object.defineProperty(Element.prototype, "scrollHeight", real);
    }
  });
});

describe("step changes", () => {
  test("the previous rows stay visible while the new count is pending", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(13));
    await vi.waitFor(() => expect(lines(container)).toHaveLength(1));
    const h = holdReplies((c) => c === "get_output");
    await act(() => goTo(14));
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    expect(lines(container)).toHaveLength(1);
    expect(container.textContent).not.toContain("The program output appears here.");
    await act(async () => h.release());
    await settle();
    expect(lines(container)).toHaveLength(1);
  });

  test("a rewind never shows the output of steps after the new one, not even while the count is pending (review frontend#15)", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(19));
    await vi.waitFor(() => expect(container.textContent).toContain("Traceback"));
    const h = holdReplies((c) => c === "get_output");
    await act(() => goTo(13)); // upto 12: the traceback (step 19) and nothing else of the later steps may stay
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    expect(container.textContent).not.toContain("Traceback");
    await act(() => goTo(5)); // upto 4: nothing was written yet
    await settle();
    expect(container.textContent).not.toContain("Traceback");
    expect(container.textContent).not.toContain("caught list index");
    expect(container.textContent).toContain("Loading output");
    await act(async () => h.release());
    await settle();
    expect(container.textContent).not.toContain("Traceback");
    expect(container.textContent).toContain("The program output appears here.");
  });
});

describe("a new run", () => {
  test("shows nothing of the previous run's output while its own first get_output is pending", async () => {
    const b = await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(texts(container)).toEqual(["caught list index out of range"]));
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 2;
    });
    await act(() => run());
    await act(async () => {
      b.emit({ t: "progress", steps: 20 });
      b.emit({ t: "done", status: "ok", steps: 20 });
    });
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(0));
    const h = holdReplies((c) => c === "get_output");
    await act(() => goTo(12));
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    expect(container.textContent).not.toContain("caught list index");
    expect(lines(container)).toHaveLength(0);
    await act(async () => h.release());
    await settle();
  });
});

describe("failures of the current run", () => {
  test("a failing get_output is reported", async () => {
    await startFixtureRun("exception");
    const h = holdReplies((c) => c === "get_output");
    render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    await act(async () => h.release(true));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
  });
});

describe("late replies", () => {
  test("a get_output that fails after the run was discarded is not reported", async () => {
    await startFixtureRun("exception");
    const h = holdReplies((c) => c === "get_output");
    render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    await act(() => discardTrace());
    await act(async () => h.release(true));
    await settle();
    expect(useApp.getState().error).toBeNull();
  });

  test("when two replies arrive in the wrong order the output of the latest step stays", async () => {
    await startFixtureRun("exception");
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    const pending = new Map<string, (v: unknown) => void>();
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) => {
      if (cmd !== "get_output") return impl(cmd, args);
      return new Promise((resolve) => pending.set(`${args.upto}:${args.limit}`, resolve));
    }) as never);
    const count = (total: number) => ({ total, chunks: [] });
    const page = (text: string) => ({ total: 1, chunks: [{ step: 1, stream: 1, text }] });
    const { container } = render(<Console />);
    await act(() => goTo(12)); // counts upto 11
    await vi.waitFor(() => expect(pending.has("11:1")).toBe(true));
    await act(() => goTo(13)); // counts upto 12
    await vi.waitFor(() => expect(pending.has("12:1")).toBe(true));
    await act(async () => pending.get("12:1")?.(count(1)));
    await vi.waitFor(() => expect(pending.has("12:200")).toBe(true));
    await act(async () => pending.get("12:200")?.(page("answer of step 13")));
    await vi.waitFor(() => expect(container.textContent).toContain("answer of step 13"));
    await act(async () => pending.get("11:1")?.(count(5))); // late: must not change the count
    await settle();
    expect(container.textContent).toContain("answer of step 13");
    expect(lines(container)).toHaveLength(1);
  });
});

describe("input field (F9, F36)", () => {
  const sends = (b: { log: { cmd: string; args: Record<string, unknown> }[] }): Record<string, unknown>[] =>
    b.log.filter((l) => l.cmd === "send_input").map((l) => l.args);
  const field = (name: string | RegExp = /.*/): HTMLElement => screen.getByRole("textbox", { name });

  async function waiting(prompt = "Name? ") {
    const b = await startFixtureRun("recursion", { live: true });
    const view = render(<Console />);
    act(() => b.emit({ t: "input_request", prompt }));
    return { b, view };
  }

  test("a request shows a textbox named by the prompt and an EOF button, and takes the focus from the body", async () => {
    await startFixtureRun("recursion", { live: true }).then((b) => {
      render(<Console />);
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("button", { name: /EOF/ })).toBeNull();
      act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    });
    expect(field("Name?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /EOF/ })).toBeEnabled();
    expect(document.activeElement).toBe(field());
  });

  test.each([
    ["an input", () => document.createElement("input")],
    ["a textarea", () => document.createElement("textarea")],
    ["a select", () => document.createElement("select")],
    ["a content-editable element", () => {
        const el = document.createElement("div");
        el.setAttribute("contenteditable", "true"); // jsdom does not reflect the contentEditable property
        el.tabIndex = 0;
        return el;
      }],
    ["the Monaco edit context", () => Object.assign(document.createElement("div"), { className: "native-edit-context", tabIndex: 0 })],
  ])("a request does not take the focus from %s", async (_name, make) => {
    const b = await startFixtureRun("recursion", { live: true });
    render(<Console />);
    const other = make();
    // Monaco keeps its edit context inside `.monaco-editor`
    const host = document.body.appendChild(document.createElement("div"));
    if (other.className === "native-edit-context") host.className = "monaco-editor";
    host.append(other);
    other.focus();
    expect(document.activeElement).toBe(other);
    act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    expect(field("Name?")).toBeInTheDocument();
    expect(document.activeElement).toBe(other);
    host.remove();
  });

  test("a button that has the focus (Run) hands it to the field", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    render(<Console />);
    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    act(() => b.emit({ t: "input_request", prompt: "Name? " }));
    expect(document.activeElement).toBe(field());
    button.remove();
  });

  test("the pending prompt is a visible label in front of the field and is its accessible name", async () => {
    await waiting("Name? ");
    const label = screen.getByText("Name?");
    expect(label).toBeVisible();
    expect(label.closest("label")).not.toBeNull();
    expect(screen.getByLabelText("Name?")).toBe(field());
    expect(field()).toHaveAccessibleName("Name?");
    expect(label.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("a four-line menu prompt is shown whole above the row, wrapped, in a scrolling area, and still names the field", async () => {
    const menu = "Menu\n1) add\n2) remove\n3) list\n4) quit\nChoice? ";
    await waiting(menu);
    const label = (field() as HTMLInputElement).labels?.[0] as HTMLElement;
    expect(label.textContent).toBe(menu);
    for (const line of ["Menu", "1) add", "2) remove", "3) list", "4) quit", "Choice?"]) expect(label).toHaveTextContent(line);
    // line breaks kept and wrapped, not cut to one line with an ellipsis; a bounded height that scrolls
    expect(label).toHaveClass("whitespace-pre-wrap");
    expect(label).not.toHaveClass("truncate");
    expect(label.className).toMatch(/\bmax-h-/);
    expect(label).toHaveClass("overflow-y-auto");
    expect(label.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field()).toHaveAccessibleName(/^Menu\s+1\) add\s+2\) remove\s+3\) list\s+4\) quit\s+Choice\?$/);
    expect(screen.getByRole("button", { name: /EOF/ })).toBeVisible();
  });

  test("a request without a prompt still has an accessible name", async () => {
    await waiting("");
    expect(field(/input/i)).toBeInTheDocument();
  });

  test("Enter sends the line and the field goes away once it is answered", async () => {
    const { b } = await waiting();
    const user = userEvent.setup();
    await user.type(field(), "Ada{Enter}");
    expect(sends(b)).toEqual([{ runId: 1, value: "Ada" }]);
    await vi.waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(screen.queryByRole("button", { name: /EOF/ })).toBeNull();
  });

  test("an empty line is an answer", async () => {
    const { b } = await waiting();
    await userEvent.setup().type(field(), "{Enter}");
    expect(sends(b)).toEqual([{ runId: 1, value: "" }]);
  });

  test("the EOF button and Ctrl+D send null", async () => {
    const { b } = await waiting();
    await userEvent.setup().click(screen.getByRole("button", { name: /EOF/ }));
    expect(sends(b)).toEqual([{ runId: 1, value: null }]);
    await vi.waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    act(() => b.emit({ t: "input_request", prompt: "Again? " }));
    field().focus();
    await userEvent.setup().keyboard("{Control>}d{/Control}");
    expect(sends(b)).toEqual([{ runId: 1, value: null }, { runId: 1, value: null }]);
  });

  test("the field is disabled while the send is in flight, and a second Enter sends nothing", async () => {
    const { b } = await waiting();
    const reply = holdReplies((cmd) => cmd === "send_input");
    const user = userEvent.setup();
    await user.type(field(), "Ada{Enter}");
    expect(field()).toBeDisabled();
    expect(screen.getByRole("button", { name: /EOF/ })).toBeDisabled();
    await act(async () => reply.release());
    await vi.waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(sends(b)).toHaveLength(1);
  });

  test("a rejection keeps the field and the typed text, and reports the error", async () => {
    await waiting();
    const reply = holdReplies((cmd) => cmd === "send_input");
    const user = userEvent.setup();
    await user.type(field(), "Ada{Enter}");
    await act(async () => reply.release(true));
    await vi.waitFor(() => expect(field()).toBeEnabled());
    expect(field()).toHaveValue("Ada");
    expect(useApp.getState().error).toBe("unknown run");
  });

  test("with another request pending the field stays, empty, and keeps the focus", async () => {
    const { b } = await waiting("a? ");
    act(() => b.emit({ t: "input_request", prompt: "b? " }));
    const user = userEvent.setup();
    await user.click(field());
    await user.keyboard("1{Enter}");
    await vi.waitFor(() => expect(field("b?")).toHaveValue(""));
    await vi.waitFor(() => expect(field("b?")).toHaveFocus());
  });

  test("a late reply does not take the focus back from the element that the user moved it to", async () => {
    const { b } = await waiting("a? ");
    act(() => b.emit({ t: "input_request", prompt: "b? " }));
    const reply = holdReplies((cmd) => cmd === "send_input");
    const user = userEvent.setup();
    await user.click(field("a?"));
    await user.keyboard("1{Enter}");
    expect(field("a?")).toBeDisabled();
    const other = document.body.appendChild(document.createElement("textarea")); // the editor, say
    try {
      other.focus();
      await act(async () => reply.release());
      await vi.waitFor(() => expect(field("b?")).toBeEnabled());
      expect(field("b?")).toHaveValue("");
      expect(document.activeElement).toBe(other);
    } finally {
      other.remove();
    }
  });

  test("the field goes away when the run ends", async () => {
    const { b } = await waiting();
    act(() => b.emit({ t: "done", status: "ok", steps: b.trace.n }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("a run that ends with a syntax error", () => {
  test("the Console writes the SyntaxError line in red and not the placeholder; without a line it is the message only", async () => {
    const done = { t: "done", status: "syntax_error", steps: 0, line: 1, col: 7, message: "invalid syntax" } as const;
    useApp.setState({ run: { id: 1, entryTab: "t1", source: "def f(:\n", status: "done", steps: 0, raw: "", files: [], inputs: [], done } });
    render(<Console />);
    const row = screen.getByTestId("syntax-error");
    expect(row).toHaveTextContent("SyntaxError: invalid syntax (line 1, column 7)");
    expect(row).toHaveClass("text-danger");
    expect(screen.queryByText("The program output appears here.")).toBeNull();
    act(() => useApp.setState((s) => ({ run: s.run && { ...s.run, done: { t: "done", status: "syntax_error", steps: 0, message: "bad" } } })));
    expect(screen.getByTestId("syntax-error")).toHaveTextContent(/^SyntaxError: bad$/);
  });
});
