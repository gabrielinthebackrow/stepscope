import { act, cleanup, render } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import i18n from "@/i18n";
import { fixtures } from "@/trace/fixtures";
import { FixtureTrace } from "@/trace/mock";
import { reconstruct } from "@/trace/reconstruct";
import type { Frame } from "@/trace/types";
import { Frames } from "./Frames";

beforeEach(() => i18n.changeLanguage("en"));

const frame = (extra: Partial<Frame> = {}): Frame => ({ fid: 1, name: "f", file_id: 0, line: 3, vars: { n: { v: 1 } }, ...extra });

describe("the exception row of a frame card (C4)", () => {
  test("a frame with an exception in flight shows a red row with its text, in English and in Italian", async () => {
    const { container } = render(<Frames frames={[frame({ exc: "KeyError('k')" })]} />);
    const row = container.querySelector("[data-exc]");
    expect(row?.textContent).toBe("Exception: KeyError('k')");
    expect(row?.className).toContain("text-danger");
    await act(() => i18n.changeLanguage("it"));
    expect(container.querySelector("[data-exc]")?.textContent).toBe("Eccezione: KeyError('k')");
  });

  test("a frame without one has no row, and the row comes with the return value, not instead of it", () => {
    const none = render(<Frames frames={[frame()]} />);
    expect(none.container.querySelector("[data-exc]")).toBeNull();
    none.unmount();
    const both = render(<Frames frames={[frame({ exc: "ValueError()", ret: { v: 2 } })]} />);
    expect(both.container.querySelector("[data-exc]")?.textContent).toBe("Exception: ValueError()");
    expect(both.container.querySelector("[data-ret]")).not.toBeNull();
  });

  test("a long text wraps inside the card", () => {
    const { container } = render(<Frames frames={[frame({ exc: "ValueError('" + "x".repeat(150) + "')" })]} />);
    expect(container.querySelector("[data-exc]")?.className).toContain("overflow-wrap:anywhere");
  });

  // exception_flight (scripts/gen_fixtures.py): the frames that show the row at each step, from the trace as the app reads it.
  const fx = fixtures.find((f) => f.name === "exception_flight");
  if (!fx) throw new Error("missing fixture exception_flight");
  const t = new FixtureTrace(fx);
  const snaps = reconstruct(t.getSteps(0, t.n), 0);
  /** The steps where some frame shows the row. */
  const withRow = snaps.filter((s) => s.state.frames.some((f) => f.exc !== undefined)).map((s) => s.meta.idx);
  const at = (idx: number): string[] => snaps[idx]?.state.frames.flatMap((f) => (f.exc === undefined ? [] : [`${f.name}: ${f.exc}`])) ?? [];

  test("raised in a callee: the row is on the frame of the raise, through the finally, to the end of the frame", () => {
    const text = "ZeroDivisionError('integer division or modulo by zero')";
    expect(at(16)).toEqual([]); // the line that will divide
    expect(at(17)).toEqual([`inner: ${text}`]); // the exception step
    expect(at(18)).toEqual([`inner: ${text}`]); // the lines of the finally
    expect(at(19)).toEqual([`inner: ${text}`]);
    expect(at(20)).toEqual([`inner: ${text}`]); // inner returns by the exception
  });

  test("propagated: the caller gets the row at its own exception step, and the frame that ended loses it", () => {
    const text = "ZeroDivisionError('integer division or modulo by zero')";
    expect(at(21)).toEqual([`outer: ${text}`]);
    expect(at(22)).toEqual([`outer: ${text}`]);
    expect(at(23)).toEqual([`<module>: ${text}`]);
    expect(at(24)).toEqual([]); // the except clause that caught it runs
  });

  test("raised in a comprehension: the row stays on the frame while its line runs again on the way out (3.12+)", () => {
    const text = "ValueError(\"invalid literal for int() with base 10: 'x'\")";
    expect(at(49)).toEqual([]); // the line of the comprehension, before it raises
    for (const idx of [50, 51, 52]) expect(at(idx)).toEqual([`convert: ${text}`]); // exception, line again, return
    expect(at(53)).toEqual([`<module>: ${text}`]);
    expect(at(54)).toEqual([]); // the except clause that caught it
  });

  test("raised in a nested comprehension: the row stays through the line that runs again for each level", () => {
    const text = "ValueError(\"invalid literal for int() with base 10: 'x'\")";
    expect(at(62)).toEqual([]);
    for (const idx of [63, 64, 65, 66]) expect(at(idx)).toEqual([`matrix: ${text}`]); // exception, two levels, return
    expect(at(67)).toEqual([`<module>: ${text}`]);
    expect(at(68)).toEqual([]); // the except clause that caught it
  });

  test("an except clause that does not match keeps the row, and so does the finally after it", () => {
    const text = "ValueError('w')";
    expect(at(75)).toEqual([]); // the raise line
    for (const idx of [76, 77, 78, 79]) expect(at(idx)).toEqual([`other: ${text}`]); // exception, except TypeError, finally, return
    expect(at(80)).toEqual([`<module>: ${text}`]);
    expect(at(81)).toEqual([]); // the except clause that does catch it
  });

  test("a with block that swallows it keeps the row until the block is left, also in the frames it calls", () => {
    expect(at(30)).toEqual([]);
    expect(at(31)).toEqual(["<module>: ValueError('swallowed')"]);
    expect(at(32)).toEqual(["<module>: ValueError('swallowed')"]); // the exit of the with
    expect(at(34)).toEqual(["<module>: ValueError('swallowed')"]); // __exit__ runs: the module frame is not the top one
    expect(at(36)).toEqual([]);
  });

  test("a re-raise: the row goes with the except clause", () => {
    expect(at(39)).toEqual(["<module>: KeyError('k')"]);
    expect(at(40)).toEqual([]);
    expect(at(41)).toEqual([]);
  });

  test("no other step of the program has a row", () => {
    expect(withRow).toEqual([17, 18, 19, 20, 21, 22, 23, 31, 32, 33, 34, 35, 39, 50, 51, 52, 53, 63, 64, 65, 66, 67, 76, 77, 78, 79, 80]);
  });
});

describe("the label of the return row of a frame card (C6)", () => {
  const row = (container: HTMLElement) => container.querySelector("[data-ret]");

  test("a yield is labelled Yield with the yielded value, in English and in Italian; a return keeps Returns / Restituisce", async () => {
    const { container, rerender } = render(<Frames frames={[frame({ ret: { v: 5 }, yielded: true })]} />);
    expect(row(container)?.textContent).toBe("Yield5");
    rerender(<Frames frames={[frame({ ret: { v: 5 } })]} />);
    expect(row(container)?.textContent).toBe("Returns5");
    await act(() => i18n.changeLanguage("it"));
    expect(row(container)?.textContent).toBe("Restituisce5");
    rerender(<Frames frames={[frame({ ret: { v: 5 }, yielded: true })]} />);
    expect(row(container)?.textContent).toBe("Yield5");
  });

  // generator_yield (scripts/gen_fixtures.py): the return row at each return step, from the trace as the app reads it.
  const fx = fixtures.find((f) => f.name === "generator_yield");
  if (!fx) throw new Error("missing fixture generator_yield");
  const t = new FixtureTrace(fx);
  const snaps = reconstruct(t.getSteps(0, t.n), 0);
  const labels = (idx: number): string[] => {
    const { container } = render(<Frames frames={snaps[idx]?.state.frames ?? []} />);
    const out = [...container.querySelectorAll("[data-ret]")].map((r) => r.textContent ?? "");
    cleanup();
    return out;
  };

  test("send and yield: each suspension of the generator is a Yield, the value is the yielded one", () => {
    expect(labels(12)).toEqual(["YieldNone"]); // next(g) runs to the first yield
    expect(labels(20)).toEqual(["Yield10.0"]); // g.send(10) yields the mean
  });

  test("yield from: the suspension of the delegate and of the delegating generator are Yields, the delegate return is not", () => {
    expect(labels(30)).toEqual(["Yield1"]); // inner yields 1
    expect(labels(31)).toEqual(["Yield1"]); // outer passes it on
    expect(labels(35)).toEqual(['Returns"fine"']); // inner returns "fine": StopIteration, a real return
    expect(labels(37)).toEqual(['Yield"fine"']); // outer yields r
    expect(labels(39)).toEqual(["ReturnsNone"]); // outer ends
  });

  test("a function return and the exception unwind of g.close() show no Yield; only the yields of the program do", () => {
    const yields = snaps.filter((s) => s.state.frames.some((f) => f.yielded)).map((s) => s.meta.idx);
    expect(yields).toEqual([12, 20, 30, 31, 37]);
    expect(labels(40)).toEqual(["ReturnsNone"]); // the module frame returns
    expect(labels(24)).toEqual([]); // close(): the generator leaves by GeneratorExit, no value
  });
});
