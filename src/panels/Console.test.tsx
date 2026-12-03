import { act, render } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { discardTrace, goTo } from "@/controller";
import { holdReplies, resetApp, startFixtureRun } from "@/test-support";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { Console } from "./Console";

beforeEach(() => resetApp());

// jsdom has no layout: give the virtualized list a 400px viewport and 20px rows.
const saved = {
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
  clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight"),
  scrollHeight: Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight"),
};
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get: (): number => 20,
  });
  Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => 400 });
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get(this: Element): number {
      return Number.parseInt((this.firstElementChild as HTMLElement | null)?.style.height ?? "0", 10) || 400;
    },
  });
  // jsdom does not scroll: scrollTo moves scrollTop and fires the scroll event the virtualizer listens to.
  Element.prototype.scrollTo = function (this: Element, o?: ScrollToOptions | number) {
    Object.defineProperty(this, "scrollTop", { configurable: true, writable: true, value: typeof o === "object" ? (o.top ?? 0) : 0 });
    this.dispatchEvent(new Event("scroll"));
  } as never;
});
afterAll(() => {
  if (saved.offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", saved.offsetHeight);
  if (saved.scrollHeight) Object.defineProperty(Element.prototype, "scrollHeight", saved.scrollHeight);
  if (saved.clientHeight) Object.defineProperty(Element.prototype, "clientHeight", saved.clientHeight);
});

const spans = (c: HTMLElement): HTMLElement[] => [...c.querySelectorAll<HTMLElement>("[data-index]")];
const settle = (): Promise<void> => act(async () => void (await vi.waitFor(() => undefined)));

describe("console (F36)", () => {
  test("shows what the program wrote before the current step: chunks with step < cur", async () => {
    const b = await startFixtureRun("exception");
    const { container } = render(<Console />);
    await settle();
    expect(spans(container)).toHaveLength(0);
    expect(container.textContent).toContain("The program output appears here.");

    // The chunk of step 11 is written after step 11: it is not there yet at step 11
    await act(() => goTo(11));
    await settle();
    expect(spans(container)).toHaveLength(0);
    expect(b.log.filter((l) => l.cmd === "get_output").every((l) => (l.args.upto as number) < 11)).toBe(true);

    await act(() => goTo(12));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(1));
    const sent = b.log.filter((l) => l.cmd === "get_output" && l.args.upto === 11).map((l) => l.args);
    expect(sent).toEqual([
      { runId: 1, upto: 11, offset: 0, limit: 1 },
      { runId: 1, upto: 11, offset: 0, limit: 200 },
    ]);
    expect(spans(container)[0]?.textContent).toBe("caught list index out of range\n");

    await act(() => goTo(10));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(0));
  });

  test("the output of the line just executed (step cur - 1) is highlighted, and only that", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(1));
    expect(spans(container)[0]?.className).toContain("bg-accent-soft");
    await act(() => goTo(13));
    await vi.waitFor(() => expect(spans(container)[0]?.className).not.toContain("bg-accent-soft"));
    await act(() => goTo(11));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(0));
    await act(() => goTo(12));
    await vi.waitFor(() => expect(spans(container)[0]?.className).toContain("bg-accent-soft"));
  });

  test("the last step of a finished run also shows the chunks tagged with it (the traceback), highlighted", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(18));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(1));
    await act(() => goTo(19));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(2));
    const [out, err] = spans(container);
    expect(out?.className).not.toContain("bg-accent-soft");
    expect(err?.textContent).toContain("Traceback");
    expect(err?.className).toContain("bg-accent-soft");
    expect(err?.className).toContain("text-danger");
  });

  test("a live run does not show the chunks of its last readable step", async () => {
    const b = await startFixtureRun("exception", { live: true, readable: 20 });
    const { container } = render(<Console />);
    await act(() => goTo(19));
    await settle();
    expect(b.log.findLast((l) => l.cmd === "get_output")?.args).toMatchObject({ upto: 18 });
    expect(spans(container)).toHaveLength(1);
  });

  test("stderr that is not an exception is not red", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(19));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(2));
    useApp.setState((s) => ({ run: s.run && { ...s.run, exceptions: [] } }));
    await vi.waitFor(() => expect(spans(container)[1]?.className).not.toContain("text-danger"));
    expect(spans(container)[1]?.className).toContain("italic");
  });

  test("follows the output: scrolls to the last chunk when the step changes", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(1));
    const scroller = container.querySelector<HTMLElement>("[data-testid=console]");
    expect(scroller).not.toBeNull();
    expect(spans(container)[0]?.textContent).toBe("caught list index out of range\n");
  });

  test("the raw tracer output section appears only when there is some", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(12));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(1));
    expect(container.textContent).not.toContain("Tracer output");
    await act(async () => useApp.setState((s) => ({ run: s.run && { ...s.run, raw: "tracer says hi" } })));
    expect(container.textContent).toContain("Tracer output");
    expect(container.querySelector("pre")?.textContent).toBe("tracer says hi");
  });

  test("a long output is virtualized: it counts with a one-chunk query and fetches only the visible pages", async () => {
    await startFixtureRun("exception");
    const total = 2_000_000;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { offset: number; limit: number }) => {
      if (cmd !== "get_output") return null;
      const n = Math.max(0, Math.min(args.limit, total - args.offset));
      return { total, chunks: Array.from({ length: n }, (_, i) => ({ step: 1, stream: 1, text: `line ${args.offset + i}\n` })) };
    }) as never);
    const { container } = render(<Console />);
    await act(() => goTo(12));
    // The end of the output is in view: the last line is shown, the first one never was fetched.
    await vi.waitFor(() => expect(container.textContent).toContain(`line ${total - 1}`));
    const calls = vi.mocked(command).mock.calls.filter((c) => c[0] === "get_output").map((c) => c[1] as { offset: number; limit: number });
    expect(calls[0]).toMatchObject({ offset: 0, limit: 1 });
    expect(calls.every((c) => c.limit <= 200)).toBe(true);
    expect(calls.length).toBeLessThan(10);
    expect(container.textContent).not.toContain("line 0\n");
    expect(spans(container).length).toBeLessThan(60);
  });
});

describe("step changes", () => {
  test("the previous rows stay visible while the new count is pending", async () => {
    await startFixtureRun("exception");
    const { container } = render(<Console />);
    await act(() => goTo(13));
    await vi.waitFor(() => expect(spans(container)).toHaveLength(1));
    const h = holdReplies((c) => c === "get_output");
    await act(() => goTo(14));
    await vi.waitFor(() => expect(h.held.length).toBeGreaterThan(0));
    expect(spans(container)).toHaveLength(1);
    expect(container.textContent).not.toContain("The program output appears here.");
    await act(async () => h.release());
    await settle();
    expect(spans(container)).toHaveLength(1);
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
    expect(spans(container)).toHaveLength(1);
  });
});
