import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { GoToDialog } from "@/components/GoToDialog";
import { discardTrace, goTo, run, stopPlay, toggleBreakpoint } from "@/controller";
import { holdReplies, resetApp, startFixtureRun, type Backend } from "@/test-support";
import { startRun } from "@/trace/client";
import { recorder, type Op } from "@/test-canvas";
import { useApp } from "@/store";
import { applyTheme } from "@/theme";
import { Timeline } from "./Timeline";

const WIDTH = 400;
/** Width the strip has now: a test changes it and calls `resize`. */
let width = WIDTH;
const observers = new Set<() => void>();
const resize = (to: number): Promise<void> =>
  act(async () => {
    width = to;
    observers.forEach((cb) => cb());
  });
const cur = (): number | null => useApp.getState().cur;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: () => void) {}
      observe(): void {
        observers.add(this.cb);
        this.cb();
      }
      disconnect(): void {
        observers.delete(this.cb);
      }
    },
  );
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

beforeEach(() => {
  resetApp();
  width = WIDTH;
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

describe("the notice area (Q16)", () => {
  test("the status node is there before any notice, empty, and holds the text once there is one", async () => {
    render(<Timeline />);
    const status = screen.getByRole("status");
    expect(status).toBeEmpty();
    act(() => useApp.setState({ notice: "timeline.notice.notYet" }));
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent("Not traced yet");
    act(() => useApp.setState({ notice: null }));
    expect(status).toBeEmpty();
  });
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

describe("breakpoint markers come with the timeline (F17, F8)", () => {
  const timelineArgs = (b: Backend): Record<string, unknown>[] => b.log.filter((l) => l.cmd === "get_timeline").map((l) => l.args);
  const findCalls = (b: Backend): number => b.log.filter((l) => l.cmd === "find_step").length;
  const flagged = (): number[] => (useApp.getState().timeline?.buckets ?? []).flatMap((x, i) => (x.breakpoint ? [i] : []));
  const hitsUpTo = (b: Backend, n: number): number[] =>
    b.trace.fx.steps.filter((s) => s.event === 1 && s.line === 9 && s.idx < n).map((s) => s.idx);

  test("a breakpoint of a trace-source tab rides on get_timeline with the file of the tab", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("project", { live: true });
    const main = useApp.getState().tabs[0];
    useApp.setState({ tabs: main ? [main] : [], activeId: "t1" }); // util.py has no tab of its own
    await act(() => goTo(7)); // util.py, line 2: opens its trace tab
    const trace = useApp.getState().tabs.find((t) => t.trace);
    expect(trace).toBeDefined();
    toggleBreakpoint(trace?.id ?? "", 2);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(timelineArgs(b).at(-1)).toEqual({ runId: 1, buckets: WIDTH, breakpoints: [{ file_id: 1, line: 2 }] });
  });

  test("the breakpoints ride on get_timeline and no find_step scan runs", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(timelineArgs(b).at(-1)).toEqual({ runId: 1, buckets: WIDTH });
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(timelineArgs(b).at(-1)).toEqual({ runId: 1, buckets: WIDTH, breakpoints: [{ file_id: 0, line: 9 }] });
    expect(flagged()).toEqual(hitsUpTo(b, 30));
    expect(findCalls(b)).toBe(0);
  });

  test("a hot breakpoint is flagged all along a long trace, not only at its first hits", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    toggleBreakpoint("t1", 9);
    await emit(b, 294);
    await act(() => vi.advanceTimersByTimeAsync(600));
    const hits = hitsUpTo(b, 294);
    expect(hits.length).toBeGreaterThan(5);
    expect(flagged()).toEqual(hits); // 294 steps over 400 pixels: one bucket per step
    expect(findCalls(b)).toBe(0);
  });

  test("removing the last breakpoint drops the argument and the markers", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(flagged().length).toBeGreaterThan(0);
    toggleBreakpoint("t1", 9);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(timelineArgs(b).at(-1)).toEqual({ runId: 1, buckets: WIDTH });
    expect(flagged()).toEqual([]);
  });

  test("a reply for a breakpoint set that was replaced meanwhile is ignored, the newest set is asked for", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 30 });
    await act(() => vi.advanceTimersByTimeAsync(300));
    toggleBreakpoint("t1", 9);
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    toggleBreakpoint("t1", 9); // off again while the request for the first set is in flight
    toggleBreakpoint("t1", 2);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1); // one request at a time
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(timelineArgs(b).at(-1)).toMatchObject({ breakpoints: [{ file_id: 0, line: 2 }] });
    const line2 = b.trace.fx.steps.filter((s) => s.event === 1 && s.line === 2 && s.idx < 30).length;
    expect(line2).toBeGreaterThan(0);
    expect(flagged().length).toBeGreaterThan(0);
    expect(flagged().length).toBeLessThanOrEqual(line2);
    expect(findCalls(b)).toBe(0);
  });
});

describe("timeline requests are ordered (review frontend#7, integration#7)", () => {
  test("a reply that is older than the final trace never replaces it, and the scrubber covers the whole run", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 100 });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    expect(h.held[0]?.args).toMatchObject({ buckets: WIDTH });
    // the run finishes while the 100-step answer is still on its way
    await act(async () => {
      b.trace.n = 294;
      b.emit({ t: "progress", steps: 294 });
      b.emit({ t: "done", status: "ok", steps: 294 });
    });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1); // still only the one request
    // the pointer is at the right edge: the scale is the run's, not that of the old reply
    await act(async () => fireEvent.pointerDown(screen.getByLabelText("Timeline"), { clientX: WIDTH - 1, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(293);
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(useApp.getState().timeline?.steps).toBe(294);
    await act(async () => fireEvent.pointerDown(screen.getByLabelText("Timeline"), { clientX: 0, pointerId: 1 }));
    await act(async () => fireEvent.pointerDown(screen.getByLabelText("Timeline"), { clientX: WIDTH - 1, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(293);
  });

  test("the right edge is the last step of the run while the stored timeline is still an older reply (review frontend#7)", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 100 });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(useApp.getState().timeline?.steps).toBe(100); // the stale reply is stored
    const h = holdReplies((c) => c === "get_timeline");
    await act(async () => {
      b.trace.n = 294;
      b.emit({ t: "progress", steps: 294 });
    });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1); // the refresh that would store 294 has not answered
    expect(useApp.getState().timeline?.steps).toBe(100);
    await act(async () => fireEvent.pointerDown(screen.getByLabelText("Timeline"), { clientX: WIDTH - 1, pointerId: 1 }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(cur()).toBe(293);
    await act(async () => h.release());
  });

  test("progress while a request is in flight waits for it, then one more request covers the new steps", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 20 });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    for (let i = 1; i <= 10; i++) {
      await emit(b, 20 + i * 5);
      await act(() => vi.advanceTimersByTimeAsync(250));
    }
    expect(h.held).toHaveLength(1);
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(useApp.getState().timeline?.steps).toBe(70);
    expect(b.log.filter((l) => l.cmd === "get_timeline")).toHaveLength(2); // the 20-step answer, then the trailing request
  });
});

describe("a reply that no longer answers what is asked is not used (review frontend#7)", () => {
  test("a width change while a request is in flight: the old reply is dropped, the new width is asked for", async () => {
    width = 250;
    render(<Timeline />);
    const b = await startFixtureRun("recursion"); // 294 steps: 250 buckets at this width
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    expect(h.held[0]?.args).toMatchObject({ buckets: 250 });
    await resize(120);
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(useApp.getState().timeline).toBeNull(); // the 250-bucket answer was not stored
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(b.log.filter((l) => l.cmd === "get_timeline").at(-1)?.args).toMatchObject({ buckets: 120 });
    expect(useApp.getState().timeline?.buckets).toHaveLength(120);
  });

  test("done while a request is in flight: the reply made before done is dropped and the timeline is asked for again", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("exception", { live: true });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    await act(async () => b.emit({ t: "done", status: "exception", steps: b.trace.n }));
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(useApp.getState().timeline).toBeNull(); // the answer of the run that was not over
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(b.log.filter((l) => l.cmd === "get_timeline")).toHaveLength(2);
    expect(useApp.getState().timeline?.steps).toBe(b.trace.n);
  });

  test("a new run while a request of the old one is in flight: its reply is dropped, the new run is asked for", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion");
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held[0]?.args).toMatchObject({ runId: 1 });
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 2;
    });
    await act(() => run());
    await act(async () => {
      b.emit({ t: "progress", steps: 294 });
      b.emit({ t: "done", status: "ok", steps: 294 });
    });
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(useApp.getState().run?.id).toBe(2);
    expect(useApp.getState().timeline).toBeNull(); // run 1's answer was not stored under run 2
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(b.log.filter((l) => l.cmd === "get_timeline").at(-1)?.args).toMatchObject({ runId: 2 });
    expect(useApp.getState().timeline?.steps).toBe(294);
  });
});

describe("failures of the current run are reported", () => {
  test("a failing get_timeline", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 20 });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    await act(async () => h.release(true));
    expect(useApp.getState().error).toBe("unknown run");
    // the same request is not retried on its own
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(timelineCalls(b)).toBe(1);
  });

  test("steps that arrive while a get_timeline fails are requested again", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion", { live: true, readable: 20 });
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    const before = timelineCalls(b);
    await emit(b, 294);
    await act(async () => h.release(true));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(timelineCalls(b)).toBeGreaterThan(before);
    expect(useApp.getState().timeline?.steps).toBe(294);
  });

  test("a width change while a request is in flight and fails: the new width is asked for", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion");
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held).toHaveLength(1);
    await resize(120);
    await act(async () => h.release(true));
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(b.log.filter((l) => l.cmd === "get_timeline").at(-1)?.args).toMatchObject({ buckets: 120 });
    expect(useApp.getState().timeline?.buckets).toHaveLength(120);
  });

  test("a request of a replaced run that fails does not drop the new run's request", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion");
    const h = holdReplies((c) => c === "get_timeline");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(h.held[0]?.args).toMatchObject({ runId: 1 });
    vi.mocked(startRun).mockImplementation(async (_cfg, onEvent) => {
      b.emit = onEvent;
      return 2;
    });
    await act(() => run());
    await act(async () => {
      b.emit({ t: "progress", steps: 294 });
      b.emit({ t: "done", status: "ok", steps: 294 });
    });
    await act(async () => h.release(true));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(useApp.getState().run?.id).toBe(2);
    expect(useApp.getState().timeline?.steps).toBe(294);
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

  test("applyTheme triggers one redraw", async () => {
    render(<Timeline />);
    await startFixtureRun("exception");
    await act(() => vi.advanceTimersByTimeAsync(300));
    const draws = (): number => ops.filter((o) => o.op === "clearRect").length;
    const before = draws();
    act(() => applyTheme("dark"));
    expect(draws()).toBe(before + 1);
    act(() => applyTheme("system"));
    expect(draws()).toBe(before + 2);
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.removeProperty("color-scheme");
  });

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

  test("the uncaught bucket is a tick until done(exception), then the full bar, with the same step count (review sol4 minor 1)", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("exception", { live: true });
    await act(() => vi.advanceTimersByTimeAsync(300));
    const steps = useApp.getState().run?.steps;
    const tl = useApp.getState().timeline;
    const bw = WIDTH / (tl?.buckets.length ?? 1);
    const xs = (tl?.buckets ?? []).flatMap((x, i) => (x.uncaught ? [i * bw] : []));
    expect(xs.length).toBeGreaterThan(0); // the fixture reports them as soon as the last step is readable
    const bars = (): number[] => rects("DNG", (o) => o.args[3] === 17).map((r) => r[0] ?? NaN);
    const ticks = (): number[] => rects("DNG", (o) => o.args[3] === 3).map((r) => r[0] ?? NaN);
    expect(useApp.getState().run?.status).toBe("running");
    expect(bars()).toEqual([]);
    expect(xs.every((x) => ticks().includes(x))).toBe(true);
    // done changes neither the buckets nor the step count, and it redraws at once
    await act(async () => b.emit({ t: "done", status: "exception", steps: steps ?? 0 }));
    expect(useApp.getState().run?.steps).toBe(steps);
    expect(useApp.getState().timeline).toBe(tl);
    expect(bars()).toEqual(xs);
    expect(xs.some((x) => ticks().includes(x))).toBe(false);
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

  test("a drag over cold steps sends at most one get_steps per pointer move, and the last move wins", async () => {
    render(<Timeline />);
    const b = await startFixtureRun("recursion");
    const h = holdReplies((c, a) => c === "get_steps" && (a.to as number) - (a.from as number) === 2);
    const before = b.log.length;
    await act(async () => fireEvent.pointerDown(canvas(), { clientX: 100, pointerId: 1 }));
    for (let x = 110; x <= 390; x += 10) await act(async () => fireEvent.pointerMove(canvas(), { clientX: x, pointerId: 1 }));
    const moves = 1 + 29;
    const sent = b.log.slice(before).filter((l) => l.cmd === "get_steps" && (l.args.to as number) - (l.args.from as number) === 2);
    expect(sent.length).toBeLessThanOrEqual(1); // the first one is in flight, the others wait and collapse
    await act(async () => h.release());
    await act(() => vi.advanceTimersByTimeAsync(0));
    const all = b.log.slice(before).filter((l) => l.cmd === "get_steps" && (l.args.to as number) - (l.args.from as number) === 2);
    expect(all.length).toBeLessThanOrEqual(2);
    expect(all.length).toBeLessThan(moves);
    expect(cur()).toBe(Math.floor((390 / WIDTH) * 294));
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
  test("the step counter reserves the width of its longest label, so the scale does not change while seeking (review frontend#8)", async () => {
    render(<Timeline />);
    await startFixtureRun("recursion");
    const total = 600_200;
    const counter = (): HTMLElement => screen.getByTitle(/Go to step/);
    const reserved = (): string => counter().style.minWidth;
    const set = (cur: number) =>
      act(async () => useApp.setState((s) => ({ run: s.run && { ...s.run, steps: total }, cur })));
    await set(0);
    const atStart = reserved();
    const longest = `${total.toLocaleString("en")} / ${total.toLocaleString("en")}`;
    // the reserved width is in characters of the monospaced counter, and covers the widest label
    expect(Number(/^calc\((\d+)ch/.exec(atStart)?.[1])).toBeGreaterThanOrEqual(longest.length);
    for (const at of [9, 99, 999, 9_999, 99_999, 460_753, total - 1]) {
      await set(at);
      expect(reserved(), `at step ${at + 1}`).toBe(atStart);
    }
    // the counter text is grouped by formatCount
    expect(counter().textContent).toBe("600,200 / 600,200");
  });
});
