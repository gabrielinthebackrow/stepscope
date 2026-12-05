import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { discardTrace } from "@/controller";
import { holdReplies, resetApp, startFixtureRun, type Backend } from "@/test-support";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { CallRow } from "@/trace/types";
import { CALLS_PAGE, CALLS_THROTTLE, closeCalls, loadCallsPage, openCalls, useCalls } from "./calls";

beforeEach(() => resetApp());
afterEach(() => vi.useRealTimers());

const asked = (b: Backend): Record<string, unknown>[] => b.log.filter((l) => l.cmd === "get_calls").map((l) => l.args);
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

/** The root has `total` children, served from synthetic rows; any other command goes to the fixture backend. */
function serveChildren(b: Backend, total: number): void {
  const rest = vi.mocked(command).getMockImplementation() as (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  vi.mocked(command).mockImplementation((async (cmd: string, args: { parent: number; offset: number; limit: number }) => {
    if (cmd !== "get_calls") return rest(cmd, args);
    b.log.push({ cmd, args });
    const n = Math.max(0, Math.min(args.limit, total - args.offset));
    const calls: CallRow[] = Array.from({ length: n }, (_, i) => ({
      id: 2 + args.offset + i, parent: args.parent, func: "f", file_id: 0, line: 1, start_step: 0, end_step: null, ret: null, child_count: 0,
    }));
    return { calls, total };
  }) as never);
}

describe("call tree data (N1)", () => {
  test("opening a parent loads one page of 200 children, the root is parent 0", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    await openCalls(0);
    expect(asked(b)).toEqual([{ runId: 1, parent: 0, offset: 0, limit: CALLS_PAGE }]);
    expect(CALLS_PAGE).toBe(200);
    const node = useCalls.getState().parents[0];
    expect(node?.total).toBe(1);
    expect(node?.pages[0]?.map((c) => c.id)).toEqual([1]);
    await openCalls(0); // already loaded: no second request
    expect(asked(b)).toHaveLength(1);
  });

  test("page 2 loads on demand, and a page that is loaded is not asked again", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    serveChildren(b, 450);
    await openCalls(0);
    expect(useCalls.getState().parents[0]?.total).toBe(450);
    expect(Object.keys(useCalls.getState().parents[0]?.pages ?? {})).toEqual(["0"]);
    await loadCallsPage(0, 1);
    expect(asked(b).at(-1)).toEqual({ runId: 1, parent: 0, offset: 200, limit: 200 });
    expect(useCalls.getState().parents[0]?.pages[1]).toHaveLength(200);
    expect(useCalls.getState().parents[0]?.pages[1]?.[0]?.id).toBe(202);
    await loadCallsPage(0, 1);
    expect(asked(b)).toHaveLength(2);
  });

  test("a progress refreshes the expanded parents once within the throttle, and a close stops it", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    await openCalls(0);
    vi.useFakeTimers();
    const steps = useApp.getState().run?.steps ?? 0;
    for (let i = 1; i <= 3; i++) b.emit({ t: "progress", steps: steps + i });
    await settle();
    expect(asked(b)).toHaveLength(2); // the open, then one refresh for the three progress events
    await vi.advanceTimersByTimeAsync(CALLS_THROTTLE - 1);
    expect(asked(b)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); // the progress that came inside the window is served when it ends
    expect(asked(b)).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(5 * CALLS_THROTTLE);
    expect(asked(b)).toHaveLength(3);

    closeCalls(0);
    b.emit({ t: "progress", steps: steps + 10 });
    await vi.advanceTimersByTimeAsync(5 * CALLS_THROTTLE);
    expect(asked(b)).toHaveLength(3);
    expect(useCalls.getState().parents[0]).toBeUndefined();
  });

  test("the refresh asks again the pages that are loaded and sees the new end_step", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    serveChildren(b, 250);
    await openCalls(0);
    await loadCallsPage(0, 1);
    vi.useFakeTimers();
    b.emit({ t: "progress", steps: (useApp.getState().run?.steps ?? 0) + 1 });
    await settle();
    expect(asked(b).slice(2).map((a) => a.offset)).toEqual([0, 200]);
  });

  test("done refreshes once more at once, and nothing is left waiting", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    await openCalls(0);
    vi.useFakeTimers();
    const steps = useApp.getState().run?.steps ?? 0;
    b.emit({ t: "progress", steps: steps + 1 });
    await settle();
    b.emit({ t: "progress", steps: steps + 2 }); // inside the window: waits
    b.emit({ t: "done", status: "ok", steps: steps + 2 });
    await settle();
    expect(asked(b)).toHaveLength(3); // open, first progress, done
    await vi.advanceTimersByTimeAsync(5 * CALLS_THROTTLE);
    expect(asked(b)).toHaveLength(3);
  });

  test("a late reply of a replaced run is ignored and reports nothing", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    const held = holdReplies((cmd) => cmd === "get_calls");
    const opening = openCalls(0);
    const run = useApp.getState().run;
    if (!run) throw new Error("no run");
    // Run 2 replaces run 1 while the reply is on its way
    useApp.setState({ run: { ...run, id: 2 } });
    expect(useCalls.getState().parents).toEqual({});
    held.release();
    await opening;
    expect(useCalls.getState().parents).toEqual({});
    expect(useCalls.getState().runId).not.toBe(1);
    expect(useApp.getState().error).toBeNull();
    expect(b.log.filter((l) => l.cmd === "get_calls")).toHaveLength(1);
  });

  test("a new run or a discard clears the pages, and the next open starts from scratch", async () => {
    await startFixtureRun("recursion", { live: true });
    await openCalls(0);
    expect(useCalls.getState().parents[0]).toBeDefined();
    await discardTrace();
    expect(useCalls.getState().parents).toEqual({});
    await openCalls(0); // no run: nothing to ask
    expect(useCalls.getState().parents).toEqual({});
    await startFixtureRun("recursion", { live: true });
    expect(useCalls.getState().parents).toEqual({});
  });

  test("a failure of the query is reported through reportFor", async () => {
    await startFixtureRun("recursion", { live: true });
    vi.mocked(command).mockRejectedValue("boom");
    await openCalls(0);
    expect(useApp.getState().error).toBe("boom");
    expect(useCalls.getState().parents[0]).toBeUndefined();
  });
});
