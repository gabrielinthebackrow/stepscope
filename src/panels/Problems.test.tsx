import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { resetApp, startFixtureRun } from "@/test-support";
import { BottomTabs } from "@/components/BottomTabs";
import type { ProblemGroup } from "@/trace/types";
import { Problems } from "./Problems";

beforeEach(() => resetApp());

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
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]")).toHaveLength(201));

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
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]").length).toBe(asks[0]?.limit));
    expect(asks.map((a) => a.offset)).toEqual([0]);

    await act(async () => fireEvent.scroll(getByTestId("problems-list")));
    await vi.waitFor(() => expect(container.querySelectorAll("[data-origin]")).toHaveLength((asks[0]?.limit ?? 0) * 2));
    expect(asks.some((a) => a.offset === asks[0]?.limit)).toBe(true);
  });

  test("the Problems tab shows the count of uncaught problems once the run is done", async () => {
    await startFixtureRun("exception");
    render(<BottomTabs />);
    const tab = screen.getByRole("tab", { name: /Problems/ });
    await vi.waitFor(() => expect(within(tab).getByLabelText("1 uncaught")).toHaveTextContent("1"));
  });

  test("a live propagating row is not counted on the tab", async () => {
    await startFixtureRun("exception", { live: true });
    const { container } = render(<BottomTabs />);
    await vi.waitFor(() => expect(container.querySelector('[data-badge="propagating"]')).not.toBeNull());
    expect(within(screen.getByRole("tab", { name: "Problems" })).queryByLabelText(/uncaught/)).toBeNull();
  });
});
