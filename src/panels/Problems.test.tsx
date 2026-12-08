import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import i18n from "@/i18n";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { holdReplies, resetApp, startFixtureRun } from "@/test-support";
import { BottomTabs } from "@/components/BottomTabs";
import type { ProblemGroup } from "@/trace/types";
import { Problems } from "./Problems";

beforeEach(() => {
  resetApp();
  // the tab tests render BottomTabs, with the call tree that measures its width (one test unstubs the globals it sets)
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
});

// jsdom has no layout: give every scroll area a 240px viewport (10 rows of 24px).
const saved = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
beforeAll(() => {
  Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => 240 });
});
afterAll(() => {
  if (saved) Object.defineProperty(Element.prototype, "clientHeight", saved);
});

// The exception fixture: a caught IndexError (origin 7) and the uncaught one (origin 15).
const UNCAUGHT = 15;
const CAUGHT = 7;

const row = (c: HTMLElement, origin: number): HTMLElement => {
  const el = c.querySelector<HTMLElement>(`[data-origin="${origin}"]`);
  if (!el) throw new Error(`no row for origin ${origin}`);
  return el;
};
const block = (c: HTMLElement): HTMLElement | null => c.querySelector<HTMLElement>("[data-traceback]");

async function open(): Promise<ReturnType<typeof render>> {
  await startFixtureRun("exception");
  const view = render(<Problems />);
  await vi.waitFor(() => expect(view.container.querySelectorAll("[data-origin]")).toHaveLength(2));
  return view;
}

describe("traceback detail (F38, N6)", () => {
  test("selecting the uncaught row shows its traceback in a monospaced block", async () => {
    const { container } = await open();
    expect(block(container)).toBeNull();

    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    const tb = block(container) as HTMLElement;
    expect(tb.className).toContain("font-mono");
    expect(tb.textContent).toContain("Traceback (most recent call last):");
    expect(tb.textContent).toContain('File "/project/main.py", line 9, in <module>');
    expect(tb.textContent).toContain("    risky(values, 9)");
    expect(tb.textContent).toContain("IndexError: list index out of range");
    expect(vi.mocked(command)).toHaveBeenCalledWith("get_traceback", { runId: 1, origin: UNCAUGHT });
  });

  test("selecting another row replaces the traceback with the one of that group", async () => {
    const { container } = await open();
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)?.textContent).toContain("line 9, in <module>"));

    fireEvent.click(row(container, CAUGHT));
    await vi.waitFor(() => expect(block(container)?.textContent).not.toContain("line 9"));
    expect(block(container)?.textContent).toContain('File "/project/main.py", line 6, in <module>');
  });

  test("the copy button puts the traceback on the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const { container, getByRole } = await open();
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    await act(async () => fireEvent.click(getByRole("button", { name: "Copy traceback" })));
    expect(writeText).toHaveBeenCalledWith(block(container)?.textContent);
    vi.unstubAllGlobals();
  });

  test("a failed request is reported and no traceback is shown", async () => {
    const { container } = await open();
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "get_traceback" ? Promise.reject("unknown run") : impl(cmd, args)) as never);

    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
    expect(block(container)).toBeNull();
  });
});

describe("traceback detail: partial text, stale error, no clipboard (PR1)", () => {
  test("a traceback read while the run is live is read again at done", async () => {
    const b = await startFixtureRun("exception", { live: true });
    const { container } = render(<Problems />);
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]")).toHaveLength(2));
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());
    const asked = (): number => b.log.filter((c) => c.cmd === "get_traceback").length;
    expect(asked()).toBe(1);

    await act(async () => b.emit({ t: "done", status: "exception", steps: b.trace.n }));
    await vi.waitFor(() => expect(asked()).toBe(2));
  });

  test("a rejection for a row that is no longer selected is not reported", async () => {
    const { container } = await open();
    const h = holdReplies((c, a) => c === "get_traceback" && a.origin === UNCAUGHT);
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    fireEvent.click(row(container, CAUGHT));
    await vi.waitFor(() => expect(block(container)?.textContent).toContain("line 6"));

    await act(async () => h.held[0]?.fail());
    expect(useApp.getState().error).toBeNull();
    expect(block(container)?.textContent).toContain("line 6");
  });

  test("Copy without navigator.clipboard reports an error and throws nothing", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { container, getByRole } = await open();
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    await act(async () => fireEvent.click(getByRole("button", { name: "Copy traceback" })));
    expect(useApp.getState().error).toEqual(expect.any(String));
  });
});

describe("traceback placement (S9)", () => {
  test("the traceback and Copy of the pinned uncaught row are outside the list scroller, with no further get_problems", async () => {
    await startFixtureRun("exception");
    const caught = (i: number): ProblemGroup => ({ origin: 1000 + i, first_step: 1, last_step: 1, type: "ValueError", message: `m${i}`, caught: true, frames: 1 });
    const uncaught: ProblemGroup = { origin: UNCAUGHT, first_step: UNCAUGHT, last_step: UNCAUGHT, type: "IndexError", message: "list index out of range", caught: false, frames: 1 };
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    const asks: number[] = [];
    vi.mocked(command).mockImplementation(((cmd: string, a: { offset: number; limit: number }) => {
      if (cmd !== "get_problems") return impl(cmd, a);
      asks.push(a.offset);
      const n = Math.max(0, Math.min(a.limit, 1200 - a.offset));
      return Promise.resolve({ groups: Array.from({ length: n }, (_, i) => caught(a.offset + i)), total: 1201, uncaught });
    }) as never);
    const { container, getByTestId, getByRole } = render(<Problems />);
    await vi.waitFor(() => expect(row(container, UNCAUGHT)).toBeDefined());

    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    const list = getByTestId("problems-list");
    expect(list.contains(block(container))).toBe(false);
    expect(list.contains(getByRole("button", { name: "Copy traceback" }))).toBe(false);
    expect(list.contains(row(container, UNCAUGHT))).toBe(true);
    expect(asks).toEqual([0]);
  });
});

const origins = (c: HTMLElement): number[] => [...c.querySelectorAll<HTMLElement>("[data-origin]")].map((r) => Number(r.dataset.origin));
const badge = (c: HTMLElement, origin: number): HTMLElement => {
  const el = row(c, origin).querySelector<HTMLElement>("[data-badge]");
  if (!el) throw new Error(`no badge on origin ${origin}`);
  return el;
};

describe("problem list (F38, N5)", () => {
  test("two rows with type, message and a badge each, the uncaught one first", async () => {
    const { container } = await open();
    expect(origins(container)).toEqual([UNCAUGHT, CAUGHT]);
    for (const o of [UNCAUGHT, CAUGHT]) {
      expect(row(container, o).textContent).toContain("IndexError");
      expect(row(container, o).textContent).toContain("list index out of range");
    }
    // text and a shape, not only a colour
    expect(badge(container, UNCAUGHT)).toHaveAttribute("data-badge", "uncaught");
    expect(badge(container, UNCAUGHT).textContent).toBe("uncaught");
    expect(badge(container, CAUGHT)).toHaveAttribute("data-badge", "caught");
    expect(badge(container, CAUGHT).textContent).toBe("caught");
    expect(badge(container, UNCAUGHT).querySelector("svg")).not.toBeNull();
    expect(badge(container, CAUGHT).querySelector("svg")).not.toBeNull();
    expect(badge(container, UNCAUGHT).querySelector("svg")?.innerHTML).not.toBe(badge(container, CAUGHT).querySelector("svg")?.innerHTML);
  });

  test("clicking a row moves the timeline to the origin of the group", async () => {
    const { container } = await open();
    fireEvent.click(row(container, CAUGHT));
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(CAUGHT));
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(useApp.getState().cur).toBe(UNCAUGHT));
  });

  test("while the run is live a caught=false row reads propagating, after done it reads uncaught", async () => {
    const b = await startFixtureRun("exception", { live: true });
    const { container } = render(<Problems />);
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]")).toHaveLength(2));
    expect(badge(container, UNCAUGHT)).toHaveAttribute("data-badge", "propagating");
    expect(badge(container, UNCAUGHT).textContent).toBe("propagating");
    expect(badge(container, CAUGHT).textContent).toBe("caught");

    await act(async () => b.emit({ t: "done", status: "exception", steps: b.trace.n }));
    await vi.waitFor(() => expect(badge(container, UNCAUGHT).textContent).toBe("uncaught"));
  });

  test("progress refreshes the list, at most once in a throttle window, and done refreshes it again", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 8 });
    const { container } = render(<Problems />);
    await vi.waitFor(() => expect(origins(container)).toEqual([CAUGHT]));
    const asked = (): number => b.log.filter((c) => c.cmd === "get_problems").length;
    const before = asked();

    b.trace.n = 20;
    await act(async () => {
      for (let steps = 10; steps <= 20; steps += 2) b.emit({ t: "progress", steps });
    });
    await vi.waitFor(() => expect(origins(container)).toEqual([UNCAUGHT, CAUGHT]), { timeout: 3000 });
    expect(asked() - before).toBeLessThanOrEqual(2);

    const mid = asked();
    await act(async () => b.emit({ t: "done", status: "exception", steps: 20 }));
    await vi.waitFor(() => expect(asked()).toBeGreaterThan(mid));
  });

  test("further pages load when the list is scrolled to the end", async () => {
    await startFixtureRun("exception");
    const group = (i: number): ProblemGroup => ({ origin: i, first_step: i, last_step: i, type: "ValueError", message: `m${i}`, caught: true, frames: 1 });
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    const asks: { offset: number; limit: number }[] = [];
    vi.mocked(command).mockImplementation(((cmd: string, a: { offset: number; limit: number }) => {
      if (cmd !== "get_problems") return impl(cmd, a);
      asks.push({ offset: a.offset, limit: a.limit });
      const n = Math.max(0, Math.min(a.limit, 450 - a.offset));
      return Promise.resolve({ groups: Array.from({ length: n }, (_, i) => group(a.offset + i + 100)), total: 450, uncaught: null });
    }) as never);
    const { getByTestId, container } = render(<Problems />);
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]").length).toBeGreaterThan(0));
    expect(asks.map((a) => a.offset)).toEqual([0]);

    await act(async () => fireEvent.scroll(getByTestId("problems-list")));
    await vi.waitFor(() => expect(asks.at(-1)).toEqual({ offset: 0, limit: 400 }));
  });

  test("a refresh of 3 loaded pages is one get_problems for all the loaded rows (H14)", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 8 });
    const group = (i: number): ProblemGroup => ({ origin: i, first_step: i, last_step: i, type: "ValueError", message: `m${i}`, caught: true, frames: 1 });
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    const asks: { offset: number; limit: number }[] = [];
    vi.mocked(command).mockImplementation(((cmd: string, a: { offset: number; limit: number }) => {
      if (cmd !== "get_problems") return impl(cmd, a);
      asks.push({ offset: a.offset, limit: a.limit });
      const n = Math.max(0, Math.min(a.limit, 450 - a.offset));
      return Promise.resolve({ groups: Array.from({ length: n }, (_, i) => group(a.offset + i + 100)), total: 450, uncaught: null });
    }) as never);
    const { getByTestId, container } = render(<Problems />);
    const loaded = (): number => container.querySelectorAll("[data-origin]").length;
    await vi.waitFor(() => expect(loaded()).toBeGreaterThan(0));
    // 450 groups are 3 pages: the list asks the next page each time it is scrolled to its end
    for (const upto of [400, 600]) {
      await act(async () => fireEvent.scroll(getByTestId("problems-list")));
      await vi.waitFor(() => expect(asks.some((a) => a.offset + a.limit >= upto)).toBe(true));
      await act(async () => new Promise((r) => setTimeout(r, 20)));
    }
    const first = origins(container);
    asks.length = 0;

    await act(async () => b.emit({ t: "progress", steps: 10 }));
    await vi.waitFor(() => expect(asks.length).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(asks).toEqual([{ offset: 0, limit: 600 }]);
    expect(origins(container)).toEqual(first);
  });

  test("more rows than one get_problems returns (10,000) take one request per 10,000 (H14)", async () => {
    await startFixtureRun("exception");
    const group = (i: number): ProblemGroup => ({ origin: i, first_step: i, last_step: i, type: "ValueError", message: `m${i}`, caught: true, frames: 1 });
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    const asks: { offset: number; limit: number }[] = [];
    vi.mocked(command).mockImplementation(((cmd: string, a: { offset: number; limit: number }) => {
      if (cmd !== "get_problems") return impl(cmd, a);
      asks.push({ offset: a.offset, limit: a.limit });
      const n = Math.max(0, Math.min(a.limit, 10_000, 12_000 - a.offset));
      return Promise.resolve({ groups: Array.from({ length: n }, (_, i) => group(a.offset + i + 100)), total: 12_000, uncaught: null });
    }) as never);
    const { getByTestId, container } = render(<Problems />);
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]").length).toBeGreaterThan(0));
    // 51 pages are 10,200 rows
    for (let want = 400; want <= 10_200; want += 200) {
      await act(async () => fireEvent.scroll(getByTestId("problems-list")));
      await vi.waitFor(() => expect(asks.some((a) => a.offset + a.limit >= want)).toBe(true));
      await act(async () => new Promise((r) => setTimeout(r, 20)));
    }
    expect(asks.slice(-2)).toEqual([{ offset: 0, limit: 10_000 }, { offset: 10_000, limit: 200 }]);
  });

  test("the Problems tab shows the count of uncaught problems once the run is done", async () => {
    await startFixtureRun("exception");
    render(<BottomTabs />);
    const tab = screen.getByRole("tab", { name: /Problems/ });
    await vi.waitFor(() => expect(within(tab).getByLabelText("1 uncaught")).toHaveTextContent("1"));
  });

  test.each([
    ["en", 1, "1 uncaught"],
    ["en", 2, "2 uncaught"],
    ["it", 1, "1 non catturata"],
    ["it", 2, "2 non catturate"],
  ])("the badge label of the Problems tab in %s with %i uncaught reads %s", async (lng, count, label) => {
    onTestFinished(() => void i18n.changeLanguage("en"));
    await i18n.changeLanguage(lng);
    render(<BottomTabs />);
    await act(async () => useApp.setState({ problemCount: count }));
    expect(screen.getByLabelText(label)).toHaveTextContent(String(count));
  });

  test("a live propagating row is not counted on the tab", async () => {
    await startFixtureRun("exception", { live: true });
    const { container } = render(<BottomTabs />);
    await vi.waitFor(() => expect(container.querySelector('[data-badge="propagating"]')).not.toBeNull());
    expect(within(screen.getByRole("tab", { name: "Problems" })).queryByLabelText(/uncaught/)).toBeNull();
  });
});

const group = (origin: number, message = `m${origin}`): ProblemGroup => ({ origin, first_step: 1, last_step: 1, type: "ValueError", message, caught: true, frames: 1 });

describe("virtualized list and slow refreshes (S20)", () => {
  test("5,001 groups: the last one is reached with a bounded number of rows mounted, and the selection is kept", async () => {
    // jsdom has no layout: the scroll height is the height of the sizer the list renders
    const height = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", {
      configurable: true,
      get(this: Element): number {
        return parseFloat((this.firstElementChild as HTMLElement | null)?.style.height ?? "0") || 0;
      },
    });
    onTestFinished(() => {
      if (height) Object.defineProperty(Element.prototype, "scrollHeight", height);
    });
    await startFixtureRun("exception");
    const uncaught: ProblemGroup = { origin: UNCAUGHT, first_step: UNCAUGHT, last_step: UNCAUGHT, type: "IndexError", message: "list index out of range", caught: false, frames: 1 };
    const all = [...Array.from({ length: 5000 }, (_, i) => group(1000 + i)), uncaught];
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, a: { offset: number; limit: number }) =>
      cmd === "get_problems" ? Promise.resolve({ groups: all.slice(a.offset, a.offset + a.limit), total: all.length, uncaught }) : impl(cmd, a)) as never);
    const { container, getByTestId } = render(<Problems />);
    const list = getByTestId("problems-list");
    const mounted = (): number => container.querySelectorAll("[data-origin]").length;
    const scrollTo = (top: number): void => {
      Object.defineProperty(list, "scrollTop", { configurable: true, writable: true, value: top });
      fireEvent.scroll(list);
    };
    await vi.waitFor(() => expect(row(container, UNCAUGHT)).toBeDefined());
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    for (let i = 0; i < 60 && !container.querySelector('[data-origin="5999"]'); i++) {
      await act(async () => {
        scrollTo(list.scrollHeight);
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(mounted()).toBeLessThan(40);
    }
    expect(container.querySelector('[data-origin="5999"]')).not.toBeNull();
    expect(mounted()).toBeGreaterThan(0);
    expect(block(container)).not.toBeNull();

    await act(async () => scrollTo(0));
    await vi.waitFor(() => expect(row(container, UNCAUGHT)).toHaveAttribute("aria-pressed", "true"));
    expect(mounted()).toBeLessThan(40);
  });

  test("a refresh that takes longer than the throttle still fills the list before done", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 8 });
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, a: Record<string, unknown>) =>
      cmd === "get_problems" ? new Promise((r) => setTimeout(() => r(impl(cmd, a)), 700)) : impl(cmd, a)) as never);
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const { container } = render(<Problems />);
    b.trace.n = 20;
    for (let i = 0; i < 40; i++) {
      await act(async () => {
        b.emit({ t: "progress", steps: 9 + i });
        await vi.advanceTimersByTimeAsync(100);
      });
    }
    // 4 s of progress, every request answered 700 ms later: rows are shown without waiting for done
    expect(origins(container)).toEqual([UNCAUGHT, CAUGHT]);
  });

  test("a reply to an older request that arrives after a newer one is dropped", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 8 });
    const replies = [
      { delay: 1500, groups: [group(111)] },
      { delay: 100, groups: [group(222)] },
    ];
    let k = 0;
    vi.mocked(command).mockImplementation(((cmd: string) => {
      if (cmd !== "get_problems") return Promise.resolve(null);
      const r = replies[k++] ?? { delay: 0, groups: [] };
      return new Promise((res) => setTimeout(() => res({ groups: r.groups, total: r.groups.length, uncaught: null }), r.delay));
    }) as never);
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const { container } = render(<Problems />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(600)));
    await act(async () => b.emit({ t: "progress", steps: 9 }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(origins(container)).toEqual([222]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1500)));
    expect(origins(container)).toEqual([222]);
    expect(k).toBe(2);
  });
});
