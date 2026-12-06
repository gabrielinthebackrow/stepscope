import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import "@/i18n";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { CallRow } from "@/trace/types";
import { goTo } from "@/controller";
import { resetApp, startFixtureRun, type Backend } from "@/test-support";
import { CALLS_PAGE, useCalls } from "./calls";
import { CallTree, flatten } from "./CallTree";

beforeEach(() => resetApp());

// jsdom has no layout: give every scroll area a 240px viewport (10 rows of 24px), and the width that a test sets (0: not measured).
const saved = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
const savedWidth = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
let width = 0;
beforeAll(() => {
  Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => 240 });
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: (): number => width });
  // like the real one, it reports the size when it starts to observe
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe(): void { this.cb(); } unobserve(): void {} disconnect(): void {} });
});
afterAll(() => {
  if (saved) Object.defineProperty(Element.prototype, "clientHeight", saved);
  if (savedWidth) Object.defineProperty(Element.prototype, "clientWidth", savedWidth);
  vi.unstubAllGlobals();
});
beforeEach(() => {
  width = 0;
});

const tree = (): HTMLElement => screen.getByRole("tree");
const items = (): HTMLElement[] => within(tree()).queryAllByRole("treeitem");
const level = (el: HTMLElement): number => Number(el.getAttribute("aria-level"));
const rowOf = (text: string): HTMLElement => {
  const hit = items().find((r) => r.textContent?.includes(text));
  if (!hit) throw new Error(`no row with ${text}: ${items().map((r) => r.textContent).join(" | ")}`);
  return hit;
};
const cur = (): number | null => useApp.getState().cur;

/** A finished recursion run with the Call tree tab shown. */
async function shown(opts: { live?: boolean } = {}): Promise<Backend> {
  const b = await startFixtureRun("recursion", opts);
  useApp.setState({ bottomTab: "callTree" });
  render(<CallTree />);
  await waitFor(() => expect(items().length).toBeGreaterThan(1));
  return b;
}

describe("call tree (N2)", () => {
  test("rows show the function, its line and the return value, at the depth of the call", async () => {
    await shown();
    // The module call is the root, opened: its children are one level down
    const [root, fact] = items();
    expect(root?.textContent).toContain("<module>");
    expect(level(root as HTMLElement)).toBe(1);
    expect(fact?.textContent).toContain("fact");
    expect(fact?.textContent).toContain("line 1");
    expect(fact?.textContent).toContain("→ 120");
    expect(level(fact as HTMLElement)).toBe(2);
    expect(fact).toHaveAttribute("aria-expanded", "false");

    // Opening fact shows the call it made, one level deeper, with its own return value
    fireEvent.click(within(fact as HTMLElement).getByRole("button", { name: "Expand" }));
    await waitFor(() => expect(items().find((r) => r.textContent?.includes("→ 24"))).toBeDefined());
    expect(level(rowOf("→ 24"))).toBe(3);
    expect(fact).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(within(rowOf("→ 120")).getByRole("button", { name: "Collapse" }));
    expect(items().find((r) => r.textContent?.includes("→ 24"))).toBeUndefined();
  });

  test("a running call shows a marker and a call that raised says so", async () => {
    await shown({ live: true });
    const rows: CallRow[] = [
      { id: 90, parent: 1, func: "slow", file_id: 0, line: 3, start_step: 1, end_step: null, ret: null, child_count: 0 },
      { id: 91, parent: 1, func: "boom", file_id: 0, line: 4, start_step: 2, end_step: 5, ret: null, child_count: 0 },
    ];
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number }) =>
      cmd === "get_calls" && args.parent === 1 ? { calls: rows, total: 2 } : real(cmd, args)) as never);
    // Closing and opening the module call again asks it again
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Collapse" }));
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Expand" }));
    await waitFor(() => expect(rowOf("slow")).toBeDefined());
    expect(rowOf("slow").textContent).toContain("running");
    expect(rowOf("slow").textContent).not.toContain("→");
    expect(rowOf("boom").textContent).toContain("raised");
    expect(rowOf("boom").textContent).not.toContain("→");
  });

  test("after the run is stopped a call without an end step reads interrupted, a finished call keeps its result (S21, Q18)", async () => {
    const b = await shown({ live: true });
    const rows: CallRow[] = [
      { id: 90, parent: 1, func: "slow", file_id: 0, line: 3, start_step: 1, end_step: null, ret: null, child_count: 0 },
      { id: 91, parent: 1, func: "fine", file_id: 0, line: 4, start_step: 2, end_step: 5, ret: "7", child_count: 0 },
    ];
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number }) =>
      cmd === "get_calls" && args.parent === 1 ? { calls: rows, total: 2 } : real(cmd, args)) as never);
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Collapse" }));
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Expand" }));
    await waitFor(() => expect(rowOf("slow")).toBeDefined());
    // live: as before
    expect(rowOf("slow").textContent).toContain("running");
    expect(rowOf("fine").textContent).toContain("→ 7");

    await act(async () => b.emit({ t: "done", status: "stopped", steps: b.trace.n }));
    await waitFor(() => expect(rowOf("slow").textContent).toContain("interrupted"));
    expect(rowOf("slow").textContent).not.toContain("running");
    expect(rowOf("slow").textContent).not.toContain("→");
    expect(rowOf("slow").textContent).not.toContain("raised");
    expect(rowOf("fine").textContent).toContain("→ 7");
  });

  test("clicking a row moves cur to the first step of that call", async () => {
    await shown();
    expect(cur()).toBe(0);
    fireEvent.click(rowOf("→ 120"));
    await waitFor(() => expect(cur()).toBe(4)); // call 2 starts at step 4
  });

  test("hovering a call shows its first step, numbered from 1 like the timeline (S23)", async () => {
    await shown();
    const fact = rowOf("→ 120");
    expect(fact).toHaveAttribute("title", "Step 5"); // call 2 starts at step 4
    fireEvent.click(fact);
    await waitFor(() => expect(cur()).toBe(4));
  });

  test("a deep call is indented at most 40% of the width of the tree and shows its real depth (S11, Q19)", async () => {
    width = 500; // the cap is 200 px
    // jsdom has no layout: the content is 402 rows of 24px, and Element.scrollTo, which the virtualizer uses, does not exist
    const height = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: (): number => 402 * 24 });
    onTestFinished(() => {
      if (height) Object.defineProperty(Element.prototype, "scrollHeight", height);
    });
    Object.defineProperty(Element.prototype, "scrollTo", {
      configurable: true,
      value(this: Element, o: ScrollToOptions): void {
        this.scrollTop = o.top ?? 0;
        this.dispatchEvent(new Event("scroll"));
      },
    });
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "scrollTo"));
    await startFixtureRun("recursion");
    // A chain: call k is the only child of call k - 1, down to call 402 (count(400) and the module)
    const last = 402;
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number }) => {
      if (cmd === "locate_call") return Array.from({ length: last }, (_, i) => ({ id: i + 1, parent: i, offset: 0 }));
      if (cmd !== "get_calls") return real(cmd, args);
      const id = args.parent + 1;
      const calls: CallRow[] = id > last ? [] : [{ id, parent: args.parent, func: `f${id}`, file_id: 0, line: 1, start_step: 1, end_step: 2, ret: "None", child_count: id < last ? 1 : 0 }];
      return { calls, total: calls.length };
    }) as never);
    const snap = useApp.getState().snap;
    if (!snap) throw new Error("no snapshot");
    act(() => useApp.setState({ snap: { ...snap, meta: { ...snap.meta, call_id: last } } }));
    useApp.setState({ bottomTab: "callTree" });
    render(<CallTree />);
    await waitFor(() => expect(items().length).toBeGreaterThan(1));

    fireEvent.click(screen.getByRole("button", { name: "Reveal current call" }));
    const at = (level: number): HTMLElement | undefined => items().find((r) => r.getAttribute("aria-level") === String(level));
    await waitFor(() => expect(at(last)).toBeDefined());
    expect(at(last)?.style.paddingLeft).toBe("208px"); // 8 + the cap of 200
    expect(at(last)?.querySelector("[data-depth]")?.textContent).toBe("402");
    expect(at(last)).toHaveAttribute("aria-level", "402");

    // Near the top the rows are indented as before, with no number
    tree().scrollTop = 0;
    fireEvent.scroll(tree());
    await waitFor(() => expect(at(4)).toBeDefined());
    expect(at(4)?.style.paddingLeft).toBe("50px"); // 8 + 3 * 14
    expect(at(4)?.querySelector("[data-depth]")).toBeNull();
  });

  test("the keyboard walks the tree: Down, Right to expand, Enter to jump, Left to collapse", async () => {
    await shown();
    act(() => tree().focus());
    expect(tree()).toHaveFocus();
    fireEvent.keyDown(tree(), { key: "ArrowDown" }); // module -> fact
    expect(tree().getAttribute("aria-activedescendant")).toBe(rowOf("→ 120").id);
    fireEvent.keyDown(tree(), { key: "ArrowRight" }); // opens fact
    await waitFor(() => expect(items().find((r) => r.textContent?.includes("→ 24"))).toBeDefined());
    fireEvent.keyDown(tree(), { key: "ArrowRight" }); // already open: goes to its first child
    expect(tree().getAttribute("aria-activedescendant")).toBe(rowOf("→ 24").id);
    fireEvent.keyDown(tree(), { key: "Enter" });
    await waitFor(() => expect(cur()).toBe(7)); // call 3 starts at step 7
    fireEvent.keyDown(tree(), { key: "ArrowLeft" }); // a closed call: goes to its parent
    expect(tree().getAttribute("aria-activedescendant")).toBe(rowOf("→ 120").id);
    fireEvent.keyDown(tree(), { key: "ArrowLeft" }); // an open call: closes
    expect(rowOf("→ 120")).toHaveAttribute("aria-expanded", "false");
    expect(items().find((r) => r.textContent?.includes("→ 24"))).toBeUndefined();
    fireEvent.keyDown(tree(), { key: "ArrowUp" });
    expect(tree().getAttribute("aria-activedescendant")).toBe(rowOf("<module>").id);
  });

  test("100k children: the DOM stays bounded, and the page under the scroll position is loaded on demand", async () => {
    const b = await startFixtureRun("recursion");
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    const total = 100_000;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number; offset: number; limit: number }) => {
      if (cmd !== "get_calls" || args.parent !== 1) return real(cmd, args);
      b.log.push({ cmd, args });
      const n = Math.max(0, Math.min(args.limit, total - args.offset));
      const calls: CallRow[] = Array.from({ length: n }, (_, i) => ({
        id: 1000 + args.offset + i, parent: 1, func: `child${args.offset + i}`, file_id: 0, line: 1, start_step: 1, end_step: 2, ret: "None", child_count: 0,
      }));
      return { calls, total };
    }) as never);
    useApp.setState({ bottomTab: "callTree" });
    render(<CallTree />);
    await waitFor(() => expect(items().length).toBeGreaterThan(5));
    expect(items().length).toBeLessThan(100);
    expect(tree().textContent).toContain("child0");

    tree().scrollTop = 24 * 50_000;
    fireEvent.scroll(tree());
    await waitFor(() => expect(b.log.some((l) => l.cmd === "get_calls" && l.args.parent === 1 && (l.args.offset as number) === 49_800)).toBe(true));
    await waitFor(() => expect(tree().textContent).toContain("child49999"));
    expect(items().length).toBeLessThan(100);
    expect(items().find((r) => r.textContent?.includes("child0"))).toBeUndefined();
  });

  test("500,000 children: the pages not loaded are ranges, and End then Enter reaches the exact last call (T17)", async () => {
    const total = 500_000;
    // jsdom has no layout: the content is the root and its children, and Element.scrollTo, which the virtualizer uses, does not exist
    const height = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: (): number => (total + 1) * 24 });
    onTestFinished(() => {
      if (height) Object.defineProperty(Element.prototype, "scrollHeight", height);
    });
    Object.defineProperty(Element.prototype, "scrollTo", {
      configurable: true,
      value(this: Element, o: ScrollToOptions): void {
        this.scrollTop = o.top ?? 0;
        this.dispatchEvent(new Event("scroll"));
      },
    });
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "scrollTo"));
    const b = await startFixtureRun("recursion");
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number; offset: number; limit: number }) => {
      if (cmd !== "get_calls" || args.parent !== 1) return real(cmd, args);
      b.log.push({ cmd, args });
      const n = Math.max(0, Math.min(args.limit, total - args.offset));
      const calls: CallRow[] = Array.from({ length: n }, (_, i) => ({
        id: 1000 + args.offset + i, parent: 1, func: `child${args.offset + i}`, file_id: 0, line: 1, start_step: args.offset + i === total - 1 ? 9 : 1, end_step: 10, ret: "None", child_count: 0,
      }));
      return { calls, total };
    }) as never);
    useApp.setState({ bottomTab: "callTree" });
    render(<CallTree />);
    await waitFor(() => expect(tree().textContent).toContain("child0"));
    // The JS entries of the children: the rows of the loaded pages, and one range for the rest
    const childEntries = (): number => flatten(useCalls.getState().parents).items.filter((it) => it.parent === 1).length;
    expect(childEntries()).toBe(CALLS_PAGE + 1);
    expect(flatten(useCalls.getState().parents).count).toBe(1 + total);
    act(() => tree().focus());

    fireEvent.keyDown(tree(), { key: "End" });
    await waitFor(() => expect(tree().textContent).toContain(`child${total - 1}`));
    expect(childEntries()).toBe(2 * CALLS_PAGE + 1);
    expect(b.log.filter((l) => l.cmd === "get_calls" && l.args.parent === 1).map((l) => l.args.offset)).toEqual([0, total - CALLS_PAGE]);
    expect(tree().getAttribute("aria-activedescendant")).toBe(rowOf(`child${total - 1}`).id);
    fireEvent.keyDown(tree(), { key: "Enter" });
    await waitFor(() => expect(cur()).toBe(9));
  });

  test("the keyboard focus on a row that is still loading stays on it when its page arrives (S10)", async () => {
    // jsdom has no layout: the content is 651 rows of 24px, and Element.scrollTo, which the virtualizer uses, does not exist
    const height = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: (): number => 651 * 24 });
    onTestFinished(() => {
      if (height) Object.defineProperty(Element.prototype, "scrollHeight", height);
    });
    Object.defineProperty(Element.prototype, "scrollTo", {
      configurable: true,
      value(this: Element, o: ScrollToOptions): void {
        this.scrollTop = o.top ?? 0;
        this.dispatchEvent(new Event("scroll"));
      },
    });
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "scrollTo"));
    const b = await startFixtureRun("recursion");
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    const total = 650;
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number; offset: number; limit: number }) => {
      if (cmd !== "get_calls" || args.parent !== 1) return real(cmd, args);
      b.log.push({ cmd, args });
      if (args.offset === 600) await held;
      const n = Math.max(0, Math.min(args.limit, total - args.offset));
      const calls: CallRow[] = Array.from({ length: n }, (_, i) => ({
        id: 1000 + args.offset + i, parent: 1, func: `child${args.offset + i}`, file_id: 0, line: 1, start_step: args.offset + i === 649 ? 9 : 1, end_step: 10, ret: "None", child_count: 0,
      }));
      return { calls, total };
    }) as never);
    useApp.setState({ bottomTab: "callTree" });
    render(<CallTree />);
    await waitFor(() => expect(tree().textContent).toContain("child0"));
    act(() => tree().focus());

    fireEvent.keyDown(tree(), { key: "End" });
    await waitFor(() => expect(b.log.some((l) => l.cmd === "get_calls" && l.args.parent === 1 && l.args.offset === 600)).toBe(true));
    const activeRow = (): HTMLElement | null => document.getElementById(tree().getAttribute("aria-activedescendant") ?? "");
    expect(activeRow()).toHaveAttribute("aria-busy", "true");

    await act(async () => release());
    await waitFor(() => expect(tree().textContent).toContain("child649"));
    expect(tree().getAttribute("aria-activedescendant")).toBe(rowOf("child649").id);
    expect(activeRow()).not.toHaveAttribute("aria-busy");
    fireEvent.keyDown(tree(), { key: "Enter" });
    await waitFor(() => expect(cur()).toBe(9));
  });

  test("the module call opens when its first child arrives, and a collapse by the user is kept (S22)", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: { parent: number }) => Promise<{ calls: CallRow[]; total: number }>;
    let children = 0;
    let roots = 0;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number }) => {
      const reply = await real(cmd, args);
      if (cmd !== "get_calls" || args.parent !== 0) return reply;
      roots++;
      return { ...reply, calls: reply.calls.map((c) => ({ ...c, child_count: children })) };
    }) as never);
    useApp.setState({ bottomTab: "callTree" });
    render(<CallTree />);
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(rowOf("<module>")).not.toHaveAttribute("aria-expanded");

    // The first refresh that brings a child opens the module and shows it
    children = 1;
    const refreshed = roots;
    act(() => b.emit({ t: "progress", steps: b.trace.n + 1 }));
    await waitFor(() => expect(roots).toBeGreaterThan(refreshed));
    await waitFor(() => expect(rowOf("fact")).toBeDefined());
    expect(rowOf("<module>")).toHaveAttribute("aria-expanded", "true");

    // The user collapses it: a later refresh leaves it collapsed
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Collapse" }));
    await waitFor(() => expect(items()).toHaveLength(1));
    const collapsed = roots;
    act(() => b.emit({ t: "progress", steps: b.trace.n + 2 }));
    await waitFor(() => expect(roots).toBeGreaterThan(collapsed));
    await act(async () => undefined);
    expect(items()).toHaveLength(1);
    expect(rowOf("<module>")).toHaveAttribute("aria-expanded", "false");
  });

  test("the row of the call that owns the current step is marked, and only when it is loaded", async () => {
    await shown();
    const current = (): HTMLElement[] => items().filter((r) => r.hasAttribute("aria-current"));
    // Step 0 belongs to the module call
    expect(current().map((r) => r.textContent)).toEqual([rowOf("<module>").textContent]);
    fireEvent.click(within(rowOf("→ 120")).getByRole("button", { name: "Expand" }));
    await waitFor(() => expect(items().find((r) => r.textContent?.includes("→ 24"))).toBeDefined());
    // Step 7 is inside the second fact call (call 3, returns 24)
    await act(() => goTo(7));
    await waitFor(() => expect(current()).toHaveLength(1));
    expect(current()[0]).toBe(rowOf("→ 24"));
    expect(current()[0]).toHaveAttribute("aria-current", "true");
    // Step 10 is inside call 4, whose parent is not open: no row is marked
    await act(() => goTo(10));
    await waitFor(() => expect(cur()).toBe(10));
    expect(current()).toHaveLength(0);
  });

  test("Reveal opens the ancestors of the current call, selects its row and moves nothing else (N4)", async () => {
    const b = await shown();
    // Step 13 is the start of call 5, the fifth fact: module, fact, fact, fact, fact above it
    await act(() => goTo(13));
    await waitFor(() => expect(useApp.getState().snap?.meta.call_id).toBe(5));
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Collapse" }));
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(items().some((r) => r.hasAttribute("aria-current"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Reveal current call" }));
    await waitFor(() => expect(items().find((r) => r.hasAttribute("aria-current"))?.getAttribute("aria-selected")).toBe("true"));
    const here = items().find((r) => r.hasAttribute("aria-current")) as HTMLElement;
    expect(here.textContent).toContain("→ 2");
    expect(level(here)).toBe(5);
    expect(tree().getAttribute("aria-activedescendant")).toBe(here.id);
    // the four fact calls and the module call above it are open
    const open = items().filter((r) => r.getAttribute("aria-expanded") === "true");
    expect(open.map((r) => r.textContent?.match(/→ (\d+)/)?.[1] ?? "module")).toEqual(["module", "120", "24", "6"]);
    expect(b.log.filter((c) => c.cmd === "locate_call").map((c) => c.args.callId)).toEqual([5]);
    expect(cur()).toBe(13); // no jump
  });

  test("Reveal asks the page of the path where the call is, when it is not the first one", async () => {
    // jsdom has no layout: the content is 503 rows of 24px, and Element.scrollTo, which the virtualizer uses, does not exist
    const height = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");
    Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: (): number => 503 * 24 });
    onTestFinished(() => {
      if (height) Object.defineProperty(Element.prototype, "scrollHeight", height);
    });
    Object.defineProperty(Element.prototype, "scrollTo", {
      configurable: true,
      value(this: Element, o: ScrollToOptions): void {
        this.scrollTop = o.top ?? 0;
        this.dispatchEvent(new Event("scroll"));
      },
    });
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "scrollTo"));
    const b = await shown();
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    const total = 500;
    vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number; offset: number; limit: number }) => {
      if (cmd === "locate_call") return [{ id: 1, parent: 0, offset: 0 }, { id: 2, parent: 1, offset: 0 }, { id: 1450, parent: 2, offset: 450 }];
      if (cmd !== "get_calls" || args.parent !== 2) return real(cmd, args);
      b.log.push({ cmd, args });
      const n = Math.max(0, Math.min(args.limit, total - args.offset));
      const calls: CallRow[] = Array.from({ length: n }, (_, i) => ({
        id: 1000 + args.offset + i, parent: 2, func: `child${args.offset + i}`, file_id: 0, line: 1, start_step: 1, end_step: 2, ret: "None", child_count: 0,
      }));
      return { calls, total };
    }) as never);
    const snap = useApp.getState().snap;
    if (!snap) throw new Error("no snapshot");
    act(() => useApp.setState({ snap: { ...snap, meta: { ...snap.meta, call_id: 1450 } } }));
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Collapse" }));
    await waitFor(() => expect(items()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Reveal current call" }));
    await waitFor(() => expect(b.log.some((l) => l.cmd === "get_calls" && l.args.parent === 2 && l.args.offset === 400)).toBe(true));
    await waitFor(() => expect(items().find((r) => r.hasAttribute("aria-current"))?.textContent).toContain("child450"));
    expect(items().length).toBeLessThan(100); // scrolled to the row, not rendering the whole level
  });

  test("Reveal on a call that locate_call does not place in the tree does nothing", async () => {
    await shown();
    const real = vi.mocked(command).getMockImplementation() as (cmd: string, args: unknown) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: unknown) => (cmd === "locate_call" ? Promise.resolve([]) : real(cmd, args))) as never);
    fireEvent.click(within(rowOf("<module>")).getByRole("button", { name: "Collapse" }));
    await waitFor(() => expect(items()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Reveal current call" }));
    await waitFor(() => expect(vi.mocked(command)).toHaveBeenCalledWith("locate_call", expect.anything()));
    await act(async () => undefined);
    expect(items()).toHaveLength(1);
    expect(useApp.getState().error).toBeNull();
  });

  test("without a run it says where the call tree will appear", () => {
    useApp.setState({ bottomTab: "callTree" });
    render(<CallTree />);
    expect(screen.queryByRole("tree")).toBeNull();
    expect(screen.getByText("The call tree appears here.")).toBeInTheDocument();
  });
});
