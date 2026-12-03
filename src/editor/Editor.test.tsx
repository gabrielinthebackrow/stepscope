import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { discardTrace, goTo } from "@/controller";
import { holdReplies, resetApp, startFixtureRun } from "@/test-support";
import { fake, TARGET } from "@/test-monaco";
import { useApp, type RunInfo } from "@/store";
import { EditorPane } from "./Editor";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
});

beforeEach(() => {
  resetApp();
  fake.reset();
});

const tabs = [
  { id: "t1", path: "/project/main.py", name: "main.py", text: "x = 1\n", dirty: false },
  { id: "t2", path: "/project/other.py", name: "other.py", text: "y = 2\n", dirty: false },
];

async function mount(): Promise<void> {
  render(<EditorPane />);
  await vi.waitFor(() => expect(fake.mounts).toBe(1));
}

const lines = (cls: string): number[] =>
  fake.decorations.filter((d) => d.options.className === cls).map((d) => d.range.startLineNumber);

describe("python highlighting (F1)", () => {
  test("the pane gives Monaco the python language and a glyph margin for breakpoints and arrows", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.language).toBe("python");
    expect(fake.options.glyphMargin).toBe(true);
  });
});

describe("read only (F6)", () => {
  test("the editor is writable without a run and read-only while a run exists", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    expect(fake.options.readOnly).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => useApp.setState({ run: { id: 1, files: [], exceptions: [], steps: 0, raw: "", status: "running", done: null, entryTab: "t1", source: "" } as RunInfo }));
    expect(fake.options.readOnly).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Read-only");
  });

  test("an edit attempt shows the warning, 'Discard trace and edit' clears the run and unlocks the editor", async () => {
    await startFixtureRun("recursion");
    await mount();
    expect(fake.options.readOnly).toBe(true);
    await act(async () => fake.readOnlyEdit?.());
    expect(screen.getByRole("alert").textContent).toContain("Editing invalidates the trace");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Discard trace and edit" })));
    await vi.waitFor(() => expect(useApp.getState().run).toBeNull());
    expect(fake.options.readOnly).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useApp.getState().editWarning).toBe(false);
  });

  test("'Keep trace' dismisses the warning and the editor stays read-only", async () => {
    await startFixtureRun("recursion");
    await mount();
    await act(async () => fake.readOnlyEdit?.());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Keep trace" })));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useApp.getState().run).not.toBeNull();
    expect(fake.options.readOnly).toBe(true);
  });
});

describe("breakpoints (F5)", () => {
  test("a click on the glyph margin toggles the breakpoint of the active tab only", async () => {
    useApp.setState({ tabs, activeId: "t2" });
    await mount();
    await act(async () => fake.click(3, TARGET.GUTTER_GLYPH_MARGIN));
    expect(useApp.getState().breakpoints).toEqual({ t2: [3] });
    expect(lines("")).toEqual([]);
    expect(fake.decorations.filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint").map((d) => d.range.startLineNumber)).toEqual([3]);
    await act(async () => fake.click(3, TARGET.GUTTER_GLYPH_MARGIN));
    expect(useApp.getState().breakpoints.t2).toEqual([]);
    expect(fake.decorations.filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint")).toHaveLength(0);
  });

  test("another tab does not show the breakpoints of the first one", async () => {
    useApp.setState({ tabs, activeId: "t1", breakpoints: { t1: [1, 4] } });
    await mount();
    const bp = () => fake.decorations.filter((d) => d.options.glyphMarginClassName === "glyph-breakpoint").map((d) => d.range.startLineNumber);
    expect(bp()).toEqual([1, 4]);
    await act(async () => useApp.setState({ activeId: "t2" }));
    expect(bp()).toEqual([]);
  });
});

describe("jump to a line (F21)", () => {
  test("a click on a line jumps to its next execution, Shift+click to the previous, a gutter click does not", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    await act(() => goTo(8));
    const before = b.log.filter((l) => l.cmd === "find_step").length;
    await act(async () => fake.click(2, TARGET.CONTENT_TEXT));
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 1));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ kind: "line", direction: "next", line: 2, file_id: 0 });
    const moved = useApp.getState().cur;
    expect(moved).not.toBe(8);
    await act(async () => fake.click(4, TARGET.CONTENT_EMPTY, true));
    await vi.waitFor(() => expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 2));
    expect(b.log.findLast((l) => l.cmd === "find_step")?.args.query).toMatchObject({ direction: "prev", line: 4 });
    await act(async () => fake.click(2, TARGET.GUTTER_GLYPH_MARGIN));
    expect(b.log.filter((l) => l.cmd === "find_step").length).toBe(before + 2);
  });

  test("a click does nothing without a run", async () => {
    useApp.setState({ tabs, activeId: "t1" });
    await mount();
    await act(async () => fake.click(1, TARGET.CONTENT_TEXT));
    expect(useApp.getState().cur).toBeNull();
  });
});

describe("current line (F23)", () => {
  test("the current and the previous line are decorated, the previous only when it differs", async () => {
    const b = await startFixtureRun("recursion");
    await mount();
    const meta = (i: number) => b.trace.fx.steps[i] as { line: number };
    await act(() => goTo(2));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([meta(2).line]));
    expect(lines("line-prev")).toEqual([meta(1).line === meta(2).line ? [] : meta(1).line].flat());
    expect(fake.decorations.find((d) => d.options.className === "line-current")?.options.glyphMarginClassName).toBe("glyph-current");
    await act(() => goTo(0));
    await vi.waitFor(() => expect(lines("line-prev")).toEqual([]));
    expect(lines("line-current")).toEqual([meta(0).line]);
  });
});

describe("two trace files (F3)", () => {
  test("only the editor of the file that holds the step is decorated", async () => {
    // project: step 7 is util.py (file 1) line 2, the step before is util.py line 1.
    await startFixtureRun("project");
    await mount();
    await goTo(7);
    await vi.waitFor(() => expect(useApp.getState().activeId).toBe("t2"));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([2]));
    expect(lines("line-prev")).toEqual([1]);

    await act(async () => useApp.setState({ activeId: "t1" })); // main.py, same step
    await vi.waitFor(() => expect(lines("line-current")).toEqual([]));
    expect(lines("line-prev")).toEqual([]);

    await act(async () => useApp.setState({ activeId: "t2" }));
    await vi.waitFor(() => expect(lines("line-current")).toEqual([2]));
  });
});

describe("exceptions (F38)", () => {
  test("the uncaught exception line gets an error marker with the message once the run is done", async () => {
    await startFixtureRun("exception");
    await mount();
    await vi.waitFor(() => expect(fake.markers.length).toBeGreaterThan(0));
    expect(fake.markers).toEqual([
      expect.objectContaining({ severity: 8, startLineNumber: 9, message: "IndexError: list index out of range" }),
    ]);
  });

  test("the current step of an exception event is marked too, and only while it is current", async () => {
    await startFixtureRun("exception");
    await mount();
    await vi.waitFor(() => expect(fake.markers.map((m) => m.startLineNumber)).toEqual([9]));
    await act(() => goTo(7));
    await vi.waitFor(() => expect(fake.markers.map((m) => m.startLineNumber).sort()).toEqual([2, 9]));
    expect(fake.markers.find((m) => m.startLineNumber === 2)?.message).toBe("IndexError: list index out of range");
    await act(() => goTo(6));
    await vi.waitFor(() => expect(fake.markers.map((m) => m.startLineNumber)).toEqual([9]));
  });

  test("the lookup of the uncaught line that fails after the run was discarded is not reported", async () => {
    const b = await startFixtureRun("exception");
    const last = b.trace.n - 1;
    const h = holdReplies((c, a) => c === "get_steps" && a.from === last && a.to === last + 1);
    await mount();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await act(() => discardTrace());
    await act(async () => h.release(true));
    await act(async () => undefined);
    expect(useApp.getState().error).toBeNull();
    expect(fake.markers).toEqual([]);
  });

  test("the lookup of the uncaught line that fails on the current run is reported", async () => {
    const b = await startFixtureRun("exception");
    const last = b.trace.n - 1;
    const h = holdReplies((c, a) => c === "get_steps" && a.from === last && a.to === last + 1);
    await mount();
    await vi.waitFor(() => expect(h.held).toHaveLength(1));
    await act(async () => h.release(true));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
  });

  test("a run that ends well has no marker", async () => {
    await startFixtureRun("recursion");
    await mount();
    await act(async () => undefined);
    expect(fake.markers).toEqual([]);
  });

  test("a syntax error marks the entry tab only", async () => {
    useApp.setState({
      tabs,
      activeId: "t1",
      run: {
        id: 1,
        entryTab: "t1",
        source: "x = 1\n",
        status: "done",
        steps: 0,
        raw: "",
        files: [],
        exceptions: [],
        done: { t: "done", status: "syntax_error", steps: 0, line: 1, col: 3, message: "invalid syntax" },
      } as RunInfo,
    });
    await mount();
    await vi.waitFor(() => expect(fake.markers).toHaveLength(1));
    expect(fake.markers[0]).toMatchObject({ startLineNumber: 1, startColumn: 3, message: "invalid syntax" });
    await act(async () => useApp.setState({ activeId: "t2" }));
    await vi.waitFor(() => expect(fake.markers).toEqual([]));
  });

  describe("a run without steps (syntax error, failed start)", () => {
    const failed = (patch: Partial<RunInfo> = {}): RunInfo =>
      ({
        id: 1,
        entryTab: "t1",
        source: "x = 1\n",
        status: "done",
        steps: 0,
        raw: "",
        files: [],
        exceptions: [],
        done: { t: "done", status: "syntax_error", steps: 0, line: 1, col: 3, message: "invalid syntax" },
        ...patch,
      }) as RunInfo;

    test("the editor stays writable, without the read-only banner, and the error marker stays", async () => {
      useApp.setState({ tabs, activeId: "t1", run: failed() });
      await mount();
      expect(fake.options.readOnly).toBe(false);
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("button", { name: "Discard trace and edit" })).toBeNull();
      await vi.waitFor(() => expect(fake.markers).toHaveLength(1));
      // typing keeps the run (and its status), and the marker goes away only when the text changes
      await act(async () => fireEvent.change(screen.getByTestId("editor"), { target: { value: "x = 1\ny = (\n" } }));
      expect(useApp.getState().run).not.toBeNull();
      expect(useApp.getState().editWarning).toBe(false);
      await vi.waitFor(() => expect(fake.markers).toEqual([]));
    });

    test("a crashed start without steps does not lock the editor either, a run that has not finished does", async () => {
      useApp.setState({ tabs, activeId: "t1", run: failed({ done: { t: "done", status: "crashed", steps: 0 } as never }) });
      await mount();
      expect(fake.options.readOnly).toBe(false);
      await act(async () => useApp.setState({ run: failed({ status: "running", done: null }) }));
      expect(fake.options.readOnly).toBe(true);
      await act(async () => useApp.setState({ run: failed({ steps: 3 }) }));
      expect(fake.options.readOnly).toBe(true);
    });
  });
});
