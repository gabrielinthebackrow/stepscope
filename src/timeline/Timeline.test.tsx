import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { GoToDialog } from "@/components/GoToDialog";
import { discardTrace, goTo, stopPlay, toggleBreakpoint } from "@/controller";
import { holdReplies, resetApp, startFixtureRun, type Backend } from "@/test-support";
import { recorder, type Op } from "@/test-canvas";
import { useApp } from "@/store";
import { Timeline } from "./Timeline";

const WIDTH = 400;
const cur = (): number | null => useApp.getState().cur;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => WIDTH });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: () => void) {}
      observe(): void {
        this.cb();
      }
      disconnect(): void {}
    },
  );
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

beforeEach(() => {
  resetApp();
  vi.useFakeTimers();
});
afterEach(() => {
  stopPlay();
  vi.useRealTimers();
});

const timelineCalls = (b: Backend): number => b.log.filter((l) => l.cmd === "get_timeline").length;
const emit = (b: Backend, steps: number): Promise<void> =>
  act(async () => {
    b.trace.n = steps;
    b.emit({ t: "progress", steps });
  });

describe("timeline refresh", () => {
  test("ten progress events within 200 ms cause one get_timeline call with one bucket per pixel", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 20 });
    await act(() => vi.advanceTimersByTimeAsync(300));
    const base = timelineCalls(b);
    expect(base).toBeGreaterThanOrEqual(1);
    for (let i = 1; i <= 10; i++) {
      await emit(b, 20 + i);
      await act(() => vi.advanceTimersByTimeAsync(10));
    }
    expect(timelineCalls(b)).toBe(base);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(timelineCalls(b)).toBe(base + 1);
    expect(b.log.findLast((l) => l.cmd === "get_timeline")?.args).toEqual({ runId: 1, buckets: WIDTH });
    expect(useApp.getState().timeline?.steps).toBeGreaterThanOrEqual(20);
    await emit(b, 40);
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(timelineCalls(b)).toBe(base + 2);
    expect(useApp.getState().timeline?.steps).toBe(40);
  });
});

describe("breakpoint markers of a live run (F17, F8)", () => {
  const queries = (b: Backend): number[] =>
    b.log.filter((l) => l.cmd === "find_step" && (l.args.query as { kind: string }).kind === "breakpoint").map((l) => (l.args.query as { from: number }).from);
  const hitsUpTo = (b: Backend, n: number): number[] =>
    b.trace.fx.steps.filter((s) => s.event === 1 && s.line === 9 && s.idx < n).map((s) => s.idx);

  test("new steps are searched again: a hit beyond the first readable steps is found", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    const early = hitsUpTo(b, 30);
    expect(early.length).toBeGreaterThan(0);
    expect(queries(b).slice(-(early.length + 1))).toEqual([0, ...early]);

    const before = queries(b).length;
    await emit(b, 100);
    await act(() => vi.advanceTimersByTimeAsync(300));
    const later = hitsUpTo(b, 100);
    expect(later.some((h) => h >= 30)).toBe(true);
    expect(queries(b).slice(before)).toEqual([0, ...later]);
  });

  test("ten progress events within 200 ms cause one search", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    const before = queries(b).length;
    for (let i = 1; i <= 10; i++) {
      await emit(b, 30 + i);
      await act(() => vi.advanceTimersByTimeAsync(10));
    }
    expect(queries(b).length).toBe(before);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(queries(b).slice(before)).toEqual([0, ...hitsUpTo(b, 40)]);
  });
});

describe("failures of the current run are reported", () => {
  test("a failing get_timeline", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion", { live: true, readable: 20 });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    await act(async () => h.release(true));
    expect(useApp.getState().error).toBe("unknown run");
  });

  test("a failing breakpoint search, on the breakpoint change and on new steps", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    const h = holdReplies((c) => c === "find_step");
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held.length).toBeGreaterThan(0);
    await act(async () => h.release(true));
    expect(useApp.getState().error).toBe("unknown run");

    useApp.setState({ error: null });
    const g = holdReplies((c) => c === "find_step");
    await emit(b, 60);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(g.held.length).toBeGreaterThan(0);
    await act(async () => g.release(true));
    expect(useApp.getState().error).toBe("unknown run");
  });
});

describe("failures of a discarded run", () => {
  test("a get_timeline that fails after the run was discarded is not reported", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion", { live: true, readable: 20 });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    await act(() => discardTrace());
    await act(async () => h.release(true));
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(useApp.getState().error).toBeNull();
    expect(useApp.getState().timeline).toBeNull();
  });

  test("a breakpoint search that fails after the run was discarded is not reported", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion", { live: true, readable: 30 });
    toggleBreakpoint("t1", 9);
    const h = holdReplies((c) => c === "find_step");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held.length).toBeGreaterThan(0);
    await act(() => discardTrace());
    await act(async () => h.release(true));
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(useApp.getState().error).toBeNull();
  });
});

describe("what the canvas shows (F17, F18)", () => {
  const realGetContext = HTMLCanvasElement.prototype.getContext;
  let ops: Op[] = [];
  let colorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    const rec = recorder();
    ops = rec.ops;
    HTMLCanvasElement.prototype.getContext = (() => rec.ctx) as never;
    const real = window.getComputedStyle.bind(window);
    const tokens: Record<string, string> = { "--accent": "ACC", "--danger": "DNG", "--muted": "MUT", "--border": "BRD" };
    colorSpy = vi.spyOn(window, "getComputedStyle").mockImplementation(((el: Element) => {
      const style = real(el);
      return new Proxy(style, { get: (t, k) => (k === "getPropertyValue" ? (n: string) => tokens[n] ?? "" : Reflect.get(t, k)) });
    }) as never);
  });
  afterEach(() => {
    colorSpy.mockRestore();
    HTMLCanvasElement.prototype.getContext = realGetContext;
  });

  /** What the last draw painted. */
  const last = (): Op[] => ops.slice(ops.map((o) => o.op).lastIndexOf("clearRect"));
  const rects = (fill: string, pick: (o: Op) => boolean = () => true): number[][] =>
    last().filter((o) => o.op === "fillRect" && o.fill === fill && pick(o)).map((o) => o.args);

  test("the markers, the breakpoints and the cursor come from the timeline, the hits and the current step", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("exception");
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    await act(() => goTo(3));
    await act(() => vi.advanceTimersByTimeAsync(300));

    const tl = useApp.getState().timeline;
    expect(tl?.steps).toBe(20);
    const buckets = tl?.buckets ?? [];
    expect(buckets).toHaveLength(20); // fewer steps than pixels: one bucket per step
    const bw = WIDTH / buckets.length;
    const at = (pred: (x: (typeof buckets)[number]) => boolean): number[] => buckets.flatMap((x, i) => (pred(x) ? [i * bw] : []));

    const exceptions = at((x) => x.exception);
    expect(exceptions.length).toBeGreaterThan(0);
    expect(rects("DNG").map((r) => r[0])).toEqual(exceptions);
    expect(rects("DNG").every((r) => r[1] === 0 && r[2] === bw)).toBe(true);
    // the same steps as the trace says
    const fx = b.trace.fx.steps;
    expect(exceptions).toEqual(fx.filter((s) => s.event === 3 || s.event === 4).map((s) => s.idx * bw));

    const markers = (y: number): number[] => rects("MUT", (o) => o.alpha === 0.45 && o.args[1] === y).map((r) => r[0] ?? 0);
    expect(markers(3)).toEqual(at((x) => x.output)); // output row
    expect(markers(3).length).toBe(2);
    expect(markers(12)).toEqual(at((x) => x.call)); // call row
    expect(markers(12)).toEqual(fx.filter((s) => s.event === 0).map((s) => s.idx * bw));

    const hits = fx.filter((s) => s.event === 1 && s.line === 9).map((s) => s.idx);
    expect(hits.length).toBeGreaterThan(0);
    const triangles = last().filter((o) => o.op === "moveTo");
    expect(triangles.map((o) => o.args[0])).toEqual(hits.map((h) => ((h + 0.5) / 20) * WIDTH - 4));

    const cursor = rects("ACC").find((r) => r[3] === 18 + 30 + 4);
    expect(cursor).toEqual([(3.5 / 20) * WIDTH - 1, 0, 2, 52]);
    const arcs = last().filter((o) => o.op === "arc");
    expect(arcs[0]?.args[0]).toBe((3.5 / 20) * WIDTH);
  });

  test("the cursor follows the current step, and a discarded run leaves an empty strip", async () => {
    render(<Timeline />);
    await startFixtureRun("exception");
    await act(() => vi.advanceTimersByTimeAsync(300));
    await act(() => goTo(10));
    expect(rects("ACC").find((r) => r[3] === 52)?.[0]).toBe((10.5 / 20) * WIDTH - 1);
    await act(() => discardTrace());
    expect(rects("DNG")).toEqual([]);
    expect(last().some((o) => o.op === "arc" || o.op === "moveTo")).toBe(false);
  });
});

describe("controls", () => {
  test("transport buttons are disabled until steps are readable", () => {
    render(<Timeline />);
    expect(screen.getByRole("button", { name: /Play/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /First step/ })).toBeDisabled();
  });

  test("first, previous, next, last and the step counter", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion");
    await act(() => vi.advanceTimersByTimeAsync(300));
    const counter = (): string => screen.getByTitle(/Go to step/).textContent ?? "";
    expect(counter()).toBe("1 / 294");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Next step/ })));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(1);
    expect(counter()).toBe("2 / 294");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Last step/ })));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(293);
    expect(screen.getByRole("button", { name: /Next step/ })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Previous step/ })));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(292);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /First step/ })));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(0);
  });

  test("the speed select offers 0.5x to 10x and sets the speed", async () => {
    render(<Timeline />);
    const select = screen.getByRole("combobox", { name: "Playback speed" });
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["0.5x", "1x", "2x", "5x", "10x"]);
    fireEvent.change(select, { target: { value: "10" } });
    expect(useApp.getState().speed).toBe(10);
    fireEvent.change(select, { target: { value: "0.5" } });
    expect(useApp.getState().speed).toBe(0.5);
  });

  test("the play button plays and pauses", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Play/ })));
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(cur()).toBeGreaterThanOrEqual(2);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Pause/ })));
    const at = cur();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(cur()).toBe(at);
  });
});

describe("scrubber", () => {
  const canvas = (): HTMLElement => screen.getByLabelText("Timeline");

  test("a press maps the pixel to a step and a drag follows the pointer", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion");
    await act(async () => fireEvent.pointerDown(canvas(), { clientX: 200, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(Math.floor((200 / WIDTH) * 294));
    await act(async () => fireEvent.pointerMove(canvas(), { clientX: 399, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(293);
    await act(async () => fireEvent.pointerUp(canvas(), { pointerId: 1 }));
    await act(async () => fireEvent.pointerMove(canvas(), { clientX: 0, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(293);
  });

  test("moving without pressing does nothing", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion");
    await act(async () => fireEvent.pointerMove(canvas(), { clientX: 300, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(0);
  });
});

describe("go to step", () => {
  async function open(): Promise<void> {
    render(<GoToDialog />);
    await act(async () => useApp.setState({ goToOpen: true }));
  }

  test("takes a 1-based step number", async () => {
    await startFixtureRun("recursion");
    vi.useRealTimers();
    await open();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "5{Enter}");
    await vi.waitFor(() => expect(cur()).toBe(4));
    expect(useApp.getState().goToOpen).toBe(false);
  });

  test("a number beyond the last step goes to the last step, 0 and text are ignored", async () => {
    await startFixtureRun("recursion");
    vi.useRealTimers();
    await open();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "99999{Enter}");
    await vi.waitFor(() => expect(cur()).toBe(293));
    await act(async () => useApp.setState({ goToOpen: true }));
    await user.type(screen.getByRole("textbox"), "0{Enter}");
    await act(async () => useApp.setState({ goToOpen: true }));
    await user.type(screen.getByRole("textbox"), "abc{Enter}");
    expect(cur()).toBe(293);
  });

  test("Escape closes it without moving", async () => {
    await startFixtureRun("recursion");
    vi.useRealTimers();
    await open();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "7{Escape}");
    expect(useApp.getState().goToOpen).toBe(false);
    expect(cur()).toBe(0);
  });

  test("the dialog mentions the step range and is hidden when closed", async () => {
    await startFixtureRun("recursion");
    render(<GoToDialog />);
    expect(screen.queryByRole("textbox")).toBeNull();
    await act(async () => useApp.setState({ goToOpen: true }));
    expect(screen.getByText("Go to step (1 to 294)")).toBeInTheDocument();
  });
});
